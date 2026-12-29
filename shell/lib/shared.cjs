// What every part of the main process shares: the browser's own pages, its data files, and the tabs and Desks.
const { app } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const SHELL = path.join(__dirname, "..");
const UI = path.join(SHELL, "ui");
// As the browser itself writes them (a space in the path becomes %20), so a page's address can be compared with these.
const fileUrl = (name) => pathToFileURL(path.join(UI, name)).href;
const NEWTAB = fileUrl("newtab.html"),
  WELCOME = fileUrl("welcome.html"),
  HISTORY = fileUrl("history.html"),
  ERRORPAGE = fileUrl("error.html"),
  SETTINGS = fileUrl("settings.html");
const internal = (u) =>
  u.startsWith(WELCOME) || u.startsWith(HISTORY) || u.startsWith(ERRORPAGE) || u.startsWith(SETTINGS);
const enc = (v) => encodeURIComponent(JSON.stringify(v));
const HIDDEN = !!process.env.DAYBREAK_HIDDEN; // tests: never put a window on screen

const dataFile = (name) => path.join(app.getPath("userData"), name);
/** A JSON file anywhere (an editor's byte-order mark allowed), or undefined if it is missing or not JSON. */
const readJsonFile = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
};
/** One of the browser's own data files. */
const readJson = (name) => readJsonFile(dataFile(name));
/** Saves one of the browser's data files. A hidden (test) browser keeps nothing. */
const writeJson = (name, value) => {
  if (HIDDEN) return;
  try {
    fs.writeFileSync(dataFile(name), JSON.stringify(value), { mode: 0o600 });
  } catch {}
};

const ERROR_LOG_LIMIT = 1 << 20;
/** Keeps what goes wrong in the main process in the data folder (errors.log, started over once it is large). Left to
 *  itself, Electron answers an error nothing caught with a box that stops the whole browser until it is dismissed. */
function keepErrors() {
  // A terminal that has gone away is nothing to report: reporting it would only fail the same way again.
  process.stderr.on("error", () => {});
  const keep = (kind) => (error) => {
    const line = `${new Date().toISOString()} ${kind}: ${error?.stack || error}\n`;
    try {
      const file = dataFile("errors.log");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.statSync(file, { throwIfNoEntry: false })?.size > ERROR_LOG_LIMIT) fs.rmSync(file);
      fs.appendFileSync(file, line, { mode: 0o600 });
      process.stderr.write(line);
    } catch {}
  };
  process.on("uncaughtException", keep("error"));
  process.on("unhandledRejection", keep("rejection"));
}

const HOME = 0;
/** id -> { id, view, wc, space, targetId, title, url, fav, loading, layer }; one still `pending` has no page yet, so no
 *  view, wc or targetId */
const tabs = new Map();
/** The tab that shows this page. */
const tabOf = (wc) => wc && [...tabs.values()].find((t) => t.wc === wc);
/** key -> { key, name, profile, tabIds, active, look: null | { id, state, name, by, question, reason }, thumb, pinned, muted } — key 0 is the user's own Desk. */
const spaces = new Map([[HOME, {
  key: HOME,
  name: "Desk",
  profile: "Default",
  tabIds: [],
  active: null,
  look: null,
  thumb: null,
  pinned: true,
  muted: false,
}]]);
/** An agent may act in this Desk now: also while a question of its waits for the user. */
const agentActs = (s) => s?.look?.state === "agent" || !!s?.look?.question;
/** Filled in by main.cjs: tell the window's own pages that something changed; is this tab the one the user is looking
 *  at? A profile's session has just been made (extensions are loaded into it). Say something to the user, with
 *  something they can do about it if there is: `{ label, send: [what the button asks for, its argument] }`. */
const ui = { push() {}, pushSoon() {}, shows: () => false, sessionMade() {}, notice() {} };

const turns = new WeakMap();
/** DevTools commands to a page, `use(send)`, one caller at a time: a page takes a single debugger of ours. */
function withDebugger(wc, use) {
  const turn = (turns.get(wc) || Promise.resolve()).then(async () => {
    wc.debugger.attach("1.3");
    try {
      return await use((method, params) => wc.debugger.sendCommand(method, params));
    } finally {
      try {
        wc.debugger.detach();
      } catch {}
    }
  });
  turns.set(wc, turn.catch(() => {}));
  return turn;
}

module.exports = {
  withDebugger,
  UI,
  NEWTAB,
  WELCOME,
  HISTORY,
  ERRORPAGE,
  SETTINGS,
  internal,
  enc,
  HIDDEN,
  readJsonFile,
  readJson,
  writeJson,
  keepErrors,
  HOME,
  tabs,
  tabOf,
  spaces,
  agentActs,
  ui,
};
