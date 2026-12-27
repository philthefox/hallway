/**
 * electron-builder `afterPack`, before signing: takes out of Info.plist the usage descriptions that
 * Electron's template brings (microphone, camera, audio capture, Bluetooth). Hallway asks for none of
 * these (calls are Teams meetings, main.cjs refuses such permissions), so macOS should never offer them.
 * Done for each architecture and for the universal app alike, so that they still merge.
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const REMOVE = ['NSMicrophoneUsageDescription', 'NSCameraUsageDescription', 'NSAudioCaptureUsageDescription', 'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription'];

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin' && context.electronPlatformName !== 'mas') return;
  const plist = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Info.plist');
  for (const key of REMOVE) {
    try { execFileSync('plutil', ['-remove', key, plist], { stdio: 'ignore' }); } catch { /* not there */ }
  }
};
