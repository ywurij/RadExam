const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('lab',{
    publish:value=>ipcRenderer.invoke('offer',value),
    answer:()=>ipcRenderer.invoke('answer'),
});
