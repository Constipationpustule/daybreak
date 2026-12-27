// Loaded ahead of the browser to time its frames: macOS draws only what is on screen, so the windows are really shown,
// but as good as invisible, out of the pointer's reach and without taking the keyboard from anyone.
const { app, BaseWindow, BrowserWindow } = require("electron");
app.setActivationPolicy?.("accessory");
app.focus = () => {};
for (const { prototype } of [BaseWindow, BrowserWindow]) {
  const { showInactive } = prototype;
  prototype.show = prototype.showInactive = function () {
    this.setOpacity(0.02);
    this.setIgnoreMouseEvents(true);
    this.setAlwaysOnTop(true);
    showInactive.call(this);
  };
  prototype.focus = () => {};
  prototype.isFocused = () => true;
}
