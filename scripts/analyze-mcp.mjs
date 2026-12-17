import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dataDir, resultsDir] = process.argv.slice(2);
mkdirSync(join(resultsDir, 'private'), { recursive: true });

const index = readFileSync(join(dataDir, 'files-index.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.study === 'mcp' && r.status === 200);

const stripJsonc = (s) => {
  let out = '';
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = s[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; } else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && n === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++; i++; continue; }
    out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
};

const unq = (v) => { const m = /^\s*"((?:[^"\\]|\\.)*)"|^\s*'([^']*)'/.exec(v); return m ? (m[1] ?? m[2]).replace(/\\(.)/g, '$1') : v.trim(); };
const tomlArr = (v) => [...v.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => (m[1] ?? m[2]).replace(/\\(.)/g, '$1'));

const parseToml = (s) => {
  const servers = new Map();
  let cur = null;
  let target = null;
  let pendingKey = null;
  let pendingVal = '';
  const lines = s.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(/\s+#.*$/, '');
    if (pendingKey) {
      pendingVal += ' ' + line;
      if (line.includes(']')) { if (cur) cur[pendingKey] = tomlArr(pendingVal); pendingKey = null; }
      continue;
    }
    const h = /^\s*\[\s*([^\]]+?)\s*\]\s*$/.exec(line);
    if (h) {
      const parts = h[1].split('.').map((p) => p.replace(/^["']|["']$/g, ''));
      if (parts[0] === 'mcp_servers' && parts.length >= 2) {
        if (!servers.has(parts[1])) servers.set(parts[1], { name: parts[1], args: [], env: {} });
        cur = servers.get(parts[1]);
        target = parts[2] === 'env' ? 'env' : parts.length === 2 ? 'root' : 'other';
      } else { cur = null; target = null; }
      continue;
    }
    if (!cur) continue;
    const kv = /^\s*([A-Za-z_][\w-]*)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const [, k, v] = kv;
    if (target === 'env') { cur.env[k] = unq(v); continue; }
    if (target !== 'root') continue;
    if (k === 'args') { if (v.includes(']')) cur.args = tomlArr(v); else { pendingKey = 'args'; pendingVal = v; } }
    else if (k === 'env') { for (const m of v.matchAll(/([A-Za-z_][\w]*)\s*=\s*"([^"]*)"/g)) cur.env[m[1]] = m[2]; }
    else cur[k] = unq(v);
  }
  return [...servers.values()];
};

const collect = (obj, depth = 0, out = []) => {
  if (!obj || typeof obj !== 'object' || depth > 4) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (['mcpServers', 'servers', 'mcp_servers', 'context_servers'].includes(k) && v && typeof v === 'object') {
      const entries = Array.isArray(v) ? v.map((s, i) => [s?.name ?? String(i), s]) : Object.entries(v);
      for (const [name, s] of entries) {
        if (s && typeof s === 'object' && !Array.isArray(s) && (s.command || s.url || s.serverUrl || s.httpUrl)) out.push({ name, ...s });
      }
    } else if (v && typeof v === 'object') collect(v, depth + 1, out);
  }
  return out;
};

const baseOf = (c) => c.replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.(cmd|exe|bat|ps1)$/, '');

const normalize = (s) => {
  let command = typeof s.command === 'string' ? s.command : typeof s.command?.path === 'string' ? s.command.path : '';
  let args = Array.isArray(s.args) ? s.args.map(String) : Array.isArray(s.command?.args) ? s.command.args.map(String) : [];
  if (command && /\s/.test(command.trim()) && !args.length) {
    const parts = command.trim().split(/\s+/);
    command = parts[0];
    args = parts.slice(1);
  }
  let base = baseOf(command);
  if (base === 'cmd' && /^\/c$/i.test(args[0] ?? '')) { command = args[1] ?? ''; args = args.slice(2); base = baseOf(command); }
  if ((base === 'sh' || base === 'bash') && args[0] === '-c' && typeof args[1] === 'string') { const parts = args[1].trim().split(/\s+/); command = parts[0]; args = parts.slice(1); base = baseOf(command); }
  const url = s.url ?? s.serverUrl ?? s.httpUrl ?? null;
  const env = s.env && typeof s.env === 'object' ? s.env : {};
  const headers = s.headers && typeof s.headers === 'object' ? s.headers : {};
  return { name: s.name, command, base, args, url: typeof url === 'string' ? url : null, env, headers };
};

const NPX_VALUE = new Set(['-p', '--package', '--registry', '-c', '--call', '--cache', '--prefix', '--userconfig', '-w', '--workspace', '--node-options']);
const firstSpec = (args, valueFlags, pkgFlags) => {
  let pkg = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (pkgFlags.includes(a)) { pkg = pkg ?? args[i + 1]; i++; continue; }
    const eq = pkgFlags.find((f) => f.startsWith('--') && a.startsWith(f + '='));
    if (eq) { pkg = pkg ?? a.slice(eq.length + 1); continue; }
    if (a === '--') continue;
    if (a.startsWith('-')) { if (valueFlags.has(a)) i++; continue; }
    return pkg ?? a;
  }
  return pkg;
};
const UVX_VALUE = new Set(['--with', '--python', '-p', '--index-url', '--extra-index-url', '--index', '--default-index', '--with-requirements', '--with-editable', '-w', '--directory', '--project', '--refresh-package', '--reinstall-package', '--upgrade-package', '-P', '--env-file', '--python-preference', '--cache-dir', '--config-file', '--index-strategy', '--keyring-provider', '--prerelease', '--resolution', '--exclude-newer', '--link-mode', '--compile-bytecode']);
const DOCKER_VALUE = new Set(['-e', '--env', '--env-file', '-v', '--volume', '-p', '--publish', '--name', '--network', '--net', '--mount', '-w', '--workdir', '-u', '--user', '--entrypoint', '--platform', '--pull', '--cap-add', '--cap-drop', '--security-opt', '-m', '--memory', '--cpus', '-a', '--attach', '--add-host', '-l', '--label', '-h', '--hostname', '--dns', '--device', '--gpus', '--ipc', '--pid', '--restart', '--runtime', '--shm-size', '--tmpfs', '--ulimit', '--log-driver', '--log-opt', '--cidfile', '--group-add', '--expose', '--link', '--volumes-from', '--stop-signal', '--stop-timeout', '--memory-swap', '--cpu-shares', '-c', '--uts', '--userns', '--cgroupns', '--label-file', '--annotation']);

const parseNpmSpec = (spec) => {
  if (!spec) return { kind: 'unknown' };
  if (/^(\.|\/|[A-Za-z]:[\\/]|~|\$)/.test(spec) || /\.(c|m)?js$|\.ts$/.test(spec)) return { kind: 'local' };
  if (/^(git\+|github:|gitlab:|bitbucket:|git:|https?:|file:)/.test(spec) || (!spec.startsWith('@') && /^[\w.-]+\/[\w.-]+(#.*)?$/.test(spec))) return { kind: 'git' };
  const s = spec.replace(/^npm:/, '');
  const at = s.startsWith('@') ? s.indexOf('@', 1) : s.indexOf('@');
  const name = at > 0 ? s.slice(0, at) : s;
  const ver = at > 0 ? s.slice(at + 1) : null;
  if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i.test(name)) return { kind: 'unknown' };
  const pin = !ver ? 'none' : /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(ver) ? 'exact' : /^[A-Za-z][\w-]*$/.test(ver) ? 'tag' : 'range';
  return { kind: 'npm', name, ver: pin === 'exact' ? ver.replace(/^v/, '') : ver, pin };
};

const parsePipSpec = (spec) => {
  if (!spec) return { kind: 'unknown' };
  if (/^(git\+|https?:)/.test(spec)) return { kind: 'git' };
  if (/^(\.|\/|[A-Za-z]:[\\/]|~|\$)/.test(spec) || /\.py$/.test(spec)) return { kind: 'local' };
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(?:(===?)\s*([^\s,;]+)|@\s*(\d[^\s,;]*)|@\s*([A-Za-z]\w*)|(>=|<=|~=|!=|>|<)\s*\S+)?\s*$/.exec(spec);
  if (!m) return { kind: 'unknown' };
  const name = m[1].toLowerCase().replace(/[._]+/g, '-');
  const ver = m[4] ?? m[5] ?? null;
  const pin = ver ? 'exact' : m[6] ? 'tag' : m[7] ? 'range' : 'none';
  return { kind: 'pypi', name, ver, pin };
};

const parseImage = (img) => {
  if (!img) return { kind: 'unknown' };
  const digest = img.includes('@sha256:');
  const noDigest = img.split('@')[0];
  const slash = noDigest.lastIndexOf('/');
  const colon = noDigest.indexOf(':', slash + 1);
  const tag = colon > 0 ? noDigest.slice(colon + 1) : null;
  return { kind: 'docker', name: colon > 0 ? noDigest.slice(0, colon) : noDigest, ver: tag, pin: digest ? 'digest' : !tag || tag === 'latest' ? 'none' : 'tag' };
};

const launch = (n) => {
  if (n.url && !n.command) return { via: 'remote' };
  const b = n.base;
  const a = n.args;
  if (['npx', 'bunx', 'pnpx'].includes(b)) return { via: b, ...parseNpmSpec(firstSpec(a, NPX_VALUE, ['-p', '--package'])) };
  if ((b === 'pnpm' || b === 'yarn' || b === 'bun') && ['dlx', 'x'].includes(a[0])) return { via: `${b} ${a[0]}`, ...parseNpmSpec(firstSpec(a.slice(1), NPX_VALUE, ['-p', '--package'])) };
  if (b === 'npm' && ['exec', 'x'].includes(a[0])) return { via: 'npm exec', ...parseNpmSpec(firstSpec(a.slice(1), NPX_VALUE, ['-p', '--package'])) };
  if (b === 'uvx') return { via: 'uvx', ...parsePipSpec(firstSpec(a, UVX_VALUE, ['--from'])) };
  if (b === 'uv' && a[0] === 'tool' && a[1] === 'run') return { via: 'uvx', ...parsePipSpec(firstSpec(a.slice(2), UVX_VALUE, ['--from'])) };
  if (b === 'pipx' && a[0] === 'run') return { via: 'pipx', ...parsePipSpec(firstSpec(a.slice(1), new Set(['--python', '--pip-args', '--index-url']), ['--spec'])) };
  if (b === 'docker' || b === 'podman') return { via: 'docker', ...parseImage(a[0] === 'run' ? firstSpec(a.slice(1), DOCKER_VALUE, []) : null) };
  if (!n.command) return { via: 'none' };
  return { via: 'local' };
};

const SECRET = [
  ['anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai', /\bsk-(?!ant-)(proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/],
  ['github', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/],
  ['aws', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['google', /\bAIza[0-9A-Za-z_-]{35}/],
  ['stripe', /\b(sk|rk)_live_[0-9A-Za-z]{20,}/],
  ['notion', /\b(secret_[A-Za-z0-9]{43}|ntn_[A-Za-z0-9]{40,})/],
  ['supabase', /\bsbp_[a-f0-9]{40}/],
  ['figma', /\bfigd_[A-Za-z0-9_-]{30,}/],
  ['linear', /\blin_api_[A-Za-z0-9]{30,}/],
  ['gitlab', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['huggingface', /\bhf_[A-Za-z0-9]{30,}/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
];
const PLACEHOLDER = /(\$\{|\{\{|<|>|your|xxx|XXXX|example|placeholder|replace|insert|here|dummy|fake|sample|redacted|\*\*\*|\.\.\.|changeme|todo|test|1234567890|abcdef|0000000)/i;
const entropy = (s) => { const f = {}; for (const c of s) f[c] = (f[c] || 0) + 1; return Object.values(f).reduce((h, n) => h - (n / s.length) * Math.log2(n / s.length), 0); };
const SECRET_KEY = /(key|token|secret|password|passwd|pwd|credential|auth|bearer|cookie|session)/i;

const secretsIn = (n) => {
  const found = [];
  const values = [];
  for (const [k, v] of Object.entries(n.env)) if (typeof v === 'string') values.push([k, v]);
  for (const [k, v] of Object.entries(n.headers)) if (typeof v === 'string') values.push([k, v.replace(/^\s*(bearer|token|basic)\s+/i, '')]);
  for (const a of n.args) values.push(['arg', a]);
  if (n.url) { try { const u = new URL(n.url); for (const [k, v] of u.searchParams) values.push([k, v]); } catch {} }
  for (const [k, v] of values) {
    if (PLACEHOLDER.test(v)) continue;
    const hit = SECRET.find(([, re]) => re.test(v));
    if (hit) {
      const tok = v.match(hit[1])[0];
      if (hit[0] === 'jwt') {
        let claims = {};
        try { claims = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8')); } catch {}
        if (claims.role === 'anon' || claims.role === 'authenticated') continue;
      }
      if (entropy(tok) >= 3.2) { found.push({ type: hit[0], key: k, prefix: tok.slice(0, 6), len: tok.length, ent: Math.round(entropy(tok) * 100) / 100 }); continue; }
    }
    if (k !== 'arg' && SECRET_KEY.test(k) && v.length >= 20 && !/[\s/\\:%$]/.test(v) && entropy(v) >= 3.7 && /\d/.test(v) && /[A-Za-z]/.test(v)) found.push({ type: 'generic', key: k, prefix: v.slice(0, 3), len: v.length, ent: Math.round(entropy(v) * 100) / 100 });
  }
  return found;
};

const configKind = (path) => {
  const p = path.toLowerCase();
  if (p.endsWith('.mcp.json') && !p.includes('/')) return '.mcp.json (Claude Code)';
  if (p.endsWith('.mcp.json')) return '.mcp.json (nested)';
  if (p.includes('.cursor/')) return 'Cursor';
  if (p.includes('.vscode/')) return 'VS Code';
  if (p.endsWith('claude_desktop_config.json')) return 'Claude Desktop';
  if (p.includes('.gemini/')) return 'Gemini CLI';
  if (p.includes('.codex/')) return 'Codex';
  return 'other JSON';
};

const files = [];
const servers = [];
let parseFail = 0;
for (const r of index) {
  const p = join(dataDir, 'files', 'mcp', `${r.id}.bin`);
  if (!existsSync(p)) continue;
  const text = readFileSync(p, 'utf8').replace(/^﻿/, '');
  let found = [];
  if (r.path.toLowerCase().endsWith('.toml')) found = parseToml(text);
  else {
    try { found = collect(JSON.parse(stripJsonc(text))); } catch { parseFail++; continue; }
  }
  if (!found.length) continue;
  const kind = configKind(r.path);
  files.push({ ...r, kind, servers: found.length });
  for (const s of found) {
    const n = normalize(s);
    const l = launch(n);
    const secretDetails = secretsIn(n);
    servers.push({ file: r.id, repo: r.repo, path: r.path, kind, fork: r.fork, name: n.name, via: l.via, pkgKind: l.kind ?? null, pkg: l.name ?? null, ver: l.ver ?? null, pin: l.pin ?? null, secrets: secretDetails.map((d) => d.type), secretDetails, plainHttp: !!(n.url && /^http:\/\//i.test(n.url) && !/^http:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|host\.docker\.internal|[\w-]+:\d+\/?$)/i.test(n.url)) });
  }
}

const cachePath = join(resultsDir, 'osv-cache.json');
const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
cache.q ??= {};
cache.v ??= {};
cache.reg ??= {};
const eco = { npm: 'npm', pypi: 'PyPI' };
const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); })); };
const isRunner = (s) => (s.pkgKind === 'npm' || s.pkgKind === 'pypi') && s.pkg;
const regKey = (s) => `${s.pkgKind}|${s.pkg}`;

await pool([...new Set(servers.filter(isRunner).map(regKey))].filter((k) => !cache.reg[k]), 8, async (k) => {
  const kind = k.slice(0, k.indexOf('|'));
  const name = k.slice(k.indexOf('|') + 1);
  try {
    if (kind === 'npm') {
      const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}/latest`);
      if (res.status === 200) { const j = await res.json(); cache.reg[k] = { status: 200, latest: j.version, deprecated: j.deprecated ? String(j.deprecated).slice(0, 200) : null }; }
      else cache.reg[k] = { status: res.status };
    } else {
      const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
      if (res.status === 200) { const j = await res.json(); cache.reg[k] = { status: 200, latest: j.info?.version ?? null, deprecated: null }; }
      else cache.reg[k] = { status: res.status };
    }
  } catch { cache.reg[k] = { status: -1 }; }
});

const queries = new Map();
for (const s of servers.filter(isRunner)) {
  const reg = cache.reg[regKey(s)];
  if (s.pin === 'exact') queries.set(`${s.pkgKind}|${s.pkg}|${s.ver}`, { name: s.pkg, kind: s.pkgKind, version: s.ver });
  queries.set(`${s.pkgKind}|${s.pkg}|`, { name: s.pkg, kind: s.pkgKind });
  if (reg?.latest) queries.set(`${s.pkgKind}|${s.pkg}|${reg.latest}`, { name: s.pkg, kind: s.pkgKind, version: reg.latest });
}
const todo = [...queries.entries()].filter(([k]) => !cache.q[k]);
for (let i = 0; i < todo.length; i += 400) {
  const chunk = todo.slice(i, i + 400);
  const res = await fetch('https://api.osv.dev/v1/querybatch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries: chunk.map(([, q]) => ({ package: { name: q.name, ecosystem: eco[q.kind] }, ...(q.version ? { version: q.version } : {}) })) }) });
  const j = await res.json();
  chunk.forEach(([k], idx) => { cache.q[k] = (j.results?.[idx]?.vulns ?? []).map((v) => v.id); });
}
await pool([...new Set(Object.values(cache.q).flat())].filter((id) => !cache.v[id] || (id.startsWith('MAL-') && cache.v[id].squat === undefined)), 8, async (id) => {
  const v = await (await fetch(`https://api.osv.dev/v1/vulns/${id}`)).json();
  const affected = v.affected ?? [];
  const squat = affected.some((a) => (a.ranges ?? []).some((r) => r.events.some((e) => e.introduced === '0') && !r.events.some((e) => e.fixed || e.last_affected)));
  cache.v[id] = { id, summary: (v.summary ?? v.details ?? '').slice(0, 160), aliases: v.aliases ?? [], severity: v.database_specific?.severity ?? null, malicious: id.startsWith('MAL-'), squat, versions: affected.flatMap((a) => a.versions ?? []).slice(0, 40) };
});
writeFileSync(cachePath, JSON.stringify(cache));

const ids = (k) => (cache.q[k] ?? []).map((id) => cache.v[id]).filter(Boolean);
for (const s of servers) {
  Object.assign(s, { vulns: [], malPinned: [], malPackage: [], malHistory: [], vulnsLatest: [], deprecated: null, missing: false, securityHolder: false });
  if (!isRunner(s)) continue;
  const reg = cache.reg[regKey(s)] ?? {};
  s.missing = reg.status === 404;
  s.deprecated = reg.deprecated ?? null;
  s.securityHolder = /-security$/.test(reg.latest ?? '');
  const all = ids(`${s.pkgKind}|${s.pkg}|`);
  if (s.pin === 'exact') {
    const at = ids(`${s.pkgKind}|${s.pkg}|${s.ver}`);
    s.vulns = at.filter((v) => !v.malicious).map((v) => v.id);
    s.malPinned = at.filter((v) => v.malicious).map((v) => v.id);
  } else {
    s.malPackage = s.securityHolder ? all.filter((v) => v.malicious).map((v) => v.id) : [];
    s.malHistory = s.securityHolder ? [] : all.filter((v) => v.malicious).map((v) => v.id);
    if (reg.latest) s.vulnsLatest = ids(`${s.pkgKind}|${s.pkg}|${reg.latest}`).filter((v) => !v.malicious).map((v) => v.id);
  }
}

const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);
const count = (arr, f) => arr.reduce((m, x) => { const k = f(x); if (k != null) m[k] = (m[k] || 0) + 1; return m; }, {});
const top = (obj, n = 15) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);
const repos = (arr) => new Set(arr.map((x) => x.repo)).size;

const runners = servers.filter(isRunner);
const exactPins = runners.filter((s) => s.pin === 'exact');
const vulnerable = servers.filter((s) => s.vulns.length);
const vulnLatest = servers.filter((s) => s.vulnsLatest.length);
const malPinned = servers.filter((s) => s.malPinned.length);
const malPackage = servers.filter((s) => s.malPackage.length || s.securityHolder);
const malHistory = servers.filter((s) => s.malHistory.length);
const deprecated = servers.filter((s) => s.deprecated);
const missing = servers.filter((s) => s.missing);
const withSecrets = servers.filter((s) => s.secrets.length);
const providerSecrets = servers.filter((s) => s.secrets.some((t) => t !== 'generic'));
const mcpRemote = servers.filter((s) => s.pkg === 'mcp-remote');
const advisories = (arr, field) => {
  const m = {};
  for (const s of arr) {
    const seen = new Set();
    for (const id of [...s[field]].sort((a, b) => (a.startsWith('GHSA') ? 0 : 1) - (b.startsWith('GHSA') ? 0 : 1))) {
      const v = cache.v[id];
      const cve = v.aliases.find((a) => a.startsWith('CVE-')) ?? id;
      if (seen.has(cve)) continue;
      seen.add(cve);
      const key = `${s.pkg} | ${cve} | ${v.severity ?? '-'} | ${v.summary}`;
      m[key] = (m[key] || 0) + 1;
    }
  }
  return top(m, 60);
};
const malware = [...malPinned, ...malPackage, ...malHistory];

const byEcosystem = (kind) => {
  const of = (arr) => arr.filter((s) => s.pkgKind === kind);
  const r = of(runners);
  const exact = r.filter((s) => s.pin === 'exact');
  const [vul, vulLatest, mal, hist, miss, dep, sec] = [vulnerable, vulnLatest, [...malPinned, ...malPackage], malHistory, missing, deprecated, withSecrets].map(of);
  // A PyPI project removed for malware answers 404, so it is counted under missingFromRegistry, never by name.
  const live = hist.filter((s) => !s.missing);
  return {
    servers: r.length,
    repos: repos(r),
    byLaunch: count(r, (s) => s.via),
    pin: count(r, (s) => s.pin),
    unpinnedPct: pct(r.filter((s) => s.pin !== 'exact').length, r.length),
    topPackages: top(count(r.filter((s) => !s.missing), (s) => s.pkg), 15),
    knownVulnerablePins: { servers: vul.length, repos: repos(vul), exactPins: exact.length, ofExactPinsPct: pct(vul.length, exact.length) },
    vulnerableEvenAtLatest: { servers: vulLatest.length, repos: repos(vulLatest) },
    maliciousVersionOrPackage: { servers: mal.length, repos: repos(mal) },
    hadMaliciousRelease: { servers: live.length, repos: repos(live), byPackage: count(live, (s) => s.pkg) },
    missingFromRegistry: { servers: miss.length, repos: repos(miss), names: new Set(miss.map((s) => s.pkg)).size, withMalwareRecord: miss.filter((s) => s.malHistory.length || s.malPackage.length).length },
    deprecated: kind === 'npm' ? { servers: dep.length, repos: repos(dep) } : null,
    secrets: { servers: sec.length, repos: repos(sec) },
  };
};

const stats = {
  generated: new Date().toISOString(),
  files: { fetched: index.length, parseFailures: parseFail, withServers: files.length, repos: repos(files), byKind: count(files, (f) => f.kind), forks: files.filter((f) => f.fork).length },
  servers: { total: servers.length, byLaunch: count(servers, (s) => s.via) },
  packageRunners: {
    total: runners.length,
    npm: runners.filter((s) => s.pkgKind === 'npm').length,
    pypi: runners.filter((s) => s.pkgKind === 'pypi').length,
    pin: count(runners, (s) => s.pin),
    unpinnedPct: pct(runners.filter((s) => s.pin !== 'exact').length, runners.length),
    topPackages: top(count(runners, (s) => s.pkg), 20),
    tagValues: top(count(runners.filter((s) => s.pin === 'tag'), (s) => s.ver), 8),
  },
  byEcosystem: { npm: byEcosystem('npm'), pypi: byEcosystem('pypi') },
  hijackedReposByPackage: Object.fromEntries(Object.entries(malHistory.reduce((m, s) => { (m[s.pkg] ??= new Set()).add(s.repo); return m; }, {})).map(([k, v]) => [k, v.size])),
  inventedVendorScopeFamily: (() => { const scope = process.env.FAMILY_SCOPE; if (!scope) return null; const fam = missing.filter((s) => s.pkg.startsWith(`${scope}/`)); const byRepo = fam.reduce((m, s) => { (m[s.repo] ??= new Set()).add(s.pkg); return m; }, {}); const sets = Object.values(byRepo).filter((v) => v.size > 1).reduce((m, v) => { const k = [...v].sort().join(' '); m[k] = (m[k] || 0) + 1; return m; }, {}); const [set, setRepos] = Object.entries(sets).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0] ?? ['', 0]; return { servers: fam.length, names: new Set(fam.map((s) => s.pkg)).size, repos: Object.keys(byRepo).length, owners: new Set(Object.keys(byRepo).map((r) => r.split('/')[0])).size, largestIdenticalSet: { names: set ? set.split(' ').length : 0, repos: setRepos } }; })(),
  docker: { total: servers.filter((s) => s.pkgKind === 'docker').length, pin: count(servers.filter((s) => s.pkgKind === 'docker'), (s) => s.pin) },
  remote: { total: servers.filter((s) => s.via === 'remote').length, plainHttpNonLocal: servers.filter((s) => s.plainHttp).length },
  knownVulnerablePins: { servers: vulnerable.length, repos: repos(vulnerable), exactPins: exactPins.length, ofExactPinsPct: pct(vulnerable.length, exactPins.length), byAdvisory: advisories(vulnerable, 'vulns') },
  vulnerableEvenAtLatest: { servers: vulnLatest.length, repos: repos(vulnLatest), byAdvisory: advisories(vulnLatest, 'vulnsLatest') },
  maliciousPinnedVersion: { servers: malPinned.length, repos: repos(malPinned), byPackage: count(malPinned, (s) => `${s.pkg}@${s.ver}`) },
  maliciousPackage: { servers: malPackage.length, repos: repos(malPackage), byPackage: count(malPackage, (s) => `${s.via} ${s.pkg}${s.securityHolder ? ' (npm security placeholder now)' : ''}`) },
  hadMaliciousRelease: { servers: malHistory.length, repos: repos(malHistory), byPackage: count(malHistory, (s) => `${s.pkg} [${s.malHistory.map((id) => cache.v[id].versions.join(',')).join('; ')}]`) },
  deprecated: { servers: deprecated.length, repos: repos(deprecated), pctOfRunners: pct(deprecated.length, runners.length), byPackage: top(count(deprecated, (s) => s.pkg), 25) },
  missingFromRegistry: { servers: missing.length, repos: repos(missing), unscoped: missing.filter((s) => !s.pkg.startsWith('@')).length, byPackage: top(count(missing, (s) => `${s.pkgKind}:${s.pkg}`), 40) },
  mcpRemote: { references: mcpRemote.length, repos: repos(mcpRemote), pin: count(mcpRemote, (s) => s.pin), vulnerablePins: mcpRemote.filter((s) => s.vulns.length).length, vulnerableRepos: repos(mcpRemote.filter((s) => s.vulns.length)), pinnedVersions: top(count(mcpRemote.filter((s) => s.pin === 'exact'), (s) => s.ver), 25) },
  secrets: { servers: withSecrets.length, files: new Set(withSecrets.map((s) => s.file)).size, repos: repos(withSecrets), filesPct: pct(new Set(withSecrets.map((s) => s.file)).size, files.length), providerPatternFiles: new Set(providerSecrets.map((s) => s.file)).size, providerPatternRepos: repos(providerSecrets), byType: count(withSecrets.flatMap((s) => s.secrets), (t) => t) },
};
const { byPackage: unclaimed, ...missingCounts } = stats.missingFromRegistry;
writeFileSync(join(resultsDir, 'mcp-stats.json'), JSON.stringify({ ...stats, missingFromRegistry: missingCounts }, null, 2));
writeFileSync(join(resultsDir, 'private', 'mcp-stats-full.json'), JSON.stringify(stats, null, 2));
const priv = [...new Set([...vulnerable, ...vulnLatest, ...malware, ...deprecated, ...missing, ...withSecrets])].map((s) => ({ repo: s.repo, path: s.path, server: s.name, via: s.via, pkg: s.pkg, ver: s.ver, pin: s.pin, vulns: s.vulns, vulnsLatest: s.vulnsLatest, malPinned: s.malPinned, malPackage: s.malPackage, malHistory: s.malHistory, securityHolder: s.securityHolder, deprecated: !!s.deprecated, missing: s.missing, secretTypes: s.secrets }));
writeFileSync(join(resultsDir, 'private', 'mcp-findings.jsonl'), priv.map((x) => JSON.stringify(x)).join('\n'));
writeFileSync(join(resultsDir, 'private', 'secrets-redacted.jsonl'), withSecrets.flatMap((s) => s.secretDetails.map((d) => JSON.stringify({ repo: s.repo, path: s.path, server: s.name, ...d }))).join('\n'));
console.log(JSON.stringify(stats, null, 1));
