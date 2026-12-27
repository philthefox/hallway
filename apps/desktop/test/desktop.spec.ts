/**
 * The desktop app from source, against an office with Microsoft sign-in (test/office.ts). The system
 * browser is played by `browserSignIn`: `shell.openExternal` of the app is replaced by a recorder,
 * and the link back reaches the app the ways the operating systems deliver it: `open-url` (macOS),
 * a second start with the link as argument (Windows, Linux), and a first start with it (the app
 * was not running).
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { browserSignIn } from './office.ts';

const appDir = fileURLToPath(new URL('..', import.meta.url));
const electronBinary = createRequire(import.meta.url)('electron') as unknown as string;
const office = () => process.env.HALLWAY_TEST_OFFICE!;
const shots = process.env.HALLWAY_SHOTS;

/** A fresh user data folder, with settings.json if given. */
function dataDir(settings?: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'hallway-app-'));
  if (settings) writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings));
  return dir;
}
const signedUp = () => dataDir({ officeUrl: office(), idleConsent: false });

const env = (more: Record<string, string> = {}) => {
  const e: Record<string, string> = { ...process.env as Record<string, string>, HALLWAY_NO_PROTOCOL: '1', ...more };
  if (!('OFFICE_URL' in more)) delete e.OFFICE_URL;
  return e;
};

async function launch(dir: string, args: string[] = []): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: [appDir, `--user-data-dir=${dir}`, ...args], env: env() });
  // The system browser and the app's own dialogs are recorded instead of shown.
  await app.evaluate(({ shell, dialog }) => {
    const g = globalThis as any;
    g.opened = []; g.dialogs = [];
    shell.openExternal = async (url: string) => { g.opened.push(url); };
    dialog.showMessageBox = (async (...a: any[]) => { g.dialogs.push(a.find(x => x && typeof x.message === 'string')?.message); return { response: 0, checkboxChecked: false }; }) as any;
  });
  const page = await app.firstWindow();
  return { app, page };
}
const opened = (app: ElectronApplication) => app.evaluate(() => (globalThis as any).opened as string[]);
const dialogs = (app: ElectronApplication) => app.evaluate(() => (globalThis as any).dialogs as string[]);
// 0 while the page is between two loads.
const status = (page: Page) => page.evaluate(() => fetch('/api/me').then(r => r.status)).catch(() => 0);
const deliver = (app: ElectronApplication, link: string) => app.evaluate(({ app: a }, l) => { a.emit('open-url', { preventDefault() {} }, l); }, link);

/** Clicks "Sign in with Microsoft" and returns the address the app gave the system browser. */
async function startSignIn(app: ElectronApplication, page: Page): Promise<string> {
  const before = (await opened(app)).length;
  await page.getByTestId('signin-microsoft').click();
  await expect.poll(async () => (await opened(app)).length).toBe(before + 1);
  const url = (await opened(app))[before];
  expect(url).toMatch(new RegExp(`^${office().replace(/[.:/]/g, '\\$&')}/api/auth/start\\?desktop=1&challenge=[\\w-]{43}$`));
  return url;
}

async function expectSignedIn(page: Page) {
  await expect.poll(() => status(page), { timeout: 15_000 }).toBe(200);
  // Code and secret are gone from the address.
  await expect.poll(() => page.url()).not.toMatch(/desktop_code|desktop_verifier/);
}

test('first start asks for the office address, checks it, and keeps it', async () => {
  const dir = dataDir();
  let { app, page } = await launch(dir);
  await expect(page).toHaveURL(/^hallway-app:\/\/setup\//);
  await expect(page.getByTestId('setup-url')).toBeVisible();
  // The setup page sees only its own bridge, and nothing of Node.
  expect(await page.evaluate(() => [typeof (window as any).hallwaySetup, typeof (window as any).voDesktop, typeof (globalThis as any).require, typeof (globalThis as any).process])).toEqual(['object', 'undefined', 'undefined', 'undefined']);
  if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, 'source-first-run.png') }); }

  await page.getByTestId('setup-url').fill('http://hallway.example.com');
  await page.getByTestId('setup-save').click();
  await expect(page.getByTestId('setup-problem')).toContainText('https://');
  await page.getByTestId('setup-url').fill('https://nothing-here.invalid');
  await page.getByTestId('setup-save').click();
  await expect(page.getByTestId('setup-anyway')).toBeVisible({ timeout: 15_000 });

  await page.getByTestId('setup-url').fill(`${office()}/`);
  await page.getByTestId('setup-save').click();
  await expect(page).toHaveURL(`${office()}/`);
  await expect(page.getByTestId('signin-microsoft')).toBeVisible();
  // Asked once whether the idle time may be used.
  await expect.poll(() => dialogs(app)).toEqual(['Show you as away when you are not at the computer?']);
  expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toMatchObject({ officeUrl: office(), idleConsent: false });
  await app.close();

  // The next start goes straight to the office.
  ({ app, page } = await launch(dir));
  await expect(page).toHaveURL(`${office()}/`);
  await expect(page.getByTestId('signin-microsoft')).toBeVisible();
  await app.close();
});

test('an office that does not answer leads to the setup page, with another try', async () => {
  const { app, page } = await launch(dataDir({ officeUrl: 'http://127.0.0.1:9', idleConsent: false }));
  await expect(page).toHaveURL(/^hallway-app:\/\/setup\//);
  await expect(page.getByTestId('setup-cancel')).toBeVisible();
  await expect(page.getByTestId('setup-url')).toHaveValue('http://127.0.0.1:9');
  await app.close();
});

test('signs in through the system browser and PKCE, with the link back by open-url (macOS)', async () => {
  const { app, page } = await launch(signedUp());
  await expect(page.getByTestId('signin-microsoft')).toBeVisible();
  // The office page gets the app's bridge, and nothing of Node.
  expect(await page.evaluate(() => [typeof (window as any).voDesktop, typeof (window as any).hallwaySetup, typeof (globalThis as any).require])).toEqual(['object', 'undefined', 'undefined']);
  const link = await browserSignIn(await startSignIn(app, page));
  expect(link).toMatch(/^virtualoffice:\/\/auth\?code=[\w-]{16,64}$/);
  await deliver(app, link);
  await expectSignedIn(page);
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
  if (shots) await page.screenshot({ path: join(shots, 'source-signed-in.png') });

  // The same link again: nothing under way any more, so it is not used, and the person is told.
  await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }));
  await page.reload();
  await expect(page.getByTestId('signin-microsoft')).toBeVisible();
  await deliver(app, link);
  await expect.poll(() => dialogs(app)).toContain('This sign-in link was not used.');
  expect(await status(page)).toBe(401);
  await app.close();
});

test('refuses a forged code and a code caught from somebody else\'s sign-in', async () => {
  const { app, page } = await launch(signedUp());
  // Forged: a code the office never handed out, while a sign-in is under way.
  await startSignIn(app, page);
  await deliver(app, 'virtualoffice://auth?code=forgedforgedforged1234');
  await expect(page.getByTestId('signin-error')).toHaveAttribute('data-problem', 'expired');
  expect(await status(page)).toBe(401);

  // A real code, but from a sign-in someone else started with their own secret (a link pushed to the
  // victim's app): the app trades it with its own secret, which does not match.
  await startSignIn(app, page);
  const theirs = createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url');
  const foreign = await browserSignIn(`${office()}/api/auth/start?desktop=1&challenge=${theirs}`);
  await deliver(app, foreign);
  await expect(page.getByTestId('signin-error')).toHaveAttribute('data-problem', 'expired');
  expect(await status(page)).toBe(401);

  // Links that are not sign-ins of this app are ignored.
  for (const bad of ['virtualoffice://other?code=abcdefghijklmnopqr', 'virtualoffice://auth?code=x', 'https://example.com/?code=abcdefghijklmnopqr']) await deliver(app, bad);
  expect(page.url()).not.toMatch(/desktop_code/);
  await app.close();
});

test('a second start hands the link to the running app (Windows, Linux) and ends', async () => {
  const dir = signedUp();
  const { app, page } = await launch(dir);
  const link = await browserSignIn(await startSignIn(app, page));
  const second = spawn(electronBinary, [appDir, `--user-data-dir=${dir}`, link], { env: env(), stdio: 'ignore' });
  const code = await new Promise<number | null>(resolve => second.once('exit', resolve));
  expect(code).toBe(0);
  await expectSignedIn(page);
  expect(app.windows().length).toBe(1);
  await app.close();
});

test('finishes a sign-in when the app was not running as the link came back', async () => {
  const dir = signedUp();
  let { app, page } = await launch(dir);
  const start = await startSignIn(app, page);
  await app.close();
  const link = await browserSignIn(start);
  ({ app, page } = await launch(dir, [link]));
  await expectSignedIn(page);
  await app.close();
});

test('the window shows only the office; everything else goes to the system, or nowhere', async () => {
  const { app, page } = await launch(signedUp());
  await expect(page.getByTestId('signin-microsoft')).toBeVisible();
  const here = page.url();
  await page.evaluate(() => { location.href = 'https://example.com/elsewhere'; });
  await expect.poll(() => opened(app)).toContain('https://example.com/elsewhere');
  await page.evaluate(() => { window.open('https://teams.microsoft.com/l/meetup-join/abc', '_blank'); });
  await expect.poll(() => opened(app)).toContain('https://teams.microsoft.com/l/meetup-join/abc');
  // The office opens an empty tab first and names the address afterwards (apps/client/src/net/teamsHost.ts).
  await page.evaluate(() => { const tab = window.open('', '_blank')!; setTimeout(() => { tab.opener = null; tab.location.href = 'https://teams.microsoft.com/l/meetup-join/later'; }, 100); });
  await expect.poll(() => opened(app)).toContain('https://teams.microsoft.com/l/meetup-join/later');
  await expect.poll(() => app.windows().length).toBe(1);
  for (const bad of ['file:///etc/passwd', 'smb://host/share']) {
    await page.evaluate(url => { location.href = url; }, bad);
    await page.evaluate(url => { window.open(url); }, bad);
  }
  await page.waitForTimeout(500);
  expect(page.url()).toBe(here);
  expect(await opened(app)).not.toContain('file:///etc/passwd');
  expect(await opened(app)).not.toContain('smb://host/share');
  // No microphone, camera or screen for the office; notifications yes.
  expect(await page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'granted', e => e.name))).toBe('NotAllowedError');
  expect(await page.evaluate(() => navigator.mediaDevices.getDisplayMedia({ video: true }).then(() => 'granted', e => e.name))).not.toBe('granted');
  expect(await page.evaluate(() => Notification.requestPermission())).toBe('granted');
  await app.close();
});

test('an app from before PKCE is told by the office page to update', async () => {
  const { app, page } = await launch(signedUp());
  // What the old app opened in the browser: the start without a challenge. Shown here in the window, as the browser would.
  await page.goto(`${office()}/api/auth/start?desktop=1`);
  await expect(page.getByTestId('signin-error')).toHaveAttribute('data-problem', 'desktopOutdated');
  await expect(page.getByTestId('signin-error')).toContainText(/too old|zu alt/);
  await app.close();
});
