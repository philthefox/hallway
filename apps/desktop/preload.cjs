/**
 * The only things a page can reach in the wrapper. The office gets `voDesktop`, the app's own setup
 * page `hallwaySetup`; neither sees the other's. The main process checks the sender of every call
 * again (main.cjs), so a page that is not the office cannot use these even if it found them.
 */
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'hallway-app:') {
  contextBridge.exposeInMainWorld('hallwaySetup', {
    info: () => ipcRenderer.invoke('setup:info'),
    save: (url, force) => ipcRenderer.invoke('setup:save', String(url ?? ''), force === true),
    cancel: () => ipcRenderer.send('setup:cancel'),
  });
} else {
  contextBridge.exposeInMainWorld('voDesktop', {
    /** Seconds without mouse or keyboard input, or -1 when the user has not allowed this. */
    idleSeconds: () => ipcRenderer.invoke('idle-seconds'),
    onShortcut: fn => { ipcRenderer.on('shortcut', (_e, name) => fn(String(name))); },
    setStatus: status => ipcRenderer.send('status', String(status)),
    /** Opens the Microsoft sign-in in the system browser. */
    signIn: () => ipcRenderer.send('sign-in'),
  });
}
