#!/usr/bin/env node
// 例子：把 Multica 工单现在的状态查回来，让学习页上的工单卡片显示「进行中、做完了」这些。
// 是 actions.json 里某个动作的 sync 命令：Vibe Learning 把 {"action","tickets":[{"id","url"}]} 从标准输入给它（id 就是建工单时记下的编号，比如 INFR-5），
// 它对每个编号跑 `multica issue get <id> --output json`，在标准输出写 {"statuses":{"INFR-5":"in_progress"}}。查不到的编号不写，页面上就保持原样。
import { spawn } from 'node:child_process';

const mc = (args) => new Promise((resolve) => {
  const c = spawn('multica', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', () => {});
  c.on('error', () => resolve(null));
  c.on('close', (code) => { try { resolve(code === 0 ? JSON.parse(out) : null); } catch { resolve(null); } });
});

let raw = '';
process.stdin.on('data', (d) => { raw += d; }).on('end', async () => {
  const { tickets = [] } = JSON.parse(raw || '{}');
  const statuses = {};
  let failed = 0;
  // 一次最多 4 个一起查
  const queue = tickets.map((t) => String(t.id ?? '')).filter(Boolean).slice(0, 200);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let id; (id = queue.shift()); ) {
      const j = await mc(['issue', 'get', id, '--output', 'json']);
      if (j && typeof j.status === 'string' && j.status) statuses[id] = j.status;
      else { failed++; console.error(`could not read the status of ${id}`); }
    }
  }));
  if (failed && !Object.keys(statuses).length) { console.error('multica did not answer for any ticket'); process.exit(1); }
  console.log(JSON.stringify({ statuses }));
});
