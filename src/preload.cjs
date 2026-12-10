// Calm Summit — preload (bundled to dist/preload.js so it runs in a sandboxed renderer).
// 1) the SmartSpectra bridge that carries camera frames to the main-process SDK
// 2) a tiny API for the page to read its config (API key) from the main process
require('@smartspectra/node-sdk/preload');
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('calmSummit', {
  config: () => ipcRenderer.invoke('calm:config'),
});
