// One non-interactive child tracks the window. Web pages keep their input and their screenshots
// contain only page content. A transparent WebContentsView would still intercept mouse events.
const { BrowserWindow } = require("electron");
const path = require("node:path");
const { HIDDEN, UI } = require("./shared.cjs");

const FADE = 400;

function createAgentOverlay(parent, preload) {
  const layer = new BrowserWindow({
    parent,
    ...parent.getContentBounds(),
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    focusable: false,
    skipTaskbar: true,
    fullscreenable: false,
    hiddenInMissionControl: true,
    webPreferences: { preload, sandbox: true, contextIsolation: true },
  });
  layer.setIgnoreMouseEvents(true);
  layer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  let state = null, ready = false, fading;
  function sync() {
    if (!ready || layer.isDestroyed() || parent.isDestroyed()) return;
    clearTimeout(fading);
    if (HIDDEN || !parent.isVisible() || parent.isMinimized()) {
      if (layer.isVisible()) layer.hide();
      return;
    }
    // The page takes a moment to let the light go down.
    if (!state) return void (fading = setTimeout(() => layer.isDestroyed() || layer.hide(), FADE));
    // A background task must never raise the user's browser over another app.
    if (!layer.isVisible() && !parent.isFocused()) return;
    layer.setBounds(parent.getContentBounds());
    if (!layer.isVisible()) layer.showInactive();
  }
  // macOS moves child windows along with their parent.
  if (process.platform !== "darwin") parent.on("move", sync);
  for (const event of ["resize", "show", "hide", "minimize", "restore", "focus"]) parent.on(event, sync);
  layer.webContents.on("did-finish-load", () => {
    ready = true;
    layer.webContents.send("cursor", state);
    sync();
  });
  layer.loadFile(path.join(UI, "cursor.html"));

  return (next, press = false) => {
    if (layer.isDestroyed()) return;
    const previous = state;
    state = next;
    if (!ready || (!next && !previous)) return;
    layer.webContents.send("cursor", next && { ...next, press });
    if (!!previous !== !!next) sync();
  };
}

module.exports = { createAgentOverlay };
