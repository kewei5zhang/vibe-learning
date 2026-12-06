#!/usr/bin/env node
// 例子：把 Vibe Learning 里「拆成几步」建成 Multica 的工单：一个父工单（学习目标），每一步一个子工单，按顺序分阶段（--stage，后一阶段等前一阶段做完）。
// 是 actions.json 里一个 for: plan 的 command 动作：Vibe Learning 把 JSON 从标准输入给它，它在标准输出写 {"note","parent","steps":[{"index","note","url"}]}。
// 用 actions.json 里这个动作的 run.env 设置（都可选）：
//   VL_MULTICA_PROJECT    工单放进哪个项目（项目名或 ID）
//   VL_MULTICA_LABELS     标签名，逗号隔开；父工单和每个子工单都加。名字不存在的会在结果里说，工单照建
//   VL_MULTICA_PRIORITY   优先级（multica issue create --priority 认的值）
//   VL_MULTICA_ISSUE_URL  工单网址模板，{id} 换成编号，比如 https://multica.example.com/team/issues/{id}；不写就只显示编号
//   VL_DRY_RUN=1          只说要建什么，不建
// 工单状态是 backlog、不指派：指派给 agent 的工单可能马上开始跑。建过的步骤 Vibe Learning 会记下，重试时 plan.steps[i].ticket 有值，这里就跳过；父工单已经有了（plan.parent）就接着用它。
// 每建好一个工单（父工单先）就在标准输出写一行，内容是到那时为止的全部结果：Vibe Learning 取最后一行。所以哪怕中途失败或者超时被停掉，建好的也会被记下，重试只建剩下的。
// 项目和标签 Multica 命令行只能在建好以后用 ID 加，所以这里先按名字查 ID。
// 命令靠服务的 PATH 找 node 和 multica：从终端启动的服务有，从「Vibe Learning」应用启动的服务用的是做应用时记下的 PATH。找不到就把 actions.json 里的 node 换成绝对路径，把下面 spawn 的 multica 也换掉。
import { spawn } from 'node:child_process';

const env = process.env;
const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const mc = (args, input) => new Promise((resolve) => {
  const c = spawn('multica', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.on('error', (e) => resolve({ code: 127, out: '', err: e.code === 'ENOENT' ? 'multica is not installed or not on PATH' : e.message }));
  c.stdin.on('error', () => {});
  c.stdin.end(input ?? '');
  c.on('close', (code) => resolve({ code, out, err }));
});
const json = (r) => { try { return JSON.parse(r.out); } catch { return null; } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let raw = '';
process.stdin.on('data', (d) => { raw += d; }).on('end', async () => {
  const { context = {}, plan = {} } = JSON.parse(raw);
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const result = { note: '', ...(plan.parent ? { parent: plan.parent } : {}), steps: [] };
  const fail = (msg) => { console.log(JSON.stringify(result)); console.error(msg); process.exit(1); };
  const progress = () => console.log(JSON.stringify(result)); // 做完一个写一行，最后一行为准
  const todo = steps.filter((s) => s.create && !s.ticket);
  if (env.VL_DRY_RUN) {
    console.log(JSON.stringify({ dry: true, note: `dry run: would create ${plan.parent ? 'steps under ' + plan.parent : '"' + clip(plan.goal, 80) + '"'} with ${todo.length} step(s): ` + todo.map((s) => s.title).join(' / ').slice(0, 300) }));
    return;
  }
  // 项目名和标签名换成 ID
  let project = '';
  if (env.VL_MULTICA_PROJECT) {
    if (UUID.test(env.VL_MULTICA_PROJECT)) project = env.VL_MULTICA_PROJECT;
    else {
      const r = await mc(['project', 'list', '--output', 'json']);
      const j = json(r);
      const list = Array.isArray(j) ? j : j?.projects ?? [];
      const p = list.find((x) => String(x.title ?? x.name ?? '').toLowerCase() === env.VL_MULTICA_PROJECT.toLowerCase());
      if (!p) return fail(`project "${env.VL_MULTICA_PROJECT}" not found in Multica`);
      project = p.id;
    }
  }
  const labelIds = [];
  const missing = [];
  const labelFails = [];
  const want = (env.VL_MULTICA_LABELS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (want.length) {
    const j = json(await mc(['label', 'list', '--output', 'json']));
    for (const name of want) {
      const l = (Array.isArray(j) ? j : []).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
      if (l) labelIds.push({ id: l.id, name }); else missing.push(name);
    }
  }
  // onMade：工单一建好就调用（先报告，再加标签）；中途被停掉时，建好的这一个也已经写出去了
  const make = async (title, description, extra, onMade) => {
    const args = ['issue', 'create', '--title', clip(title, 120) || 'Vibe Learning', '--description-stdin', '--status', 'backlog', '--output', 'json', ...(project ? ['--project', project] : []), ...(env.VL_MULTICA_PRIORITY ? ['--priority', env.VL_MULTICA_PRIORITY] : []), ...extra];
    const r = await mc(args, description);
    const j = json(r);
    if (r.code !== 0 || !j?.id) return { error: clip(r.err || r.out, 300) || 'multica issue create failed' };
    const ident = String(j.identifier ?? j.number ?? j.id);
    onMade?.({ id: j.id, ident });
    // 标签建好之后才能加；加不上的记下来，工单已经建了，不算失败
    for (const l of labelIds) {
      const lr = await mc(['issue', 'label', 'add', j.id, l.id]);
      if (lr.code !== 0) labelFails.push(`${String(j.identifier ?? j.id)}: ${l.name}`);
    }
    // 编号找不到就用 ID：重试要靠它去找父工单，不能是随便写的字
    return { id: j.id, ident };
  };
  const link = (ident) => (env.VL_MULTICA_ISSUE_URL && ident ? { url: env.VL_MULTICA_ISSUE_URL.replace('{id}', encodeURIComponent(ident)) } : {});
  const source = [context.page ? `Lesson: ${context.page}` : '', context.question ? `Question: ${clip(context.question, 500)}` : ''].filter(Boolean).join('\n');
  // 父工单：已经有了就接着用（要它的 ID），没有就建
  let parentId = '';
  if (plan.parent) {
    const j = json(await mc(['issue', 'get', plan.parent, '--output', 'json']));
    if (!j?.id) return fail(`parent ${plan.parent} not found in Multica`);
    parentId = j.id;
  } else {
    const outline = steps.map((s, i) => `${i + 1}. ${s.title}`).join('\n');
    const p = await make(plan.goal, [`Goal: ${clip(plan.goal, 300)}`, outline && `Steps:\n${outline}`, source].filter(Boolean).join('\n\n'), [], (m) => { parentId = m.id; result.parent = m.ident; progress(); });
    if (p.error) return fail(p.error);
  }
  // 每一步一个子工单，--stage 是它的顺序（从 1 起）
  for (const s of todo) {
    const c = await make(s.title, [s.check && `Done when: ${clip(s.check, 300)}`, source].filter(Boolean).join('\n\n'), ['--parent', parentId, '--stage', String(s.index + 1)], (m) => { result.steps.push({ index: s.index, note: m.ident, ...link(m.ident) }); progress(); });
    if (c.error) return fail(`step ${s.index + 1} "${clip(s.title, 40)}": ${c.error}`);
  }
  result.note = `Created ${result.steps.length} step(s) under ${result.parent}` + (missing.length ? `; labels not found: ${missing.join(', ')}` : '') + (labelFails.length ? `; could not add labels: ${labelFails.join(', ')}` : '');
  console.log(JSON.stringify(result));
});
