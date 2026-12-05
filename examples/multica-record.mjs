#!/usr/bin/env node
// 例子：把 Vibe Learning 里一次「记下来」变成 Multica 里的一条 issue（用本机已经登录的 multica 命令行）。
// 是 actions.json 里一个 command 动作：Vibe Learning 把 JSON 从标准输入给它，它在标准输出写 {"note","url"} 给页面显示。
// 环境变量（都可选）：
//   VL_MULTICA_PROJECT      issue 放进哪个项目（项目 ID）
//   VL_MULTICA_ISSUE_URL    issue 的网址模板，{id} 换成 issue 编号，比如 https://multica.example.com/team/issues/{id}；不写就只显示编号
//   VL_DRY_RUN=1            只打印要做的事，不建 issue
// 命令靠服务的 PATH 找 node 和 multica：从终端启动的服务有，从「Vibe Learning」应用启动的服务用的是做应用时记下的 PATH。找不到就把 actions.json 里的 node 和下面的 multica 换成绝对路径（multica 在脚本最下面的 spawn 里）。
// 建出来的 issue 状态是 backlog、不指派：指派给 agent 的 issue 可能马上开始跑，记一笔不该带来这个。Multica 自己会拦下重复的 issue。
import { spawn } from 'node:child_process';

let raw = '';
process.stdin.on('data', (d) => { raw += d; }).on('end', () => {
  const { args = {}, context = {} } = JSON.parse(raw);
  const clip = (s, n) => String(s ?? '').trim().slice(0, n);
  const title = clip(args.title || context.question, 120) || 'Vibe Learning';
  const description = [
    clip(args.note, 2000),
    '---',
    `Vibe Learning · ${clip(context.topic?.title, 120)}`,
    `Question: ${clip(context.question, 500)}`,
    context.answer ? `Answer (first part):\n${clip(context.answer, 800)}` : '',
    context.page ? `Page: ${context.page}` : '',
  ].filter(Boolean).join('\n\n');
  const argv = ['issue', 'create', '--title', title, '--description-stdin', '--status', 'backlog', '--output', 'json', ...(process.env.VL_MULTICA_PROJECT ? ['--project', process.env.VL_MULTICA_PROJECT] : [])];
  if (process.env.VL_DRY_RUN) {
    console.log(JSON.stringify({ note: 'dry run: multica ' + argv.slice(0, 3).join(' ') + ' "' + title + '"', would: { argv, description } }));
    return;
  }
  const child = spawn('multica', argv, { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('error', (e) => { console.error(e.code === 'ENOENT' ? 'multica is not installed or not on PATH' : e.message); process.exit(1); });
  child.stdin.end(description);
  child.on('close', (code) => {
    if (code !== 0) { console.error(clip(err || out, 300)); process.exit(1); }
    let id = '';
    try { const j = JSON.parse(out); id = String(j.identifier ?? j.number ?? ''); } catch { /* 不是 JSON，就只说建好了 */ }
    const tpl = process.env.VL_MULTICA_ISSUE_URL;
    console.log(JSON.stringify({ note: id ? 'Recorded as ' + id : 'Recorded in Multica', ...(id && tpl ? { url: tpl.replace('{id}', encodeURIComponent(id)) } : {}) }));
  });
});
