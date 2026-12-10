// For our own pages (tab strip, Desk overview, control bar): state in, user actions out. Never loaded into websites.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("browser", {
  send: (name, arg) => ipcRenderer.send("ui", name, arg),
  on: (channel, fn) => {
    if (
      ["state", "focusAddress", "openProfiles", "notice", "panelLeaving", "suggest", "found", "find", "cursor"]
        .includes(channel)
    ) ipcRenderer.on(channel, (_, data) => fn(data));
  },
});
