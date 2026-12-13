// Finds a tab of the current Desk by any words of its title or address. Its query and results go away when it closes.
window.createTabSearch = function (
  { readTabs, activeTab, inPlace, selectTab, closeButton, overlaySync, favicon, host, orderChildren },
) {
  const picker = document.getElementById("tabPicker");
  const input = document.getElementById("tabQuery");
  const results = document.getElementById("tabResults");
  const empty = document.getElementById("noTabs");
  const open = () => picker.matches(":popover-open");
  const close = () => picker.hidePopover();
  const recentFirst = (a, b) => b.usedAt - a.usedAt;
  let selected;
  const cache = new Map();

  function highlight(row) {
    if (row === selected) return;
    selected?.classList.remove("on");
    selected?.setAttribute("aria-selected", "false");
    selected = row;
    if (!row) return input.removeAttribute("aria-activedescendant");
    row.classList.add("on");
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    row.scrollIntoView({ block: "nearest" });
  }

  function result(tab) {
    const cached = cache.get(tab.id);
    if (cached && cached.title === tab.title && cached.url === tab.url && cached.fav === tab.fav) return cached;
    cached?.row.remove();
    const row = document.createElement("div");
    row.className = "sug";
    row.id = "result-" + tab.id;
    row.setAttribute("role", "option");
    row.innerHTML = '<span class="fav"></span><span class="st"></span><span class="su"></span>';
    const [icon, title, site] = row.children;
    favicon(icon, tab.url, tab.fav);
    title.textContent = tab.title;
    site.textContent = host(tab.url);
    row.append(closeButton(tab.id));
    row.onclick = () => {
      close();
      selectTab(tab.id);
    };
    // Moves, not enters: a list scrolling under a resting pointer leaves the keyboard's choice alone.
    row.onpointermove = () => highlight(row);
    const item = {
      ...tab,
      row,
      text: (tab.title + " " + tab.url).toLowerCase(),
      shown: [title.firstChild, site.firstChild].filter(Boolean),
    };
    cache.set(tab.id, item);
    return item;
  }

  // What matched is painted as ranges over the text, so a row stays the same row whatever is typed.
  function paint(words, items) {
    if (!words.length) return CSS.highlights.delete("tab-match");
    const word = new RegExp(words.map(RegExp.escape).join("|"), "gi");
    const ranges = items.flatMap((item) => item.shown).flatMap((text) =>
      text.data.matchAll(word).map(({ index, 0: found }) =>
        new StaticRange({
          startContainer: text,
          startOffset: index,
          endContainer: text,
          endOffset: index + found.length,
        })
      ).toArray()
    );
    CSS.highlights.set("tab-match", new Highlight(...ranges));
  }

  // Keep matching rows and their decoded favicons while typing. Drop the cache when the picker closes.
  function render(keepSelection = false) {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const tabs = readTabs(), here = activeTab();
    if (keepSelection) {
      const openIds = new Set(tabs.map((tab) => tab.id));
      for (const [id, item] of cache) {
        if (openIds.has(id)) continue;
        item.row.remove();
        cache.delete(id);
      }
    }
    const found = [];
    for (const tab of tabs) {
      const item = result(tab);
      item.row.classList.toggle("here", tab.id === here);
      if (words.every((word) => item.text.includes(word))) found.push(item);
      else item.row.remove();
    }
    // In the open sidebar the results stand where the tabs do, so they keep the tabs' order; floating, the tab used
    // last comes first. Either way the highlight starts on it: open the search, press Return, and you are back there.
    const recent = found.toSorted(recentFirst);
    const rows = (inPlace() ? found : recent).map((item) => item.row);
    const back = recent.find((item) => item.id !== here) || recent[0];
    empty.hidden = rows.length > 0;
    orderChildren(results, rows);
    paint(words, found);
    const current = keepSelection && rows.find((row) => row.id === selected?.id);
    highlight(current || back?.row);
  }

  picker.addEventListener("toggle", () => {
    overlaySync();
    if (open()) {
      render();
      input.focus();
    } else {
      input.value = "";
      results.replaceChildren();
      cache.clear();
      CSS.highlights.delete("tab-match");
      highlight(null);
    }
  });
  // A click in the list, on a row or its close button, leaves the caret in the field.
  results.addEventListener("mousedown", (e) => e.preventDefault());
  input.addEventListener("input", () => render());
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || !selected) return;
    if (e.key === "Enter") selected.click();
    else if (e.key === "ArrowDown") highlight(selected.nextElementSibling || results.firstElementChild);
    else if (e.key === "ArrowUp") highlight(selected.previousElementSibling || results.lastElementChild);
    else return;
    e.preventDefault();
  });
  return { open, close, toggle: () => picker.togglePopover(), refresh: () => render(true) };
};
