// 多语言：界面文字和给 AI 的语言设置。
// 中文是默认语言，代码里的中文原文就是键：zh-CN.json 里什么都不用写，找不到的键原样显示。
// 别的语言（en.json 等）把中文原文对到译文。
// 键里可以有 {名字}，译文里照样写，调用时传值：i18n('第 {n} 集', { n: 3 })。
// 译文也可以是 { one, other } 两种（按数量选单复数，数量取 {n}）。
// 同一句中文在不同地方要译成不同的话时，键写成「上下文|中文」，没有这个键的语言只显示「|」后面那段。
// 语言怎么选：环境变量 VIBE_LEARNING_LANG，其次数据目录 settings.json 里的 lang，都没写就是 zh-CN。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_LANG = 'zh-CN';

export const languages = () => fs.readdirSync(path.join(HERE, 'locales')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

// en、en-US、EN 都认成 en；zh、zh_cn 都认成 zh-CN；不认识的返回 null
export function normalizeLang(x) {
  const want = String(x ?? '').trim().replace(/_/g, '-').toLowerCase();
  if (!want) return null;
  const all = languages();
  return all.find((l) => l.toLowerCase() === want) || all.find((l) => l.toLowerCase().split('-')[0] === want.split('-')[0]) || null;
}

export function resolveLang(dataRoot) {
  const fromSettings = () => { try { return JSON.parse(fs.readFileSync(path.join(dataRoot, 'settings.json'), 'utf8')).lang; } catch { return null; } };
  return normalizeLang(process.env.VIBE_LEARNING_LANG) || normalizeLang(fromSettings()) || DEFAULT_LANG;
}

// { lang, ui, prompt }。prompt 是给 AI 看的几段话：system、learner（学习者没写 profile 时用）、spec（回答格式里和语言有关的几处）
export function loadLocale(lang) {
  const read = (l) => JSON.parse(fs.readFileSync(path.join(HERE, 'locales', l + '.json'), 'utf8'));
  const base = read(DEFAULT_LANG);
  const loc = lang === DEFAULT_LANG ? base : read(lang);
  return { lang: loc.lang || lang, ui: loc.ui || {}, prompt: { ...base.prompt, ...loc.prompt, spec: { ...base.prompt?.spec, ...loc.prompt?.spec } } };
}

// 取译文的函数。页面里也用它：下面 makeT.toString() 会原样放进页面，所以只能用语言自带的东西
export function makeT(locale) {
  const f = (key, vars) => {
    let s = Object.prototype.hasOwnProperty.call(locale.ui, key) ? locale.ui[key] : undefined;
    if (s === undefined) s = key.indexOf('|') > 0 ? key.slice(key.indexOf('|') + 1) : key;
    if (s && typeof s === 'object') s = s[new Intl.PluralRules(locale.lang).select(Number(vars && vars.n))] || s.other;
    return vars ? s.replace(/\{(\w+)\}/g, (m, n) => (n in vars ? vars[n] : m)) : s;
  };
  f.lang = locale.lang;
  return f;
}

// 页面：把 home.html / template.html 里的 {{中文}} 换成译文，并给页面放进它自己用的 i18n 函数
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function localizeHtml(html, locale) {
  const t = makeT(locale);
  const boot = `<script>const i18n = (${makeT.toString()})(${JSON.stringify({ lang: locale.lang, ui: locale.ui }).replace(/</g, '\\u003c')});</script>`;
  return html.replace('__LANG__', () => esc(locale.lang)).replace('<!--I18N-->', () => boot).replace(/\{\{([^{}]+)\}\}/g, (m, k) => esc(t(k)));
}
