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
  { id: 'rec', label: '记一下', hint: '有要做的事时', args: { title: '标题', note: '内容', 'Bad Name': 'x', constructor: 'y' }, run: { type: 'command', argv: [process.execPath, script] } },
  { id: 'rec', label: '重复的', run: { type: 'file', path: out } },
  { id: 'Bad Id', label: 'x', run: { type: 'file', path: out } },
  { id: 'nolabel', run: { type: 'file', path: out } },
  { id: 'relpath', label: 'x', run: { type: 'file', path: 'relative.jsonl' } },
  { id: 'hook', label: 'x', run: { type: 'webhook', url: 'ftp://nope' } },
  { id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } },
]);
const acts = loadActions(root);
eq('留下的动作', acts.map((a) => a.id), ['rec', 'file']);
eq('参数名只认字母数字、不认继承来的名字', Object.keys(acts[0].args), ['title', 'note']);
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
{
  // 超时：命令自己起的子进程也要停，别在页面说失败以后还在后台做完
  const mark = path.join(root, 'grandchild.txt');
  const child = path.join(root, 'child.mjs');
  const parent = path.join(root, 'parent.mjs');
  fs.writeFileSync(child, `import fs from 'node:fs'; setTimeout(() => fs.writeFileSync(${JSON.stringify(mark)}, 'x'), 1200);\n`);
  fs.writeFileSync(parent, `import { spawn } from 'node:child_process'; spawn(process.execPath, [${JSON.stringify(child)}], { stdio: 'ignore' }); setTimeout(() => {}, 9999);\n`);
  const r = await runAction({ id: 'x', args: {}, run: { type: 'command', argv: [process.execPath, parent] } }, {}, { cwd: root, timeoutMs: 400 });
  eq('超时的说法', r, { ok: false, error: 'timed out after 0 s; it may still have happened' });
  await new Promise((res) => setTimeout(res, 1800));
  eq('超时以后子进程没有接着做', fs.existsSync(mark), false);
}
eq('继承来的键不当参数', cleanArgs({ args: { constructor: '', title: '' } }, {}), { constructor: '', title: '' });
eq('继承来的键不当参数值', cleanArgs({ args: { title: '', toString: '' } }, { title: 'a' }).toString, '');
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
  const qf = path.join(root, slug, 'data', 'qa', 'q1.json');
  fs.mkdirSync(path.dirname(qf), { recursive: true });
  fs.writeFileSync(path.join(root, slug, 'topic.json'), JSON.stringify({ schema: 2, slug, title: '样例', learner: 'x' }));
  const item = (extra) => ({ kind: 'action', label: 'L', action: 'file', args: { title: 'T', evil: 'x' }, ...extra });
  fs.writeFileSync(qf, JSON.stringify({ id: 'q1', at: '2026-01-01T00:00:00Z', q: '存下来的问题', blocks: [{ t: 'text', md: '存下来的回答' }, { t: 'next', items: [{ kind: 'ask', label: 'a', q: 'q' }, item(), item({ action: 'gone' }), item({ args: { title: 'U' } })] }] }));
  fs.rmSync(out, { force: true });
  write([{ id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } }, { id: 'slow', label: '慢', run: { type: 'command', argv: [process.execPath, '-e', 'setTimeout(()=>{},700)'] } }]);
  const srv = spawn(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'serve.mjs'), 'run'], { env: { ...process.env, VIBE_LEARNING_HOME: root, VIBE_LEARNING_PORT: String(port) }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(base + '/__vl'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    const post = (body, headers = {}) => fetch(`${base}/${slug}/api/act`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
    const at = (n) => ({ qa: 'q1', block: 1, item: n });
    eq('没有的问答', (await post({ qa: 'nope', block: 1, item: 1 })).status, 404);
    eq('路径一样的问答 id 不放行', (await post({ qa: '../topic', block: 1, item: 1 })).status, 404);
    eq('不是动作的那一项', (await post(at(0))).status, 404);
    eq('没有的那一项', (await post(at(9))).status, 404);
    eq('问答里写着没登记的动作', (await post(at(2))).status, 404);
    eq('别的网站发来的不认', (await post(at(1), { Origin: 'http://evil.example' })).status, 403);
    eq('一次都没跑过', fs.existsSync(out), false);
    // 页面自己编的 action、args、context 都不看：动作和参数以存下的那一项为准
    const r = await post({ ...at(1), action: 'rm', args: { title: '页面自己编的' }, context: { question: '页面自己编的' } });
    eq('登记过的动作能跑', await r.json(), { ok: true, note: 'out.jsonl' });
    const line = JSON.parse(fs.readFileSync(out, 'utf8').trim());
    eq('参数取自存下的那一项，只留声明过的', line.args, { title: 'T' });
    eq('问题和回答取自存下的问答', [line.context.question, line.context.answer, line.context.topic.slug, line.context.page], ['存下来的问题', '存下来的回答', slug, `${base}/${slug}/`]);
    const saved = JSON.parse(fs.readFileSync(qf, 'utf8')).blocks[1].items[1];
    eq('做成以后记在问答里', [saved.done?.note, typeof saved.done?.at], ['out.jsonl', 'string']);
    eq('做过的不再做第二遍', [(await post(at(1))).status, fs.readFileSync(out, 'utf8').trim().split('\n').length], [409, 1]);
    // 同时点两下：只做一遍
    const q = JSON.parse(fs.readFileSync(qf, 'utf8'));
    q.blocks[1].items[3].action = 'slow';
    fs.writeFileSync(qf, JSON.stringify(q));
    const both = await Promise.all([post(at(3)), new Promise((res) => setTimeout(res, 200)).then(() => post(at(3)))]);
    eq('正在做的时候再点：第一下成、第二下被拒', both.map((x) => x.status), [200, 409]);
  } finally { srv.kill(); }
}
fs.rmSync(root, { recursive: true, force: true });
if (problems.length) { console.error('动作有问题：\n' + problems.map((p) => '- ' + p).join('\n')); process.exit(1); }
console.log('动作没问题：读取、运行、页面和服务都对。');
