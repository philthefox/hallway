/**
 * The public demo (DEMO_MODE=1, README "Demo mode"): a visitor picks a name and a look and is in a
 * made-up office with simulated colleagues; the map says that everything is fictional; two visitors
 * who meet see the conversation card, which says what an install of one's own would do; nothing of
 * invitations is offered. Runs against the demo office of global-setup.ts (VO_E2E_DEMO_BASE).
 * Screenshots go to E2E_SHOTS when it is set.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { translate, type MessageKey } from '../../client/src/i18n/index.ts';
import { conversationCard, dismissFirstVisit, expectInOffice, lookUp, map, memberCard, openIchMenu, searchField } from './surfaces.ts';

const BASE = process.env.VO_E2E_DEMO_BASE ?? '';
const SHOTS = process.env.E2E_SHOTS ?? '';

test.use({ baseURL: BASE });

type Lang = 'en' | 'de';
const trOf = (lang: Lang) => (key: MessageKey, params?: Record<string, string | number>) => translate(lang, key, params);

async function shot(page: Page, name: string, lang: Lang): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}-${lang}.png`) });
}

/** A visitor comes in through the demo form with this name and look. Ends in the office, past the first visit. */
async function visit(page: Page, name: string, look = 0): Promise<void> {
  await page.goto('/');
  await page.getByTestId('demo-name').fill(name);
  await page.getByTestId(`demo-look-${look}`).click();
  await page.getByTestId('demo-enter').click();
  await expectInOffice(page, 20_000);
  await dismissFirstVisit(page);
}

async function newVisitor(browser: Browser, locale: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: BASE, locale, viewport: { width: 1280, height: 800 } });
  return context.newPage();
}

test('a visitor tries the demo: name and look, a made-up office with colleagues, labelled as fictional', async ({ page }, info) => {
  const lang = info.project.name as Lang, tr = trOf(lang);
  await page.goto('/');
  // Only the demo's way in: no Microsoft, no development login.
  await expect(page.getByTestId('demo-form')).toBeVisible();
  await expect(page.getByTestId('signin-microsoft')).toHaveCount(0);
  await expect(page.getByTestId('signin-name')).toHaveCount(0);
  await expect(page.getByTestId('demo-form')).toContainText(tr('signin.demo.fictional'));
  await page.getByTestId('demo-look-2').click();
  await shot(page, 'demo-signin', lang);
  // The privacy page of the demo is one click away, and says what happens to the address.
  const privacy = await page.request.get(await page.getByTestId('demo-privacy').getAttribute('href') ?? '/privacy', { headers: { 'accept-language': lang } });
  expect(await privacy.text()).toContain(lang === 'de' ? 'IP-Adresse' : 'IP address');

  // A name the filter catches is refused, in a sentence; a name that is none is caught before asking.
  await page.getByTestId('demo-name').fill('Admin');
  await page.getByTestId('demo-enter').click();
  await expect(page.getByTestId('signin-error')).toHaveText(tr('signin.error.demoBlocked'));
  await page.getByTestId('demo-name').fill('12345');
  await page.getByTestId('demo-enter').click();
  await expect(page.getByTestId('demo-name-wrong')).toBeVisible();

  const me = `Vera ${lang} ${Date.now() % 100000}`;
  await page.getByTestId('demo-name').fill(me);
  await page.getByTestId('demo-enter').click();
  await expectInOffice(page, 20_000);
  await shot(page, 'demo-first-visit', lang);
  await dismissFirstVisit(page);

  // Labelled on the map, always.
  await expect(page.getByTestId('demo-badge')).toContainText(tr('demo.badge.text'));
  // The colleagues are there: found in the people list.
  for (const colleague of ['Ava Lindqvist', 'Chiara Rossi']) {
    await (await lookUp(page, colleague)).click();
    await expect(memberCard(page)).toContainText(colleague);
    await page.keyboard.press('Escape');
  }
  await searchField(page).fill('');
  await page.keyboard.press('Escape');
  // Give the colleagues a moment to walk to their places for the picture.
  await page.waitForTimeout(2500);
  await shot(page, 'demo-office', lang);

  // Nothing of invitations: not in the menu, and the office refuses the route.
  const menu = await openIchMenu(page);
  await expect(menu.getByTestId('open-invite')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const refused = await page.request.post('/api/invites', { data: {}, headers: { origin: BASE } });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).code).toBe('demo_disabled');
});

test('turned away for signing up too often, the form says in how many minutes to try again', async ({ page }, info) => {
  const lang = info.project.name as Lang, tr = trOf(lang);
  // The demo office of the browser tests lets everyone in (global-setup.ts): the refusal is the office's answer, stood in for.
  await page.route('**/api/demo/join', route => route.fulfill({ status: 429, headers: { 'retry-after': '1740' }, contentType: 'application/json', body: JSON.stringify({ error: 'too many requests', code: 'rate_limited', retryAfter: 1740 }) }));
  await page.goto('/');
  await page.getByTestId('demo-name').fill(`Rita ${lang} ${Date.now() % 100000}`);
  await page.getByTestId('demo-enter').click();
  await expect(page.getByTestId('signin-error')).toHaveAttribute('data-problem', 'demoRate');
  await expect(page.getByTestId('signin-error')).toHaveText(tr('signin.error.demoRate', { count: 29 }));
  await expect(page.getByTestId('demo-form')).toBeVisible();
});

test('two visitors meet: the conversation card says what an install of their own would do, and has nothing to press', async ({ page, browser }, info) => {
  const lang = info.project.name as Lang, tr = trOf(lang);
  const stamp = Date.now() % 100000;
  const ann = `Ann ${lang} ${stamp}`, bo = `Bo ${lang} ${stamp}`;
  await visit(page, ann, 1);
  const other = await newVisitor(browser, info.project.use.locale ?? 'en-US');
  await visit(other, bo, 3);

  // A name already in the office is refused at the door.
  const twin = await newVisitor(browser, info.project.use.locale ?? 'en-US');
  await twin.goto('/');
  await twin.getByTestId('demo-name').fill(bo.toUpperCase());
  await twin.getByTestId('demo-enter').click();
  await expect(twin.getByTestId('signin-error')).toHaveText(tr('signin.error.demoTaken'));
  await twin.context().close();

  await (await lookUp(page, bo)).click();
  await searchField(page).fill('');
  await memberCard(page).getByRole('button', { name: tr('card.walk'), exact: true }).click();
  const card = conversationCard(page);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toHaveAttribute('data-code', 'demo');
  await expect(card).toContainText(tr('talk.notice.demo'));
  await expect(card.locator('[data-notice="demo"]')).toBeVisible();
  // The button is there to show what it would do, and does nothing here.
  await expect(card.getByRole('button', { name: tr('talk.action.talk'), exact: false }).first()).toBeDisabled();
  await shot(page, 'demo-conversation', lang);
  await other.context().close();
});

test('a visitor who signs out is gone with everything of the visit', async ({ page }, info) => {
  const lang = info.project.name as Lang;
  const name = `Lea ${lang} ${Date.now() % 100000}`;
  await visit(page, name);
  const before = await page.request.get('/api/me');
  expect(before.status()).toBe(200);
  const out = await page.request.post('/api/auth/logout', { headers: { origin: BASE } });
  expect(out.status()).toBe(200);
  expect((await page.request.get('/api/me')).status()).toBe(401);
  // The name is free again: the visit left nothing behind.
  await page.goto('/');
  await expect(page.getByTestId('demo-form')).toBeVisible();
  await page.getByTestId('demo-name').fill(name);
  await page.getByTestId('demo-enter').click();
  await expectInOffice(page, 20_000);
});

test('a visitor calls it a day with F: the out card says the visit stays until it is idle, and back in works', async ({ page }, info) => {
  const lang = info.project.name as Lang, tr = trOf(lang);
  await visit(page, `Finn ${lang} ${Date.now() % 100000}`);
  await map(page).focus();
  await page.keyboard.press('f');
  const card = page.getByTestId('feierabend-card');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card.getByTestId('feierabend-demo')).toHaveText(tr('feierabend.card.demo', { minutes: 20 }));
  // No evening hint in the demo, whatever the hour.
  await expect(page.getByTestId('evening-hint')).toHaveCount(0);
  await shot(page, 'demo-feierabend', lang);
  await card.getByTestId('feierabend-back').click();
  await expect(card).toHaveCount(0);
  expect((await page.request.get('/api/me')).status()).toBe(200);
});
