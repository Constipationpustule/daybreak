// What our own pages are told of tabs, profiles and Desks: only what they show, and nothing of a private Desk's pages.
const { agentActs, ERRORPAGE, internal, NEWTAB, spaces, tabs } = require("./shared.cjs");
const { T } = require("./prefs.cjs");
const { profileOf } = require("./profiles.cjs");

const isNewTab = (u) => u.startsWith(NEWTAB) || u === "about:blank";
/** An address as the user sees it: pages of our own have none. */
const shownUrl = (u) => (isNewTab(u) || internal(u) ? "" : u);
const sound = (t) => {
  if (t.pending || t.wc.isDestroyed() || spaces.get(t.space)?.muted) return "";
  return t.wc.isAudioMuted()
    ? (t.wc.isCurrentlyAudible() || t.hushed ? "muted" : "")
    : t.wc.isCurrentlyAudible()
    ? "on"
    : "";
};
const tabInfo = (t) => ({
  id: t.id,
  title: shownUrl(t.url) || !isNewTab(t.url) ? t.title || t.url : T("newTab"),
  url: t.failed && t.url.startsWith(ERRORPAGE) ? t.failed.url : shownUrl(t.url),
  fav: t.fav,
  loading: t.loading,
  sound: sound(t),
  usedAt: t.usedAt || 0,
});
const profileInfo = (id) => {
  const p = profileOf(id);
  return { id: p.id, name: p.name, color: p.color, private: !!p.private };
};
/** The pictures the overview and the Desk menu already have, so each is sent to them once. */
const shotsSent = { overview: new Map(), menu: new Map() };
function shotFor(sent, key, shot) {
  if (sent.get(key) === shot) return undefined;
  sent.set(key, shot);
  return shot;
}
/** A preview can arrive after a tab switch. Never display it under another tab's title. */
function preview(s, tab, remote) {
  if (!tab) return null;
  const matches = (picture) => picture?.tabId === tab.id && picture.url === tab.url;
  const local = matches(s.thumb) ? s.thumb.data : null;
  const live = matches(remote) ? remote.thumb : null;
  return agentActs(s) ? live || local : local || live;
}
/** Every Desk as a card, in the user's own order. `said` is what the daemon says of them, `sent` whom the cards are for. */
function cards(sent, { current, order, said }) {
  const core = new Map(said.map((x) => [x.id, x]));
  const all = [...spaces.values()];
  const at = (s) => (order.indexOf(s.key) + 1) || 1e6 + s.key;
  all.sort((a, b) => at(a) - at(b));
  return all.map((s) => {
    const t = tabs.get(s.active) || tabs.get(s.tabIds[0]);
    const card = {
      key: s.key,
      state: s.look?.state || null,
      by: s.look?.by || "user",
      asks: !!s.look?.question,
      profile: profileInfo(s.profile),
      current: s.key === current,
      pinned: s.pinned,
    };
    // The shared overview, including its search and attention list, never receives private page details.
    if (card.profile.private) {
      return {
        ...card,
        name: T("privateDesk") + " " + s.key,
        tabCount: s.tabIds.length,
        tabs: [],
        shot: null,
        status: "",
        url: "",
        fav: "",
      };
    }
    const c = s.look && core.get(s.look.id);
    return {
      ...card,
      name: s.look?.name || s.name,
      status: s.look?.question?.question || s.look?.reason || c?.status || "",
      shot: shotFor(sent, s.key, preview(s, t, c)),
      url: t ? shownUrl(t.url) : "",
      fav: t?.fav || "",
      tabs: s.tabIds.map((id) => tabInfo(tabs.get(id))),
      active: s.active,
    };
  });
}
/** How many Desks an agent works in, wait for the user, or are done. */
const counts = (current) => {
  const c = { agent: 0, wait: 0, done: 0, away: 0 }; // away: waiting for the user out of their sight
  for (const s of spaces.values()) {
    const k = s.look?.state;
    if (k === "done" && s.look.by !== "agent") continue;
    if (k in c) c[k]++;
    if (k === "wait" && s.key !== current) c.away++;
  }
  return c;
};

module.exports = { cards, counts, isNewTab, profileInfo, shotsSent, tabInfo };
