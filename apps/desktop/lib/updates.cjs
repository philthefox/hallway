/**
 * Updates through electron-updater. On only in a packaged build that was signed (macOS installs an
 * update only over a signature it can check, and an unsigned update channel is an open door), and
 * only when there is a feed:
 *   - HALLWAY_UPDATE_URL or `updateUrl` in settings.json: a generic feed (latest-mac.yml, latest.yml)
 *     at that https address, for example a mirror of the releases;
 *   - otherwise the GitHub Releases named by the build (app-update.yml in the resources).
 * HALLWAY_UPDATES=0 or `"updates": false` in settings.json turns it off.
 * Nothing is installed behind the person's back: a downloaded update waits for the next quit, and
 * the tray offers to restart now.
 */
const fs = require('node:fs');
const path = require('node:path');

const SIX_HOURS = 6 * 60 * 60 * 1000;

/** Whether, and from where, this build looks for updates. Pure, for the tests. */
function updatePlan({ packaged, signed, env = {}, settings = {}, hasBuiltInFeed }) {
  if (!packaged) return { on: false, reason: 'not packaged' };
  if (env.HALLWAY_UPDATES === '0' || settings.updates === false) return { on: false, reason: 'turned off' };
  if (!signed) return { on: false, reason: 'unsigned build' };
  const custom = String(env.HALLWAY_UPDATE_URL || settings.updateUrl || '').trim();
  if (custom) {
    let url;
    try { url = new URL(custom); } catch { return { on: false, reason: 'feed address invalid' }; }
    if (url.protocol !== 'https:' || url.username || url.password) return { on: false, reason: 'feed address must be https' };
    return { on: true, feed: { provider: 'generic', url: url.href.replace(/\/$/, '') } };
  }
  if (!hasBuiltInFeed) return { on: false, reason: 'no feed' };
  return { on: true, feed: null };
}

function startUpdates({ app, settings, onChange = () => {}, log = () => {} }) {
  let meta = {};
  try { meta = require('../package.json').hallway ?? {}; } catch { /* no build metadata */ }
  const plan = updatePlan({
    packaged: app.isPackaged, signed: meta.signed === true, env: process.env, settings,
    hasBuiltInFeed: app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')),
  });
  const status = { state: plan.on ? 'idle' : 'off', reason: plan.reason ?? '', version: '' };
  if (!plan.on) { log(`updates off: ${plan.reason}`); return { status, installNow() {}, check() {} }; }

  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = { info: log, warn: log, error: log, debug() {} };
  if (plan.feed) autoUpdater.setFeedURL(plan.feed);
  const set = patch => { Object.assign(status, patch); onChange(status); };
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => set({ state: 'idle' }));
  autoUpdater.on('update-available', info => set({ state: 'downloading', version: info?.version ?? '' }));
  autoUpdater.on('update-downloaded', info => set({ state: 'ready', version: info?.version ?? '' }));
  autoUpdater.on('error', err => { log(`update failed: ${err?.message ?? err}`); set({ state: 'idle' }); });
  const check = () => { autoUpdater.checkForUpdates().catch(err => log(`update check failed: ${err?.message ?? err}`)); };
  check();
  setInterval(check, SIX_HOURS).unref?.();
  return { status, check, installNow: () => autoUpdater.quitAndInstall() };
}

module.exports = { updatePlan, startUpdates };
