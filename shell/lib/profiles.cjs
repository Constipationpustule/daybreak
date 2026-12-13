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
/** The question on screen, if any: { id, keys, origin, what, done, timer } */
let asking = null, askSeq = 0;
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

/** The tab and Desk of a page the user is browsing themself (not an agent's), or null. */
function ownTab(wc) {
  const t = tabs.get(wc?.id);
  const sp = t && spaces.get(t.space);
  if (!sp || sp.muted) return null;
  // A Desk created from the menu is also tracked by the daemon, as a completed user-owned Desk.
  if (sp.look && (sp.look.by !== "user" || sp.look.state !== "done")) return null;
  return { t, sp };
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
      ui.notice(T("systemMediaOff", kind));
      await openMediaAccess(kind);
      return false;
    }
  }
  return true;
}
function permit(wc, permission, done, details = {}) {
  if (ALLOWED.has(permission)) return done(true);
  if (!ASKED.has(permission)) return done(false);
  const { t, sp } = ownTab(wc) || {};
  let origin = "";
  try {
    origin = new URL(details.requestingUrl || wc.getURL()).origin;
  } catch {}
  if (!t || !/^https:|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin)) return done(false);
  const kinds = permission === "media" ? devices(details.mediaTypes || []) : [];
  if (permission === "media" && !kinds.length) return done(false);
  const wanted = kinds.length ? kinds : [permission];
  const key = (name) => `${sp.profile} ${origin} ${name}`;
  if (wanted.some((name) => perms.get(key(name)) === "block")) return done(false);
  const missing = wanted.filter((name) => !perms.has(key(name)));
  const finish = (yes) => {
    if (yes && kinds.length) systemAllows(kinds).then((ok) => done(ok && !!ownTab(wc)), () => done(false));
    else done(yes);
  };
  if (!missing.length) return finish(true);
  if (!ui.shows(t) || asking) return done(false);
  const what = missing.length > 1 ? "camera_mic" : missing[0];
  const id = ++askSeq;
  asking = { id, keys: missing.map(key), origin, what, done: finish, timer: setTimeout(() => answer(id, null), 30000) };
  ui.push();
}
/** `yes` true or false is remembered for the site; null (dismissed, or the user moved on) is a no for this once. */
function answer(id, yes) {
  const a = asking;
  if (!a || a.id !== id) return;
  asking = null;
  clearTimeout(a.timer);
  if (yes !== null) {
    for (const key of a.keys) perms.set(key, yes ? "allow" : "block");
    savePerms();
  }
  a.done(!!yes);
  ui.push();
}
/** Whatever a site is asking right now goes unanswered (a no, for this once). */
const dismiss = () => asking && answer(asking.id, null);
const question = () => asking && { id: asking.id, origin: asking.origin, what: asking.what };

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
  dismiss,
  question,
  downloads,
  downloadItems,
  addProfile,
  renameProfile,
  colorProfile,
  removeProfile,
};
