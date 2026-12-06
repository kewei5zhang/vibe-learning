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
{
  const pa = { id: 'pa', label: '选一段', for: 'passage', hint: '不该出现', args: {}, run: { type: 'file', path: out } };
  write([{ id: 'pa', label: '选一段', for: 'passage', run: { type: 'file', path: out } }, { id: 'x', label: 'x', for: 'bogus', run: { type: 'file', path: out } }]);
  eq('for: passage 留着，别的值当成「接下来」', loadActions(root).map((a) => [a.id, a.for]), [['pa', 'passage'], ['x', 'item']]);
  write([{ id: 'to', label: 'x', run: { type: 'file', path: out, timeoutSec: -1 } }, { id: 'tc', label: 'x', run: { type: 'command', argv: ['x'], timeoutSec: 'abc' } }, { id: 'tg', label: 'x', run: { type: 'command', argv: ['x'], timeoutSec: 20 } }]);
  eq('timeoutSec 不合格的丢掉，合格的留着', loadActions(root).map((a) => a.run.timeoutSec ?? null), [null, null, 20]);
  write([{ id: 'pa', label: '选一段', for: 'passage', run: { type: 'file', path: out } }]);
  eq('passage 动作是学习者自己点的，不告诉 AI', [actionsNote([pa]), actionsNote([...acts, pa]).includes('选一段')], ['', false]);
  write([
    { id: 'rec', label: '记一下', hint: '有要做的事时', args: { title: '标题', note: '内容', 'Bad Name': 'x', constructor: 'y' }, run: { type: 'command', argv: [process.execPath, script] } },
    { id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } },
  ]);
}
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

// plan 动作：for、env、回话里的 parent 和 steps，失败时也带回已经做成的
{
  write([
    { id: 'pl', label: '建工单', for: 'plan', run: { type: 'command', argv: [process.execPath, script], env: { VL_T: 'hello', 'bad name': 'x', LOW: 5 } } },
    { id: 'it', label: 'x', run: { type: 'file', path: out } },
  ]);
  const [pl, it] = loadActions(root);
  eq('for', [pl.for, it.for], ['plan', 'item']);
  eq('env 只留大写名字、字符串值', pl.run.env, { VL_T: 'hello' });
  eq('给页面的带 for', publicActions([pl, it]).map((a) => a.for), ['plan', 'item']);
  const note = actionsNote([pl, it]);
  eq('回答格式里 plan 动作单独列', [/「接下来」里的 action 只能用下面这些 id[\s\S]*`it`/.test(note), /plan）的 action 只能用下面这些 id[\s\S]*`pl`/.test(note), /`it`[\s\S]*`pl`/.test(note)], [true, true, true]);
  const pscript = path.join(root, 'plan-out.mjs');
  fs.writeFileSync(pscript, "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{console.log(JSON.stringify({note:process.env.VL_T,parent:'P-1',steps:[{index:1,note:'T-1',url:'https://b/1'},{index:'x',note:'bad'},{index:2,note:'T-2',url:'javascript:1'}],dry:true,evil:1}));process.exit(Number(process.env.EXIT||0))})\n");
  const base = { id: 'p', args: {}, run: { type: 'command', argv: [process.execPath, pscript], env: { VL_T: 'hi' } } };
  eq('run.env 传给命令，steps 只留下标对的、链接只留 http', await runAction(base, {}, { cwd: root }), { ok: true, note: 'hi', parent: 'P-1', steps: [{ index: 1, note: 'T-1', url: 'https://b/1' }, { index: 2, note: 'T-2' }], dry: true });
  const bad = await runAction({ ...base, run: { ...base.run, env: { VL_T: 'hi', EXIT: '3' } } }, {}, { cwd: root });
  eq('失败时也带回已经做成的', [bad.ok, bad.parent, bad.steps.length], [false, 'P-1', 2]);
}

// 命令每做完一步写一行：取最后一行；超时被停掉时，已经写出的也要带回来
{
  const lines = path.join(root, 'lines.mjs');
  fs.writeFileSync(lines, "const w=(o)=>console.log(JSON.stringify(o));w({parent:'P-1',steps:[]});w({parent:'P-1',steps:[{index:0,note:'T-0'}]});w({parent:'P-1',steps:[{index:0,note:'T-0'},{index:1,note:'T-1'}]});if(process.env.HANG)setTimeout(()=>{},9999);\n");
  const a = { id: 'l', args: {}, run: { type: 'command', argv: [process.execPath, lines], env: {} } };
  eq('最后一行为准', (await runAction(a, {}, { cwd: root })).steps.map((x) => x.index), [0, 1]);
  const t = await runAction({ ...a, run: { ...a.run, env: { HANG: '1' } } }, {}, { cwd: root, timeoutMs: 700 });
  eq('超时也带回已经写出的', [t.ok, /timed out/.test(t.error), t.parent, t.steps.map((x) => x.index)], [false, true, 'P-1', [0, 1]]);
}

// 例子脚本 examples/multica-plan.mjs：用一个假的 multica 命令跑一遍（真的 multica 会建真工单）
{
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(root, 'multica.log');
  fs.writeFileSync(path.join(bin, 'multica'), `#!/bin/sh
echo "$@" >> "${log}"
case "$1 $2" in
  "project list") echo '[{"id":"11111111-1111-1111-1111-111111111111","title":"Multica"}]';;
  "label list") echo '[{"id":"l1","name":"infra"},{"id":"l2","name":"cleanup"}]';;
  "issue create") n=$(grep -c "issue create" "${log}"); if [ "$NOIDENT" = 1 ]; then echo "{\\"id\\":\\"uuid-$n\\"}"; else echo "{\\"id\\":\\"uuid-$n\\",\\"identifier\\":\\"INFR-$n\\"}"; fi; cat >/dev/null;;
  "issue label") if [ "$5" = "l2" ]; then echo nope >&2; exit 1; fi;;
  "issue get") if [ "$3" = "GONE-1" ]; then echo nope >&2; exit 1; fi; echo "{\\"id\\":\\"uuid-parent\\",\\"identifier\\":\\"$3\\",\\"status\\":\\"in_progress\\"}";;
esac
`, { mode: 0o755 });
  const ex = path.join(path.dirname(new URL(import.meta.url).pathname), 'examples', 'multica-plan.mjs');
  const step = (index, create = true) => ({ index, title: 'S' + index, check: 'c', create, ticket: null });
  const run = (plan, env = {}) => new Promise((resolve) => {
    const c = spawn(process.execPath, [ex], { env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, ...env } });
    let o = '';
    c.stdout.on('data', (d) => { o += d; });
    c.stdin.end(JSON.stringify({ context: { question: 'q', page: 'http://x/' }, plan }));
    c.on('close', (code) => resolve({ code, lines: o.trim().split('\n').map((l) => JSON.parse(l)) }));
  });
  // 例子脚本 multica-passage.mjs：选中的一段字建成一个工单
  {
    const exp = path.join(path.dirname(new URL(import.meta.url).pathname), 'examples', 'multica-passage.mjs');
    const go = (input, env = {}) => new Promise((resolve) => { const c = spawn(process.execPath, [exp], { env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, ...env } }); let o = ''; c.stdout.on('data', (d) => { o += d; }); c.stdin.end(JSON.stringify(input)); c.on('close', (code) => resolve({ code, out: o.trim() })); });
    fs.writeFileSync(log, '');
    const pr = await go({ passage: { text: 'Pin the version first. Then upgrade.' }, context: { topic: { title: 'T' }, question: 'how do I upgrade?', answer: 'the long answer', page: 'http://x/p/' } }, { VL_MULTICA_PROJECT: 'Multica', VL_MULTICA_ISSUE_URL: 'https://m/{id}' });
    const pc = fs.readFileSync(log, 'utf8');
    eq('选中的字建成一个工单：标题是第一句，放进项目，不指派', [JSON.parse(pr.out), /issue create --title Pin the version first\. /.test(pc), /--project 11111111/.test(pc), /--assignee/.test(pc)], [{ note: 'INFR-1', url: 'https://m/INFR-1' }, true, true, false]);
    eq('标题：中文句号后面没空格也能断句', /issue create --title 先固定版本。 --description/.test((fs.writeFileSync(log, ''), '') + (await go({ passage: { text: '先固定版本。然后升级。' }, context: {} }).then(() => fs.readFileSync(log, 'utf8')))), true);
    fs.writeFileSync(log, '');
    await go({ passage: { text: 'raw selection' }, args: { title: 'Edited title', description: 'Edited body' }, context: { page: 'http://x/p/', question: 'Q?' } });
    eq('学习者改过的标题和描述优先，不再拼原文和回答', [/issue create --title Edited title --description-stdin/.test(fs.readFileSync(log, 'utf8')), /raw selection/.test(fs.readFileSync(log, 'utf8'))], [true, false]);
    eq('没有选中的字就不建', [(await go({ passage: { text: ' ' }, context: {} })).code, (fs.readFileSync(log, 'utf8').match(/issue create/g) || []).length], [1, 1]);
    fs.writeFileSync(log, '');
    eq('试运行不建', [JSON.parse((await go({ passage: { text: 'x' }, context: {} }, { VL_DRY_RUN: '1' })).out).dry, fs.readFileSync(log, 'utf8')], [true, '']);
  }
  // 例子脚本 multica-sync.mjs：每个编号查一次状态；查不到的不写
  {
    const exs = path.join(path.dirname(new URL(import.meta.url).pathname), 'examples', 'multica-sync.mjs');
    const sgo = (input) => new Promise((resolve) => { const c = spawn(process.execPath, [exs], { env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH } }); let o = ''; c.stdout.on('data', (d) => { o += d; }); c.stdin.end(JSON.stringify(input)); c.on('close', (code) => resolve({ code, out: o })); });
    const a1 = await sgo({ action: 'x', tickets: [{ id: 'INFR-1' }, { id: 'GONE-1' }, { id: 'INFR-2' }] });
    eq('sync 例子：查得到的写状态，查不到的不写', [a1.code, JSON.parse(a1.out)], [0, { statuses: { 'INFR-1': 'in_progress', 'INFR-2': 'in_progress' } }]);
    eq('sync 例子：一个都查不到就报错退出', (await sgo({ tickets: [{ id: 'GONE-1' }] })).code, 1);
  }
  const r = await run({ goal: 'G', parent: '', steps: [step(0), step(1, false), step(2)] }, { VL_MULTICA_PROJECT: 'Multica', VL_MULTICA_LABELS: 'infra,cleanup,ghost' });
  eq('每建好一个写一行：父工单、第 1 步、第 3 步，再加最后的总结', r.lines.map((l) => [l.parent, l.steps.map((x) => x.index)]), [['INFR-1', []], ['INFR-1', [0]], ['INFR-1', [0, 2]], ['INFR-1', [0, 2]]]);
  const calls = fs.readFileSync(log, 'utf8');
  eq('项目名换成 ID、子工单带 --parent 和 --stage', [/--project 11111111-1111-1111-1111-111111111111/.test(calls), /issue create --title S2 .*--parent uuid-1 --stage 3/.test(calls), /--status backlog/.test(calls), /--assignee/.test(calls)], [true, true, true, false]);
  eq('标签按名字换成 ID 加上', /issue label add uuid-2 l1/.test(calls), true);
  eq('先报告、再加标签：停在加标签这一步，建好的工单也已经写出去了', await (async () => { fs.writeFileSync(log, ''); fs.writeFileSync(path.join(bin, 'multica-hang'), ''); const hang = path.join(root, 'bin2'); fs.mkdirSync(hang); fs.writeFileSync(path.join(hang, 'multica'), fs.readFileSync(path.join(bin, 'multica'), 'utf8').replace('"issue label") if', '"issue label") sleep 5; if'), { mode: 0o755 }); const o = await new Promise((resolve) => { const c = spawn(process.execPath, [ex], { env: { ...process.env, PATH: hang + path.delimiter + process.env.PATH, VL_MULTICA_LABELS: 'infra' }, detached: true }); let t = ''; c.stdout.on('data', (d) => { t += d; }); c.stdin.end(JSON.stringify({ context: {}, plan: { goal: 'G', parent: '', steps: [step(0)] } })); setTimeout(() => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} resolve(t); }, 1500); }); return o.trim().split('\n').map((l) => JSON.parse(l).parent); })(), ['INFR-1']);
  const last = r.lines.at(-1).note;
  eq('找不到的标签、加不上的标签都说出来，工单照建', [/labels not found: ghost/.test(last), /could not add labels: INFR-1: cleanup/.test(last), r.code], [true, true, 0]);
  fs.writeFileSync(log, '');
  const r2 = await run({ goal: 'G', parent: 'INFR-1', steps: [{ ...step(0), ticket: { note: 'INFR-2' } }, step(1)] }, { NOIDENT: '1' });
  eq('重试：用已有的父工单，不再建；Multica 没给编号就用 ID，不写假编号', [r2.lines.at(-1).parent, r2.lines.at(-1).steps, /issue get INFR-1/.test(fs.readFileSync(log, 'utf8')), (fs.readFileSync(log, 'utf8').match(/issue create/g) || []).length], ['INFR-1', [{ index: 1, note: 'uuid-1' }], true, 1]);
}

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
  // 假的 claude：把拿到的参数和提示记下来，回一份起草好的工单（真的 claude 要花额度）
  const stubDir = path.join(root, 'stub');
  fs.mkdirSync(stubDir);
  const stubLog = path.join(root, 'claude.json');
  fs.writeFileSync(path.join(stubDir, 'claude'), `#!/usr/bin/env node\nlet s='';process.stdin.on('data',d=>s+=d).on('end',()=>{require('fs').writeFileSync(${JSON.stringify(stubLog)},JSON.stringify({argv:process.argv.slice(2),prompt:s}));if(require('fs').existsSync(${JSON.stringify(path.join(root, 'stubfail'))}))return console.log(JSON.stringify({type:'result',subtype:'success',result:'sorry no json'}));console.log(JSON.stringify({type:'result',subtype:'success',result:'{"title":"Drafted T","description":"Drafted D"}'}))})\n`, { mode: 0o755 });
  const srv = spawn(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'serve.mjs'), 'run'], { env: { ...process.env, PATH: stubDir + path.delimiter + process.env.PATH, VIBE_LEARNING_HOME: root, VIBE_LEARNING_PORT: String(port) }, stdio: 'ignore' });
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

    // ---- plan ----
    const planScript = path.join(root, 'plan.mjs');
    fs.writeFileSync(planScript, `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const p=JSON.parse(s).plan;const g=p.goal;const mk=p.steps.filter(x=>x.create&&!x.ticket);
if(g==='dry'){console.log(JSON.stringify({dry:true,note:'dry run',parent:'P-D',steps:mk.map(x=>({index:x.index,note:'D-'+x.index}))}));return}
if(g==='silent'){console.log(JSON.stringify({note:'x'}));return}
const seen=p.steps.filter(x=>x.ticket).map(x=>x.ticket.note).join('+');
const done=[];for(const x of mk){if(g==='partial'&&x.index===2){console.log(JSON.stringify({parent:p.parent||'P-1',steps:done}));console.error('boom at 3');process.exit(1)}done.push({index:x.index,note:'T-'+x.index,url:'https://b/'+x.index})}
console.log(JSON.stringify({note:'seen:'+seen+' parent:'+p.parent,parent:p.parent||'P-1',steps:done}))})\n`);
    write([{ id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } }, { id: 'pl', label: '建工单', for: 'plan', run: { type: 'command', argv: [process.execPath, planScript] } }]);
    const planQa = (goal, extra = {}) => fs.writeFileSync(qf, JSON.stringify({ id: 'q1', at: '2026-01-01T00:00:00Z', q: '存下来的问题', blocks: [{ t: 'text', md: '回答' }, { t: 'plan', action: 'pl', goal, steps: [{ title: 'a', check: 'ca' }, { title: 'b' }, { title: 'c' }], ...extra }, { t: 'next', items: [{ kind: 'action', label: 'L', action: 'pl' }, { kind: 'action', label: 'L', action: 'file', args: {} }] }] }));
    const plan = () => JSON.parse(fs.readFileSync(qf, 'utf8')).blocks[1];
    const pp = (steps) => post({ qa: 'q1', block: 1, steps });
    planQa('go');
    eq('「接下来」里不能用 plan 用的动作', (await post({ qa: 'q1', block: 2, item: 0 })).status, 404);
    eq('没勾任何一步', (await pp([])).status, 409);
    eq('下标不对的丢掉，剩下没有就是没事可做', (await pp([-1, 9, 'x', 1.5])).status, 409);
    const a = await pp([0, 1]);
    eq('建两步', await a.json(), { ok: true, note: 'seen: parent:', parent: 'P-1', steps: [{ index: 0, note: 'T-0', url: 'https://b/0' }, { index: 1, note: 'T-1', url: 'https://b/1' }] });
    eq('工单记在问答里', [plan().parent, plan().steps.map((x) => x.ticket?.note ?? null)], ['P-1', ['T-0', 'T-1', null]]);
    eq('建过的不再建', (await pp([0, 1])).status, 409);
    const b = await (await pp([0, 1, 2])).json();
    eq('只建剩下的一步，命令看得到已经建过的和父工单', [b.note, b.steps.map((x) => x.index)], ['seen:T-0+T-1 parent:P-1', [2]]);
    planQa('partial');
    const c = await pp([0, 1, 2]);
    const cj = await c.json();
    eq('中途失败：说失败，也带回做成的', [cj.ok, cj.error, cj.steps.map((x) => x.index)], [false, 'boom at 3', [0, 1]]);
    eq('做成的已经记下，父工单也记下', [plan().parent, plan().steps.map((x) => x.ticket?.note ?? null)], ['P-1', ['T-0', 'T-1', null]]);
    planQa('go', { parent: 'P-9', steps: [{ title: 'a', ticket: { note: 'T-0' } }, { title: 'b', ticket: { note: 'T-1' } }, { title: 'c' }] });
    eq('重试：接着用父工单，只建没建的', ((await (await pp([2])).json()).note), 'seen:T-0+T-1 parent:P-9');
    planQa('dry');
    eq('试运行什么都不记', [(await (await pp([0, 1, 2])).json()).dry, plan().steps.some((x) => x.ticket), plan().parent ?? null], [true, false, null]);
    planQa('silent');
    const e = await (await pp([0])).json();
    eq('命令没说建了哪几步：算失败，不记', [e.ok, /did not report/.test(e.error), plan().steps.some((x) => x.ticket)], [false, true, false]);
    planQa('go', { action: 'file' });
    eq('plan 里写的动作不是 for: plan 就不认', (await pp([0])).status, 404);
    planQa('go');
    const [r1, r2] = await Promise.all([pp([0]), new Promise((res) => setTimeout(res, 5)).then(() => pp([0]))]);
    eq('同时点两下：只建一遍', [r1.status, r2.status].sort(), [200, 409].sort());
    // 超时：命令报告过两个工单才超时；记下，重试只建剩下的（run.timeoutSec 控制多久算超时）
    const slowScript = path.join(root, 'slow.mjs');
    fs.writeFileSync(slowScript, `let s='';process.stdin.on('data',d=>s+=d).on('end',async()=>{const p=JSON.parse(s).plan;const done=[];const w=()=>console.log(JSON.stringify({parent:p.parent||'P-1',steps:done}));w();
for(const x of p.steps.filter(x=>x.create&&!x.ticket)){if(!p.parent&&done.length===2&&!process.env.NOHANG){await new Promise(r=>setTimeout(r,5000))}done.push({index:x.index,note:'T-'+x.index});w()}})\n`);
    write([{ id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } }, { id: 'pl', label: '建工单', for: 'plan', run: { type: 'command', argv: [process.execPath, slowScript], timeoutSec: 1 } }]);
    planQa('go', { steps: [{ title: 'a' }, { title: 'b' }, { title: 'c' }, { title: 'd' }] });
    const t1 = await (await pp([0, 1, 2, 3])).json();
    eq('超时：说超时，带回已经报告的', [t1.ok, /timed out/.test(t1.error), t1.steps.map((x) => x.index)], [false, true, [0, 1]]);
    eq('超时也记在问答里：父工单和已建的两步', [plan().parent, plan().steps.map((x) => x.ticket?.note ?? null)], ['P-1', ['T-0', 'T-1', null, null]]);
    const t2 = await (await pp([2, 3])).json();
    eq('重试：接着用父工单，只建没建的两步', [t2.ok, t2.parent, t2.steps.map((x) => x.index), plan().steps.map((x) => x.ticket?.note ?? null)], [true, 'P-1', [2, 3], ['T-0', 'T-1', 'T-2', 'T-3']]);
    // ---- passage：学习者选了一段字 ----
    write([{ id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } }, { id: 'pa', label: '选一段', for: 'passage', run: { type: 'file', path: out } }, { id: 'pslow', label: '慢', for: 'passage', run: { type: 'command', argv: [process.execPath, '-e', 'setTimeout(()=>{},700)'] } }]);
    fs.writeFileSync(qf, JSON.stringify({ id: 'q1', at: '2026-01-01T00:00:00Z', q: '存下来的问题', blocks: [{ t: 'text', md: '存下来的回答' }, { t: 'next', items: [item({ action: 'pa' })] }] }));
    fs.rmSync(out, { force: true });
    const ps = (body, headers) => post({ qa: 'q1', action: 'pa', passage: '选中的这段', ...body }, headers);
    eq('passage：没有的问答', (await ps({ qa: 'nope' })).status, 404);
    eq('passage：没登记的动作', (await ps({ action: 'gone' })).status, 404);
    eq('passage：不是 for: passage 的动作不认', (await ps({ action: 'file' })).status, 404);
    eq('passage：没选字', (await ps({ passage: '  ' })).status, 400);
    eq('passage：别的网站发来的不认', (await ps({}, { Origin: 'http://evil.example' })).status, 403);
    eq('「接下来」里不能用 passage 动作', (await post({ qa: 'q1', block: 1, item: 0 })).status, 404);
    eq('passage 都被拒时一次都没跑', fs.existsSync(out), false);
    const pr = await ps({ context: { question: '页面自己编的' }, args: { x: 1 } });
    eq('passage：动作跑了', await pr.json(), { ok: true, note: 'out.jsonl' });
    const pl = JSON.parse(fs.readFileSync(out, 'utf8').trim());
    eq('passage：选中的字、问题、回答、页面；问题回答取自存下的问答，不取页面传的', [pl.passage, pl.args, pl.context.question, pl.context.answer, pl.context.page], [{ text: '选中的这段' }, { title: '', description: '' }, '存下来的问题', '存下来的回答', `${base}/${slug}/`]);
    const [p1, p2] = await Promise.all([ps({ action: 'pslow' }), new Promise((res) => setTimeout(res, 200)).then(() => ps({ action: 'pslow' }))]);
    eq('passage：同一段字同时点两下只做一遍', [p1.status, p2.status], [200, 409]);
    // 起草、记录、标记
    const pdraft = (body, headers) => post2('draft', { qa: 'q1', action: 'pa', passage: '选中的这段', ...body }, headers);
    const post2 = (what, body, headers = {}) => fetch(`${base}/${slug}/api/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
    eq('draft：没有的问答、没登记的动作、不是 passage 的动作、没选字、别的网站', [(await pdraft({ qa: 'nope' })).status, (await pdraft({ action: 'gone' })).status, (await pdraft({ action: 'file' })).status, (await pdraft({ passage: ' ' })).status, (await pdraft({}, { Origin: 'http://evil.example' })).status], [404, 404, 404, 400, 403]);
    const dj = await (await pdraft({})).json();
    eq('draft：AI 起草的标题和描述', dj, { title: 'Drafted T', description: 'Drafted D' });
    const sl = JSON.parse(fs.readFileSync(stubLog, 'utf8'));
    eq('draft：不给工具、用快一点的模型、提示里有问题回答和选中的字，系统提示要 JSON', [sl.argv[sl.argv.indexOf('--tools') + 1], sl.argv[sl.argv.indexOf('--model') + 1], ['存下来的问题', '存下来的回答', '选中的这段'].every((x) => sl.prompt.includes(x)), /JSON object/.test(sl.argv[sl.argv.indexOf('--system-prompt') + 1])], ['', 'sonnet', true, true]);
    fs.writeFileSync(path.join(root, 'stubfail'), '');
    const nd = await pdraft({});
    eq('draft：AI 没写出 JSON 就回 502 no_draft', [nd.status, (await nd.json()).error], [502, 'no_draft']);
    fs.rmSync(path.join(root, 'stubfail'));
    fs.writeFileSync(qf, JSON.stringify({ id: 'q1', at: '2026-01-01T00:00:00Z', q: '存下来的问题', blocks: [{ t: 'text', md: '存下来的回答' }] }));
    fs.rmSync(path.join(root, slug, 'data', 'action-log.jsonl'), { force: true });
    const anchor = { start: 2, end: 6, text: '下来的回' };
    const ok1 = await (await ps({ passage: '选中的这段', args: { title: '改过的标题', description: '改过的描述', evil: 'x' }, anchor })).json();
    const pl2 = JSON.parse(fs.readFileSync(out, 'utf8').trim().split('\n').at(-1));
    eq('act：命令拿到学习者改过的标题和描述，别的参数不收', pl2.args, { title: '改过的标题', description: '改过的描述' });
    const rec = JSON.parse(fs.readFileSync(qf, 'utf8')).tickets;
    eq('act：建成了，问答里记下是哪一段建的', [rec.length, rec[0].start, rec[0].end, rec[0].text, rec[0].title, rec[0].note, typeof rec[0].at, ok1.ticket?.title], [1, 2, 6, '下来的回', '改过的标题', 'out.jsonl', 'string', '改过的标题']);
    const logLines = fs.readFileSync(path.join(root, slug, 'data', 'action-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    eq('act：留一行记录：哪个动作、哪个问答、标题、结果', [logLines.length, logLines[0].action, logLines[0].qa, logLines[0].title, logLines[0].ok, logLines[0].note, logLines[0].passage], [1, 'pa', 'q1', '改过的标题', true, 'out.jsonl', '选中的这段']);
    await ps({ passage: '又一段', anchor: { start: -1, end: 3, text: 'x' } });
    eq('act：位置不对就不标，但命令照跑、记录照写', [JSON.parse(fs.readFileSync(qf, 'utf8')).tickets.length, fs.readFileSync(path.join(root, slug, 'data', 'action-log.jsonl'), 'utf8').trim().split('\n').length], [1, 2]);
    write([{ id: 'pf', label: '坏的', for: 'passage', run: { type: 'command', argv: [process.execPath, '-e', 'console.error("nope");process.exit(2)'] } }]);
    const bad2 = await (await ps({ action: 'pf', passage: '这段会失败', anchor })).json();
    const lastLog = JSON.parse(fs.readFileSync(path.join(root, slug, 'data', 'action-log.jsonl'), 'utf8').trim().split('\n').at(-1));
    eq('act：失败的不标记，记录里写失败和原因', [bad2.ok, JSON.parse(fs.readFileSync(qf, 'utf8')).tickets.length, lastLog.ok, lastLog.error], [false, 1, false, 'nope']);
    fs.writeFileSync(qf, JSON.stringify({ id: 'q1', q: '没有 blocks' }));
    write([{ id: 'file', label: '写文件', args: { title: '' }, run: { type: 'file', path: out } }, { id: 'pa', label: '选一段', for: 'passage', run: { type: 'file', path: out } }, { id: 'pslow', label: '慢', for: 'passage', run: { type: 'command', argv: [process.execPath, '-e', 'setTimeout(()=>{},700)'] } }]);
    eq('passage：存下的问答缺 blocks 也不报 500', (await ps({})).status, 200);
    eq('passage：不同的字不互相挡', (await Promise.all([ps({ action: 'pslow', passage: 'a' }), ps({ action: 'pslow', passage: 'b' })])).map((x) => x.status), [200, 200]);
    // 状态查回来：sync 命令拿到编号，回来的状态写进问答（工单、plan 的父工单和每一步）；没要的编号不收
    const syncIn = path.join(root, 'sync-in.json');
    const syncCmd = `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{require('fs').writeFileSync(${JSON.stringify(syncIn)},s);console.log(JSON.stringify({statuses:{'T-1':'Done','S-1':{status:'In Progress'},'P-1':'Todo','ZZ-9':'x'}}))})`;
    write([{ id: 'pa', label: '选一段', for: 'passage', run: { type: 'file', path: out }, sync: { type: 'command', argv: [process.execPath, '-e', syncCmd] } }, { id: 'pl', label: '建', for: 'plan', run: { type: 'file', path: out }, sync: { type: 'command', argv: [process.execPath, '-e', syncCmd] } }]);
    fs.writeFileSync(qf, JSON.stringify({ id: 'q1', q: 'q', tickets: [{ action: 'pa', note: 'T-1', url: 'http://x/T-1', start: 0, end: 1, text: 'a' }, { action: 'gone', note: 'G-1' }], blocks: [{ t: 'plan', action: 'pl', parent: 'P-1', steps: [{ index: 0, title: 's', ticket: { note: 'S-1', url: 'http://x/S-1' } }, { index: 1, title: 't', ticket: null }] }] }));
    const sy = () => fetch(`${base}/${slug}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}' });
    const sr = await (await sy()).json();
    eq('sync：回来的状态，没要的编号不收', sr.statuses.map((x) => x.action + ':' + x.id + ':' + x.status).sort(), ['pa:T-1:Done', 'pl:P-1:Todo', 'pl:S-1:In Progress']);
    const sq = JSON.parse(fs.readFileSync(qf, 'utf8'));
    eq('sync：写进问答里的工单、父工单、每一步', [sq.tickets[0].status, typeof sq.tickets[0].statusAt, sq.tickets[1].status, sq.blocks[0].parentStatus, sq.blocks[0].steps[0].ticket.status], ['Done', 'string', undefined, 'Todo', 'In Progress']);
    const si = JSON.parse(fs.readFileSync(syncIn, 'utf8'));
    eq('sync：sync 命令拿到的是编号和链接', [si.action, si.tickets], ['pl', [{ id: 'P-1', url: '' }, { id: 'S-1', url: 'http://x/S-1' }]]);
    eq('sync：别的网站发来的不认', (await fetch(`${base}/${slug}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: '{}' })).status, 403);
    write([{ id: 'pa', label: '选一段', for: 'passage', run: { type: 'file', path: out }, sync: { type: 'command', argv: [process.execPath, '-e', 'console.error("down");process.exit(3)'] } }]);
    const se = await (await sy()).json();
    eq('sync：命令失败就报错，已有的状态不动', [se.ok, se.errors.length, se.errors[0]?.error, JSON.parse(fs.readFileSync(qf, 'utf8')).tickets[0].status], [true, 1, 'down', 'Done']);
    write([{ id: 'pa', label: '选一段', for: 'passage', run: { type: 'file', path: out } }]);
    eq('sync：没有登记 sync 的动作：什么也不做', await (await sy()).json(), { ok: true, statuses: [], errors: [] });
    eq('sync：公开的动作里只有 sync 标记，没有命令', [publicActions(loadActions(root)).some((a) => 'sync' in a), JSON.stringify(publicActions(loadActions(root))).includes('argv')], [false, false]);
  } finally { srv.kill(); }
}
fs.rmSync(root, { recursive: true, force: true });
if (problems.length) { console.error('动作有问题：\n' + problems.map((p) => '- ' + p).join('\n')); process.exit(1); }
console.log('动作没问题：读取、运行、页面和服务都对。');
