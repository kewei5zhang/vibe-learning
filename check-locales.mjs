#!/usr/bin/env node
// 检查多语言：代码里每一句 i18n('…') / {{…}} 在每种语言里都有译文，译文里的 {名字} 和原文一致，没有留着不用的译文。
// 用法：node check-locales.mjs          有问题时退出码是 1
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { HERE, renderTopic } from './render.mjs';
import { DEFAULT_LANG, languages, loadLocale, makeT } from './i18n.mjs';

const used = new Set();
for (const f of ['template.html', 'home.html', 'serve.mjs']) {
  const s = fs.readFileSync(path.join(HERE, f), 'utf8');
  const re = /\bi18n\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)|\{\{([^{}]+)\}\}/g;
  let x;
  while ((x = re.exec(s))) used.add((x[2] ?? x[1].slice(1, -1)).replace(/\\'/g, "'").replace(/\\n/g, '\n'));
}
const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
// 译文里的 {名字} 必须是原文里有的；日期还多给一个 {mon}（月份的名字），中文用不到
const fits = (value, key) => vars(value).every((n) => vars(key).includes(n) || n === 'mon');
const problems = [];
for (const lang of languages().filter((l) => l !== DEFAULT_LANG)) {
  const ui = loadLocale(lang).ui;
  for (const k of used) {
    if (!(k in ui)) { problems.push(`${lang}：缺译文：${k}`); continue; }
    const forms = typeof ui[k] === 'object' ? Object.values(ui[k]) : [ui[k]];
    for (const v of forms) if (typeof v !== 'string' || !fits(v, k)) problems.push(`${lang}：译文里有原文没有的 {名字}：${k} → ${v}`);
  }
  for (const k of Object.keys(ui)) if (!used.has(k)) problems.push(`${lang}：代码里没用到这条译文：${k}`);
}
// makeT 自己的几条规矩
const T = makeT({ lang: 'en', ui: { '{n} 个': { one: '{n} item', other: '{n} items' }, '图|对比': 'contrast', 'x {a}': 'y {a}' } });
const eq = (a, b) => { if (a !== b) problems.push(`makeT：要 ${JSON.stringify(b)}，得到 ${JSON.stringify(a)}`); };
eq(T('{n} 个', { n: 1 }), '1 item'); eq(T('{n} 个', { n: 2 }), '2 items'); eq(T('图|对比'), 'contrast');
eq(makeT({ lang: 'zh-CN', ui: {} })('图|对比'), '对比'); eq(makeT({ lang: 'zh-CN', ui: {} })('第 {n} 集', { n: 3 }), '第 3 集'); eq(T('x {a}', { a: '$&' }), 'y $&');
// 项目数据里自带双花括号（比如在学 Vue）：原样留着，不能被当成译文的标记
{
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vl-locales-')), 'vue');
  fs.mkdirSync(dir);
  const title = 'Vue {{ user.name }} and {{"a":1}}';
  fs.writeFileSync(path.join(dir, 'topic.json'), JSON.stringify({ schema: 2, slug: 'vue', title }));
  for (const lang of languages()) {
    try { const m = renderTopic(dir, loadLocale(lang)).match(/id="topic-data">(.*?)<\/script>/s); if (JSON.parse(m[1]).title !== title) problems.push(`${lang}：项目里的双花括号被改了`); } catch (e) { problems.push(`${lang}：项目里有双花括号时页面坏了：${e.message}`); }
  }
  fs.rmSync(path.dirname(dir), { recursive: true });
}
if (problems.length) { console.error(problems.map((p) => '- ' + p).join('\n')); process.exit(1); }
console.log(`多语言没问题：${used.size} 句，${languages().join('、')}。`);
