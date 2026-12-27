// Only for two pages of the browser itself. Settings opens in a tab of its own that can go nowhere else; the introduction
// may only move in from another browser. Every call is checked again in the main process (the sender must show that page).
const { contextBridge, ipcRenderer } = require("electron");
if (location.protocol === "file:" && /\/shell\/ui\/settings\.html$/.test(location.pathname)) {
  contextBridge.exposeInMainWorld("settings", {
    get: () => ipcRenderer.invoke("settings:get"),
    onActive: (fn) => {
      ipcRenderer.on("settings:active", () => fn());
    },
    set: (key, value) => ipcRenderer.invoke("settings:set", key, value),
    run: (name, arg) => ipcRenderer.invoke("settings:run", name, arg),
  });
}
if (location.protocol === "file:" && /\/shell\/ui\/welcome\.html$/.test(location.pathname)) {
  contextBridge.exposeInMainWorld("intro", {
    browsers: () => ipcRenderer.invoke("intro:browsers"),
    icon: (browser) => ipcRenderer.invoke("intro:icon", browser),
    bring: (id, what) => ipcRenderer.invoke("intro:bring", id, what),
    openDiskAccess: () => ipcRenderer.invoke("intro:openDiskAccess"),
    startPage: () => ipcRenderer.invoke("intro:startPage"),
  });
}
