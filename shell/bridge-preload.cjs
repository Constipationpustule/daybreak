// For the hidden bridge page only: the daemon's calls go to the main process, the user's actions come back.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("bridge", {
  call: (fn, args) => ipcRenderer.invoke("spaces", fn, args),
  onHost: (fn) => ipcRenderer.on("host", (_, msg) => fn(msg)),
});
