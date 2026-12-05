// 回答后面的「接下来」里，学习者点一下就能做的动作（记到自己的系统里）。
// 动作是学习者自己在数据目录的 actions.json 里登记的；AI 只能从里面挑 id、填参数，不能自己发明动作。
// 没有 actions.json 就没有动作，页面只剩「接着问」。
//
// actions.json：
// { "actions": [ {
//     "id": "record",                          // 小写字母、数字、连字符、下划线
//     "label": "记到我的看板",                    // 按钮上的字
//     "hint": "什么时候该提议这个动作（给 AI 看的一句话）",
//     "args": { "title": "一句话标题", "note": "要记什么" },   // AI 要填的参数：名字 → 说明（给 AI 看的）
//     "run": { "type": "command", "argv": ["/绝对路径/脚本", "参数"] }   // 或 file、webhook，见下
// } ] }
//
// run 有三种：
//   command：运行 argv（不经过 shell；靠服务的 PATH 找命令，找不到就写绝对路径），一份 JSON 从标准输入给它。超过 30 秒整组进程一起停，页面说「可能已经做了一部分」。标准输出写 {"url":"…","note":"…"} 或一句话，页面会显示。退出码不是 0 算失败。
//   file：往 path 这个文件末尾加一行 JSON。
//   webhook：把同一份 JSON POST 到 url。
// 给动作的 JSON：{ action, args, context: { topic: {slug, title}, question, answer, page } }。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const str = (v) => typeof v === 'string' && v.trim();
// 这些名字在每个对象上都有（继承来的），不能当参数名
const RESERVED = new Set(['constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString']);
const MAX_ARG = 2000;
const MAX_OUT = 4000;

export const ACTIONS_FILE = (root) => path.join(root, 'actions.json');

// 读 actions.json，只留格式对的；每次现读，改了不用重启
export function loadActions(root) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(ACTIONS_FILE(root), 'utf8')); } catch { return []; }
  const out = [];
  for (const a of Array.isArray(raw?.actions) ? raw.actions : []) {
    if (!a || !ID.test(a.id ?? '') || !str(a.label) || out.some((o) => o.id === a.id)) continue;
    const r = a.run;
    const ok = r && ((r.type === 'command' && Array.isArray(r.argv) && r.argv.length && r.argv.every(str)) || (r.type === 'file' && str(r.path) && path.isAbsolute(r.path)) || (r.type === 'webhook' && /^https?:\/\//.test(r.url ?? '')));
    if (!ok) continue;
    const args = {};
    for (const [k, v] of Object.entries(a.args && typeof a.args === 'object' ? a.args : {})) if (/^[a-z][A-Za-z0-9_]{0,29}$/.test(k) && !RESERVED.has(k)) args[k] = String(v ?? '').slice(0, 200);
    out.push({ id: a.id, label: String(a.label).slice(0, 60), hint: str(a.hint) ? String(a.hint).slice(0, 300) : '', args, run: r });
  }
  return out;
}

// 给页面和 AI 看的：不带 run（怎么运行是学习者自己的事，不交给页面，更不交给 AI）
export const publicActions = (actions) => actions.map(({ id, label, hint, args }) => ({ id, label, hint, args }));

// 写进回答格式后面，告诉 AI 有哪些动作可以提议
export function actionsNote(actions) {
  if (!actions.length) return '';
  return '\n\n## 可用的动作（本机登记的）\n\n「接下来」里的 action 只能用下面这些 id，参数只填它列出的名字。没有合适的就不提议动作。\n\n' + actions.map((a) =>
    `- \`${a.id}\`（按钮：${a.label}）${a.hint ? '：' + a.hint : ''}` + (Object.keys(a.args).length ? '\n  参数：' + Object.entries(a.args).map(([k, v]) => `${k}（${v}）`).join('、') : '')).join('\n');
}

// 只留动作声明过的参数，值一律是字符串、有长度上限
export function cleanArgs(action, args) {
  const out = {};
  for (const k of Object.keys(action.args)) out[k] = String(args && typeof args === 'object' && Object.hasOwn(args, k) && args[k] != null ? args[k] : '').slice(0, MAX_ARG);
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
      const child = spawn(r.argv[0], r.argv.slice(1), { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true, env: { ...process.env, VL_ACTION: action.id } });
      const timer = setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
        finish({ ok: false, error: 'timed out after ' + Math.round(timeoutMs / 1000) + ' s; it may still have happened' });
      }, timeoutMs);
      child.stdout.on('data', (d) => { if (out.length < MAX_OUT) out += d; });
      child.stderr.on('data', (d) => { if (err.length < MAX_OUT) err += d; });
      child.on('error', (e) => finish({ ok: false, error: e.code === 'ENOENT' ? 'command not found: ' + r.argv[0] : e.message }));
      child.stdin.on('error', () => {});
      child.stdin.end(body);
      child.on('close', (code) => {
        if (code !== 0) return finish({ ok: false, error: (err.trim() || out.trim() || 'exit ' + code).slice(-300) });
        let j = null;
        try { j = JSON.parse(out); } catch { /* 不是 JSON，当一句话 */ }
        const url = j && /^https?:\/\//.test(j.url ?? '') ? j.url : '';
        finish({ ok: true, note: String(j && typeof j === 'object' ? j.note ?? '' : out.trim()).slice(0, 200), ...(url ? { url } : {}) });
      });
    });
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 300) };
  }
}
