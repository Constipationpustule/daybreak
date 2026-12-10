let data = {};
try {
  data = JSON.parse(decodeURIComponent(location.hash.slice(1)) || "{}");
} catch {}
const LANG = I18N.pick(data.lang || navigator.language),
  t = I18N.make(LANG),
  LOCALE = LANG === "zh-CN" ? "zh-CN" : "en-US";
document.documentElement.lang = LANG;
I18N.apply(t, document);
document.title = t("history");
if (data.still) document.documentElement.classList.add("still");
const items = (Array.isArray(data.items) ? data.items : []).filter((x) => x && /^https?:\/\//.test(x.url));
const day = (at) => {
  const d = new Date(at), now = new Date();
  const days = Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()) -
      new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5,
  );
  return days === 0
    ? t("today")
    : days === 1
    ? t("yesterday")
    : d.toLocaleDateString(LOCALE, { weekday: "long", month: "long", day: "numeric" });
};
const site = (u) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};
function show() {
  const q = document.getElementById("q").value.trim().toLowerCase();
  const list = document.getElementById("list");
  list.replaceChildren();
  let last = "", n = 0;
  for (const x of items) {
    if (q && !(x.url.toLowerCase().includes(q) || (x.title || "").toLowerCase().includes(q))) continue;
    if (++n > 300) break;
    const d = day(x.at);
    if (d !== last) {
      last = d;
      const h = document.createElement("h2");
      h.textContent = d;
      list.append(h);
    }
    const a = document.createElement("a");
    a.className = "row";
    a.href = x.url;
    a.title = x.url;
    const add = (cls, text) => {
      const s = document.createElement("span");
      s.className = cls;
      s.textContent = text;
      a.append(s);
      return s;
    };
    add("t", new Date(x.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
    add("i", (site(x.url)[0] || "?").toUpperCase());
    add("n", x.title || site(x.url));
    add("h", site(x.url));
    const del = document.createElement("button");
    del.className = "x";
    del.textContent = "×";
    del.title = t("removeHistory");
    del.addEventListener("click", (e) => {
      e.preventDefault();
      location.hash = "#!del=" + encodeURIComponent(x.url);
    });
    a.append(del);
    list.append(a);
  }
  document.getElementById("none").hidden = n > 0;
  document.getElementById("none").textContent = items.length ? t("noMatch") : t("historyEmpty");
}
document.getElementById("q").addEventListener("input", show);
// After a request the browser gives this page a new address (the list as it now is): start again from it.
addEventListener("hashchange", () => {
  if (!location.hash.startsWith("#!")) location.reload();
});
let sure = 0;
const clear = document.getElementById("clear");
clear.hidden = !items.length;
clear.addEventListener("click", () => {
  if (Date.now() - sure < 4000) location.hash = "#!clear";
  else {
    sure = Date.now();
    clear.textContent = t("clickAgainClear");
    setTimeout(() => (clear.textContent = t("clearAll")), 4000);
  }
});
show();
