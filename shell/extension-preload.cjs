// For an extension's own pages and its worker, after the extensions library has completed `chrome` there with the APIs
// Electron leaves out. Chrome answers extensions under the name `browser` too, as a second object the library never
// sees, and many extensions ask that one first: here both names mean the completed one.
const { contextBridge } = require("electron");
if (process.type === "service-worker" || location.protocol === "chrome-extension:") {
  contextBridge.executeInMainWorld({
    func: () => {
      globalThis.browser = chrome;
    },
  });
}
