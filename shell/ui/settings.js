const api = window.settings;
let S = null;
let t = I18N.make(navigator.language);
let first = true;
const $ = (s) => document.querySelector(s);
/** Build an element: attributes, listeners (on…), text, and children. `html` is only ever one of our own icons. */
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k === "html") e.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(3)) if (c != null && c !== false) e.append(c);
  return e;
}
const I = {
  general:
    `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="2.6"/><path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4"/></svg>`,
  appearance:
    `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.8"/><path d="M10 3.2v13.6A6.8 6.8 0 0 0 10 3.2z" fill="currentColor"/></svg>`,
  downloads: `<svg viewBox="0 0 20 20"><path d="M10 3.5v9M6.5 9 10 12.5 13.5 9M4.5 16h11"/></svg>`,
  privacy:
    `<svg viewBox="0 0 20 20"><path d="M10 2.8 4.2 5v4.6c0 3.4 2.4 6.2 5.8 7.6 3.4-1.4 5.8-4.2 5.8-7.6V5z"/><path d="m7.6 10 1.7 1.7 3.2-3.4"/></svg>`,
  profiles:
    `<svg viewBox="0 0 20 20"><circle cx="7.6" cy="7.4" r="2.8"/><path d="M2.8 16c.6-2.6 2.6-4.1 4.8-4.1s4.2 1.5 4.8 4.1"/><circle cx="14" cy="8.2" r="2.2"/><path d="M13.6 12c1.9 0 3.3 1.2 3.7 3.2"/></svg>`,
  extensions:
    `<svg viewBox="0 0 20 20"><path d="M8 4.2a1.8 1.8 0 0 1 3.6 0v1h2.6c.6 0 1 .4 1 1v2.6h-1a1.8 1.8 0 0 0 0 3.6h1v2.6c0 .6-.4 1-1 1h-2.6v-1a1.8 1.8 0 0 0-3.6 0v1H5.4c-.6 0-1-.4-1-1v-2.6h1a1.8 1.8 0 0 0 0-3.6h-1V6.2c0-.6.4-1 1-1H8z"/></svg>`,
  agents: `<svg viewBox="0 0 22 22">${
    [0, 45, 90, 180, 225, 270, 315].map((a) => `<path d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`).join(
      "",
    )
  }<path d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z" fill="currentColor"/></svg>`,
  shortcuts:
    `<svg viewBox="0 0 20 20"><rect x="2.8" y="5" width="14.4" height="10" rx="2.2"/><path d="M6 8.2h.01M9 8.2h.01M12 8.2h.01M15 8.2h.01M6.5 11.8h7"/></svg>`,
  about: `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.8"/><path d="M10 9v4.6M10 6.4h.01"/></svg>`,
  x: `<svg viewBox="0 0 12 12"><path d="m3 3 6 6M9 3 3 9"/></svg>`,
};
let toastTimer;
function toast(text, bad) {
  const e = $("#toast");
  e.textContent = text;
  e.classList.toggle("bad", !!bad);
  e.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => e.classList.remove("show"), 1800);
}
async function set(key, value) {
  try {
    S = await api.set(key, value);
    render();
  } catch (e) {
    toast(String(e.message || e), true);
  }
}
async function run(name, arg) {
  try {
    const { result, ...next } = await api.run(name, arg);
    S = next;
    render();
    if (result?.error) toast(result.error, true);
    return result;
  } catch (e) {
    toast(String(e.message || e), true);
  }
}
// ---- controls
const row = (label, note, ...ctl) =>
  h(
    "div",
    { class: "row", "data-find": [label, note].join(" ").toLowerCase() },
    h("div", { class: "lbl" }, h("b", { text: label }), note && h("small", { text: note })),
    ctl.length ? h("div", { class: "ctl" }, ctl) : null,
  );
const stack = (label, note, ...body) =>
  h(
    "div",
    { class: "row stack", "data-find": [label, note].join(" ").toLowerCase() },
    h("div", { class: "lbl" }, h("b", { text: label }), note && h("small", { text: note })),
    body,
  );
const select = (value, options, on, label) => {
  const s = h(
    "select",
    { "aria-label": label, onchange: () => on(s.value) },
    options.map(([v, l]) => h("option", { value: v, text: l })),
  );
  s.value = String(value);
  return h("div", { class: "sel" }, s);
};
const toggle = (on, change, label) =>
  h("button", {
    class: "switch",
    role: "switch",
    "aria-checked": String(!!on),
    "aria-label": label,
    onclick: () => change(!on),
  });
const btn = (text, onclick, kind = "") => h("button", { class: "btn " + kind, onclick }, text);
const radios = (value, options, on) =>
  h(
    "div",
    { class: "radios", role: "radiogroup" },
    options.map(([v, l]) =>
      h(
        "button",
        {
          class: "radio" + (v === value ? " on" : ""),
          role: "radio",
          "aria-checked": String(v === value),
          onclick: () => on(v),
        },
        h("i"),
        h("span", { text: l }),
      )
    ),
  );
const site = (origin) => {
  try {
    return new URL(origin).host.replace(/^www\./, "");
  } catch {
    return origin;
  }
};
const face = (p, button) => {
  const e = h(button ? "button" : "span", { class: "avatar", text: (p.name.trim()[0] || "?").toUpperCase() });
  e.style.setProperty("--c", p.color);
  return e;
};
// ---- what is kept between renders
const clear = { history: true, cookies: false, cache: true, profile: null, sure: 0 };
/** The import form, kept between renders: which profile comes from where, into which of ours, with what. */
const imp = {
  from: "",
  into: "new",
  what: { cookies: true, bookmarks: true, history: true, extensions: true },
  busy: false,
  done: null,
};
const WHAT = [
  ["cookies", "iCookies", "iCookiesNote"],
  ["bookmarks", "iBookmarks", "iBookmarksNote"],
  ["history", "iHistory", "iHistoryNote"],
  ["extensions", "iExtensions", "iExtensionsNote"],
];
const recheck = () => btn(t("sRecheck"), () => refresh(true), "recheck");
function permissionName({ permission, profile, value }) {
  const status = S.systemMedia?.[permission];
  const labels = [t("sPermName", permission)];
  if (S.profiles.length > 1) labels.push(S.profiles.find((p) => p.id === profile)?.name || profile);
  if (value === "allow" && status && status !== "granted") labels.push("macOS · " + t("sAccess", status));
  return labels.join(" · ");
}
function mediaCard() {
  if (!S.systemMedia) return [];
  return [[
    row(t("sSystemMedia"), t("sSystemMediaNote"), recheck()),
    ...Object.entries(S.systemMedia).map(([kind, status]) =>
      row(
        t("sPermName", kind),
        "",
        h("span", { class: "tag access " + status, text: t("sAccess", status) }),
        btn(t("sImportGrant"), () => run("openMediaAccess", kind)),
      )
    ),
  ]];
}
/** Moving in from another browser, read as one sentence: from this profile, into that one, bringing these. */
function importCard() {
  const head = h(
    "div",
    { class: "head", "data-find": (t("sImport") + " " + t("sImportNote") + " chrome edge brave arc").toLowerCase() },
    h("div", { class: "lbl" }, h("b", { text: t("sImport") }), h("small", { text: t("sImportNote") })),
    recheck(),
  );
  const locked = S.importsBlocked.length > 0 &&
    h(
      "div",
      { class: "ilocked" },
      h(
        "div",
        {},
        h("b", { text: t("sImportLocked", S.importsBlocked.join(S.lang === "zh-CN" ? "、" : ", ")) }),
        h("small", { text: t("sImportLockedNote") }),
      ),
      h(
        "div",
        { class: "ctl" },
        btn(t("sImportGrant"), () => run("openDiskAccess")),
        btn(t("sImportReopen"), () => run("relaunch")),
      ),
    );
  if (!S.imports.length) return [head, locked || h("div", { class: "empty", text: t("sImportNone") })];
  if (!S.imports.some((p) => p.id === imp.from)) {
    imp.from = S.imports[0].id;
    imp.done = null;
  }
  const src = S.imports.find((p) => p.id === imp.from);
  if (imp.into !== "new" && !S.profiles.some((p) => p.id === imp.into)) imp.into = "new";
  const into = imp.into === "new" ? src.name : S.profiles.find((p) => p.id === imp.into).name;
  /** A row like every other in Settings, with a wider menu. */
  const pick = (label, note, ctl) => {
    const r = row(label, note, ctl);
    r.classList.add("ipick");
    return r;
  };
  const go = btn(imp.busy ? t("sImporting") : t("sImportBtn"), async () => {
    if (imp.busy || !WHAT.some(([k]) => imp.what[k])) return;
    imp.busy = true;
    imp.done = null;
    render();
    const r = await run("importBrowser", { id: imp.from, into: imp.into, what: imp.what });
    imp.busy = false;
    if (r) {
      imp.into = r.profile;
      imp.done = r;
    }
    render();
  }, "primary");
  if (imp.busy || !WHAT.some(([k]) => imp.what[k])) go.setAttribute("disabled", "");
  const done = imp.done;
  return [
    head,
    locked,
    pick(
      t("sImportFrom"),
      t("sImportFromNote", S.imports.length),
      select(
        imp.from,
        S.imports.map((p) => [p.id, `${p.browser} · ${p.name}${p.email ? "  (" + p.email + ")" : ""}`]),
        (v) => {
          imp.from = v;
          imp.done = null;
          render();
        },
        t("sImportFrom"),
      ),
    ),
    pick(
      t("sImportInto"),
      t("sImportIntoNote"),
      select(
        imp.into,
        [["new", t("sImportNew", src.name)], ...S.profiles.map((x) => [x.id, x.name])],
        (v) => {
          imp.into = v;
          imp.done = null;
          render();
        },
        t("sImportInto"),
      ),
    ),
    stack(
      t("sImportWhat"),
      "",
      h(
        "div",
        { class: "igrid" },
        WHAT.map(([k, l, n]) =>
          h(
            "button",
            {
              class: "check" + (imp.what[k] ? " on" : ""),
              role: "checkbox",
              "aria-checked": String(!!imp.what[k]),
              onclick: () => {
                imp.what[k] = !imp.what[k];
                render();
              },
            },
            h("i"),
            h("span", {}, h("b", { text: t(l) }), h("small", { text: t(n) })),
          )
        ),
      ),
    ),
    done &&
    h(
      "div",
      { class: "idone" + (done.noKey ? " warn" : "") },
      h("b", { text: t("sImportDone", into) }),
      h("small", {
        text: t("sImported", done) + (done.noKey ? " " + t("sImportNoKey") : "") +
          (done.failed ? t("sExtPartial", done.failed) : ""),
      }),
      btn(t("sImportOpen", into), () => run("newDesk", done.profile)),
    ),
    h(
      "div",
      { class: "ifoot" },
      h(
        "span",
        { class: "route" },
        face({ name: src.browser, color: BROWSER_COLOR[src.browser] || "#888" }),
        h("span", { text: src.browser + " · " + src.name }),
        h("i", { class: "arrow", text: "→" }),
        face({ name: into, color: imp.into === "new" ? "#8a8f98" : S.profiles.find((p) => p.id === imp.into).color }),
        h("span", { text: "DayBreak · " + into }),
      ),
      go,
    ),
  ];
}
const BROWSER_COLOR = { Chrome: "#1a73e8", Edge: "#0c8484", Brave: "#fb542b", Arc: "#e5484d", Chromium: "#4a7bd0" };
const extensionImport = { source: "", busy: false, result: null };
function extensionSource() {
  const ext = extensionImport;
  if (!S.imports.some((p) => p.id === ext.source)) {
    ext.source = S.imports[0]?.id || "";
    ext.result = null;
  }
  if (!ext.source) {
    const blocked = S.importsBlocked;
    return row(
      t("sExtImport"),
      blocked.length ? t("sImportLocked", blocked.join(", ")) : t("sImportNone"),
      blocked.length > 0 && btn(t("sImportGrant"), () => run("openDiskAccess")),
      recheck(),
    );
  }
  const pick = select(ext.source, S.imports.map((p) => [p.id, p.browser + " · " + p.name]), (v) => {
    ext.source = v;
    ext.result = null;
    render();
  }, t("sExtImport"));
  const start = btn(t(ext.busy ? "sImporting" : "sExtImportBtn"), async () => {
    if (imp.busy) return;
    imp.busy = ext.busy = true;
    ext.result = null;
    render();
    ext.result = await run("importExtensions", ext.source);
    imp.busy = ext.busy = false;
    render();
  }, "primary");
  start.disabled = pick.querySelector("select").disabled = imp.busy;
  return stack(
    t("sExtImport"),
    t("sExtImportNote"),
    h("div", { class: "ext-source" }, pick, start),
    ext.result && h("small", { role: "status", text: t("sExtResult", ext.result) }),
  );
}
/** The extensions that are here, each with a switch, its options and a way to remove it. */
function extensionCard() {
  return [
    extensionSource(),
    row(t("sExtStore"), t("sExtStoreNote"), btn(t("sExtStoreOpen"), () => run("openStore"))),
    row(t("sExtAdd"), t("sExtNote"), btn(t("sExtLoad"), () => run("loadExtension"))),
    S.extensions.length
      ? h(
        "div",
        { class: "list" },
        S.extensions.map((x) =>
          h(
            "div",
            {
              class: "item ext" + (x.enabled ? "" : " off"),
              "data-find": (x.name + " " + x.description).toLowerCase(),
            },
            x.icon ? h("img", { class: "eicon", src: x.icon, alt: "" }) : face({ name: x.name, color: "#8a8f98" }),
            h(
              "div",
              { class: "what" },
              h("b", { text: x.name + (x.version ? "  " + x.version : "") }),
              h("small", {
                class: x.error ? "bad" : "",
                text: x.error ? t("sExtFailed", x.name, x.error) : x.description,
              }),
            ),
            x.options && x.enabled && btn(t("sExtOptions"), () => run("extensionOptions", x.id)),
            h("button", {
              class: "x",
              title: t("sExtRemove"),
              "aria-label": t("sExtRemove"),
              html: I.x,
              onclick: () => run("removeExtension", x.id),
            }),
            toggle(x.enabled, (v) => run("setExtension", { id: x.id, on: v }), t("sExtOn")),
          )
        ),
      )
      : h("div", { class: "empty", text: t("sExtNone") }),
  ];
}
let copied = 0;
function sections() {
  const P = S.prefs;
  const multi = S.profiles.length > 1;
  const langs = [["system", t("sSystemLang", S.systemLangName)], ...Object.entries(I18N.NAMES)];
  const idle = [[0, t("sNever")], [10, t("sMinutes", 10)], [30, t("sMinutes", 30)], [60, t("sHour")], [
    120,
    t("sHours", 2),
  ]];
  if (!S.profiles.some((p) => p.id === clear.profile)) clear.profile = S.profiles[0].id;
  const checks = [["history", "sWhatHistory", "sWhatHistoryNote"], [
    "cookies",
    "sWhatCookies",
    "sWhatCookiesNote",
  ], ["cache", "sWhatCache", "sWhatCacheNote"]];
  const clearBtn = btn(
    clear.sure && Date.now() - clear.sure < 4000 ? t("sClearSure") : t("sClearBtn"),
    async () => {
      if (!checks.some(([k]) => clear[k])) return toast(t("sNothingChosen"), true);
      if (!clear.sure || Date.now() - clear.sure > 4000) {
        clear.sure = Date.now();
        render();
        setTimeout(() => {
          if (clear.sure && Date.now() - clear.sure >= 4000) {
            clear.sure = 0;
            render();
          }
        }, 4100);
        return;
      }
      clear.sure = 0;
      await run("clearData", {
        profile: clear.profile,
        history: clear.history,
        cookies: clear.cookies,
        cache: clear.cache,
      });
      toast(t("sCleared"));
    },
    "danger" + (clear.sure && Date.now() - clear.sure < 4000 ? " sure" : ""),
  );
  const sayLine = t("sTryLine");
  return [
    {
      id: "general",
      title: t("sGeneral"),
      cards: [[
        row(t("sLanguage"), t("sLanguageNote"), select(P.lang, langs, (v) => set("lang", v), t("sLanguage"))),
        row(
          t("sEngine"),
          t("sEngineNote"),
          select(S.engine, S.engines.map((e) => [e, e]), (v) => set("engine", v), t("sEngine")),
        ),
        stack(
          t("sStartup"),
          t("sStartupNote"),
          radios(P.startup, [["restore", t("sRestore")], ["newtab", t("sNewTabPage")]], (v) => set("startup", v)),
        ),
        row(t("sSleep"), t("sSleepNote"), toggle(P.sleepTabs, (v) => set("sleepTabs", v), t("sSleep"))),
        stack(
          t("sSaver"),
          t("sSaverNote"),
          radios(
            P.saver,
            [["low", t("sSaverLow")], ["unplugged", t("sSaverUnplugged")], ["off", t("sSaverOff")]],
            (v) => set("saver", v),
          ),
        ),
      ]],
    },
    {
      id: "appearance",
      title: t("sAppearance"),
      cards: [[
        stack(
          t("sTheme"),
          t("sThemeNote"),
          h(
            "div",
            { class: "tiles" },
            [["system", t("sSystem")], ["light", t("sLight")], ["dark", t("sDark")]].map(([v, l]) =>
              h(
                "button",
                {
                  class: "tile" + (P.theme === v ? " on" : ""),
                  "aria-pressed": String(P.theme === v),
                  onclick: () => set("theme", v),
                },
                h("span", { class: "pv " + v }, h("i"), h("i")),
                h("span", { text: l }),
              )
            ),
          ),
        ),
        row(
          t("sTabPosition"),
          t("sTabPositionNote"),
          radios(P.verticalTabs, [[false, t("sHorizontal")], [true, t("sVertical")]], (v) => set("verticalTabs", v)),
        ),
        row(t("sMotion"), t("sMotionNote"), toggle(P.still, (v) => set("still", v), t("sMotion"))),
        row(
          t("sBar"),
          t("sBarNote"),
          h("span", { class: "tag", text: S.barMoved ? t("sBarMoved") : t("sBarCentered") }),
          S.barMoved && btn(t("sReset"), () => run("resetBar")),
        ),
      ]],
    },
    {
      id: "downloads",
      title: t("sDownloads"),
      cards: [[
        row(
          t("sLocation"),
          t("sLocationNote"),
          h(
            "div",
            { class: "path" },
            h("code", { text: S.downloadDirShown, title: S.downloadDir }),
            btn(t("sShow"), () => run("showDownloads")),
            btn(t("sChange"), () => run("chooseDownloadDir")),
          ),
        ),
        row(t("sAsk"), t("sAskNote"), toggle(P.askDownload, (v) => set("askDownload", v), t("sAsk"))),
      ]],
    },
    {
      id: "privacy",
      title: t("sPrivacy"),
      cards: [...mediaCard(), [
        stack(
          t("sClearData"),
          t("sClearDataNote") + " " + t("sCookieNote"),
          multi &&
            h(
              "div",
              { class: "ctl" },
              h("span", { class: "tag", text: t("sProfileLabel") }),
              select(clear.profile, S.profiles.map((p) => [p.id, p.name]), (v) => {
                clear.profile = v;
                render();
              }, t("sProfileLabel")),
            ),
          h(
            "div",
            {},
            checks.map(([k, l, n]) =>
              h(
                "button",
                {
                  class: "check" + (clear[k] ? " on" : ""),
                  role: "checkbox",
                  "aria-checked": String(!!clear[k]),
                  onclick: () => {
                    clear[k] = !clear[k];
                    clear.sure = 0;
                    render();
                  },
                },
                h("i"),
                h("span", {}, h("b", { text: t(l) }), h("small", { text: t(n) })),
              )
            ),
          ),
          h("div", { class: "ctl", style: "justify-content:flex-end" }, clearBtn),
        ),
      ], [
        h(
          "div",
          { class: "head", "data-find": (t("sPerms") + " " + t("sPermsNote")).toLowerCase() },
          h("div", { class: "lbl" }, h("b", { text: t("sPerms") }), h("small", { text: t("sPermsNote") })),
          !!S.perms.length && btn(t("sForgetAll"), () => run("forgetAllPerms")),
        ),
        S.perms.length
          ? h(
            "div",
            { class: "list" },
            S.perms.map((p) =>
              h(
                "div",
                {
                  class: "item",
                  "data-find": (site(p.origin) + " " + t("sPermName", p.permission)).toLowerCase(),
                },
                h("span", { class: "site", text: (site(p.origin)[0] || "?").toUpperCase() }),
                h(
                  "div",
                  { class: "what" },
                  h("b", { text: site(p.origin) }),
                  h("small", { text: permissionName(p) }),
                ),
                h(
                  "div",
                  { class: "seg" },
                  [["allow", t("allow")], ["block", t("block")]].map(([v, l]) =>
                    h("button", {
                      class: p.value === v ? "on" : "",
                      "aria-pressed": String(p.value === v),
                      onclick: () => run("setPerm", { key: p.key, value: v }),
                    }, l)
                  ),
                ),
                h("button", {
                  class: "x",
                  title: t("sForget"),
                  "aria-label": t("sForget"),
                  html: I.x,
                  onclick: () => run("forgetPerm", p.key),
                }),
              )
            ),
          )
          : h("div", { class: "empty", text: t("sPermsEmpty") }),
      ]],
    },
    {
      id: "profiles",
      title: t("sProfiles"),
      cards: [[
        h(
          "div",
          { class: "head", "data-find": (t("sProfiles") + " " + t("sProfilesNote")).toLowerCase() },
          h("div", { class: "lbl" }, h("small", { text: t("sProfilesNote") })),
        ),
        h(
          "div",
          { class: "list" },
          S.profiles.map((p) => {
            const av = face(p, true);
            av.title = t("changeColour");
            av.setAttribute("aria-label", t("changeColour"));
            av.addEventListener("click", () =>
              run("colorProfile", {
                id: p.id,
                color: S.palette[(S.palette.indexOf(p.color) + 1) % S.palette.length],
              }));
            const name = h("input", {
              class: "name",
              value: p.name,
              maxlength: "40",
              "aria-label": t("profileName"),
            });
            name.addEventListener("change", () => {
              if (name.value.trim()) run("renameProfile", { id: p.id, name: name.value });
              else name.value = p.name;
            });
            name.addEventListener("keydown", (e) => {
              if (e.key === "Enter") name.blur();
            });
            const del = !p.isDefault && btn(t("deleteProfile"), function () {
              if (this.dataset.sure) run("deleteProfile", p.id);
              else {
                this.dataset.sure = 1;
                this.classList.add("sure");
                this.textContent = t("deleteLogins");
                setTimeout(() => render(), 3500);
              }
            }, "danger");
            if (del && p.spaces) {
              del.setAttribute("disabled", "");
              del.title = t("closeSpacesFirst");
            }
            return h(
              "div",
              { class: "item", "data-find": p.name.toLowerCase() },
              av,
              name,
              h("span", {
                class: "tag",
                text: (p.isDefault ? t("sDefaultTag") + " · " : "") + t("sInUse", p.spaces),
              }),
              del,
            );
          }),
        ),
        (() => {
          const input = h("input", {
            maxlength: "40",
            placeholder: t("newProfilePh"),
            "aria-label": t("newProfilePh"),
          });
          return h(
            "form",
            {
              class: "addp",
              onsubmit: (e) => {
                e.preventDefault();
                const v = input.value.trim();
                if (v) run("addProfile", v);
              },
            },
            input,
            h("button", { class: "btn primary", type: "submit" }, t("add")),
          );
        })(),
      ], importCard()],
    },
    {
      id: "extensions",
      title: t("sExtensions"),
      cards: [extensionCard()],
    },
    {
      id: "agents",
      title: t("sAgents"),
      cards: [[
        row(t("sDeskAccess"), t("sDeskAccessNote"), recheck()),
        ...S.agents.desks.map((desk) => {
          const control = toggle(
            desk.allowed,
            (allowed) => run("setDeskAccess", { key: desk.key, allowed }),
            t("sAllowAgent", desk.name),
          );
          control.dataset.desk = desk.key;
          const note = !desk.allowed ? t("sUserOnly") : desk.working ? t("agentInControl") : t("sAgentAllowed");
          return row(desk.name, desk.profile + " · " + note, control);
        }),
      ], [
        row(
          t("sIdle"),
          t("sIdleNote"),
          select(P.idleMinutes, idle, (v) => set("idleMinutes", Number(v)), t("sIdle")),
        ),
        row(
          t("sNotify"),
          t("sNotifyNote"),
          btn(t("sImportGrant"), () => run("openNotifications")),
          toggle(P.notify, (v) => set("notify", v), t("sNotify")),
        ),
        row(
          t("sMuteAgents"),
          t("sMuteAgentsNote"),
          toggle(P.muteAgents, (v) => set("muteAgents", v), t("sMuteAgents")),
        ),
      ], [
        row(t("sSkill"), t(S.agents.skillInstalled ? "sSkillInstalled" : "sSkillNone")),
        row(t("sCommand"), S.agents.command, h("kbd", { text: "daybreak skill" })),
        stack(
          t("sTry"),
          "",
          h(
            "div",
            { class: "say" },
            h("q", { text: sayLine }),
            btn(Date.now() - copied < 1600 ? t("sCopied") : t("sCopy"), async () => {
              await run("copy", sayLine);
              copied = Date.now();
              render();
              setTimeout(render, 1700);
            }, "primary"),
          ),
        ),
        row(t("sIntro"), t("sIntroNote"), btn(t("sShowIntro"), () => run("showIntro"))),
      ]],
    },
    {
      id: "shortcuts",
      title: t("sShortcuts"),
      cards: [[
        h(
          "div",
          { class: "keys", "data-find": t("sShortcuts").toLowerCase() },
          h(
            "div",
            {},
            h("h3", { text: t("sKeysTabs") }),
            [
              ["kNewTab", "⌘T"],
              ["kClose", "⌘W"],
              ["kReopen", "⇧⌘T"],
              ["kSearchTabs", "⇧⌘A"],
              ["kNext", "⌃⇥"],
              ["kPrev", "⌃⇧⇥"],
              ["kTabN", "⌘1–8"],
              ["kLast", "⌘9"],
              ["kNewSpace", "⇧⌘N"],
              ["kNewPrivate", "⇧⌘P"],
            ].map(key),
            h("h3", { text: t("sKeysAgents") }),
            [["kSpaces", "⌥S"], ["kToggle", "⇧⌘Y"], ["kSettings", "⌘,"]].map(key),
          ),
          h(
            "div",
            {},
            h("h3", { text: t("sKeysPage") }),
            [
              ["kAddress", "⌘L"],
              ["kFind", "⌘F"],
              ["kReload", "⌘R"],
              ["kHard", "⇧⌘R"],
              ["kBackFwd", "⌘[ ⌘]"],
              ["kBookmark", "⌘D"],
              ["kHistory", "⌘Y"],
              ["kPrint", "⌘P"],
              ["kZoom", "⌘+ ⌘− ⌘0"],
            ].map(key),
          ),
        ),
      ]],
    },
    {
      id: "about",
      title: t("sAbout"),
      cards: [[
        h(
          "div",
          { class: "about", "data-find": "daybreak electron chromium licence license version" },
          (() => {
            const im = h("img", { src: "../../mac/icon.png", alt: "" });
            im.addEventListener("error", () => im.remove());
            return im;
          })(),
          h(
            "div",
            {},
            h("b", { text: "DayBreak" }),
            h("span", { text: t("sVersion", S.about.version) }),
            h("small", { text: t("sBuiltOn", S.about.electron, S.about.chrome) }),
            h("small", { text: t("sSdk") }),
          ),
        ),
        row(
          t("sData"),
          t("sDataNote"),
          h(
            "div",
            { class: "path" },
            h("code", { text: S.about.dataShown, title: S.about.data }),
            btn(t("sReveal"), () => run("revealData")),
          ),
        ),
      ]],
    },
  ];
  function key([label, keys]) {
    return h(
      "div",
      { class: "key" },
      h("span", { text: t(label) }),
      h("span", { class: "k" }, keys.split(" ").map((k) => h("kbd", { text: k }))),
    );
  }
}
let spy;
function render() {
  t = I18N.make(S.lang);
  document.documentElement.lang = S.lang;
  I18N.apply(t, document);
  document.title = t("sTitle");
  document.documentElement.classList.toggle("still", !!S.prefs.still);
  const main = $("#main"), top = main.scrollTop;
  const list = sections();
  const content = $("#content");
  content.classList.toggle("enter", first);
  content.replaceChildren(
    ...list.map((s, i) =>
      h(
        "section",
        { id: s.id, style: `--i:${i}` },
        h("h2", { html: I[s.id] }, h("span", { text: s.title })),
        s.cards.map((c) => h("div", { class: "card" }, c)),
      )
    ),
  );
  const nav = $("#nav");
  const was = nav.querySelector(".on")?.dataset.id;
  nav.replaceChildren(
    ...list.map((s) =>
      h("button", {
        "data-id": s.id,
        class: s.id === (was || list[0].id) ? "on" : "",
        html: I[s.id],
        onclick: () => go(s.id),
      }, h("span", { text: s.title }))
    ),
  );
  if (first) {
    first = false;
    const want = location.hash.slice(1);
    if (want && $("#" + CSS.escape(want))) requestAnimationFrame(() => go(want, true));
  } else main.scrollTop = top;
  filter();
  spy?.disconnect();
  spy = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) mark(e.target.id);
  }, { root: main, rootMargin: "-10% 0px -70% 0px" });
  for (const s of content.children) spy.observe(s);
}
function mark(id) {
  for (const b of $("#nav").children) b.classList.toggle("on", b.dataset.id === id);
}
function go(id, instant) {
  const s = $("#" + CSS.escape(id));
  if (!s) return;
  mark(id);
  history.replaceState(null, "", "#" + id);
  s.scrollIntoView({
    behavior: instant || document.documentElement.classList.contains("still") ? "auto" : "smooth",
    block: "start",
  });
}
/** Search: keep the rows (and sections) whose words match; the section's own title matches all its rows. */
function filter() {
  const q = $("#q").value.trim().toLowerCase();
  let any = false;
  for (const s of $("#content").children) {
    const title = s.querySelector("h2").textContent.toLowerCase();
    const rows = s.querySelectorAll("[data-find]");
    let n = 0;
    for (const r of rows) {
      const ok = !q || title.includes(q) || r.dataset.find.includes(q) || r.textContent.toLowerCase().includes(q);
      r.hidden = !ok;
      if (ok) n++;
    }
    for (const c of s.querySelectorAll(".card")) {
      c.hidden = !!q && ![...c.querySelectorAll("[data-find]")].some((r) => !r.hidden);
    }
    s.hidden = !!q && !n;
    if (!s.hidden) any = true;
    $(`#nav [data-id="${s.id}"]`)?.classList.toggle("dim", s.hidden);
  }
  $("#none").hidden = any;
}
$("#q").addEventListener("input", filter);
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "f") {
    e.preventDefault();
    $("#q").focus();
    $("#q").select();
  }
});
async function refresh(manual = false) {
  if (imp.busy) return;
  const previous = S;
  try {
    const next = await api.get();
    if (S !== previous || imp.busy) return;
    // Leave an edit or a selection alone when switching back without any changes.
    if (JSON.stringify(next) !== JSON.stringify(S)) {
      S = next;
      render();
    }
    if (manual) toast(t("sRechecked"));
  } catch (e) {
    toast(String(e.message || e), true);
  }
}
if (api) {
  api.onActive(() => refresh());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  refresh();
} else {
  t = I18N.make(navigator.language);
  I18N.apply(t, document);
  document.body.replaceChildren(h("div", { id: "off", text: t("sOpenFromMenu") }));
}
