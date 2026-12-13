// Only for the Settings page of the browser itself, which is opened in a tab of its own that can go nowhere else. Every
// call is checked again in the main process (the sender must be that tab, showing that page).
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
