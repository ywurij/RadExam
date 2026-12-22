const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('lab',{
    visible:()=>ipcRenderer.send('qr-visible'),
    publish:value=>ipcRenderer.invoke('offer',value),
    answer:()=>ipcRenderer.invoke('answer'),
});
