#!/usr/bin/env node
// 例子：学习者在回答里选了一段字，点工具条上的按钮，Vibe Learning 先让 AI 起草标题和描述、学习者改完，这里就把它建成一个 Multica 工单（描述后面加上课的链接）。没有改过的标题和描述时（args 是空的），退回用选中的字、问题、回答拼一份。
// 是 actions.json 里一个 for: passage 的 command 动作：Vibe Learning 把 JSON 从标准输入给它（passage.text 是选中的字，context 是问题、回答、页面），它在标准输出写 {"note","url"}。
// 用 run.env 设置（都可选）：VL_MULTICA_PROJECT、VL_MULTICA_LABELS、VL_MULTICA_PRIORITY、VL_MULTICA_ISSUE_URL，意思和 multica-plan.mjs 一样。想让页面上的工单编号是链接，就要设 VL_MULTICA_ISSUE_URL（比如 https://你的host/工作区/issues/{id}）；不设就只显示编号；VL_DRY_RUN=1 只说要建什么，不建。
// 工单状态是 backlog、不指派：指派给 agent 的工单可能马上开始跑。点两次可能建两张：标题是 AI 起草的、每次不同，Multica 的重复标题检查拦不住；页面会在对话框里提醒这段已经建过工单。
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
const fail = (msg) => { console.error(msg); process.exit(1); };

let raw = '';
process.stdin.on('data', (d) => { raw += d; }).on('end', async () => {
  const { context = {}, passage = {} } = JSON.parse(raw);
  const text = clip(passage.text, 2000);
  if (!text) return fail('no passage');
  // 标题：选中的第一句，一行以内
  // 学习者在对话框里改过的标题和描述（AI 起草的）优先；没有就用选中的第一句和原文
  const { args = {} } = JSON.parse(raw);
  const title = clip(args.title, 120) || clip(text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s|(?<=[。！？])/)[0], 100);
  const description = args.description ? [clip(args.description, 6000), context.page && `Lesson: ${context.page}`].filter(Boolean).join('\n\n') : [
    `> ${text.replace(/\n/g, '\n> ')}`,
    context.topic?.title && `Learning topic: ${clip(context.topic.title, 120)}`,
    context.question && `Question I asked: ${clip(context.question, 500)}`,
    context.answer && `The answer it came from:\n\n${clip(context.answer, 1500)}`,
    context.page && `Lesson: ${context.page}`,
  ].filter(Boolean).join('\n\n');
  if (env.VL_DRY_RUN) { console.log(JSON.stringify({ dry: true, note: `dry run: would create "${title}"` })); return; }
  let project = '';
  if (env.VL_MULTICA_PROJECT) {
    if (UUID.test(env.VL_MULTICA_PROJECT)) project = env.VL_MULTICA_PROJECT;
    else {
      const j = json(await mc(['project', 'list', '--output', 'json']));
      const p = (Array.isArray(j) ? j : j?.projects ?? []).find((x) => String(x.title ?? x.name ?? '').toLowerCase() === env.VL_MULTICA_PROJECT.toLowerCase());
      if (!p) return fail(`project "${env.VL_MULTICA_PROJECT}" not found in Multica`);
      project = p.id;
    }
  }
  const r = await mc(['issue', 'create', '--title', title, '--description-stdin', '--status', 'backlog', '--output', 'json', ...(project ? ['--project', project] : []), ...(env.VL_MULTICA_PRIORITY ? ['--priority', env.VL_MULTICA_PRIORITY] : [])], description);
  const j = json(r);
  if (r.code !== 0 || !j?.id) return fail(clip(r.err || r.out, 300) || 'multica issue create failed');
  const ident = String(j.identifier ?? j.number ?? j.id);
  const missing = [];
  const want = (env.VL_MULTICA_LABELS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (want.length) {
    const ls = json(await mc(['label', 'list', '--output', 'json']));
    for (const name of want) {
      const l = (Array.isArray(ls) ? ls : []).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
      if (!l) { missing.push(name); continue; }
      const lr = await mc(['issue', 'label', 'add', j.id, l.id]);
      if (lr.code !== 0) missing.push(name);
    }
  }
  const url = env.VL_MULTICA_ISSUE_URL ? env.VL_MULTICA_ISSUE_URL.replace('{id}', encodeURIComponent(ident)) : '';
  // note 只放工单编号：页面把它当编号显示（小卡、地图、提示）。加不上的标签写到标准错误
  if (missing.length) console.error(`labels not added: ${missing.join(', ')}`);
  console.log(JSON.stringify({ note: ident, ...(url ? { url } : {}) }));
});
