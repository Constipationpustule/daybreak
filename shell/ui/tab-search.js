// The picker only sees the current Desk's open tabs. Its query and results go away when it closes.
window.createTabSearch = function ({ readTabs, selectTab, overlaySync, favicon, host, orderChildren }) {
  const picker = document.getElementById("tabPicker");
  const input = document.getElementById("tabQuery");
  const results = document.getElementById("tabResults");
  const empty = document.getElementById("noTabs");
  const open = () => picker.matches(":popover-open");
  const close = () => picker.hidePopover();
  let selected;
  const cache = new Map();

  function highlight(row) {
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
    favicon(row.firstElementChild, tab.url, tab.fav);
    row.querySelector(".st").textContent = tab.title;
    row.querySelector(".su").textContent = host(tab.url);
    row.onclick = () => {
      close();
      selectTab(tab.id);
    };
    const item = { ...tab, row, text: (tab.title + " " + tab.url).toLowerCase() };
    cache.set(tab.id, item);
    return item;
  }

  // Keep matching rows and their decoded favicons while typing. Drop the cache when the picker closes.
  function render(keepSelection = false) {
    const query = input.value.trim().toLowerCase();
    const tabs = readTabs();
    if (keepSelection) {
      const openIds = new Set(tabs.map((tab) => tab.id));
      for (const [id, item] of cache) {
        if (openIds.has(id)) continue;
        item.row.remove();
        cache.delete(id);
      }
    }
    const rows = [];
    for (const tab of tabs) {
      const item = result(tab);
      if (item.text.includes(query)) rows.push(item.row);
      else item.row.remove();
    }
    empty.hidden = rows.length === 0;
    orderChildren(results, rows);
    const current = keepSelection && rows.find((row) => row.id === selected?.id);
    highlight(current || rows[0]);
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
      highlight(null);
    }
  });
  input.addEventListener("input", () => render());
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || !selected) return;
    if (e.key === "Enter") selected.click();
    else if (e.key === "ArrowDown") highlight(selected.nextElementSibling || results.firstElementChild);
    else if (e.key === "ArrowUp") highlight(selected.previousElementSibling || results.lastElementChild);
    else return;
    e.preventDefault();
  });
  return { open, close, refresh: () => render(true) };
};
