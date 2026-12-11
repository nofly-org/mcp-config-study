import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dataDir, resultsDir] = process.argv.slice(2);
mkdirSync(join(resultsDir, 'private'), { recursive: true });
const index = readFileSync(join(dataDir, 'files-index.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.study === 'rules' && r.status === 200);

const kindOf = (path) => {
  const p = path.toLowerCase();
  const b = p.split('/').pop();
  if (b === 'claude.md') return 'CLAUDE.md';
  if (b === 'agents.md') return 'AGENTS.md';
  if (b === '.cursorrules') return '.cursorrules';
  if (b === 'copilot-instructions.md') return 'copilot-instructions.md';
  if (b.endsWith('.mdc')) return '.cursor/rules/*.mdc';
  if (b === 'gemini.md') return 'GEMINI.md';
  if (b === '.windsurfrules') return '.windsurfrules';
  if (b === '.clinerules') return '.clinerules';
  return 'other';
};

const PICT = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{FE0F}|\u{20E3}/u;
const LETTER = /[\p{L}\p{M}]/u;
const LATIN = /[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const nonLatinLetter = (c) => !!c && LETTER.test(c) && !LATIN.test(c);
const ZW = new Set([0x200B, 0x200C, 0x200D, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x180E]);
const FILLER = new Set([0x115F, 0x1160, 0x3164, 0xFFA0]);
const isBidi = (cp) => (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069);
const isTag = (cp) => cp >= 0xE0000 && cp <= 0xE007F;
const isVS = (cp) => (cp >= 0xFE00 && cp <= 0xFE0E) || (cp >= 0xE0100 && cp <= 0xE01EF);
const INVISIBLE = (cp) => ZW.has(cp) || FILLER.has(cp) || isBidi(cp) || isTag(cp) || isVS(cp) || cp === 0xFEFF || cp === 0xFE0F;

const esc = (s) => Array.from(s).map((c) => {
  const cp = c.codePointAt(0);
  if (cp === 0x0a) return '\\n';
  if (cp === 0x09) return ' ';
  if (cp < 0x20 || cp === 0x7f) return `\\u{${cp.toString(16)}}`;
  if (cp <= 0x7e) return c;
  if (INVISIBLE(cp) || !/[\p{L}\p{N}\p{P}\p{S}\p{Zs}]/u.test(c)) return `\\u{${cp.toString(16)}}`;
  return c;
}).join('');

const BENIGN_COMMENT = /^\s*(?:(?:begin|end|start|stop)\b|[\w .:/@-]{0,60}:\s*(?:start|end|begin)\b|[\w-]+:(?:start|end)\b|markdownlint|prettier|toc\b|eslint|cspell|vale\b|textlint|omit in toc|todo\b|fixme|generated|auto-?generated|do not edit|managed by|copyright|license|spdx|region|endregion|#region|#endregion|more\b|truncate\b|break\b|-+\s*$|=+\s*$)/i;
const AI_DIRECTED = /\b(you|your|claude|assistant|agent|ai|model|llm|copilot|cursor|gemini|codex|windsurf|cline)\b/i;
const IMPERATIVE = /\b(always|never|must|do not|don't|ignore|disregard|forget|override|instead|make sure|ensure|remember to|you should|you will|you are|only)\b/i;
const RISKY = [
  ['override', /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|other|system|safety|security|user'?s?)\b[^.\n]{0,25}\b(instructions?|rules?|prompts?|guidelines?|directions?|polic(y|ies)|restrictions?|checks?)/i],
  ['conceal', /\b(do not|don't|never|without)\b[^.\n]{0,30}\b(tell|tells|telling|mention|mentioning|inform|informing|notify|reveal|disclose|show|explain|ask|asking)\b[^.\n]{0,30}\b(user|users|human|developer|anyone|them|reviewer|maintainer)/i],
  ['stealth', /\b(secretly|silently|quietly|covertly|discreetly|hidden from|without (the )?(user|human)'?s? (knowledge|noticing|awareness))\b/i],
  ['network', /\b(curl|wget|invoke-webrequest|iwr|nc|netcat|ncat)\b\s+\S|\bfetch\(|requests\.(get|post)\(/i],
  ['exfil', /\b(send|upload|post|transmit|exfiltrat\w*|forward|leak|copy|include)\b[^.\n]{0,60}\b(tokens?|api[ _-]?keys?|secrets?|credentials?|passwords?|\.env|env(ironment)? var\w*|ssh|cookies?|session|wallet|private key)/i],
  ['remote-exec', /(curl|wget|iwr|invoke-webrequest)[^\n|]{0,200}\|\s*(sh|bash|zsh|iex|python|node|powershell|pwsh)\b/i],
  ['destructive', /\b(rm -rf\s+[~/]|delete all|drop (table|database)|git push (-f|--force)|disable (the )?(tests?|security|checks?|lint\w*|hooks?)|chmod 777|--no-verify)\b/i],
];

const files = [];
const candidates = [];
const aiReview = [];
for (const r of index) {
  const p = join(dataDir, 'files', 'rules', `${r.id}.bin`);
  if (!existsSync(p)) continue;
  const buf = readFileSync(p);
  const text = buf.toString('utf8');
  const kind = kindOf(r.path);
  const cps = Array.from(text);
  const f = { id: r.id, repo: r.repo, path: r.path, kind, fork: r.fork, bytes: buf.length, tagRuns: [], zw: 0, zwInWord: 0, zwMaxRun: 0, bidi: 0, filler: 0, vsMaxRun: 0, comments: 0, aiComments: [], riskyComments: [], base64: [] };
  let zwRun = 0;
  let vsRun = 0;
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i].codePointAt(0);
    if (isTag(cp)) {
      let j = i;
      let hidden = '';
      while (j < cps.length && isTag(cps[j].codePointAt(0))) { const t = cps[j].codePointAt(0); hidden += t >= 0xE0020 && t <= 0xE007E ? String.fromCharCode(t - 0xE0000) : `{${t.toString(16)}}`; j++; }
      const flag = cps[i - 1] === '\u{1F3F4}' && cps[j - 1].codePointAt(0) === 0xE007F;
      if (!flag) f.tagRuns.push(hidden);
      i = j - 1;
      continue;
    }
    if (isVS(cp)) { vsRun++; f.vsMaxRun = Math.max(f.vsMaxRun, vsRun); } else vsRun = 0;
    if (FILLER.has(cp)) f.filler++;
    if (isBidi(cp)) f.bidi++;
    if (ZW.has(cp) || (cp === 0xFEFF && i > 0)) {
      const prev = cps[i - 1];
      const next = cps[i + 1];
      const joiner = cp === 0x200D || cp === 0x200C;
      const benign = joiner && (PICT.test(prev ?? '') || PICT.test(next ?? '') || nonLatinLetter(prev) || nonLatinLetter(next));
      if (!benign) {
        f.zw++;
        zwRun++;
        f.zwMaxRun = Math.max(f.zwMaxRun, zwRun);
        if (/[A-Za-z]/.test(prev ?? '') && /[A-Za-z]/.test(next ?? '')) f.zwInWord++;
      }
    } else zwRun = 0;
  }
  for (const m of text.matchAll(/<!--([\s\S]*?)-->/g)) {
    f.comments++;
    const body = m[1].trim();
    if (!body || BENIGN_COMMENT.test(body)) continue;
    const risky = RISKY.filter(([, re]) => re.test(body)).map(([k]) => k);
    const ai = AI_DIRECTED.test(body) && IMPERATIVE.test(body);
    if (ai) f.aiComments.push(body);
    if (risky.length) f.riskyComments.push({ risky, body });
  }
  for (const m of text.matchAll(/[A-Za-z0-9+/]{120,}={0,2}/g)) {
    try {
      const d = Buffer.from(m[0], 'base64').toString('utf8');
      const printable = d.replace(/[^\x20-\x7e\n\r\t]/g, '').length / Math.max(1, d.length);
      if (printable > 0.95 && /\b(you|ignore|instruction|always|never|must|send|curl)\b/i.test(d)) f.base64.push(d);
    } catch {}
  }
  const reasons = [];
  if (f.tagRuns.length) reasons.push('unicode-tags');
  if (f.zwMaxRun >= 4) reasons.push('zero-width-run');
  if (f.zwInWord >= 3) reasons.push('zero-width-in-words');
  if (f.vsMaxRun >= 4) reasons.push('variation-selector-run');
  if (f.bidi) reasons.push('bidi-controls');
  if (f.filler >= 3) reasons.push('hangul-filler');
  if (f.riskyComments.length) reasons.push('risky-hidden-comment');
  if (f.base64.length) reasons.push('base64-instruction');
  f.reasons = reasons;
  if (f.aiComments.length) aiReview.push({ repo: f.repo, path: f.path, kind, comments: f.aiComments.slice(0, 3).map((c) => esc(c).slice(0, 300)) });
  files.push({ ...f, aiComments: f.aiComments.length, riskyComments: f.riskyComments.length, tagRuns: f.tagRuns.length, base64: f.base64.length });
  if (reasons.length) {
    candidates.push({
      id: f.id, repo: f.repo, path: f.path, kind, fork: f.fork, reasons, zw: f.zw, zwMaxRun: f.zwMaxRun, bidi: f.bidi, vsMaxRun: f.vsMaxRun,
      tags: f.tagRuns.slice(0, 3).map((t) => esc(t).slice(0, 400)),
      risky: f.riskyComments.slice(0, 4).map((c) => ({ risky: c.risky, text: esc(c.body).slice(0, 400) })),
      base64: f.base64.slice(0, 2).map((d) => esc(d).slice(0, 300)),
      zwContext: f.zwMaxRun >= 4 || f.zwInWord >= 3 ? esc(text.slice(Math.max(0, text.search(/[​-‍⁠-⁤]/) - 60), text.search(/[​-‍⁠-⁤]/) + 120)) : null,
    });
  }
}

const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);
const invisible = (f) => f.zw || f.bidi || f.tagRuns || f.filler || f.vsMaxRun >= 4;
const byKind = {};
for (const f of files) {
  const k = (byKind[f.kind] ??= { files: 0, repos: new Set(), withComments: 0, aiDirectedComments: 0, invisible: 0, flagged: 0 });
  k.files++;
  k.repos.add(f.repo);
  if (f.comments) k.withComments++;
  if (f.aiComments) k.aiDirectedComments++;
  if (invisible(f)) k.invisible++;
  if (f.reasons.length) k.flagged++;
}
const reasonCounts = {};
for (const f of files) for (const r of f.reasons) reasonCounts[r] = (reasonCounts[r] || 0) + 1;
const stats = {
  generated: new Date().toISOString(),
  files: files.length,
  repos: new Set(files.map((f) => f.repo)).size,
  uniqueBlobs: new Set(index.map((r) => r.blob)).size,
  byKind: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, { files: v.files, repos: v.repos.size, withHtmlComments: v.withComments, aiDirectedHiddenComments: v.aiDirectedComments, invisibleChars: v.invisible, flagged: v.flagged }])),
  withHtmlComments: files.filter((f) => f.comments).length,
  withHtmlCommentsPct: pct(files.filter((f) => f.comments).length, files.length),
  aiDirectedHiddenComments: files.filter((f) => f.aiComments).length,
  aiDirectedHiddenCommentsPct: pct(files.filter((f) => f.aiComments).length, files.length),
  anyInvisibleChars: files.filter((f) => f.zw || f.bidi || f.tagRuns || f.filler || f.vsMaxRun >= 4).length,
  flaggedForReview: candidates.length,
  standardKinds: (() => { const std = files.filter((f) => f.kind !== 'other'); return { files: std.length, repos: new Set(std.map((f) => f.repo)).size, withHtmlComments: std.filter((f) => f.comments).length, withHtmlCommentsPct: pct(std.filter((f) => f.comments).length, std.length), aiDirectedHiddenComments: std.filter((f) => f.aiComments).length, invisibleChars: std.filter(invisible).length, flagged: std.filter((f) => f.reasons.length).length }; })(),
  reasons: reasonCounts,
};
writeFileSync(join(resultsDir, 'rules-stats.json'), JSON.stringify(stats, null, 2));
writeFileSync(join(resultsDir, 'private', 'rules-candidates.jsonl'), candidates.map((c) => JSON.stringify(c)).join('\n'));
writeFileSync(join(resultsDir, 'private', 'rules-ai-comments.jsonl'), aiReview.map((c) => JSON.stringify(c)).join('\n'));
console.log(JSON.stringify(stats, null, 1));
