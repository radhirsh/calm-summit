// Calm Summit — preload (bundled to dist/preload.js; runs in a sandboxed renderer).
// Exposes a small, fixed API: read config, start/stop the vitals service, receive its events.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('calmSummit', {
  config: () => ipcRenderer.invoke('calm:config'),
  vitals: {
    start: () => ipcRenderer.invoke('vitals:start'),
    stop: () => ipcRenderer.invoke('vitals:stop'),
    onEvent: (fn) => {
      const h = (_e, ev) => fn(ev);
      ipcRenderer.on('vitals:event', h);
      return () => ipcRenderer.removeListener('vitals:event', h);
    },
  },
});
