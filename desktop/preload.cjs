const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bandwidthDesktop', {
  setOpacity: (opacity) => ipcRenderer.send('widget:set-opacity', opacity),
  setAlwaysOnTop: (flag) => ipcRenderer.send('widget:set-always-on-top', flag),
  openMainApp: () => ipcRenderer.send('widget:open-main-app'),
  minimizeWidget: () => ipcRenderer.send('widget:minimize'),
});
