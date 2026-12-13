// For our own pages (tab strip, Desk overview, control bar): state in, user actions out. Never loaded into websites.
const { contextBridge, ipcRenderer } = require("electron");
// The extensions' buttons, asked of the extensions library in its own words (electron-chrome-extensions).
const actions = (partition, what, ...more) =>
  ipcRenderer.invoke("crx-msg-remote", partition, "browserAction." + what, ...more);
contextBridge.exposeInMainWorld("extensionActions", {
  list: (partition) => actions(partition, "getState"),
  press: (partition, details) => actions(partition, "activate", details),
  watch: (partition) => actions(partition, "addObserver"),
  onChange: (changed) => ipcRenderer.on("browserAction.update", () => changed()),
});
contextBridge.exposeInMainWorld("browser", {
  send: (name, arg) => ipcRenderer.send("ui", name, arg),
  on: (channel, fn) => {
    if (
      [
        "state",
        "focusAddress",
        "searchTabs",
        "openProfiles",
        "notice",
        "panelLeaving",
        "suggest",
        "found",
        "find",
        "cursor",
      ]
        .includes(channel)
    ) ipcRenderer.on(channel, (_, data) => fn(data));
  },
});
