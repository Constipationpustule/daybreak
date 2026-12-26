let data = {};
try {
  data = JSON.parse(decodeURIComponent(location.hash.slice(1)) || "{}");
} catch {}
const LANG = I18N.pick(data.lang || navigator.language),
  t = I18N.make(LANG),
  LOCALE = LANG === "zh-CN" ? "zh-CN" : "en-US";
document.documentElement.lang = LANG;
I18N.apply(t, document);
document.title = t("newTab");
if (data.still) document.documentElement.classList.add("still");
if (data.profile && !data.private) {
  const w = document.getElementById("who");
  w.hidden = false;
  w.querySelector("i").style.background = /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : "#5b7cfa";
  w.querySelector("span").textContent = data.profile;
}
// The time, a greeting and the date; the sky outside is the one of that part of the day.
function clock() {
  const d = new Date(), h = d.getHours();
  const part = h < 5 ? "Night" : h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
  document.documentElement.dataset.part = part;
  document.getElementById("time").textContent = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  document.getElementById("hello").textContent = t("hello" + part);
  document.getElementById("date").textContent = d.toLocaleDateString(LOCALE, {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}
// The window: the sky at this time of day behind misted glass, which the pointer wipes clear.
const calm = !!data.still || matchMedia("(prefers-reduced-motion: reduce)").matches;
const dark = matchMedia("(prefers-color-scheme: dark)");
const view = document.querySelector(".sky"), picture = view.querySelector("img");
let dew, saving = !!data.saving;
/** Called by the browser when it begins to save energy, and when it stops. */
window.saveEnergy = (on) => {
  saving = on;
  dew?.hold(calm || on);
};
async function lookOut() {
  const { part } = document.documentElement.dataset;
  const name = `${part.toLowerCase()}${dark.matches ? "-dark" : ""}`, file = `sky/${name}.webp`;
  if (picture.getAttribute("src") === file) return;
  picture.src = file;
  const small = new Image();
  small.src = SMALL_SKIES[name];
  await Promise.all([picture.decode(), small.decode()]);
  const first = !dew;
  dew ??= createDew(view.querySelector("canvas"), {
    still: calm || saving,
    covers: [document.querySelector("form"), document.getElementById("who")],
  });
  dew.show(
    small,
    dark.matches
      ? { mist: "rgb(22 24 66 / 50%)", shine: 0.34, ground: [0.02, 0.03, 0.12], light: [0.6, 0.68, 1] }
      : { mist: "rgb(246 248 255 / 54%)", shine: 0.1, ground: [0.1, 0.17, 0.42], light: [1, 1, 1] },
  );
  view.classList.add("ready");
  if (first) dew.drip(2);
}
// Left alone for a minute, the page rests: only the clock stays, until the pointer or a key moves.
const REST_AFTER = 60 * 1000;
function watchRest() {
  const page = document.documentElement, input = document.querySelector("input");
  let timer;
  const stir = () => {
    page.classList.remove("rest");
    clearTimeout(timer);
    timer = setTimeout(() => page.classList.toggle("rest", !input.value), REST_AFTER);
  };
  for (const kind of ["pointerdown", "keydown", "wheel", "focus"]) addEventListener(kind, stir);
  // The browser also reports a move when the page changes under a still pointer.
  let spot;
  addEventListener("pointermove", (e) => {
    const now = `${e.screenX},${e.screenY}`;
    if (now === spot) return;
    spot = now;
    stir();
    dew?.wipe(e.clientX, e.clientY);
  });
  document.documentElement.addEventListener("pointerleave", () => dew?.lift());
  document.addEventListener("visibilitychange", stir);
  stir();
}
function tiles(box, list) { // not a variable called `top`: that name is the window's own
  const sites = document.getElementById(box);
  for (const s of Array.isArray(list) ? list : []) {
    if (!/^https?:\/\//.test(s.url)) continue;
    const a = document.createElement("a");
    a.href = s.url;
    a.title = s.title || s.host;
    const ico = document.createElement("div");
    ico.className = "ico";
    const letter = String(s.host || "?").replace(/^www\./, "")[0].toUpperCase();
    if (/^https?:/.test(s.fav || "")) {
      const im = new Image();
      im.alt = "";
      im.onerror = () => {
        ico.textContent = letter;
      };
      im.src = s.fav;
      ico.append(im);
    } else ico.textContent = letter;
    const name = document.createElement("span");
    name.textContent = String(s.host || "").replace(/^www\./, "");
    a.append(ico, name);
    a.style.setProperty("--i", sites.children.length);
    sites.append(a);
  }
  return sites.children.length;
}
if (data.private) {
  document.documentElement.classList.add("private");
  document.title = document.getElementById("hello").textContent = t("privateDesk");
  document.getElementById("time").hidden = true;
  document.getElementById("privacy").hidden = false;
} else {
  // A background start page does not need a running clock.
  let timer;
  const syncClock = () => {
    clearTimeout(timer);
    if (document.hidden) return;
    clock();
    lookOut();
    timer = setTimeout(syncClock, 60000 - Date.now() % 60000);
  };
  document.addEventListener("visibilitychange", syncClock);
  dark.addEventListener("change", lookOut);
  if (document.hidden) clock();
  else syncClock();
  const m = tiles("marks", data.marks), v = tiles("top", data.top);
  document.getElementById("marksHead").hidden = !m;
  document.getElementById("topHead").hidden = !v || !m;
  document.getElementById("none").hidden = m + v > 0;
  watchRest();
}
const search = /^https:\/\//.test(data.search || "") ? data.search : "https://www.bing.com/search?q=";
document.querySelector("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const t = document.querySelector("input").value.trim();
  if (!t) return;
  location.href = /^[a-z][a-z0-9+.-]*:\/\//i.test(t)
    ? t
    : !/\s/.test(t) && /^[^/]+\.[a-z0-9-]{2,}(:\d+)?(\/|$)/i.test(t)
    ? "https://" + t
    : search + encodeURIComponent(t);
});
