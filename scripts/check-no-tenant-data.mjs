#!/usr/bin/env node
/**
 * Fails when the repository contains data of a real deployment:
 *
 * - ids that look like the ids of a real tenant or workspace (ULIDs, GUIDs not on the allowlist);
 * - e-mail addresses outside the example domains;
 * - the licensor's name or contact address outside the licensing files (read from LICENSE);
 * - optionally, words of a private list kept outside the repository (TENANT_DENYLIST).
 *
 *   node scripts/check-no-tenant-data.mjs            checks the files git tracks (or all files outside git)
 *   node scripts/check-no-tenant-data.mjs --staged   checks the files staged for the next commit
 *   TENANT_DENYLIST=/path/outside/the/repo/list      adds a private list: plain words or `sha256:<hex>` per line,
 *                                                    or JSON (an array of words, or { "deny": [<sha256 hex>, ...] })
 *
 * Exit code 1 with a list of findings (file:line and the kind; a hit of the private list is
 * reported by its hash, never by the word).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const norm = s => s.toLowerCase().replace(/ß/g, 'ss');
const sha = s => createHash('sha256').update(s.toLowerCase()).digest('hex');

/** The private list (never in the repository): hashes of lower-cased words and two-word phrases. */
const deny = new Set();
const listPath = process.env.TENANT_DENYLIST;
if (listPath && existsSync(listPath)) {
  const raw = readFileSync(listPath, 'utf8');
  if (listPath.endsWith('.json')) {
    const j = JSON.parse(raw);
    for (const w of Array.isArray(j) ? j : []) deny.add(sha(String(w)));
    for (const h of Array.isArray(j?.deny) ? j.deny : []) deny.add(String(h).toLowerCase());
  } else {
    for (const l of raw.split(/\r?\n/)) { const w = l.trim(); if (!w || w.startsWith('#')) continue; deny.add(w.startsWith('sha256:') ? w.slice(7).toLowerCase() : sha(w)); }
  }
} else if (listPath) {
  console.error(`check-no-tenant-data: TENANT_DENYLIST names ${listPath}, which does not exist.`);
  process.exit(2);
}

/** The files where the licensor's name and contact address belong. */
const LICENSING_FILES = new Set(['LICENSE', 'README.md', 'CLA.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md']);
/** The licensor's full name, surname and contact address, as LICENSE states them. */
const licensor = (() => {
  if (!existsSync(join(ROOT, 'LICENSE'))) return [];
  const text = readFileSync(join(ROOT, 'LICENSE'), 'utf8').split('\n').slice(0, 12).join('\n');
  const name = /^Licensor:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? '';
  const mails = text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? [];
  const surname = name.split(/\s+/).pop() ?? '';
  return [...new Set([name, surname, ...mails].filter(t => t.length >= 4).map(norm))];
})();
const SKIP = [/^pnpm-lock\.yaml$/, /(^|\/)node_modules\//, /\.(png|jpe?g|gif|ico|icns|webp|woff2?|ttf|otf|sqlite)$/i];
/** GUIDs that are the same everywhere: Microsoft's well-known application and permission ids, and obvious placeholders. */
const GUID_ALLOW = new Set([
  '00000003-0000-0000-c000-000000000000', // Microsoft Graph
  '00000002-0000-0ff1-ce00-000000000000', // Office 365 Exchange Online
  '0bf30f3b-4a52-48df-9a82-234910c4a086', // Microsoft Graph change tracking
  '1fec8e78-bce4-4aaf-ab1b-5451cc387264', // Microsoft Teams desktop and mobile
  '5e3ce6c0-2b1f-4285-8d4b-75ee78787346', // Microsoft Teams web
  'a267235f-af13-44dc-8385-c1dc93023186', // Graph permission TeamsActivity.Send
  'e1fe6dd8-ba31-4d61-89e7-88639da4683d', // Graph permission User.Read
  'dc50a0fb-09a3-484d-be87-e023b12c6440', // Exchange permission (test fixture of another resource)
  'd3590ed6-52b3-4102-aeff-aad2292ab01c', // Microsoft Office client (refused in a test)
  '00020329-0000-0000-c000-000000000046', // MAPI PS_PUBLIC_STRINGS property set
]);
const placeholderGuid = g => new Set(g.replace(/-/g, '')).size <= 6 || /^0+-|^(\w)\1{7}-|-(\w)\2{3}-(\w)\3{3}-/.test(g);
const EMAIL_OK = /@((?:[a-z0-9-]+\.)*example\.(?:com|org|net|de|test)|(?:[a-z0-9-]+\.)*(?:test|invalid|localhost)|users\.noreply\.github\.com|anthropic\.com|(?:gmail|gmx|mail|web|hotmail|outlook|yahoo|icloud|t-online|firma|b|elsewhere)\.(?:com|de|net|co\.uk|test))$/i;

const ULID = /\b[0-7][0-9a-hjkmnp-tv-z]{25}\b/gi;
const GUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

function files() {
  const staged = process.argv.includes('--staged');
  try {
    const args = staged ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR'] : ['ls-files', '--cached', '--others', '--exclude-standard'];
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    const out = [];
    const walk = d => { for (const e of execFileSync('ls', ['-A', d], { encoding: 'utf8' }).split('\n').filter(Boolean)) { const p = join(d, e); if (e === 'node_modules' || e === '.git') continue; if (statSync(p).isDirectory()) walk(p); else out.push(relative(ROOT, p)); } };
    walk(ROOT);
    return out;
  }
}

const findings = [];
for (const rel of files()) {
  if (SKIP.some(r => r.test(rel))) continue;
  const p = join(ROOT, rel);
  if (!existsSync(p) || statSync(p).size > 2_000_000) continue;
  const text = readFileSync(p, 'utf8');
  if (text.includes('\u0000')) continue;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;
    for (const m of line.matchAll(ULID)) if (/[a-z]/i.test(m[0]) && /\d/.test(m[0].slice(2)) && new Set(m[0].toLowerCase()).size > 6) findings.push(`${at}  ULID-like id ${m[0].slice(0, 6)}…`);
    for (const m of line.matchAll(GUID)) { const g = m[0].toLowerCase(); if (!GUID_ALLOW.has(g) && !placeholderGuid(g)) findings.push(`${at}  GUID not on the allowlist ${g.slice(0, 8)}…`); }
    const licensing = LICENSING_FILES.has(rel);
    for (const m of line.matchAll(EMAIL)) if (!EMAIL_OK.test(m[0]) && !/\.(png|svg|js|ts)$/i.test(m[0]) && !(licensing && licensor.includes(norm(m[0])))) findings.push(`${at}  e-mail outside the example domains`);
    if (!licensing && licensor.some(t => norm(line).includes(t))) findings.push(`${at}  licensor name or contact outside the licensing files`);
    if (!deny.size || licensing) return; // The licensing files name the licensor on purpose.
    // Words, their parts (a.b, a-b, a@b) and the parts of camelCase names, and pairs of words.
    const words = line.split(/[^A-Za-z0-9ÄÖÜäöüß@._-]+/).filter(Boolean);
    const tokens = new Set();
    for (const w of words) {
      const lw = w.toLowerCase(); tokens.add(lw); tokens.add(lw.replace(/^[._-]+|[._-]+$/g, ''));
      for (const part of w.split(/[@._-]/)) if (part) { tokens.add(part.toLowerCase()); for (const c of part.split(/(?<=[a-zäöüß0-9])(?=[A-ZÄÖÜ])/)) tokens.add(c.toLowerCase()); }
    }
    const plain = line.toLowerCase().split(/[^a-z0-9äöüß]+/).filter(Boolean);
    for (let j = 0; j + 1 < plain.length; j++) tokens.add(`${plain[j]} ${plain[j + 1]}`);
    for (const t of tokens) {
      const h = sha(t);
      if (deny.has(h)) { findings.push(`${at}  word of the private list (hash ${h.slice(0, 10)})`); break; }
    }
  });
}

if (findings.length) {
  console.error(`check-no-tenant-data: ${findings.length} finding(s)\n${findings.join('\n')}`);
  process.exit(1);
}
console.log('check-no-tenant-data: no tenant data found.');
