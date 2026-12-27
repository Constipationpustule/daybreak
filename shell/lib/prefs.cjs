// Preferences from Settings, the language the browser speaks, and the search engine. Kept in ui.json.
const { app } = require("electron");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const I18N = require("../ui/strings.js");
const { HIDDEN, readJson } = require("./shared.cjs");
const { validTabWidth } = require("./tab-layout.cjs");

const ENGINES = {
  Bing: "https://www.bing.com/search?q=",
  Google: "https://www.google.com/search?q=",
  DuckDuckGo: "https://duckduckgo.com/?q=",
  Baidu: "https://www.baidu.com/s?wd=",
};
const prefs = {
  lang: "system",
  theme: "system",
  verticalTabs: false,
  collapsedTabs: false,
  tabWidth: 240,
  bookmarkBar: true,
  homeAgentAccess: true,
  startup: "restore",
  engine: "Bing",
  downloadDir: "",
  askDownload: false,
  muteAgents: true,
  notify: true,
  idleMinutes: 30,
  still: false,
  sleepTabs: true,
  saver: "low",
};
/** What each preference may be set to. */
const PREF_OK = {
  lang: (v) => ["system", ...Object.keys(I18N.LANGS)].includes(v),
  theme: (v) => ["system", "light", "dark"].includes(v),
  verticalTabs: (v) => typeof v === "boolean",
  collapsedTabs: (v) => typeof v === "boolean",
  tabWidth: validTabWidth,
  bookmarkBar: (v) => typeof v === "boolean",
  homeAgentAccess: (v) => typeof v === "boolean",
  startup: (v) => ["restore", "newtab"].includes(v),
  engine: (v) => Object.hasOwn(ENGINES, v),
  downloadDir: (v) => typeof v === "string" && (!v || path.isAbsolute(v)),
  askDownload: (v) => typeof v === "boolean",
  muteAgents: (v) => typeof v === "boolean",
  notify: (v) => typeof v === "boolean",
  idleMinutes: (v) => [0, 10, 30, 60, 120].includes(v),
  still: (v) => typeof v === "boolean",
  sleepTabs: (v) => typeof v === "boolean",
  saver: (v) => ["off", "low", "unplugged"].includes(v),
};

function loadPrefs() {
  const saved = HIDDEN ? null : readJson("ui.json");
  if (saved) {
    for (const k of Object.keys(prefs)) if (Object.hasOwn(saved, k) && PREF_OK[k](saved[k])) prefs[k] = saved[k];
  }
  resolveLang();
  return saved;
}

/** The language we speak: what Settings says, or the system's. Tests (a hidden window) speak English unless told otherwise. */
let LANG = "en", say = I18N.make("en");
const lang = () => LANG;
/** The browser's words in its current language. */
const T = (key, ...args) => say(key, ...args);
const systemLang = () => {
  try {
    return app.getPreferredSystemLanguages()[0] || app.getLocale();
  } catch {
    return "en";
  }
};
function resolveLang() {
  LANG = I18N.pick(process.env.DAYBREAK_LANG || (prefs.lang !== "system" ? prefs.lang : HIDDEN ? "en" : systemLang()));
  say = I18N.make(LANG);
}

const downloadDir = () =>
  process.env.DAYBREAK_DOWNLOADS ||
  (prefs.downloadDir && fs.existsSync(prefs.downloadDir) ? prefs.downloadDir : app.getPath("downloads"));
const tilde = (p) => (p.startsWith(os.homedir()) ? "~" + p.slice(os.homedir().length) : p);
/** Lets the focus guard open a system panel or bring the window forward: only ever right after the user asked. */
const userAsked = () => {
  try {
    if (process.env.DAYBREAK_SHOW_FILE) fs.writeFileSync(process.env.DAYBREAK_SHOW_FILE, String(Date.now()));
  } catch {}
};

module.exports = {
  ENGINES,
  prefs,
  PREF_OK,
  loadPrefs,
  lang,
  T,
  systemLang,
  resolveLang,
  downloadDir,
  tilde,
  userAsked,
};
