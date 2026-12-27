/** The rules of the desktop wrapper that need no Electron (lib/*.cjs). The app itself: desktop.spec.ts (Playwright). */
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const policy = require('../lib/policy.cjs');
const { createPending } = require('../lib/pending.cjs');
const { updatePlan } = require('../lib/updates.cjs');

describe('office address', () => {
  const check = (input: string, allowLoopbackHttp = false) => policy.checkOfficeUrl(input, { allowLoopbackHttp });
  it('takes https and normalises it', () => {
    expect(check('https://hallway.example.com/')).toEqual({ ok: true, url: 'https://hallway.example.com' });
    expect(check('  hallway.example.com  ')).toEqual({ ok: true, url: 'https://hallway.example.com' });
    expect(check('https://example.com/office/?x=1#y')).toEqual({ ok: true, url: 'https://example.com/office' });
    expect(check('https://HALLWAY.example.com:8443')).toEqual({ ok: true, url: 'https://hallway.example.com:8443' });
  });
  it('refuses anything but https', () => {
    expect(check('')).toMatchObject({ ok: false, reason: 'empty' });
    expect(check('http://hallway.example.com')).toMatchObject({ ok: false, reason: 'not_https' });
    expect(check('file:///etc/passwd')).toMatchObject({ ok: false, reason: 'not_https' });
    expect(check('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(check('ftp://example.com')).toMatchObject({ ok: false, reason: 'not_https' });
    expect(check('https://user:pw@example.com')).toMatchObject({ ok: false, reason: 'credentials' });
    expect(check('https://intranet')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(check('https://exa mple.com')).toMatchObject({ ok: false });
  });
  it('takes plain http to this machine only in development', () => {
    expect(check('http://localhost:5173')).toMatchObject({ ok: false, reason: 'loopback' });
    expect(check('http://localhost:5173/', true)).toEqual({ ok: true, url: 'http://localhost:5173' });
    expect(check('http://127.0.0.1:3000', true)).toEqual({ ok: true, url: 'http://127.0.0.1:3000' });
    expect(check('http://[::1]:3000', true)).toEqual({ ok: true, url: 'http://[::1]:3000' });
    // Not a loopback address, however it is spelled.
    expect(check('http://localhost.evil.test', true)).toMatchObject({ ok: false, reason: 'not_https' });
    expect(check('http://192.168.1.5:3000', true)).toMatchObject({ ok: false, reason: 'not_https' });
  });
});

describe('navigation', () => {
  const base = 'https://hallway.example.com';
  it('keeps the office and the Microsoft sign-in in the window', () => {
    expect(policy.classifyNavigation('https://hallway.example.com/api/teams/connect', base)).toBe('office');
    expect(policy.classifyNavigation('https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?x', base)).toBe('microsoft');
  });
  it('sends everything else to the operating system, or nowhere', () => {
    expect(policy.classifyNavigation('https://teams.microsoft.com/l/meetup-join/abc', base)).toBe('external');
    expect(policy.classifyNavigation('http://hallway.example.com/', base)).toBe('external');
    expect(policy.classifyNavigation('https://hallway.example.com.evil.test/', base)).toBe('external');
    expect(policy.classifyNavigation('https://login.microsoftonline.com.evil.test/', base)).toBe('external');
    expect(policy.classifyNavigation('http://login.microsoftonline.com/', base)).toBe('external');
    expect(policy.classifyNavigation('mailto:a@example.com', base)).toBe('external');
    expect(policy.classifyNavigation('msteams:/l/chat/0/0', base)).toBe('external');
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'virtualoffice://auth?code=x', 'smb://host/share', 'not a url']) {
      expect(policy.classifyNavigation(bad, base)).toBe('drop');
    }
  });
  it('lets only the office ask for the few permissions it uses', () => {
    expect(policy.permissionAllowed('notifications', 'https://hallway.example.com/', base)).toBe(true);
    expect(policy.permissionAllowed('clipboard-sanitized-write', 'https://hallway.example.com', base)).toBe(true);
    for (const p of ['media', 'geolocation', 'display-capture', 'midi', 'openExternal', 'clipboard-read']) expect(policy.permissionAllowed(p, base, base)).toBe(false);
    expect(policy.permissionAllowed('notifications', 'https://login.microsoftonline.com/', base)).toBe(false);
  });
});

describe('link back from the sign-in', () => {
  it('reads the code of virtualoffice://auth only', () => {
    expect(policy.parseAuthLink('virtualoffice://auth?code=abcdefghijklmnop_-12')).toBe('abcdefghijklmnop_-12');
    expect(policy.parseAuthLink('virtualoffice://auth/?code=abcdefghijklmnopqr')).toBe('abcdefghijklmnopqr');
    expect(policy.parseAuthLink('virtualoffice://other?code=abcdefghijklmnopqr')).toBeNull();
    expect(policy.parseAuthLink('https://auth?code=abcdefghijklmnopqr')).toBeNull();
    expect(policy.parseAuthLink('virtualoffice://auth?code=short')).toBeNull();
    expect(policy.parseAuthLink('virtualoffice://auth?code=abcdefghijklmnop%22%3E')).toBeNull();
    expect(policy.parseAuthLink('virtualoffice://auth?code=abcdefghijklmnop&code=x')).toBe('abcdefghijklmnop');
    expect(policy.parseAuthLink('garbage')).toBeNull();
  });
  it('finds the link among the arguments a second start gets', () => {
    expect(policy.linkInArgv(['C:\\Hallway.exe', '--flag', 'virtualoffice://auth?code=x'])).toBe('virtualoffice://auth?code=x');
    expect(policy.linkInArgv(['/x/Hallway', 'VirtualOffice://auth?code=x'])).toBe('VirtualOffice://auth?code=x');
    expect(policy.linkInArgv(['/x/Hallway'])).toBeNull();
  });
});

describe('sign-in under way', () => {
  it('keeps the secret once, for the office it was started for, ten minutes, readable by this user only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hallway-pending-'));
    let t = 1000;
    const a = createPending(dir, { now: () => t });
    a.start('https://a.example.com');
    const saved = JSON.parse(readFileSync(join(dir, 'signin-pending.json'), 'utf8'));
    if (process.platform !== 'win32') expect(statSync(join(dir, 'signin-pending.json')).mode & 0o077).toBe(0);
    // A new start of the app finds it, once.
    const b = createPending(dir, { now: () => t });
    expect(b.take('https://a.example.com')).toBe(saved.verifier);
    expect(b.take('https://a.example.com')).toBeNull();
    // For another office: void.
    a.start('https://a.example.com');
    expect(a.take('https://b.example.com')).toBeNull();
    // Ten minutes later: void.
    a.start('https://a.example.com');
    t += 10 * 60 * 1000 + 1;
    expect(a.take('https://a.example.com')).toBeNull();
  });
  it('hands out the hash of the secret (S256)', async () => {
    const { createHash } = await import('node:crypto');
    const dir = mkdtempSync(join(tmpdir(), 'hallway-pending-'));
    const p = createPending(dir);
    const challenge = p.start('https://a.example.com');
    expect(challenge).toMatch(/^[\w-]{43}$/);
    expect(createHash('sha256').update(p.take('https://a.example.com')).digest('base64url')).toBe(challenge);
  });
});

describe('updates', () => {
  const base = { packaged: true, signed: true, hasBuiltInFeed: true };
  it('are off from source, unsigned, turned off, or without a feed', () => {
    expect(updatePlan({ ...base, packaged: false })).toMatchObject({ on: false });
    expect(updatePlan({ ...base, signed: false })).toMatchObject({ on: false, reason: 'unsigned build' });
    expect(updatePlan({ ...base, env: { HALLWAY_UPDATES: '0' } })).toMatchObject({ on: false });
    expect(updatePlan({ ...base, settings: { updates: false } })).toMatchObject({ on: false });
    expect(updatePlan({ ...base, hasBuiltInFeed: false })).toMatchObject({ on: false, reason: 'no feed' });
  });
  it('use the feed of the build, or an https one given', () => {
    expect(updatePlan(base)).toEqual({ on: true, feed: null });
    expect(updatePlan({ ...base, env: { HALLWAY_UPDATE_URL: 'https://updates.example.com/hallway/' } })).toEqual({ on: true, feed: { provider: 'generic', url: 'https://updates.example.com/hallway' } });
    expect(updatePlan({ ...base, settings: { updateUrl: 'http://updates.example.com' } })).toMatchObject({ on: false, reason: 'feed address must be https' });
    expect(updatePlan({ ...base, hasBuiltInFeed: false, settings: { updateUrl: 'https://u.example.com' } })).toMatchObject({ on: true });
  });
});
