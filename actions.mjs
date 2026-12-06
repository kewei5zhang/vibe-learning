// 回答后面的「接下来」里，学习者点一下就能做的动作（记到自己的系统里）。
// 动作是学习者自己在数据目录的 actions.json 里登记的；AI 只能从里面挑 id、填参数，不能自己发明动作。
// 没有 actions.json 就没有动作，页面只剩「接着问」。
//
// actions.json：
// { "actions": [ {
//     "id": "record",                          // 小写字母、数字、连字符、下划线
//     "label": "记到我的看板",                    // 按钮上的字
//     "hint": "什么时候该提议这个动作（给 AI 看的一句话）；passage 动作没有「提议」，hint 是给起草工单的 AI 看的：你的系统里一张好工单该怎么写",
//     "args": { "title": "一句话标题", "note": "要记什么" },   // AI 要填的参数：名字 → 说明（给 AI 看的）
//     "for": "plan",                          // 可选：plan＝只给「拆成几步」用；passage＝学习者在回答里选一段字，工具条上就多一个这个按钮（AI 不提议，不用写 args）；不写就是给「接下来」用
//     "run": { "type": "command", "argv": ["/绝对路径/脚本", "参数"], "env": { "变量": "值" }, "timeoutSec": 120 }   // 或 file、webhook，见下；env、timeoutSec 只有 command 有：给命令加几个环境变量（项目、标签这类设置），和最多跑多久（默认 30 秒；plan 动作默认按步数算）
// } ] }
//
// 可选 "sync": { "type": "command", "argv": [...], "env": {...}, "timeoutSec": 60 }：把这个动作建出去的工单的状态查回来。命令从标准输入拿到 { action, tickets: [{ id: 工单编号, url }] }，在标准输出写 { "statuses": { "工单编号": "状态" } }。页面在工单小卡和地图上显示状态；打开学习页、打开地图（隔一分钟以上）会自动查一次，也可以点「刷新工单状态」。
// run 有三种：
//   command：运行 argv（不经过 shell；靠服务的 PATH 找命令，找不到就写绝对路径），一份 JSON 从标准输入给它。超过 30 秒整组进程一起停，页面说「可能已经做了一部分」。标准输出写 {"url":"…","note":"…"} 或一句话，页面会显示。退出码不是 0 算失败。
//   file：往 path 这个文件末尾加一行 JSON。
//   webhook：把同一份 JSON POST 到 url。
// 给动作的 JSON：{ action, args, context: { topic: {slug, title}, question, answer, page } }；passage 动作还有 passage: { text: 选中的那段字 }，args 是 { title, description }（学习者在对话框里改过的）；plan 动作还有 plan: { goal, parent, steps: [{ index, title, check, create, ticket }] }。
// plan 动作的命令在标准输出写 {"note","parent":"父工单编号","steps":[{"index":0,"note":"第 1 步的工单编号","url":"…"}]}。每建好一个工单就写一行（每一行是到那时为止的全部结果），最后一行为准：命令中途失败（退出码不是 0）、或者超时被停掉，已经写出的也会被记下，重试时不再重做。写 "dry":true 表示只是试运行，什么都不记。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const str = (v) => typeof v === 'string' && v.trim();
// 这些名字在每个对象上都有（继承来的），不能当参数名
const RESERVED = new Set(['constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString']);
const MAX_ARG = 2000;
const MAX_OUT = 4000;
const MAX_STDOUT = 20000;
// 命令的标准输出：整份是一个 JSON 就用它；不是，就取最后一行能读的 JSON（命令每做完一步写一行，每一行都是到那时为止的全部结果）
const lastJson = (out) => {
  try { return JSON.parse(out); } catch { /* 看最后一行 */ }
  const lines = out.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) { try { const j = JSON.parse(lines[i]); if (j && typeof j === 'object') return j; } catch { /* 往前找 */ } }
  return null;
};

export const ACTIONS_FILE = (root) => path.join(root, 'actions.json');

// 读 actions.json，只留格式对的；每次现读，改了不用重启
export function loadActions(root) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(ACTIONS_FILE(root), 'utf8')); } catch { return []; }
  const out = [];
  for (const a of Array.isArray(raw?.actions) ? raw.actions : []) {
    if (!a || !ID.test(a.id ?? '') || !str(a.label) || out.some((o) => o.id === a.id)) continue;
    const { timeoutSec, ...r } = a.run && typeof a.run === 'object' ? a.run : {};
    const ok = r && ((r.type === 'command' && Array.isArray(r.argv) && r.argv.length && r.argv.every(str)) || (r.type === 'file' && str(r.path) && path.isAbsolute(r.path)) || (r.type === 'webhook' && /^https?:\/\//.test(r.url ?? '')));
    if (!ok) continue;
    const args = {};
    for (const [k, v] of Object.entries(a.args && typeof a.args === 'object' ? a.args : {})) if (/^[a-z][A-Za-z0-9_]{0,29}$/.test(k) && !RESERVED.has(k)) args[k] = String(v ?? '').slice(0, 200);
    // env：只收字符串，名字是大写字母、数字、下划线
    const env = {};
    if (r.type === 'command') for (const [k, v] of Object.entries(r.env && typeof r.env === 'object' ? r.env : {})) if (/^[A-Z_][A-Z0-9_]{0,59}$/.test(k) && typeof v === 'string') env[k] = v.slice(0, 500);
    // sync：把建出去的工单的状态查回来的命令（可选，只有 command）。和 run 一样的写法
    const sy = a.sync && typeof a.sync === 'object' && a.sync.type === 'command' && Array.isArray(a.sync.argv) && a.sync.argv.length && a.sync.argv.every(str) ? a.sync : null;
    const syEnv = {};
    if (sy) for (const [k, v] of Object.entries(sy.env && typeof sy.env === 'object' ? sy.env : {})) if (/^[A-Z_][A-Z0-9_]{0,59}$/.test(k) && typeof v === 'string') syEnv[k] = v.slice(0, 500);
    out.push({ id: a.id, label: String(a.label).slice(0, 60), hint: str(a.hint) ? String(a.hint).slice(0, 300) : '', for: a.for === 'plan' ? 'plan' : a.for === 'passage' ? 'passage' : 'item', args, run: r.type === 'command' ? { ...r, env, ...(Number.isInteger(timeoutSec) && timeoutSec >= 1 && timeoutSec <= 600 ? { timeoutSec } : {}) } : r,
      ...(sy ? { sync: { type: 'command', argv: sy.argv, env: syEnv, ...(Number.isInteger(sy.timeoutSec) && sy.timeoutSec >= 1 && sy.timeoutSec <= 600 ? { timeoutSec: sy.timeoutSec } : {}) } } : {}) });
  }
  return out;
}

// 给页面和 AI 看的：不带 run（怎么运行是学习者自己的事，不交给页面，更不交给 AI）
export const publicActions = (actions) => actions.map(({ id, label, hint, args, for: kind, sync }) => ({ id, label, hint, for: kind, args, ...(sync ? { sync: true } : {}) }));

// 写进回答格式后面，告诉 AI 有哪些动作可以提议
export function actionsNote(actions) {
  // passage 动作是学习者自己选了一段字再点的，AI 不提议，也就不告诉它
  actions = actions.filter((a) => a.for !== 'passage');
  if (!actions.length) return '';
  const line = (a) => `- \`${a.id}\`（按钮：${a.label}）${a.hint ? '：' + a.hint : ''}` + (Object.keys(a.args).length ? '\n  参数：' + Object.entries(a.args).map(([k, v]) => `${k}（${v}）`).join('、') : '');
  const items = actions.filter((a) => a.for === 'item');
  const plans = actions.filter((a) => a.for === 'plan');
  return '\n\n## 可用的动作（本机登记的）\n' +
    (items.length ? '\n「接下来」里的 action 只能用下面这些 id，参数只填它列出的名字。没有合适的就不提议动作。\n\n' + items.map(line).join('\n') + '\n' : '') +
    (plans.length ? '\n「拆成几步」（plan）的 action 只能用下面这些 id，只给 plan 用，不放进「接下来」：\n\n' + plans.map(line).join('\n') + '\n' : '');
}

// 只留动作声明过的参数，值一律是字符串、有长度上限
export function cleanArgs(action, args) {
  const out = {};
  for (const k of Object.keys(action.args)) out[k] = String(args && typeof args === 'object' && Object.hasOwn(args, k) && args[k] != null ? args[k] : '').slice(0, MAX_ARG);
  return out;
}

const clip = (v, n) => String(v ?? '').slice(0, n);
// 命令回的状态：{ statuses: { "工单编号": "状态" 或 { status } } } -> [{ id, status }]，编号和状态都限长，最多 500 条
function statusList(j) {
  const o = j && typeof j.statuses === 'object' && j.statuses ? j.statuses : null;
  if (!o) return null;
  const out = [];
  for (const [id, v] of Object.entries(o).slice(0, 500)) {
    const s = typeof v === 'string' ? v : v && typeof v === 'object' && typeof v.status === 'string' ? v.status : '';
    if (id && s.trim()) out.push({ id: id.slice(0, 60), status: s.trim().slice(0, 40) });
  }
  return out;
}
// 命令回的 plan 结果：只留 parent、steps（下标、一句话、链接）、dry
function planResult(j) {
  const out = {};
  if (typeof j.parent === 'string' && j.parent.trim()) out.parent = clip(j.parent.trim(), 60);
  if (Array.isArray(j.steps)) out.steps = j.steps.filter((s) => Number.isInteger(s?.index) && s.index >= 0 && s.index < 50).slice(0, 50).map((s) => ({ index: s.index, note: clip(s.note, 200), ...(/^https?:\/\//.test(s.url ?? '') ? { url: clip(s.url, 500) } : {}) }));
  if (j.dry === true) out.dry = true;
  return out;
}

// 运行一个动作。返回 { ok, note, url } 或 { ok: false, error }。超时不等于没做成：命令可能已经做了一部分，错误里这样写
export async function runAction(action, payload, { cwd, timeoutMs = 30000 } = {}) {
  const body = JSON.stringify(payload);
  const r = action.run;
  try {
    if (r.type === 'file') {
      fs.mkdirSync(path.dirname(r.path), { recursive: true });
      fs.appendFileSync(r.path, body + '\n');
      return { ok: true, note: path.basename(r.path) };
    }
    if (r.type === 'webhook') {
      const res = await fetch(r.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(timeoutMs) });
      return res.ok ? { ok: true, note: 'HTTP ' + res.status } : { ok: false, error: 'HTTP ' + res.status };
    }
    return await new Promise((resolve) => {
      let out = '';
      let err = '';
      let done = false;
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      // 自成一组进程：超时时整组杀掉，命令自己再起的子进程（比如 node 起的 multica）也一起停
      const child = spawn(r.argv[0], r.argv.slice(1), { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true, env: { ...process.env, ...(r.env ?? {}), VL_ACTION: action.id } });
      const timer = setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
        // 超时也收下它已经报告过的（parent、steps），不然重试会把同样的工单再建一遍
        const j = lastJson(out);
        finish({ ok: false, error: 'timed out after ' + Math.round(timeoutMs / 1000) + ' s; it may still have happened', ...(j && typeof j === 'object' ? planResult(j) : {}) });
      }, timeoutMs);
      child.stdout.on('data', (d) => { out = (out + d).slice(-MAX_STDOUT); });
      child.stderr.on('data', (d) => { if (err.length < MAX_OUT) err += d; });
      child.on('error', (e) => finish({ ok: false, error: e.code === 'ENOENT' ? 'command not found: ' + r.argv[0] : e.message }));
      child.stdin.on('error', () => {});
      child.stdin.end(body);
      child.on('close', (code) => {
        const j = lastJson(out); // 不是 JSON 的，当一句话
        // plan 动作：父工单编号、每一步的工单；失败时也收下已经做成的
        const extra = j && typeof j === 'object' ? planResult(j) : {};
        if (code !== 0) return finish({ ok: false, error: (err.trim() || (j ? '' : out.trim()) || 'exit ' + code).slice(-300), ...extra });
        const url = j && /^https?:\/\//.test(j.url ?? '') ? j.url : '';
        const st = statusList(j);
        finish({ ok: true, note: String(j && typeof j === 'object' ? j.note ?? '' : out.trim()).slice(0, 200), ...(url ? { url } : {}), ...extra, ...(st ? { statuses: st } : {}) });
      });
    });
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 300) };
  }
}
