/**
 * How the desktop app is packaged (electron-builder). Everything that differs between a test build
 * on a laptop and a release comes from the environment, so the same file serves both:
 *
 *   HALLWAY_APP_ID            bundle / application id (default io.github.philthefox.hallway)
 *   CSC_LINK, CSC_KEY_PASSWORD  signing certificate (.p12 / .pfx, path or base64) for macOS and Windows;
 *                             WIN_CSC_LINK, WIN_CSC_KEY_PASSWORD for a separate Windows certificate.
 *                             Without any, macOS gets an ad-hoc signature and Windows none.
 *   APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID   notarisation with an Apple ID, or
 *   APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER      notarisation with an App Store Connect key.
 *                             Only used for a signed build.
 *   HALLWAY_UPDATE_FEED       a generic update feed (https) instead of GitHub Releases of
 *                             HALLWAY_UPDATE_REPO (default philthefox/hallway).
 *
 * Nothing is ever published from here: `pnpm --filter @vo/desktop dist` passes `--publish never`.
 * See docs/desktop.md.
 */
const env = process.env;
const appId = env.HALLWAY_APP_ID || 'io.github.philthefox.hallway';
const macSigned = !!(env.CSC_LINK || env.CSC_NAME);
const winSigned = !!(env.WIN_CSC_LINK || env.CSC_LINK);
const notarize = macSigned && !!((env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) || (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER));
const [owner, repo] = (env.HALLWAY_UPDATE_REPO || 'philthefox/hallway').split('/');
const feed = env.HALLWAY_UPDATE_FEED
  ? { provider: 'generic', url: env.HALLWAY_UPDATE_FEED }
  : { provider: 'github', owner, repo, releaseType: 'draft' };

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId,
  productName: 'Hallway',
  copyright: 'Copyright © Hallway',
  directories: { output: 'dist', buildResources: 'build' },
  files: ['package.json', 'main.cjs', 'preload.cjs', 'lib/**/*.cjs', 'setup/**', 'tray.png', 'tray@2x.png', 'trayTemplate.png', 'trayTemplate@2x.png'],
  // What the app reads about its own build at run time (lib/updates.cjs, main.cjs). The build for each
  // platform runs on its own machine in CI, so "signed" is about the platform being built.
  extraMetadata: { name: 'hallway', hallway: { appId, signed: process.platform === 'darwin' ? macSigned : winSigned } },
  asar: true,
  npmRebuild: false,
  afterPack: './build/after-pack.cjs',
  protocols: [{ name: 'Hallway sign-in', schemes: ['virtualoffice'] }],
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    loadBrowserProcessSpecificV8Snapshot: false,
    grantFileProtocolExtraPrivileges: false,
  },
  publish: feed,
  artifactName: '${productName}-${version}-${arch}.${ext}',
  mac: {
    target: [{ target: 'dmg', arch: ['universal'] }, { target: 'zip', arch: ['universal'] }],
    icon: 'build/icon.icns',
    category: 'public.app-category.business',
    // Electron 39 runs on macOS 12 and later.
    minimumSystemVersion: '12.0',
    // The hardened runtime (required for notarisation) with a real signature only: under an ad-hoc
    // signature it would refuse Electron's own frameworks unless library validation were turned off.
    hardenedRuntime: macSigned,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    // No certificate: an ad-hoc signature, which Apple silicon needs to start the app at all.
    ...(macSigned ? {} : { identity: '-' }),
    notarize,
    // No microphone, camera or screen: calls are Teams meetings, which open in Teams.
    extendInfo: { NSHighResolutionCapable: true, LSMultipleInstancesProhibited: true },
  },
  dmg: { title: 'Hallway ${version}' },
  win: {
    target: [{ target: 'nsis', arch: ['x64', 'arm64'] }],
    icon: 'build/icon.ico',
    // Without a certificate (CSC_LINK / WIN_CSC_LINK) the installer is unsigned: SmartScreen warns (docs/desktop.md).
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    artifactName: '${productName}-Setup-${version}.${ext}',
    shortcutName: 'Hallway',
    deleteAppDataOnUninstall: false,
  },
  linux: { target: ['AppImage'], category: 'Office', icon: 'build/icon.png' },
};
