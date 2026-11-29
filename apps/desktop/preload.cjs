'use strict'

const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('openborgLauncher', {
  connect: address => ipcRenderer.invoke('openborg:connect', address)
})
