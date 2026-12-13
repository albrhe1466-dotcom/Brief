'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlayAPI', {
  stop: () => ipcRenderer.invoke('agent:stop', 'Stopped from floating widget'),
  showMain: () => ipcRenderer.invoke('app:show-main'),
  sendLiveOrbAction: (action) => ipcRenderer.invoke('live:orb-action', { action }),
  setLiveOrbExpanded: (expanded) => ipcRenderer.invoke('live:orb-expand', { expanded }),
  moveLiveOrb: (x, y) => ipcRenderer.invoke('live:orb-move', { x, y }),
  getLiveOrbPos: () => ipcRenderer.invoke('live:orb-pos'),
  onLiveOrbState: (fn) => {
    const h = (_e, p) => fn(p);
    ipcRenderer.on('live:orb-state', h);
    return () => ipcRenderer.removeListener('live:orb-state', h);
  },
  onStatus: (fn) => {
    const h = (_e, p) => fn(p);
    ipcRenderer.on('agent:status', h);
    return () => ipcRenderer.removeListener('agent:status', h);
  },
  onCursor: (fn) => {
    const h = (_e, p) => fn(p);
    ipcRenderer.on('cursor:event', h);
    return () => ipcRenderer.removeListener('cursor:event', h);
  },
  onLiveHighlight: (fn) => {
    const h = (_e, p) => fn(p);
    ipcRenderer.on('live:highlight', h);
    return () => ipcRenderer.removeListener('live:highlight', h);
  },
  onMinecraftBanner: (fn) => {
    const h = (_e, p) => fn(p);
    ipcRenderer.on('mc:banner-state', h);
    return () => ipcRenderer.removeListener('mc:banner-state', h);
  },
  stopMinecraftBuild: () => ipcRenderer.send('mc:banner-stop')
});
