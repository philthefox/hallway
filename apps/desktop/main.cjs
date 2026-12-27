/**
 * Desktop wrapper: a window on the office, a tray icon, global shortcuts, sign-in through the
 * system browser and, only with consent, the idle time of the machine.
 *
 * Which office it opens: OFFICE_URL, else `officeUrl` in settings.json in the user data folder,
 * which the setup page writes (first start, and "Change office address…" in the tray menu).
 * The rules that need no Electron (addresses, links, navigation) are in lib/policy.cjs.
 */
const { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, net, powerMonitor, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const policy = require('./lib/policy.cjs');
const { createPending } = require('./lib/pending.cjs');
const { startUpdates } = require('./lib/updates.cjs');

const { SCHEME } = policy;
const APP_SCHEME = 'hallway-app';
const SETUP_URL = `${APP_SCHEME}://setup/setup.html`;
const smoke = process.argv.includes('--smoke');
const log = (...args) => { if (!app.isPackaged || process.env.HALLWAY_LOG === '1') console.log('[hallway]', ...args); };
let buildInfo = {};
try { buildInfo = require('./package.json').hallway ?? {}; } catch { /* no build metadata */ }

// A shipped build must not be debuggable from outside (the fuses also turn off --inspect and NODE_OPTIONS).
if (app.isPackaged && process.argv.some(a => a.startsWith('--remote-debugging') || a.startsWith('--inspect'))) app.exit(1);

// From source the app keeps its data apart from an installed Hallway, unless told where (--user-data-dir, as the tests do).
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'Hallway (dev)'));

/** Plain http to this machine is accepted only from source, or when asked for (tests of an installed build against a local office). */
const allowLoopbackHttp = !app.isPackaged || process.env.HALLWAY_ALLOW_LOCALHOST === '1';

// The app's own pages (the setup page) come from a scheme of their own, not from file://.
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true } }]);

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

let settings = {};
let base = '';
let win = null;
let tray = null;
let quitting = false;
let ready = false;
let lastStatus = '';
let updates = { status: { state: 'off' }, installNow() {}, check() {} };
let setupMode = 'first';
let pending = null;
/** Links that arrived before the app was ready (macOS hands them over before `ready` on a cold start). */
const early = [];

const isOffice = url => policy.classifyNavigation(url, base) === 'office';
const isSetup = url => typeof url === 'string' && url.startsWith(`${APP_SCHEME}://setup/`);
const senderUrl = e => e.senderFrame?.url ?? e.sender?.getURL?.() ?? '';
const openOutside = url => { if (policy.classifyNavigation(url, base) !== 'drop') void shell.openExternal(url); };

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 720, minHeight: 520, title: 'Hallway', backgroundColor: '#f4efe6', show: !smoke,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, allowRunningInsecureContent: false, navigateOnDragDrop: false, safeDialogs: true, spellcheck: true,
      devTools: !app.isPackaged,
    },
  });
  win.removeMenu?.();
  // What is shown, without query or fragment (they may carry a sign-in code or secret). HALLWAY_LOG=1 in a packaged build.
  win.webContents.on('did-finish-load', () => { try { const u = new URL(win.webContents.getURL()); log(`showing ${u.protocol}//${u.host}${u.pathname}`); } catch { /* nothing shown */ } });
  // Closing the window keeps the office running in the tray.
  win.on('close', e => { if (!quitting && !smoke) { e.preventDefault(); win.hide(); } });
  // The office could not be loaded: say so, and offer another address or another try.
  win.webContents.on('did-fail-load', (_e, code, text, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || smoke || !isOffice(url)) return; // -3: replaced by another navigation
    log(`could not load ${url}: ${text}`);
    showSetup('unreachable');
  });
}

function showOffice(at = base) { if (win && base) void win.loadURL(at); }
function showSetup(mode) { setupMode = mode; if (win) { void win.loadURL(SETUP_URL); show(); } }

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

/**
 * Every page of the app, the office window and anything it opens, is held to the same rules:
 * the window shows the office and the Microsoft sign-in hosts only (lib/policy.cjs); links to
 * anywhere else go to the operating system, if it can open them safely, or nowhere.
 */
/** Hidden windows that only pass their first address on (see `did-create-window`). */
const relays = new WeakSet();
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', e => e.preventDefault());
  const guard = (e, url) => {
    if (relays.has(contents)) return;
    // The setup page never navigates by itself.
    if (isSetup(contents.getURL()) && !isSetup(url)) { e.preventDefault(); return; }
    if (isSetup(url) && contents === win?.webContents) return;
    const where = policy.classifyNavigation(url, base);
    if (where === 'office' || where === 'microsoft') return;
    e.preventDefault();
    if (where === 'external') void shell.openExternal(url);
  };
  contents.on('will-navigate', e => guard(e, e.url));
  contents.on('will-redirect', e => { if (e.isMainFrame) guard(e, e.url); });
  contents.setWindowOpenHandler(({ url }) => {
    // A page that opens an empty tab first and gives it the address afterwards (the office does
    // that for links it has to ask for, apps/client/src/net/teamsHost.ts): a hidden window that
    // hands its first address to the operating system and closes.
    if (url === 'about:blank' || url === '') {
      return { action: 'allow', overrideBrowserWindowOptions: { show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } } };
    }
    openOutside(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', child => {
    relays.add(child.webContents);
    let done = false;
    const pass = (e, url) => {
      e?.preventDefault?.();
      if (done || !url || url === 'about:blank') return;
      done = true;
      openOutside(url);
      setImmediate(() => { if (!child.isDestroyed()) child.destroy(); });
    };
    child.webContents.on('will-navigate', e => pass(e, e.url));
    child.webContents.on('did-start-navigation', e => { if (e.isMainFrame) pass(null, e.url); });
    setTimeout(() => { if (!child.isDestroyed()) child.destroy(); }, 60_000).unref?.();
  });
});

function buildTray() {
  // The h of the logo. macOS: a template image (black on transparent, 18 pt) that the menu bar colours
  // itself, light or dark. Elsewhere: the tile in colour, 16 px. Each with an @2x file for sharp screens.
  const mac = process.platform === 'darwin';
  const icon = nativeImage.createFromPath(path.join(__dirname, mac ? 'trayTemplate.png' : 'tray.png'));
  if (mac) icon.setTemplateImage(true);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('Hallway');
  tray.on('click', show);
  refreshTray();
}

/** What the office calls a status, in the words the tray shows. */
const STATUS_WORDS = { active: 'Available', away: 'Away', busy: 'Do not disturb', brb: 'Be right back', offline: 'Offline' };

function refreshTray(status = lastStatus) {
  lastStatus = status;
  if (!tray) return;
  const send = name => () => win?.webContents.send('shortcut', name);
  const update = updates.status;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Hallway', click: show },
    { label: status ? `Status: ${STATUS_WORDS[status] ?? status}` : 'Not connected', enabled: false },
    { type: 'separator' },
    { label: 'Do not disturb on or off', accelerator: 'CommandOrControl+Shift+D', click: send('busy'), enabled: !!base },
    { label: 'Be right back, or back again', click: send('brb'), enabled: !!base },
    { type: 'separator' },
    { label: 'Change office address…', click: () => showSetup('change') },
    {
      label: 'Start when I log in', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: item => app.setLoginItemSettings({ openAtLogin: item.checked, openAsHidden: true }),
    },
    {
      label: 'Set me to away when I am not at the computer', type: 'checkbox', checked: settings.idleConsent === true,
      click: item => { settings = writeSettings({ idleConsent: item.checked }); },
    },
    { type: 'separator' },
    ...(update.state === 'ready'
      ? [{ label: `Restart to update to ${update.version || 'the new version'}`, click: () => { quitting = true; updates.installNow(); } }]
      : update.state === 'off' ? [] : [{ label: update.state === 'idle' ? 'Check for updates' : 'Looking for updates…', enabled: update.state === 'idle', click: () => updates.check() }]),
    { label: `Hallway ${app.getVersion()}`, enabled: false },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

/**
 * PKCE between this app and the office (RFC 8252): the sign-in starts with the hash of a secret only this app
 * holds, and the one-time code that comes back is only traded together with the secret. Another program that
 * registered the same link scheme and caught the code cannot use it. A new secret for every sign-in.
 */
function startSignIn() {
  if (!base) return;
  const challenge = pending.start(base);
  void shell.openExternal(`${base}/api/auth/start?desktop=1&challenge=${challenge}`);
}

/** Sign-in comes back from the browser as virtualoffice://auth?code=... The secret goes to the page in the fragment, never to a server log. */
function handleLink(link) {
  if (!ready) { early.push(link); return; }
  const code = policy.parseAuthLink(link);
  if (!code) { log('ignored a link that is not a sign-in of this app'); return; }
  const verifier = base ? pending.take(base) : null;
  show();
  if (!verifier) {
    // A link nobody here asked for (forged, sent twice, or for a sign-in that ran out or was started for another office).
    log('a sign-in link came back without a sign-in under way');
    if (!smoke && win) {
      void dialog.showMessageBox(win, {
        type: 'info', buttons: ['OK'], message: 'This sign-in link was not used.',
        detail: 'Hallway did not start this sign-in, or it took too long. Please choose "Sign in with Microsoft" in Hallway again.',
      });
    }
    return;
  }
  log('a sign-in link came back: trading it at the office');
  showOffice(`${base}/?desktop_code=${code}#desktop_verifier=${verifier}`);
}

// One app at a time: a second start (Windows and Linux hand the link over like that) gives the
// first one the link, or just shows it, and ends.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
else {
  app.on('second-instance', (_e, argv) => { const link = policy.linkInArgv(argv); if (link) handleLink(link); else show(); });
  app.on('open-url', (e, url) => { e.preventDefault(); handleLink(url); });
  // Tests start the app from source and must not take the link scheme from an installed Hallway.
  if (process.env.HALLWAY_NO_PROTOCOL !== '1') {
    // From source on Windows the scheme has to name Electron and the app folder; an installed build only itself.
    if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.resolve(process.argv[1])]);
    else app.setAsDefaultProtocolClient(SCHEME);
  }
  const first = policy.linkInArgv(process.argv);
  if (first) early.push(first);
  app.whenReady().then(start);
}

/** Which office: OFFICE_URL, else the setting. Empty when neither holds an address that passes. */
function officeFromConfig() {
  for (const [from, value] of [['OFFICE_URL', process.env.OFFICE_URL], ['settings.json', settings.officeUrl]]) {
    if (!value) continue;
    const checked = policy.checkOfficeUrl(value, { allowLoopbackHttp });
    if (checked.ok) return checked.url;
    log(`office address in ${from} not used: ${checked.reason}`);
  }
  return '';
}

/** Whether an office answers at this address: its health check, within a few seconds. */
async function reachable(url) {
  try {
    const res = await net.fetch(`${url}/healthz`, { signal: AbortSignal.timeout(6000), redirect: 'error', cache: 'no-store' });
    return res.ok;
  } catch { return false; }
}

async function askIdleConsent() {
  if (settings.idleConsent !== undefined || smoke) return;
  // Ask once whether the idle time of the machine may be used. Only "active" or "away" ever leaves it.
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: ['Not now', 'Allow'], defaultId: 0, cancelId: 0,
    message: 'Show you as away when you are not at the computer?',
    detail: 'The app would look at how long mouse and keyboard have been idle. Your colleagues only ever see "active" or "away". Nothing else leaves this computer, and you can change this in the tray menu.',
  });
  settings = writeSettings({ idleConsent: response === 1 });
  refreshTray();
}

async function start() {
  settings = readSettings();
  pending = createPending(app.getPath('userData'));
  base = officeFromConfig();
  if (process.platform === 'win32') app.setAppUserModelId(buildInfo.appId || 'io.github.philthefox.hallway');

  // The setup page, from the app's own files only.
  const setupDir = path.join(__dirname, 'setup');
  protocol.handle(APP_SCHEME, req => {
    const url = new URL(req.url);
    const file = path.normalize(path.join(setupDir, decodeURIComponent(url.pathname)));
    if (url.host !== 'setup' || !file.startsWith(setupDir + path.sep)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });

  // The office carries no audio or video: calls are Teams meetings, which open in Teams. So the
  // page gets neither microphone nor camera nor the screen, whoever asks. Copying a link and
  // notifications only for the office itself.
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, done, details) => done(policy.permissionAllowed(permission, details?.requestingUrl || wc.getURL(), base)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => policy.permissionAllowed(permission, origin, base));
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_req, done) => done({}));

  // Each call is answered only for the page it belongs to.
  ipcMain.handle('idle-seconds', e => (isOffice(senderUrl(e)) && settings.idleConsent === true ? powerMonitor.getSystemIdleTime() : -1));
  ipcMain.on('status', (e, status) => { if (isOffice(senderUrl(e))) refreshTray(String(status).slice(0, 40)); });
  ipcMain.on('sign-in', e => { if (isOffice(senderUrl(e))) startSignIn(); });
  ipcMain.handle('setup:info', e => {
    if (!isSetup(senderUrl(e))) return null;
    return { mode: setupMode, url: base || (app.isPackaged ? '' : 'http://localhost:5173'), version: app.getVersion(), allowLoopback: allowLoopbackHttp };
  });
  ipcMain.handle('setup:save', async (e, input, force) => {
    if (!isSetup(senderUrl(e))) return { ok: false, reason: 'invalid' };
    const checked = policy.checkOfficeUrl(input, { allowLoopbackHttp });
    if (!checked.ok) return checked;
    if (!force && !(await reachable(checked.url))) return { ok: false, reason: 'unreachable', url: checked.url };
    const changed = checked.url !== base;
    settings = writeSettings({ officeUrl: checked.url });
    // OFFICE_URL, if set, still wins at the next start; this run follows the choice.
    base = checked.url;
    if (changed) pending.forget();
    showOffice();
    refreshTray();
    void askIdleConsent();
    return { ok: true, url: checked.url };
  });
  ipcMain.on('setup:cancel', e => { if (isSetup(senderUrl(e)) && base) showOffice(); });

  createWindow();
  if (base) showOffice(); else showSetup('first');
  if (!smoke) buildTray();
  globalShortcut.register('CommandOrControl+Shift+D', () => win?.webContents.send('shortcut', 'busy'));
  if (base) void askIdleConsent();

  ready = true;
  for (const link of early.splice(0)) handleLink(link);

  if (!smoke) updates = startUpdates({ app, settings, onChange: () => refreshTray(), log });

  if (smoke) {
    // Used by `pnpm --filter @vo/desktop smoke`: load the office, report what the page sees, quit.
    if (!base) { console.log('SMOKE no office address (OFFICE_URL)'); app.exit(1); return; }
    win.webContents.once('did-finish-load', async () => {
      const seen = await win.webContents.executeJavaScript(`({ title: document.title, bridge: typeof window.voDesktop, node: typeof require })`);
      console.log(`SMOKE ${JSON.stringify(seen)}`);
      quitting = true; app.exit(seen.bridge === 'object' && seen.node === 'undefined' ? 0 : 1);
    });
    win.webContents.once('did-fail-load', (_e, _code, text) => { console.log(`SMOKE failed to load ${base}: ${text}`); app.exit(1); });
  }
}

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('activate', show);
app.on('window-all-closed', () => { /* stays in the tray */ });
