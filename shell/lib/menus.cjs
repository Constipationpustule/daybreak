// Every menu the browser opens: the menu bar, and those of a tab, a page, a bookmark and the button with three dots.
const { app, clipboard, Menu, shell: desktop } = require("electron");
const { HOME, internal, spaces, tabs } = require("./shared.cjs");
const { downloadDir, ENGINES, prefs, T } = require("./prefs.cjs");
const { isOwn, isPrivate, PRIVATE, profileOf, profiles } = require("./profiles.cjs");
const { markKey, newTabUrl, searchUrl } = require("./places.cjs");
const { menuItems } = require("./extensions.cjs");

/** `win`, `current`, `panelOpen` and `shellPage` tell how things are now; the rest is what a chosen item does. */
function createMenus(
  {
    win,
    current,
    panelOpen,
    shellPage,
    act,
    closed,
    host,
    activeTab,
    addTab,
    askShell,
    barBookmarks,
    changed,
    closeTab,
    layout,
    manageProfiles,
    moveTab,
    push,
    saveUi,
    setPanel,
    toggleTabPosition,
  },
) {
  const tabPositionItem = () => ({
    label: T(prefs.verticalTabs ? "mShowHorizontal" : "mShowVertical"),
    click: toggleTabPosition,
  });

  function tabMenu(id) {
    if (id == null) {
      return void Menu.buildFromTemplate([
        { label: T("mNewTab"), click: () => act.newTab() },
        tabPositionItem(),
      ]).popup({ window: win() });
    }
    const t = tabs.get(id);
    if (!t || t.space !== current()) return;
    const s = spaces.get(current());
    Menu.buildFromTemplate([
      {
        label: T(prefs.verticalTabs ? "mNewTabBelow" : "mNewTabRight"),
        click: () =>
          addTab(current(), newTabUrl(s.profile)).then((n) => {
            act.moveTab({ id: n.id, index: s.tabIds.indexOf(id) + 1 });
            askShell("focusAddress");
          }),
      },
      { type: "separator" },
      tabPositionItem(),
      { label: T("mReload"), enabled: !t.pending, click: () => t.wc.reload() },
      { label: T("mDuplicate"), enabled: /^https?:/.test(t.url), click: () => act.duplicateTab(id) },
      { label: T("mCopyAddress"), enabled: /^https?:/.test(t.url), click: () => act.copyAddress(id) },
      ...moveToDesk(t),
      {
        label: t.wc?.isAudioMuted() ? T("mUnmuteSite") : T("mMuteSite"),
        enabled: !t.pending,
        click: () => t.wc.setAudioMuted(!t.wc.isAudioMuted()),
      },
      ...(current() === HOME && !s.agentBlocked && !t.settings && !internal(t.url)
        ? [{ type: "separator" }, { label: T("mGive"), click: () => host({ type: "toggle", tabId: id, groupId: -1 }) }]
        : []),
      { type: "separator" },
      {
        label: T("mClose"),
        accelerator: "CmdOrCtrl+W",
        registerAccelerator: false,
        click: () => closeTab(id),
      },
      { label: T("mCloseOthers"), enabled: s.tabIds.length > 1, click: () => act.closeOthers(id) },
      { label: T("mReopen"), enabled: closed.length > 0, click: () => act.reopenTab() },
    ]).popup({ window: win() });
  }

  /** A tab of the user's own can go to another of their Desks with the same logins; never to an agent's. */
  function moveToDesk(t) {
    const from = spaces.get(t.space);
    const to = [...spaces.values()].filter((s) => s !== from && s.profile === from.profile && isOwn(s));
    if (!isOwn(from) || t.settings || isPrivate(from.profile) || !to.length) return [];
    return [{
      label: T("mMoveToDesk"),
      submenu: to.map((s) => ({
        label: s.look?.name || s.name,
        click: () => {
          moveTab(t, s.key);
          s.active = t.id;
          layout();
          push();
          changed();
        },
      })),
    }];
  }

  /** The right-click menu of a bookmark in the bar. */
  function bookmarkMenu(url) {
    const desk = spaces.get(current());
    if (!barBookmarks(desk).some((b) => b.url === url)) return;
    Menu.buildFromTemplate([
      { label: T("mOpenLink"), click: () => addTab(desk.key, url, { activate: false }) },
      { type: "separator" },
      { label: T("mUnbookmark"), click: () => act.removeBookmark({ profile: desk.profile, url }) },
    ]).popup({ window: win() });
  }

  function allBookmarks() {
    const desk = spaces.get(current());
    const entries = barBookmarks(desk);
    if (!entries.length) return;
    Menu.buildFromTemplate(entries.map((b) => ({
      label: (b.title || b.url).slice(0, 90),
      click: () => {
        if (spaces.get(current()) === desk) act.navigate(b.url);
      },
    }))).popup({ window: win() });
  }

  /** The menu behind the button with three dots, as in Chrome: profiles, then history, downloads and settings. */
  function profileMenu() {
    const me = profileOf(spaces.get(current()).profile);
    const no = { registerAccelerator: false };
    Menu.buildFromTemplate([
      ...(profiles.length > 1 || me.private ? [{ label: me.name, enabled: false }, { type: "separator" }] : []),
      ...profiles.map((p) => ({
        label: profiles.length > 1 ? T("mNewSpaceInName", p.name) : T("mNewSpace"),
        click: () => act.newSpace(p.id),
      })),
      { label: T("mNewPrivate"), accelerator: "CmdOrCtrl+Shift+P", ...no, click: () => act.newSpace(PRIVATE.id) },
      { label: T("mManage"), click: manageProfiles },
      { type: "separator" },
      { label: T("mHistory"), accelerator: "CmdOrCtrl+Y", ...no, click: () => act.history() },
      {
        label: T("mDownloads"),
        accelerator: "Alt+CmdOrCtrl+L",
        ...no,
        click: () => desktop.openPath(downloadDir()),
      },
      {
        label: T("mBookmark"),
        accelerator: "CmdOrCtrl+D",
        ...no,
        enabled: !!markKey(activeTab()),
        click: () => act.bookmark(),
      },
      { type: "separator" },
      { label: T("mSettings"), accelerator: "CmdOrCtrl+,", ...no, click: () => act.settings() },
    ]).popup({ window: win() });
  }

  /** The right-click menu of a page. */
  function pageMenu(t, p) {
    const items = [];
    const away = t.settings ? spaces.get(t.space).key : t.space; // links from the settings page open beside it, never in it
    if (p.linkURL) {
      items.push(
        { label: T("mOpenLink"), click: () => addTab(away, p.linkURL, { activate: false }) },
        { label: T("mCopyLink"), click: () => clipboard.writeText(p.linkURL) },
        { label: T("mDownloadLink"), click: () => t.wc.downloadURL(p.linkURL) },
        { type: "separator" },
      );
    }
    if (p.mediaType === "image" && p.srcURL) {
      items.push(
        {
          label: T("mOpenImage"),
          click: () => addTab(away, p.srcURL, { activate: false }),
        },
        { label: T("mSaveImage"), click: () => t.wc.downloadURL(p.srcURL) },
        { label: T("mCopyImage"), click: () => t.wc.copyImageAt(p.x, p.y) },
        {
          label: T("mCopyImageAddr"),
          click: () => clipboard.writeText(p.srcURL),
        },
        { type: "separator" },
      );
    }
    const picked = (p.selectionText || "").trim();
    if (picked && !p.isEditable) {
      items.push({
        label: T("mSearchFor", prefs.engine, picked.length > 28 ? picked.slice(0, 28) + "…" : picked),
        click: () => addTab(away, searchUrl(picked)),
      });
    }
    if (p.isEditable) {
      items.push(
        { role: "cut", label: T("mCut") },
        { role: "copy", label: T("mCopy") },
        { role: "paste", label: T("mPaste") },
        { role: "selectAll", label: T("mSelectAll") },
        { type: "separator" },
      );
    } else if (p.selectionText) items.push({ role: "copy", label: T("mCopy") }, { type: "separator" });
    items.push(
      {
        label: T("mBack"),
        enabled: t.wc.navigationHistory.canGoBack(),
        click: () => t.wc.navigationHistory.goBack(),
      },
      {
        label: T("mForward"),
        enabled: t.wc.navigationHistory.canGoForward(),
        click: () => t.wc.navigationHistory.goForward(),
      },
      { label: T("mReload"), click: () => t.wc.reload() },
      { type: "separator" },
      ...menuItems(t.wc, p).flatMap((item, i, all) => (i === all.length - 1 ? [item, { type: "separator" }] : [item])),
      { label: T("mInspect"), click: () => t.wc.inspectElement(p.x, p.y) },
    );
    Menu.buildFromTemplate(items).popup({ window: win() });
  }

  /** The menu bar. Made again when the language, the search engine or the place of the tabs changes. */
  function menuBar() {
    const tabAt = (n) => ({
      label: `Tab ${n}`,
      accelerator: `CmdOrCtrl+${n}`,
      visible: false,
      click: () => {
        const ids = spaces.get(current()).tabIds;
        const id = n === 9 ? ids.at(-1) : ids[n - 1];
        if (id) act.selectTab(id);
      },
    }); // ⌘9 is the last tab, as in Chrome
    app.setAboutPanelOptions({
      applicationName: "DayBreak",
      applicationVersion: app.getVersion(),
      version: `Electron ${process.versions.electron}`,
      copyright: T("sSdk"),
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === "darwin"
        ? [{
          label: T("mApp"),
          submenu: [
            { role: "about", label: T("mAbout") },
            { type: "separator" },
            { label: T("mSettings"), accelerator: "CmdOrCtrl+,", click: () => act.settings() },
            { type: "separator" },
            { role: "services", label: T("mServices") },
            { type: "separator" },
            { role: "hide", label: T("mHide") },
            { role: "hideOthers", label: T("mHideOthers") },
            { role: "unhide", label: T("mShowAll") },
            { type: "separator" },
            { role: "quit", label: T("mQuit") },
          ],
        }]
        : []),
      {
        label: T("mFile"),
        submenu: [
          { label: T("mNewTab"), accelerator: "CmdOrCtrl+T", click: () => act.newTab() },
          {
            label: T("mNewSpace"),
            accelerator: "CmdOrCtrl+Shift+N",
            click: () => act.newSpace(spaces.get(current()).profile),
          },
          { label: T("mNewPrivate"), accelerator: "CmdOrCtrl+Shift+P", click: () => act.newSpace(PRIVATE.id) },
          {
            label: T("mCloseTab"),
            accelerator: "CmdOrCtrl+W",
            click: () => (panelOpen() ? setPanel(false) : act.closeTab()),
          },
          { label: T("mReopen"), accelerator: "CmdOrCtrl+Shift+T", click: () => act.reopenTab() },
          { label: T("mPrint"), accelerator: "CmdOrCtrl+P", click: () => activeTab()?.wc.print() },
          { type: "separator" },
          {
            label: T("mOpenLocation"),
            accelerator: "CmdOrCtrl+L",
            click: () => setPanel(false).then(() => askShell("focusAddress")),
          },
          ...(process.platform === "darwin" ? [] : [{ type: "separator" }, {
            label: T("mSettings"),
            accelerator: "CmdOrCtrl+,",
            click: () => act.settings(),
          }]),
        ],
      },
      {
        label: T("mEdit"),
        submenu: [
          { role: "undo", label: T("mUndo") },
          { role: "redo", label: T("mRedo") },
          { type: "separator" },
          { role: "cut", label: T("mCut") },
          { role: "copy", label: T("mCopy") },
          { role: "paste", label: T("mPaste") },
          { role: "pasteAndMatchStyle", label: T("mPasteMatch") },
          { role: "delete", label: T("mDelete") },
          { role: "selectAll", label: T("mSelectAll") },
          { label: T("mCopyAddress"), accelerator: "CmdOrCtrl+Shift+C", click: () => act.copyAddress() },
          { type: "separator" },
          // In the overview ⌘F searches the Desks; on a page it finds in the page. Our own page decides which.
          {
            label: T("mFind"),
            accelerator: "CmdOrCtrl+F",
            click: () => {
              const t = activeTab();
              if (t?.settings && !panelOpen()) {
                return void t.wc.executeJavaScript("document.querySelector('#q')?.focus()").catch(() => {});
              }
              shellPage().focus();
              shellPage().send("find", "open");
            },
          },
          { label: T("mFindNext"), accelerator: "CmdOrCtrl+G", click: () => shellPage().send("find", "next") },
          {
            label: T("mFindPrev"),
            accelerator: "CmdOrCtrl+Shift+G",
            click: () => shellPage().send("find", "prev"),
          },
        ],
      },
      {
        label: T("mView"),
        submenu: [
          tabPositionItem(),
          {
            label: T("mSpaces"),
            accelerator: "Alt+S",
            click: () => act.togglePanel(),
          },
          {
            label: T("mSpaces"),
            accelerator: "CmdOrCtrl+Shift+S",
            visible: false,
            click: () => act.togglePanel(),
          },
          { type: "separator" },
          { label: T("mReload"), accelerator: "CmdOrCtrl+R", click: () => act.reload() },
          {
            label: T("mHardReload"),
            accelerator: "CmdOrCtrl+Shift+R",
            click: () => activeTab()?.wc.reloadIgnoringCache(),
          },
          {
            label: T("mSource"),
            accelerator: "Alt+CmdOrCtrl+U",
            click: () => {
              const t = activeTab();
              if (t && /^https?:/.test(t.url)) addTab(current(), "view-source:" + t.url);
            },
          },
          {
            label: T("mEngine"),
            submenu: Object.keys(ENGINES).map((name) => ({
              label: name,
              type: "radio",
              checked: name === prefs.engine,
              click: () => {
                prefs.engine = name;
                saveUi();
                push();
              },
            })),
          },
          { label: T("mBack"), accelerator: "CmdOrCtrl+[", click: () => act.back() },
          { label: T("mForward"), accelerator: "CmdOrCtrl+]", click: () => act.forward() },
          { type: "separator" },
          { role: "resetZoom", label: T("mActual") },
          { role: "zoomIn", label: T("mZoomIn") },
          { role: "zoomOut", label: T("mZoomOut") },
          { type: "separator" },
          { role: "togglefullscreen", label: T("mFull") },
          {
            label: T("mSearchTabs"),
            accelerator: "CmdOrCtrl+Shift+A",
            click: () => act.searchTabs(),
          },
          {
            label: T("mNextTab"),
            accelerator: "Ctrl+Tab",
            click: () => act.stepTab(1),
          },
          { label: T("mPrevTab"), accelerator: "Ctrl+Shift+Tab", click: () => act.stepTab(-1) },
          { label: T("mNextTab"), accelerator: "Alt+CmdOrCtrl+Right", visible: false, click: () => act.stepTab(1) },
          {
            label: T("mPrevTab"),
            accelerator: "Alt+CmdOrCtrl+Left",
            visible: false,
            click: () => act.stepTab(-1),
          },
          { label: T("mDownloads"), accelerator: "Alt+CmdOrCtrl+L", click: () => desktop.openPath(downloadDir()) },
          { type: "separator" },
          {
            label: T("mDevTools"),
            accelerator: "Alt+CmdOrCtrl+I",
            click: () => activeTab()?.wc.openDevTools({ mode: "detach" }),
          },
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(tabAt),
        ],
      },
      {
        label: T("mAgent"),
        submenu: [
          { label: T("mToggle"), accelerator: "CmdOrCtrl+Shift+Y", click: () => act.toggle() },
          { label: T("mStopTask"), click: () => act.stop() },
          { type: "separator" },
          { label: T("mGive"), click: () => act.give() },
          { label: T("sDeskAccess"), click: () => act.settings("agents") },
          { label: T("mCleanUp"), click: () => act.cleanUp() },
        ],
      },
      {
        label: T("mBookmarks"),
        submenu: [{ label: T("mBookmark"), accelerator: "CmdOrCtrl+D", click: () => act.bookmark() }, {
          label: T("mBookmarkBar"),
          type: "checkbox",
          checked: prefs.bookmarkBar,
          visible: prefs.verticalTabs,
          accelerator: "CmdOrCtrl+Shift+B",
          registerAccelerator: prefs.verticalTabs,
          click: (item) => {
            prefs.bookmarkBar = item.checked;
            saveUi();
            layout();
          },
        }, {
          label: T("mHistory"),
          accelerator: "CmdOrCtrl+Y",
          click: () => act.history(),
        }],
      },
      {
        label: T("mProfiles"),
        submenu: [{ label: T("mNewSpaceIn"), click: () => act.profileMenu() }, {
          label: T("mManage"),
          click: manageProfiles,
        }],
      },
      {
        label: T("mWindow"),
        role: "windowMenu",
        submenu: [
          { role: "minimize", label: T("mMinimize") },
          { role: "zoom", label: T("mZoom") },
          { type: "separator" },
          { role: "front", label: T("mFront") },
        ],
      },
    ]));
  }

  return { tab: tabMenu, page: pageMenu, bookmark: bookmarkMenu, bookmarks: allBookmarks, main: profileMenu, menuBar };
}

module.exports = { createMenus };
