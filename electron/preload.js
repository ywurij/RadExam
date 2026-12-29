const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('radexamCloudSync', {
  googleDrive: {
    getStatus: clientId => ipcRenderer.invoke('cloud-sync:google-status', clientId),
    authorize: clientId => ipcRenderer.invoke('cloud-sync:google-authorize', clientId),
    getAccessToken: clientId => ipcRenderer.invoke('cloud-sync:google-access-token', clientId),
    clear: clientId => ipcRenderer.invoke('cloud-sync:google-clear', clientId),
    fetch: request => ipcRenderer.invoke('cloud-sync:fetch', request),
  },
  oneDrive: {
    getStatus: clientId => ipcRenderer.invoke('cloud-sync:microsoft-status', clientId),
    authorize: clientId => ipcRenderer.invoke('cloud-sync:microsoft-authorize', clientId),
    getAccessToken: clientId => ipcRenderer.invoke('cloud-sync:microsoft-access-token', clientId),
    clear: clientId => ipcRenderer.invoke('cloud-sync:microsoft-clear', clientId),
    fetch: request => ipcRenderer.invoke('cloud-sync:fetch', request),
  },
});

contextBridge.exposeInMainWorld('radexamDisplay', {
  getZoomFactor: () => ipcRenderer.invoke('display:get-zoom-factor'),
  setZoomFactor: value => ipcRenderer.invoke('display:set-zoom-factor', value),
});

contextBridge.exposeInMainWorld('radexamDirect', {
  ...(process.platform === 'darwin' ? {
    inbox: (action, requestedAt) => ipcRenderer.invoke('direct:inbox', action, requestedAt),
    share: (name, bytes) => ipcRenderer.invoke('direct:share', name, bytes),
  } : {}),
  signal: (operation, ip, offer) => ipcRenderer.invoke('direct:signal', operation, ip, offer),
});
