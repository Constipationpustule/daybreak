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
const readJson = (name) => {
  try {
    return JSON.parse(fs.readFileSync(dataFile(name), "utf8"));
  } catch {
    return undefined;
  }
};
/** Saves one of the browser's data files. A hidden (test) browser keeps nothing. */
const writeJson = (name, value) => {
  if (HIDDEN) return;
  try {
    fs.writeFileSync(dataFile(name), JSON.stringify(value), { mode: 0o600 });
  } catch {}
};

const HOME = 0;
/** id -> { id, view, wc, space, targetId, title, url, fav, loading, layer } */
const tabs = new Map();
/** key -> { key, name, profile, tabIds, active, look: null | { id, state, name, by }, thumb, pinned, muted } — key 0 is the user's own Desk. */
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
/** Filled in by main.cjs: tell the window's own pages that something changed; is this tab the one the user is looking
 *  at? A profile's session has just been made (extensions are loaded into it). Say something to the user. */
const ui = { push() {}, pushSoon() {}, shows: () => false, sessionMade() {}, notice() {} };

module.exports = {
  SHELL,
  UI,
  NEWTAB,
  WELCOME,
  HISTORY,
  ERRORPAGE,
  SETTINGS,
  internal,
  enc,
  HIDDEN,
  readJson,
  writeJson,
  HOME,
  tabs,
  spaces,
  ui,
};
