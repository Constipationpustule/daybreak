// The user's own browsing, per profile: history, the sites they visit most, bookmarks, and the address field's
// suggestions. Agents' pages are never recorded.
const { NEWTAB, HISTORY, HIDDEN, enc, readJson, writeJson, tabs, spaces } = require("./shared.cjs");
const { ENGINES, prefs, lang } = require("./prefs.cjs");
const { saving } = require("./saver.cjs");
const { profiles, profileOf, isPrivate } = require("./profiles.cjs");
const { iconData } = require("./icons.cjs");

/** "profile host" -> { profile, host, n, url, title, fav, at }, for the start page. */
const visits = {};
/** "profile url" -> { profile, url, n, title, fav, at }, oldest first. */
const history = new Map();
/** "profile url" -> { profile, url, title, fav, at } */
const bookmarks = new Map();
const bookmarkLists = new Map();
function bookmarksFor(profile) {
  if (!bookmarkLists.has(profile)) {
    bookmarkLists.set(profile, [...bookmarks.values()].filter((b) => b.profile === profile).reverse());
  }
  return bookmarkLists.get(profile);
}
let saveTimer;

function loadPlaces() {
  if (HIDDEN) return;
  Object.assign(visits, readJson("visits.json"));
  for (const h of readJson("history.json") || []) {
    if (h && typeof h.url === "string" && typeof h.profile === "string") history.set(h.profile + " " + h.url, h);
  }
  for (const b of readJson("bookmarks.json") || []) {
    if (b && typeof b.url === "string" && typeof b.profile === "string") bookmarks.set(b.profile + " " + b.url, b);
  }
}
const saveHistory = () => {
  writeJson("visits.json", visits);
  writeJson("history.json", [...history.values()]);
};

/** Our own corner of a page, where what we ask of it cannot be answered by the page's scripts. */
const OUR_WORLD = 1000;
/** The other sites a page fetched from, busiest first. */
const FETCHED_FROM = `(() => {
  const count = {};
  for (const { name } of performance.getEntriesByType("resource")) {
    const site = new URL(name).origin;
    if (site.startsWith("http") && site !== location.origin) count[site] = (count[site] || 0) + 1;
  }
  return Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 6);
})()`;
const siteKey = (profile, url) => profile + " " + URL.parse(url)?.host;
/** The other sites a page of this site fetched from when the user was last there: its next page will want them too. */
const company = (profile, url) => visits[siteKey(profile, url)]?.near || [];

/** A page of the user's own finished loading. */
function visited(t) {
  const s = spaces.get(t.space);
  if (!s || s.muted || isPrivate(s.profile) || !/^https?:/.test(t.url)) return;
  let u;
  try {
    u = new URL(t.url);
  } catch {
    return;
  }
  const v = (visits[s.profile + " " + u.host] ||= { profile: s.profile, host: u.host, n: 0 });
  v.n++;
  v.url = u.origin + "/";
  v.title = t.title || u.host;
  v.fav = t.favUrl || v.fav || "";
  v.at = Date.now();
  t.wc.executeJavaScriptInIsolatedWorld(OUR_WORLD, [{ code: FETCHED_FROM }]).then(
    (sites) => (v.near = sites),
    () => {},
  );
  const key = s.profile + " " + t.url;
  const h = history.get(key) || { profile: s.profile, url: t.url, n: 0 };
  h.n++;
  h.title = t.title || h.title || "";
  h.fav = t.favUrl || h.fav || "";
  h.at = Date.now();
  history.delete(key);
  history.set(key, h);
  if (history.size > 3000) history.delete(history.keys().next().value);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveHistory, 2000);
}
/** Forget a profile's history and most visited sites (Settings → Clear browsing data). */
function forget(profile) {
  for (const [k, h] of history) if (h.profile === profile) history.delete(k);
  for (const k of Object.keys(visits)) if (visits[k].profile === profile) delete visits[k];
  saveHistory();
}

/** Pages and bookmarks brought over from another browser, into `profile`. What is already here is kept as it is. */
function importPlaces(profile, { history: pages = [], bookmarks: marks = [] }) {
  for (const h of pages) {
    const k = profile + " " + h.url;
    if (!history.has(k)) history.set(k, { profile, url: h.url, title: h.title, n: h.n, fav: "", at: h.at });
    let u;
    try {
      u = new URL(h.url);
    } catch {
      continue;
    }
    const v = (visits[profile + " " + u.host] ||= {
      profile,
      host: u.host,
      n: 0,
      url: u.origin + "/",
      title: u.host,
      fav: "",
      at: 0,
    });
    v.n += h.n;
    if (h.at > v.at) v.at = h.at;
  }
  // Oldest first, as history always is, and no more than it ever keeps.
  const all = [...history].sort((a, b) => a[1].at - b[1].at).slice(-3000);
  history.clear();
  for (const [k, h] of all) history.set(k, h);
  for (const b of marks) {
    const k = profile + " " + b.url;
    if (!bookmarks.has(k)) bookmarks.set(k, { profile, url: b.url, title: b.title, fav: "", at: b.at });
  }
  bookmarkLists.delete(profile);
  saveHistory();
  writeJson("bookmarks.json", [...bookmarks.values()]);
}

const markKey = (t) => {
  const s = t && spaces.get(t.space);
  return s && !isPrivate(s.profile) && /^https?:/.test(t.url || "") ? s.profile + " " + t.url : null;
};
function toggleBookmark(t) {
  const k = markKey(t);
  if (!k) return;
  bookmarkLists.delete(spaces.get(t.space).profile);
  if (bookmarks.has(k)) bookmarks.delete(k);
  else {
    bookmarks.set(k, {
      profile: spaces.get(t.space).profile,
      url: t.url,
      title: t.title || t.url,
      fav: t.favUrl || "",
      at: Date.now(),
    });
  }
  writeJson("bookmarks.json", [...bookmarks.values()]);
}
function removeBookmark(profile, url) {
  if (!bookmarks.delete(profile + " " + url)) return;
  bookmarkLists.delete(profile);
  writeJson("bookmarks.json", [...bookmarks.values()]);
}

const bare = (u) => String(u).replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
/** What the address field offers for `text` typed in Desk `key`: open tabs first, then bookmarks and history. */
function suggest(text, key) {
  const typed = String(text || "").trim();
  const q = bare(typed).toLowerCase();
  const s = spaces.get(key);
  if (!q || !s) return { q: text, items: [], complete: "" };
  const items = [];
  const seen = new Set();
  const hit = (u, title) => bare(u).toLowerCase().includes(q) || (title || "").toLowerCase().includes(q);
  for (const sp of spaces.values()) {
    if (sp.profile !== s.profile || (sp.look && sp.look.state === "agent")) continue; // an agent's page is not a place to jump into
    for (const id of sp.tabIds) {
      const t = tabs.get(id);
      if (!t || t.id === s.active || !/^https?:/.test(t.url) || seen.has(t.url) || !hit(t.url, t.title)) continue;
      seen.add(t.url);
      if (items.length < 2) {
        const where = sp.key === key ? "" : sp.look?.name || sp.name;
        items.push({ kind: "tab", key: sp.key, id: t.id, url: t.url, title: t.title, fav: t.fav, where });
      }
    }
  }
  const scored = [];
  for (const h of [...[...bookmarks.values()].map((b) => ({ ...b, n: 12, mark: true })), ...history.values()]) {
    if (h.profile !== s.profile || seen.has(h.url)) continue;
    if (h.mark) seen.add(h.url);
    const b = bare(h.url).toLowerCase();
    const rank = b.startsWith(q) ? 3 : b.includes("." + q) || b.includes("/" + q) ? 2 : hit(h.url, h.title) ? 1 : 0;
    if (!rank) continue;
    const score = rank * 1000 + Math.min(h.n, 40) * 5 - Math.min(300, (Date.now() - h.at) / 864e5) - b.length / 40;
    scored.push([score, h, rank]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  for (const [, h] of scored.slice(0, 6 - items.length)) {
    items.push({ kind: "history", url: h.url, title: h.title, fav: iconData.get(h.fav) || "", mark: !!h.mark });
  }
  // What the field can finish for the user as they type: the best page that starts with it.
  const top = scored[0];
  const full = top && top[2] === 3 && !/\s/.test(typed) ? bare(top[1].url) : "";
  const site = full.split("/")[0];
  return { q: text, items, complete: site.toLowerCase().startsWith(q) ? site : full };
}

/** What typing `text` in the address field opens: an address as it is, anything else searched for. */
function toUrl(text, profile) {
  const t = String(text).trim();
  if (!t) return newTabUrl(profile);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(about|data|file|view-source):/i.test(t)) return t;
  const looksLikeHost = /^localhost(:\d+)?(\/|$)/.test(t) || /^[^/]+\.[a-z0-9-]{2,}(:\d+)?(\/|$)/i.test(t) ||
    /^\d+\.\d+\.\d+\.\d+/.test(t);
  if (!/\s/.test(t) && looksLikeHost) return (/^(localhost|\d)/.test(t) ? "http://" : "https://") + t;
  return searchUrl(t);
}
const searchUrl = (text) => ENGINES[prefs.engine] + encodeURIComponent(text);

/** The start page, carrying a profile's most visited sites and bookmarks in its address. */
function newTabUrl(profile) {
  const p = profileOf(profile);
  const options = { search: ENGINES[prefs.engine], lang: lang(), still: prefs.still, saving: saving() };
  if (p.private) return NEWTAB + "#" + enc({ private: true, ...options });
  const site = (u) => {
    try {
      return new URL(u).host;
    } catch {
      return "";
    }
  };
  const top = Object.values(visits).filter((v) => v.profile === p.id).sort((a, b) => b.n - a.n || b.at - a.at)
    .slice(0, 12).map(({ url, title, host, fav }) => ({ url, title, host, fav }));
  const marks = bookmarksFor(p.id).slice(0, 12)
    .map(({ url, title, fav }) => ({ url, title, host: site(url), fav }));
  const who = profiles.length > 1 && { profile: p.name, color: p.color };
  return NEWTAB + "#" + enc({ ...who, top, marks, ...options });
}
const historyUrl = (profile) => {
  const items = [...history.values()].filter((h) => h.profile === profile).slice(-500).reverse()
    .map(({ url, title, at }) => ({ url, title, at }));
  return HISTORY + "#" + enc({ lang: lang(), still: prefs.still, items });
};
/** The history page has no powers of its own: it asks by changing the part of its address after "#!", and is then shown again. */
function command(t, u) {
  const i = u.indexOf("#!");
  if (i < 0 || !u.startsWith(HISTORY)) return false;
  const s = spaces.get(t.space);
  if (!s || s.look || s.muted) return true;
  let c = "";
  try {
    c = decodeURIComponent(u.slice(i + 2));
  } catch {}
  if (c === "clear") { for (const [k, h] of history) if (h.profile === s.profile) history.delete(k); }
  else if (c.startsWith("del=")) history.delete(s.profile + " " + c.slice(4));
  writeJson("history.json", [...history.values()]);
  t.wc.loadURL(historyUrl(s.profile)).catch(() => {});
  return true;
}

module.exports = {
  bookmarks,
  bookmarksFor,
  loadPlaces,
  visited,
  forget,
  importPlaces,
  markKey,
  toggleBookmark,
  removeBookmark,
  company,
  suggest,
  toUrl,
  searchUrl,
  newTabUrl,
  historyUrl,
  command,
};
