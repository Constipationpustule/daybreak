import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
export const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = process.env.DAYBREAK_HOME || join(homedir(), ".daybreak");
mkdirSync(root, { recursive: true, mode: 0o700 });
export const paths = {
  root,
  profile: join(root, "profile"),
  socket: join(root, "daemon.sock"),
  lock: join(root, "daemon.lock"),
  show: join(root, "show"),
  log: join(root, "daemon.log"),
  sdk: join(app, "vendor", "browser-sdk", "index.js"),
  guide: join(app, "guide.md"),
  topics: join(app, "guide"),
};
/** The plain Chromium for the extension build: DAYBREAK_BIN, or the system's. */
export function browserBinary() {
  if (process.env.DAYBREAK_BIN) return process.env.DAYBREAK_BIN;
  if (existsSync("/usr/bin/chromium")) return "/usr/bin/chromium";
  throw new Error("no browser found; set DAYBREAK_BIN");
}
/** The Electron build of the browser, if it is installed: the app in /Applications, or a copy of Electron unpacked into browser/electron/. */
export function electronBinary() {
  if (process.env.DAYBREAK_ELECTRON) return process.env.DAYBREAK_ELECTRON;
  const inside = join("Contents", "MacOS", "Electron");
  // First the app this code is packed inside (Contents/Resources/daybreak), then the installed app, then a copy unpacked beside the source.
  return [
    join(app, "..", "..", "MacOS", "Electron"),
    join("/Applications/DayBreak.app", inside),
    join(app, "browser", "electron", "Electron.app", inside),
    join(app, "browser", "electron", "electron"),
  ].find((p) => existsSync(p)) || null;
}
/** The environment for the browser itself. This process may be Electron running as Node (the app needs no Node.js of its own); the browser must not start that way. */
export function browserEnv(extra) {
  const env = { ...process.env, ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}
/** Which browser the daemon drives: our own Electron shell when there is one, otherwise plain Chrome with the extension. */
export const engine = () => process.env.DAYBREAK_ENGINE || (electronBinary() ? "electron" : "chrome");
/**
 * Bring the browser in front of other apps, opening a window if it has none. Only for when the user asked to see it:
 * the browser otherwise refuses to come forward, and the file tells it this once is wanted.
 */
export function showBrowser(space) {
  if (process.platform === "darwin") writeFileSync(paths.show, String(Date.now()), { mode: 0o600 });
  return new Promise((ok) => {
    const s = connect(paths.socket);
    s.on("error", () => ok(false));
    s.on("connect", () => s.write(JSON.stringify({ show: space || true }) + "\n"));
    s.on("data", () => {});
    s.on("close", () => ok(true));
  });
}
