#!/usr/bin/env node
// 检查「接下来」里的动作：actions.json 怎么读、动作怎么运行、服务的 /api/act 认不认没登记的东西。
// 用法：node check-actions.mjs          有问题时退出码是 1。会在临时目录里另起一个服务（端口 4189），测完关掉
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadActions, publicActions, actionsNote, cleanArgs, runAction } from './actions.mjs';
import { renderTopic } from './render.mjs';
import { loadLocale } from './i18n.mjs';

const problems = [];
const eq = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${what}：要 ${JSON.stringify(want)}，得到 ${JSON.stringify(got)}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-actions-'));
const out = path.join(root, 'out.jsonl');
const script = path.join(root, 'act.mjs');
fs.writeFileSync(script, "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);if(j.args.title==='boom'){console.error('bad');process.exit(3)}console.log(JSON.stringify({note:'N-1',url:'https://board.example/N-1',got:j.args.title}))})\n");
const write = (actions) => fs.writeFileSync(path.join(root, 'actions.json'), JSON.stringify({ actions }));

// 读 actions.json：格式不对的丢掉，id 重复只留第一个
eq('没有 actions.json', loadActions(root), []);
write([
  { id: 'rec', label: '记一下', hint: '有要做的事时', args: { title: '标题', note: '内容', 'Bad Name': 'x' }, run: { type: 'command', argv: [process.execPath, script] } },
  { id: 'rec', label: '重复的', run: { type: 'file', path: out } },
  { id: 'Bad Id', label: 'x', run: { type: 'file', path: out } },
  { id: 'nolabel', run: { type: 'file', path: out } },
  { id: 'relpath', label: 'x', run: { type: 'file', path: 'relative.jsonl' } },
  { id: 'hook', label: 'x', run: { type: 'webhook', url: 'ftp://nope' } },
  { id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } },
]);
const acts = loadActions(root);
eq('留下的动作', acts.map((a) => a.id), ['rec', 'file']);
eq('参数名只认字母数字', Object.keys(acts[0].args), ['title', 'note']);
eq('给页面的不带 run', publicActions(acts).some((a) => 'run' in a), false);
eq('回答格式里列出动作', /`rec`（按钮：记一下）：有要做的事时\n {2}参数：title（标题）、note（内容）/.test(actionsNote(acts)), true);
eq('没有动作就不写', actionsNote([]), '');
eq('参数只留声明过的、都是字符串', cleanArgs(acts[0], { title: 'a', note: 5, evil: 'x' }), { title: 'a', note: '5' });

// 运行
const ctx = { context: { question: 'q' } };
const ok = await runAction(acts[0], { action: 'rec', args: { title: 'T' }, ...ctx }, { cwd: root });
eq('命令成功', ok, { ok: true, note: 'N-1', url: 'https://board.example/N-1' });
const bad = await runAction(acts[0], { action: 'rec', args: { title: 'boom' }, ...ctx }, { cwd: root });
eq('命令失败要带原因', bad, { ok: false, error: 'bad' });
eq('找不到命令', (await runAction({ id: 'x', args: {}, run: { type: 'command', argv: ['/no/such/cmd'] } }, {}, { cwd: root })).ok, false);
eq('超时', await runAction({ id: 'x', args: {}, run: { type: 'command', argv: [process.execPath, '-e', 'setTimeout(()=>{},9999)'] } }, {}, { cwd: root, timeoutMs: 300 }), { ok: false, error: 'timeout' });
await runAction(acts[1], { action: 'file', args: { title: 'F' } });
eq('file 往末尾加一行', fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args.title), ['F']);

// 页面：回答格式里有动作、页面里没有 run；数据里写着占位符也不会被换第二次
{
  const dir = path.join(root, 'proj');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'topic.json'), JSON.stringify({ schema: 2, slug: 'proj', title: 'x __SPEC_JSON__ y __ACTIONS_JSON__' }));
  const h = renderTopic(dir, loadLocale('en'), publicActions(acts));
  const a = JSON.parse(h.match(/id="actions-data">(.*?)<\/script>/s)[1]);
  eq('页面拿到的动作', a.map((x) => x.id), ['rec', 'file']);
  eq('页面里没有 run', h.includes('"run"') || h.includes(script), false);
  eq('标题里的占位符原样', JSON.parse(h.match(/id="topic-data">(.*?)<\/script>/s)[1]).title, 'x __SPEC_JSON__ y __ACTIONS_JSON__');
  eq('回答格式里有动作', JSON.parse(h.match(/id="spec-data">(.*?)<\/script>/s)[1]).includes('可用的动作'), true);
}

// 服务
{
  const port = 4189;
  const base = `http://127.0.0.1:${port}`;
  const slug = 'proj';
  fs.mkdirSync(path.join(root, slug, 'data', 'qa'), { recursive: true });
  fs.writeFileSync(path.join(root, slug, 'topic.json'), JSON.stringify({ schema: 2, slug, title: '样例', learner: 'x' }));
  fs.writeFileSync(path.join(root, slug, 'data', 'qa', 'q1.json'), JSON.stringify({ id: 'q1', at: '2026-01-01T00:00:00Z', q: '存下来的问题', blocks: [{ t: 'text', md: '存下来的回答' }] }));
  fs.rmSync(out, { force: true });
  write([{ id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } }]);
  const srv = spawn(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'serve.mjs'), 'run'], { env: { ...process.env, VIBE_LEARNING_HOME: root, VIBE_LEARNING_PORT: String(port) }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(base + '/__vl'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    const post = (body, headers = {}) => fetch(`${base}/${slug}/api/act`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
    eq('没登记的动作', (await post({ action: 'rm', qa: 'q1' })).status, 404);
    eq('没有的问答', (await post({ action: 'file', qa: 'nope' })).status, 404);
    eq('路径一样的问答 id 不放行', (await post({ action: 'file', qa: '../topic' })).status, 404);
    eq('别的网站发来的不认', (await post({ action: 'file', qa: 'q1' }, { Origin: 'http://evil.example' })).status, 403);
    eq('一次都没跑过', fs.existsSync(out), false);
    const r = await post({ action: 'file', qa: 'q1', args: { title: 'T', evil: 'x' }, context: { question: '页面自己编的' } });
    eq('登记过的动作能跑', await r.json(), { ok: true, note: 'out.jsonl' });
    const line = JSON.parse(fs.readFileSync(out, 'utf8').trim());
    eq('参数只留声明过的', line.args, { title: 'T' });
    eq('问题和回答取自存下的问答，不信页面传来的', [line.context.question, line.context.answer, line.context.topic.slug, line.context.page], ['存下来的问题', '存下来的回答', slug, `${base}/${slug}/`]);
  } finally { srv.kill(); }
}
fs.rmSync(root, { recursive: true, force: true });
if (problems.length) { console.error('动作有问题：\n' + problems.map((p) => '- ' + p).join('\n')); process.exit(1); }
console.log('动作没问题：读取、运行、页面和服务都对。');
