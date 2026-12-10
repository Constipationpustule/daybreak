// Draws icon.svg into icon.png (1024px, transparent) with Electron, for build.sh: `Electron icon-render.cjs`.
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
app.whenReady().then(async () => {
  const w = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    transparent: true,
    frame: false,
    backgroundColor: "#00000000",
    webPreferences: { offscreen: true },
  });
  w.webContents.setZoomFactor(1);
  await w.loadURL(
    "data:text/html," +
      encodeURIComponent(
        `<html><body style="margin:0;background:transparent">${
          fs.readFileSync(path.join(__dirname, "icon.svg"), "utf8")
        }</body></html>`,
      ),
  );
  await new Promise((r) => setTimeout(r, 600));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  fs.writeFileSync(path.join(__dirname, "icon.png"), img.resize({ width: 1024, height: 1024 }).toPNG());
  app.quit();
});
