#!/usr/bin/env node
// 检查提问这条线：服务一开始就发 ping、之后定时发 ping；一次回答有时间上限；连接断了、到了上限都在日志里写一行；正常回答照常结束。
// 用法：node check-ask.mjs          有问题时退出码是 1。临时目录里另起一个服务（端口 4188），claude 用一个假的，测完关掉
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const problems = [];
const eq = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${name}：要 ${JSON.stringify(want)}，得到 ${JSON.stringify(got)}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-ask-'));
const port = 4188;
const base = `http://127.0.0.1:${port}`;
const slug = 'proj';
fs.mkdirSync(path.join(root, slug, 'data'), { recursive: true });
fs.writeFileSync(path.join(root, slug, 'topic.json'), JSON.stringify({ schema: 2, slug, title: '样例', learner: 'x' }));
const stubDir = path.join(root, 'stub');
fs.mkdirSync(stubDir);
const pidFile = path.join(root, 'claude.pid');
// 假的 claude：有 hang 文件就一直不出声（像卡住了），否则马上给一个结果
fs.writeFileSync(path.join(stubDir, 'claude'), `#!/usr/bin/env node
const fs = require('fs');
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.stdin.resume();
process.stdin.on('end', () => {
  if (fs.existsSync(${JSON.stringify(path.join(root, 'hang'))})) { setInterval(() => {}, 1000); return; }
  const out = () => console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'hello' }));
  if (fs.existsSync(${JSON.stringify(path.join(root, 'slow'))})) setTimeout(out, ${Number(process.env.VL_ASK_SLOW_MS) || 3000}); else out();
});
`, { mode: 0o755 });
let log = '';
const srv = spawn(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'serve.mjs'), 'run'], {
  env: { ...process.env, PATH: stubDir + path.delimiter + process.env.PATH, VIBE_LEARNING_HOME: root, VIBE_LEARNING_PORT: String(port), VIBE_LEARNING_ASK_LIMIT_SEC: '2', VIBE_LEARNING_ASK_PING_MS: '300' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stdout.on('data', (d) => { log += d; });
srv.stderr.on('data', (d) => { log += d; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// 读完整个回答，返回每一行
async function readAll(ctl) {
  const r = await fetch(`${base}/${slug}/api/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ turns: [{ role: 'user', content: 'hi' }], tools: false }), signal: ctl?.signal });
  const lines = [];
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
  }
  return lines;
}
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/__vl'); break; } catch { await sleep(100); } }
  // 正常：开头一个 ping，最后一行是 done
  const ok = await readAll();
  eq('正常回答：第一行是 ping（带着断了多久算断：ping 间隔的 4 倍），最后一行是 done', [ok[0], ok.at(-1)], [{ ping: true, stall: 1200 }, { done: true, text: 'hello', model: ok.at(-1).model }]);
  // 卡住：一直没有字，ping 一直来，到了上限被停掉，最后一行是 timeout，日志里写一行，claude 子进程没了
  fs.writeFileSync(path.join(root, 'hang'), '');
  const t0 = Date.now();
  const slow = await readAll();
  const secs = (Date.now() - t0) / 1000;
  eq('卡住：等到上限（约 2 秒）才结束', secs >= 1.8 && secs < 6, true);
  eq('卡住：等的时候一直有 ping（不止一个）', slow.filter((x) => x.ping).length > 2, true);
  eq('卡住：最后一行是 timeout', [slow.at(-1).error, slow.at(-1).message], ['timeout', 'stopped after 2s']);
  eq('卡住：日志写了到上限', /ask stopped: reached the 2s limit/.test(log), true);
  await sleep(300);
  eq('卡住：claude 子进程被停掉', alive(+fs.readFileSync(pidFile, 'utf8')), false);
  // 连接断了：学习者关了页面，日志写一行，claude 子进程被停掉
  log = '';
  const ctl = new AbortController();
  const gone = readAll(ctl).catch(() => 'aborted');
  await sleep(600);
  const pid = +fs.readFileSync(pidFile, 'utf8');
  eq('断开前 claude 在跑', alive(pid), true);
  ctl.abort();
  await gone;
  await sleep(500);
  eq('断开：日志写了连接断了', /ask cancelled: connection closed after \d+s/.test(log), true);
  eq('断开：claude 子进程被停掉', alive(pid), false);
  // 页面：服务的响应一直开着、但再没有任何字（服务卡死了）：页面用服务告诉它的时间（ping 间隔的 4 倍）判断，显示「连接断了」，而不是一直数秒
  const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((c) => fs.existsSync(c));
  srv.kill();
  await sleep(300);
  // 开一个服务（环境变量可调）和一个 Chrome，打开 ?ask=hi 让页面自己提问；用 Chrome 的调试接口读页面（--dump-dom 要等网络静下来，这条流一直开着，它永远不返回）
  async function withPage(env, scenario) {
    const server = spawn(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'serve.mjs'), 'run'], { env: { ...process.env, PATH: stubDir + path.delimiter + process.env.PATH, VIBE_LEARNING_HOME: root, VIBE_LEARNING_PORT: String(port), VIBE_LEARNING_ASK_LIMIT_SEC: '600', ...env }, stdio: 'ignore' });
    let c;
    try {
      for (let i = 0; i < 50; i++) { try { await fetch(base + '/__vl'); break; } catch { await sleep(100); } }
      const prof = fs.mkdtempSync(path.join(root, 'chrome-'));
      const dport = 9333;
      c = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${prof}`, `--remote-debugging-port=${dport}`, '--window-size=1200,800', `${base}/${slug}/?ask=hi`], { stdio: 'ignore', detached: true });
      let wsUrl = '';
      for (let i = 0; i < 50 && !wsUrl; i++) { try { wsUrl = (await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl || ''; } catch { /* 还没起来 */ } if (!wsUrl) await sleep(200); }
      const ws = new WebSocket(wsUrl);
      await new Promise((r) => { ws.onopen = r; });
      let id = 0;
      const pend = new Map();
      ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id && pend.has(j.id)) { pend.get(j.id)(j); pend.delete(j.id); } };
      const evalJs = (expr) => new Promise((r) => { const n = ++id; pend.set(n, r); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } })); }).then((j) => j.result?.result?.value);
      const probe = async () => JSON.parse((await evalJs("JSON.stringify({ pending: !!document.getElementById('pending'), toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent, answered: /hello/.test((document.getElementById('stream') || document.body).textContent) })")) || '{}');
      const until = async (pred, n = 40) => { let st = {}; for (let i = 0; i < n; i++) { await sleep(200); st = await probe(); if (pred(st)) break; } return st; };
      await scenario({ until, freeze: () => server.kill('SIGSTOP') });
      ws.close();
    } finally { try { if (c) process.kill(-c.pid, 'SIGKILL'); } catch { /* 已经退出 */ } server.kill('SIGCONT'); server.kill(); await sleep(300); }
  }
  if (chrome) {
    // 服务的响应一直开着、但再没有任何字（服务冻住了）：页面按服务告诉它的时间（ping 间隔的 4 倍）判断，显示「连接断了」，而不是一直数秒
    fs.writeFileSync(path.join(root, 'hang'), '');
    await withPage({ VIBE_LEARNING_ASK_PING_MS: '250' }, async ({ until, freeze }) => {
      let st = await until((x) => x.pending);
      eq('页面：先进入了回答的状态', st.pending, true);
      await sleep(600); // 等第一行 ping 到
      freeze();
      st = await until((x) => x.toast);
      eq('页面：服务冻住后，一会儿就显示「连接断了」', /连接断了|Connection lost/.test(st.toast || ''), true);
      eq('页面：不再一直数秒（没有在回答的状态）', st.pending, false);
    });
    // 不发 ping 的服务（没重启的旧服务就是这样）：安静几秒再给出回答，页面不能当成断了
    fs.rmSync(path.join(root, 'hang'));
    fs.writeFileSync(path.join(root, 'slow'), '');
    await withPage({ VIBE_LEARNING_ASK_PING_MS: '0' }, async ({ until }) => {
      let st = await until((x) => x.pending);
      eq('不发 ping 的服务：页面进入了回答的状态', st.pending, true);
      st = await until((x) => !x.pending, Math.ceil((Number(process.env.VL_ASK_SLOW_MS) || 3000) / 200) + 60);
      eq('不发 ping 的服务：安静几秒后照常得到回答，没有「连接断了」', [st.pending, st.answered, st.toast], [false, true, '']);
    });
  } else console.log('没找到 Chrome，页面那一项没测。');
} finally { srv.kill(); }
fs.rmSync(root, { recursive: true, force: true });
if (problems.length) { console.error('提问有问题：\n' + problems.map((p) => '- ' + p).join('\n')); process.exit(1); }
console.log('提问没问题：ping、时间上限、日志、正常结束都对。');
