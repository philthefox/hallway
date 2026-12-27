/**
 * Builds the package that puts the office into the sidebar of Microsoft Teams: a manifest, its
 * texts in English and German, and two icons in a zip file. Reads PUBLIC_URL and ENTRA_CLIENT_ID from the environment (or the .env file).
 * The icons are the logo, as files in assets/: color.png (192 px) and outline.png (32 px, white on
 * transparent only, as Teams requires), drawn with logo.svg by art/logo/generate.mjs.
 * Usage: pnpm teams:package
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { packageTexts } from './manifest.ts';

const publicUrl = (process.env.PUBLIC_URL ?? '').replace(/\/$/, '');
const clientId = process.env.ENTRA_CLIENT_ID ?? '';
const fail = (text: string): never => { console.error(text); process.exit(1); };
if (!clientId) fail('ENTRA_CLIENT_ID is not set.');
if (!publicUrl.startsWith('https://')) fail(`PUBLIC_URL must be the https address people reach the office at. It is "${publicUrl || 'not set'}". Teams does not show plain http pages.`);

// ---- manifest and its texts: manifest.ts ---------------------------------------------------------

const texts = packageTexts({ publicUrl, clientId, name: process.env.TEAMS_APP_NAME, company: process.env.TEAMS_APP_COMPANY, version: process.env.TEAMS_APP_VERSION });

// TEAMS_APP_OUT writes the package somewhere else, for the tests: they must not replace a package someone built.
const dir = process.env.TEAMS_APP_OUT ? `${process.env.TEAMS_APP_OUT.replace(/\/$/, '')}/` : fileURLToPath(new URL('../dist/', import.meta.url));
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
for (const [file, content] of Object.entries(texts)) writeFileSync(`${dir}${file}`, JSON.stringify(content, null, 2) + '\n');
for (const icon of ['color.png', 'outline.png']) copyFileSync(fileURLToPath(new URL(`../assets/${icon}`, import.meta.url)), `${dir}${icon}`);
const zip = `${dir}hallway-teams.zip`;
execFileSync('zip', ['-j', '-q', zip, ...Object.keys(texts).map(file => `${dir}${file}`), `${dir}color.png`, `${dir}outline.png`]);
console.log(`Teams app package for ${publicUrl}\n  ${zip}`);
