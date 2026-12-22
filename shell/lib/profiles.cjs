// Profiles (each one set of logins, shared by every Desk that uses it), what a site may use, and downloads.
const { session, systemPreferences, shell: desktop } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { HIDDEN, readJson, writeJson, tabs, spaces, ui } = require("./shared.cjs");
const { prefs, T, downloadDir, userAsked } = require("./prefs.cjs");
const { media, devices, loadDecisions, canUseDevice } = require("./permissions.cjs");

const PALETTE = ["#5b7cfa", "#e5484d", "#12a594", "#f76b15", "#8e4ec6", "#d6409f", "#3e9b4f", "#978365"];
const profiles = [{ id: "Default", name: "Personal", color: PALETTE[0] }];
const sessions = new Map();
/** Private Desks: one set of logins kept in memory only, shared by every private Desk and wiped when the last one
 *  closes. Nothing they visit is remembered, and no extension runs in them. */
const PRIVATE = {
  id: "Private",
  color: "#5d5a72",
  private: true,
  get name() {
    return T("privateProfile");
  },
};
const isPrivate = (id) => id === PRIVATE.id;
const profileOf = (id) => (isPrivate(id) ? PRIVATE : profiles.find((p) => p.id === id) || profiles[0]);
const findProfile = (want) =>
  want == null
    ? profiles[0]
    : String(want).toLowerCase() === "private"
    ? PRIVATE
    : profiles.find((p) => p.id === want) || profiles.find((p) => p.name.toLowerCase() === String(want).toLowerCase());
const saveProfiles = () => writeJson("profiles.json", profiles);
const usedBy = (id) => [...spaces.values()].filter((s) => s.profile === id).length;

// Harmless things are simply allowed. Camera, microphone, location and notifications are asked for, once per site and
// profile, and only on a page the user is looking at in a Desk of their own: an agent's page never gets them.
const ALLOWED = new Set(["fullscreen", "pointerLock", "clipboard-sanitized-write"]),
  ASKED = new Set(["media", "geolocation", "notifications"]);
/** "profile origin permission" -> "allow" | "block" */
const perms = new Map();
/** What sites have asked and the user has not answered, oldest first: { id, t, origin, wanted, done }. A page's question
 *  shows while that page is in front, and waits for it otherwise. */
const requests = [];
let requestSeq = 0;
const savedPermissions = () => [...perms].filter(([key]) => !key.startsWith(PRIVATE.id + " "));
const savePerms = () => writeJson("perms.json", savedPermissions());

/** What has been downloaded since the browser started, newest first, for the list in the toolbar. */
const downloads = [];
const downloadItems = new Map();
let downloadSeq = 0;

/** Profiles, site permissions and their names as saved. The first profile is named in the browser's language until the
 *  user names it. */
function loadProfiles() {
  const saved = HIDDEN ? null : readJson("profiles.json");
  const valid = Array.isArray(saved) && saved[0]?.id === "Default" &&
    saved.every((p) => p && typeof p.id === "string" && /^[A-Za-z0-9]+$/.test(p.id) && typeof p.name === "string");
  if (valid) profiles.splice(0, profiles.length, ...saved);
  else profiles[0].name = T("defaultProfile");
  if (!HIDDEN) loadDecisions(perms, readJson("perms.json"));
}

/** The name of a profile's session; the window's own pages live in the default profile's, their "_self". */
const partitionOf = (id) => (id === "Default" ? "_self" : "persist:profile-" + id);
/** The session (cookies, storage, cache) of a profile, made the first time it is needed. */
function sessionOf(id) {
  const p = profileOf(id);
  let s = sessions.get(p.id);
  if (s) return s;
  s = p.private
    ? session.fromPartition("private") // no "persist:": in memory only
    : p.id === "Default"
    ? session.defaultSession
    : session.fromPartition(partitionOf(p.id));
  sessions.set(p.id, s);
  ui.sessionMade(p, s);
  // Nothing may open a system panel over the user's work, and a page gets no device access just by asking.
  s.on("will-download", (_, item, from) => download(item, tabs.get(from?.id)));
  s.setPermissionRequestHandler(permit);
  // macOS shows its own picker, and what is chosen there is all a site gets. Without one (before macOS 15) there is
  // nothing to choose with, so the answer is no.
  s.setDisplayMediaRequestHandler((_, choose) => choose(null), { useSystemPicker: !HIDDEN });
  // A site asks "may I?" before it asks for real. Undecided, a camera, microphone or location on a page of the user's
  // own answers yes here, so the site goes on to ask for real (and the user is asked then); a plain no would read as
  // "blocked" and most sites would give up without asking.
  s.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (ALLOWED.has(permission)) return true;
    if (!ASKED.has(permission) || !ownTab(wc)) return false;
    let originKey;
    try {
      originKey = p.id + " " + new URL(origin).origin + " ";
    } catch {
      return false;
    }
    if (permission === "media") {
      const kinds = devices([details?.mediaType]);
      // Chromium also checks for any available media device before it knows which one it needs.
      return (kinds.length ? kinds : media).some((kind) =>
        canUseDevice(perms.get(originKey + kind), mediaStatus(kind))
      );
    }
    const had = perms.get(originKey + permission);
    return had ? had === "allow" : permission !== "notifications";
  });
  return s;
}

function download(item, tab) {
  const dir = downloadDir();
  const { name, ext } = path.parse(item.getFilename());
  let file = path.join(dir, name + ext);
  for (let i = 1; fs.existsSync(file); i++) file = path.join(dir, `${name} (${i})${ext}`);
  // The user's own download may ask where to go (Settings); an agent's never opens a panel.
  const sp = tab && spaces.get(tab.space);
  const mine = !!sp && !sp.muted && !sp.look;
  if (prefs.askDownload && mine && !HIDDEN) {
    userAsked();
    item.setSaveDialogOptions({ defaultPath: file });
  } else item.setSavePath(file);
  const d = { id: ++downloadSeq, name: path.basename(file), file, got: 0, total: item.getTotalBytes(), state: "going" };
  downloads.unshift(d);
  downloads.length = Math.min(downloads.length, 8);
  downloadItems.set(d.id, item);
  item.on("updated", () => {
    d.got = item.getReceivedBytes();
    d.total = item.getTotalBytes();
    const to = item.getSavePath();
    if (to && to !== d.file) {
      d.file = to;
      d.name = path.basename(to);
    }
    ui.pushSoon();
  });
  item.once("done", (_, state) => {
    d.state = state === "completed" ? "done" : state === "cancelled" ? "cancelled" : "failed";
    d.got = item.getReceivedBytes();
    downloadItems.delete(d.id);
    ui.push();
  });
  ui.push();
}

/** Whether a Desk is the user's own rather than an agent's. One created from the menu is also tracked by the daemon, as
 *  a completed user-owned Desk. */
const isOwn = (sp) => !sp.muted && (!sp.look || (sp.look.by === "user" && sp.look.state === "done"));
/** The tab and Desk of a page the user is browsing themself (not an agent's), or null. */
function ownTab(wc) {
  const t = tabs.get(wc?.id);
  const sp = t && spaces.get(t.space);
  return sp && isOwn(sp) ? { t, sp } : null;
}
// Always consult the running app's access. Reading the status never opens a system prompt.
function mediaStatus(kind) {
  if (process.platform !== "darwin" || HIDDEN) return "granted";
  return systemPreferences.getMediaAccessStatus(kind);
}
function systemMedia() {
  if (process.platform !== "darwin" || HIDDEN) return null;
  return Object.fromEntries(media.map((kind) => [kind, mediaStatus(kind)]));
}
function openMediaAccess(kind) {
  if (!media.includes(kind) || process.platform !== "darwin" || HIDDEN) return;
  userAsked();
  const pane = kind === "camera" ? "Camera" : "Microphone";
  return desktop.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_" + pane);
}
async function systemAllows(kinds) {
  for (const kind of kinds) {
    let state = mediaStatus(kind);
    if (state === "not-determined") {
      userAsked();
      state = (await systemPreferences.askForMediaAccess(kind)) ? "granted" : "denied";
    }
    if (state !== "granted") {
      ui.notice(T("systemMediaOff", kind), { label: T("openSystemSettings"), send: ["openMediaAccess", kind] });
      return false;
    }
  }
  return true;
}
const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
};
function permit(wc, permission, done, details = {}) {
  if (ALLOWED.has(permission)) return done(true);
  const { t, sp } = ownTab(wc) || {};
  if (permission === "display-capture") {
    if (t) userAsked();
    return done(!!t);
  }
  if (!ASKED.has(permission)) return done(false);
  const kinds = permission === "media" ? devices(details.mediaTypes || []) : [];
  if (!t) {
    // The user may be the one asking, having taken over: a page that stays silent would look broken.
    const seen = tabs.get(wc?.id);
    if (kinds.length && seen && ui.shows(seen) && spaces.get(seen.space).look?.state !== "agent") {
      ui.notice(T("agentDeskMedia"));
    }
    return done(false);
  }
  const origin = originOf(details.requestingUrl || wc.getURL());
  if (!/^https:|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin)) return done(false);
  if (permission === "media" && !kinds.length) return done(false);
  const wanted = (kinds.length ? kinds : [permission]).map((name) => ({
    name,
    key: `${sp.profile} ${origin} ${name}`,
  }));
  t.asked ??= new Map();
  for (const { name, key } of wanted) t.asked.set(key, { key, name, origin });
  const finish = (yes) => {
    if (yes && kinds.length) {
      systemAllows(kinds).then((ok) => done(ok && !!ownTab(wc)), () => done(false)).then(ui.push);
    } else done(yes);
  };
  requests.push({ id: ++requestSeq, t, origin, wanted, done: finish });
  settle();
  ui.push();
}
const undecided = ({ wanted }) => wanted.filter(({ key }) => !perms.has(key));
/** Answers every request the user's choices already decide. */
function settle() {
  for (const r of [...requests]) {
    const blocked = r.wanted.some(({ key }) => perms.get(key) === "block");
    if (blocked || !undecided(r).length) close(r, !blocked);
  }
}
function close(request, yes) {
  requests.splice(requests.indexOf(request), 1);
  request.done(yes);
}
/** `yes` true or false is remembered for the site; null (dismissed) is a no for this once. */
function answer(id, yes) {
  const r = requests.find((x) => x.id === id);
  if (!r) return;
  if (yes === null) close(r, false);
  else {
    for (const { key } of undecided(r)) perms.set(key, yes ? "allow" : "block");
    savePerms();
    settle();
  }
  ui.push();
}
/** The page has gone, or is another page now: nobody is left to hear the answer. */
function leavePage(t) {
  t.asked = null;
  for (const r of requests.filter((x) => x.t === t)) close(r, false);
}
function question() {
  const r = requests.find(({ t }) => ui.shows(t));
  if (!r) return null;
  const names = undecided(r).map(({ name }) => name);
  return { id: r.id, origin: r.origin, what: names.length > 1 ? "camera_mic" : names[0] };
}
const RANK = [...media, "geolocation", "notifications"];
/** What the page has asked to use on this visit and whether it may, for the button in the address bar. */
const siteAccess = (t) =>
  [...t?.asked?.values() || []].map((item) => ({
    ...item,
    value: perms.get(item.key) || "ask",
    system: media.includes(item.name) ? mediaStatus(item.name) : "granted",
  })).sort((a, b) => RANK.indexOf(a.name) - RANK.indexOf(b.name));
/** The user changes their mind about something the page in front has asked for. */
function setAccess(t, { key, value }) {
  if (!t?.asked?.has(key) || !["allow", "block"].includes(value)) return;
  perms.set(key, value);
  savePerms();
  settle();
  ui.push();
}

function addProfile(name) {
  const base = String(name || "").trim().slice(0, 40) || "Profile";
  let n = base;
  for (let i = 2; profiles.some((p) => p.name.toLowerCase() === n.toLowerCase()); i++) n = `${base} ${i}`;
  const p = { id: crypto.randomBytes(5).toString("hex"), name: n, color: PALETTE[profiles.length % PALETTE.length] };
  profiles.push(p);
  saveProfiles();
  ui.push();
  return p;
}
function renameProfile(arg) {
  const p = profiles.find((x) => x.id === arg?.id);
  const n = String(arg?.name || "").trim().slice(0, 40);
  if (!p || !n) return;
  p.name = n;
  saveProfiles();
  ui.push();
}
function colorProfile(arg) {
  const p = profiles.find((x) => x.id === arg?.id);
  if (!p || !PALETTE.includes(arg.color)) return;
  p.color = arg.color;
  saveProfiles();
  ui.push();
}
/** The last private Desk has closed: forget everything they did. */
async function forgetPrivate() {
  for (const k of [...perms.keys()]) if (k.startsWith(PRIVATE.id + " ")) perms.delete(k);
  const s = sessions.get(PRIVATE.id);
  if (s) await Promise.all([s.clearStorageData(), s.clearCache(), s.clearAuthCache()]).catch(() => {});
}
async function removeProfile(id) {
  const i = profiles.findIndex((x) => x.id === id);
  if (i < 1) throw new Error(T("cannotDelete"));
  if (usedBy(id)) throw new Error(T("closeSpacesFirst"));
  await sessionOf(id).clearStorageData().catch(() => {});
  sessions.delete(id);
  profiles.splice(i, 1);
  saveProfiles();
  ui.push();
  return true;
}

module.exports = {
  PALETTE,
  profiles,
  PRIVATE,
  isPrivate,
  isOwn,
  forgetPrivate,
  profileOf,
  findProfile,
  usedBy,
  loadProfiles,
  partitionOf,
  sessionOf,
  perms,
  savePerms,
  savedPermissions,
  openMediaAccess,
  systemMedia,
  answer,
  leavePage,
  question,
  siteAccess,
  setAccess,
  downloads,
  downloadItems,
  addProfile,
  renameProfile,
  colorProfile,
  removeProfile,
};
