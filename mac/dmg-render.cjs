// Draws dmg-background.html into dmg-background.png (680 × 440) and dmg-background@2x.png with Electron, for build.sh.
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
app.whenReady().then(async () => {
  const W = 680, H = 440;
  const w = new BrowserWindow({
    width: W * 2,
    height: H * 2,
    show: false,
    frame: false,
    webPreferences: { offscreen: true },
  });
  await w.loadFile(path.join(__dirname, "dmg-background.html"));
  w.webContents.setZoomFactor(2);
  await new Promise((r) => setTimeout(r, 700));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: W * 2, height: H * 2 });
  fs.writeFileSync(path.join(__dirname, "dmg-background@2x.png"), img.resize({ width: W * 2, height: H * 2 }).toPNG());
  fs.writeFileSync(
    path.join(__dirname, "dmg-background.png"),
    img.resize({ width: W, height: H, quality: "best" }).toPNG(),
  );
  app.quit();
});
