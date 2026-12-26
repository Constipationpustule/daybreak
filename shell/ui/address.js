// The address field: it shows the site plainly until it is clicked, and suggests where to go as the user types.
window.createAddress = function ({ $, send, t, overlaySync }) {
  const { el, favicon, txt } = window.parts;
  const FIND = `<svg viewBox="0 0 20 20"><circle cx="9" cy="9" r="4.75"/><path d="m12.5 12.5 3.25 3.25"/></svg>`;
  const GLOBE =
    `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.5"/><path d="M3.5 10h13M10 3.5c2 2 2 11 0 13M10 3.5c-2 2-2 11 0 13"/></svg>`;
  const bare = (u) => String(u || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  const isAddr = (t) => {
    t = t.trim();
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ||
      (!/\s/.test(t) && /^([^/]+\.[a-z0-9-]{2,}|localhost|\d+\.\d+\.\d+\.\d+)(:\d+)?(\/|$)/i.test(t));
  };
  /** The address on show, and the engine a search goes to. */
  let shownUrl, engine = "";

  // ---- suggestions: what you typed, tabs already open, pages you have been to ----
  const omni = { open: false, items: [], sel: -1, typed: "" };
  let deleting = false;
  function omniClose() {
    omni.open = false;
    omni.items = [];
    omni.sel = -1;
    if (!$("#omni").hidden) {
      $("#omni").hidden = true;
      overlaySync();
    }
  }
  function omniPaint() {
    const box = $("#omni");
    box.classList.toggle("fresh", box.hidden && omni.open);
    box.hidden = !omni.open;
    overlaySync();
    if (!omni.open) return; // rows arrive one after another only as the list opens
    box.replaceChildren(...omni.items.map((it, i) => {
      const row = el(
        "div",
        "sug" + (i === omni.sel ? " on" : ""),
        `<span class="fav"></span><span class="st"></span><span class="su"></span><span class="tag"></span>`,
      );
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", i === omni.sel);
      const set = (c, v) => (row.querySelector(c).textContent = v);
      if (it.kind === "ask") {
        const addr = isAddr(omni.typed);
        row.querySelector(".fav").innerHTML = addr ? GLOBE : FIND;
        set(".st", omni.typed.trim());
        set(".tag", addr ? t("open") : t("searchWith", engine));
      } else {
        favicon(row.querySelector(".fav"), it.url, it.fav);
        set(".st", it.title || bare(it.url));
        set(".su", bare(it.url));
        set(
          ".tag",
          it.kind === "tab" ? (it.where ? t("switchTabIn", it.where) : t("switchTab")) : it.mark ? t("bookmark") : "",
        );
      }
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        omniGo(it);
      });
      row.addEventListener("pointermove", () => omniPoint(i));
      row.style.setProperty("--i", i);
      return row;
    }));
  }
  /** The pointer moves the highlight the arrow keys do; unlike them it leaves the field's own text alone. */
  function omniPoint(sel) {
    if (sel === omni.sel) return;
    omni.sel = sel;
    [...$("#omni").children].forEach((row, i) => {
      row.classList.toggle("on", i === sel);
      row.setAttribute("aria-selected", i === sel);
    });
  }
  /** Go where a suggestion leads; with none chosen, to whatever is in the field. */
  function omniGo(it) {
    const u = $("#url");
    const text = it?.kind === "ask" ? omni.typed : u.value;
    omniClose();
    if (it?.kind === "tab") {
      u.value = shownUrl || "";
      send("openTab", { key: it.key, id: it.id });
    } else send("navigate", it && it.kind !== "ask" ? it.url : text);
    u.blur();
  }
  browser.on("suggest", (r) => {
    const u = $("#url");
    if (document.activeElement !== u || r.q !== omni.typed) return;
    // Finish the address as it is typed (never while deleting): the rest arrives selected, so typing on replaces it.
    if (
      r.complete && !deleting && u.selectionStart === u.value.length && u.value === omni.typed &&
      r.complete.toLowerCase().startsWith(omni.typed.toLowerCase()) && r.complete.length > omni.typed.length
    ) {
      u.value = omni.typed + r.complete.slice(omni.typed.length);
      u.setSelectionRange(omni.typed.length, u.value.length);
    }
    omni.items = [{ kind: "ask" }, ...r.items];
    omni.sel = -1;
    omni.open = true;
    omniPaint();
  });

  // ---- the site, plainly, until you click it ----
  function renderAddress(url, loading) {
    const a = $("#address");
    let u;
    try {
      u = new URL(url);
    } catch {}
    const web = !!u && /^https?:$/.test(u.protocol);
    a.classList.toggle("secure", web && u.protocol === "https:");
    a.classList.toggle("pretty", web);
    if (web) {
      txt($("#pretty b"), u.host.replace(/^www\./, ""));
      txt($("#pretty span"), (u.pathname === "/" ? "" : u.pathname) + u.search);
    }
    document.body.classList.toggle("loading", !!loading);
  }
  function update(tab, switched, searchEngine) {
    engine = searchEngine;
    const url = tab?.url ?? "";
    // Never replace what the user is typing, unless they have moved to another tab.
    const address = $("#url");
    // The field stays the active element after the page has taken the keyboard, so ask whether its text was touched, too.
    const typing = document.activeElement === address && (address.matches(":focus") || address.value !== shownUrl);
    if ((switched || !typing) && address.value !== url) address.value = url;
    if (shownUrl !== url || document.body.classList.contains("loading") !== !!tab?.loading) {
      renderAddress(url, tab?.loading);
    }
    shownUrl = url;
  }

  // ---- what the user presses and types ----
  $("#address").addEventListener("submit", (e) => {
    e.preventDefault();
    omniGo(omni.sel >= 0 ? omni.items[omni.sel] : null);
  });
  $("#url").addEventListener("input", () => {
    const u = $("#url");
    omni.typed = u.value;
    omni.sel = -1;
    if (!u.value.trim()) return omniClose();
    send("suggest", u.value);
  });
  $("#url").addEventListener("blur", omniClose);
  $("#pretty").addEventListener("mousedown", (e) => {
    e.preventDefault();
    $("#url").focus();
  });
  // Selecting also focuses, so only a field still in focus is selected: by then the tab search may have taken over.
  $("#url").addEventListener(
    "focus",
    ({ target }) => setTimeout(() => document.activeElement === target && target.select(), 0),
  );
  $("#url").addEventListener("keydown", (e) => {
    const u = $("#url");
    deleting = e.key === "Backspace" || e.key === "Delete";
    if (e.key === "Escape") {
      if (omni.open) {
        u.value = omni.typed;
        omniClose();
      } else {
        u.value = shownUrl || "";
        u.blur();
        send("focusPage");
      }
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && omni.open && omni.items.length) {
      e.preventDefault();
      const n = omni.items.length;
      omni.sel = e.key === "ArrowDown" ? (omni.sel + 1) % n : (omni.sel <= 0 ? n : omni.sel) - 1;
      const it = omni.items[omni.sel];
      u.value = it.kind === "ask" ? omni.typed : it.url;
      omniPaint();
    }
  });

  return { update, close: omniClose };
};
