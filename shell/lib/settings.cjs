// Settings: what the settings page may read, change and ask for. Only that page may, in a Desk of the user's own.
const { app, clipboard, dialog, ipcMain, nativeTheme, shell: desktop } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const I18N = require("../ui/strings.js");
const { agentActs, SETTINGS, spaces, tabs, WELCOME } = require("./shared.cjs");
const {
  downloadDir,
  ENGINES,
  lang,
  PREF_OK,
  prefs,
  systemLang,
  T,
  tilde,
  userAsked,
} = require("./prefs.cjs");
const {
  addProfile,
  colorProfile,
  isPrivate,
  openMediaAccess,
  PALETTE,
  perms,
  profileOf,
  profiles,
  removeProfile,
  renameProfile,
  savedPermissions,
  savePerms,
  sessionOf,
  systemMedia,
  usedBy,
} = require("./profiles.cjs");
const { forget, importPlaces, newTabUrl } = require("./places.cjs");
const { forgetIcons } = require("./icons.cjs");
const { saverChosen } = require("./saver.cjs");
const { addExtension, extensionsInfo, importExtensions, optionsOf, removeExtension, setEnabled } = require(
  "./extensions.cjs",
);
const chrome = require("./chrome.cjs");

const ROOT = path.join(__dirname, "..", "..");
/** The app itself, as macOS knows it. */
const bundle = path.resolve(app.getPath("exe"), "..", "..", "..");

/** `win` and `barMoved` tell how things are now; the rest is what a changed setting asks of the browser. */
function serveSettings(
  {
    win,
    barMoved,
    act,
    closed,
    menus,
    addTab,
    applyLang,
    layout,
    ownDesk,
    push,
    saveUi,
    setDeskAccess,
    setVerticalTabs,
    showAgent,
    skillInstalled,
    welcomeUrl,
  },
) {
  function settingsState() {
    const cmd = path.join(os.homedir(), ".local", "bin", "daybreak");
    return {
      lang: lang(),
      prefs: { ...prefs },
      systemLangName: I18N.NAMES[I18N.pick(systemLang())],
      engine: prefs.engine,
      engines: Object.keys(ENGINES),
      barMoved: barMoved(),
      downloadDir: downloadDir(),
      downloadDirShown: tilde(downloadDir()),
      palette: PALETTE,
      profiles: profiles.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isDefault: p.id === "Default",
        spaces: usedBy(p.id),
      })),
      ...chrome.scan(),
      systemMedia: systemMedia(),
      extensions: extensionsInfo(),
      perms: savedPermissions().map(([key, value]) => {
        const [profile, origin, permission] = key.split(" ");
        return { key, profile, origin, permission, value };
      }).sort((a, b) => a.origin.localeCompare(b.origin)),
      agents: {
        desks: [...spaces.values()].map((s) => ({
          key: s.key,
          name: isPrivate(s.profile) ? T("privateDesk") + " " + s.key : s.look?.name || s.name,
          profile: profileOf(s.profile).name,
          allowed: !s.agentBlocked,
          working: agentActs(s),
        })),
        skillInstalled: skillInstalled(),
        command: fs.existsSync(cmd) ? tilde(cmd) : tilde(path.join(ROOT, "daybreak")),
      },
      about: {
        version: app.getVersion(),
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        data: app.getPath("userData"),
        dataShown: tilde(app.getPath("userData")),
      },
    };
  }
  /** The preferences the settings page may change, with what else a change asks for. */
  const plain = () => {};
  const SETTERS = {
    startup: plain,
    askDownload: plain,
    idleMinutes: plain,
    sleepTabs: plain,
    notify: plain,
    verticalTabs: setVerticalTabs,
    lang: () => applyLang(),
    theme: (v) => {
      nativeTheme.themeSource = v;
    },
    engine: () => menus.menuBar(),
    muteAgents: (v) => {
      for (const t of tabs.values()) if (spaces.get(t.space)?.muted && !t.wc.isDestroyed()) t.wc.setAudioMuted(v);
    },
    still: () => showAgent(),
    saver: () => saverChosen(),
  };
  const RUN = {
    setDeskAccess,
    openMediaAccess,
    async chooseDownloadDir() {
      userAsked();
      const r = await dialog.showOpenDialog(win(), {
        defaultPath: downloadDir(),
        properties: ["openDirectory", "createDirectory"],
      });
      if (!r.canceled && r.filePaths[0]) {
        prefs.downloadDir = r.filePaths[0];
        saveUi();
      }
    },
    showDownloads() {
      desktop.openPath(downloadDir());
    },
    revealData() {
      desktop.openPath(app.getPath("userData"));
    },
    resetBar() {
      act.barDrag({ reset: true });
    },
    async clearData(arg) {
      const p = profiles.find((x) => x.id === arg?.profile);
      if (!p) throw new Error("no such profile");
      const ses = sessionOf(p.id);
      if (arg.history) {
        forget(p.id);
        for (let i = closed.length - 1; i >= 0; i--) if (closed[i].profile === p.id) closed.splice(i, 1);
      }
      if (arg.cookies) await ses.clearStorageData();
      if (arg.cache) {
        await ses.clearCache();
        forgetIcons();
      }
      return { ok: true };
    },
    setPerm(arg) {
      if (!perms.has(arg?.key) || !["allow", "block"].includes(arg.value)) return;
      perms.set(arg.key, arg.value);
      savePerms();
    },
    forgetPerm(key) {
      perms.delete(key);
      savePerms();
    },
    forgetAllPerms() {
      perms.clear();
      savePerms();
    },
    addProfile(name) {
      if (typeof name === "string" && name.trim()) addProfile(name);
    },
    renameProfile,
    colorProfile,
    async deleteProfile(id) {
      try {
        await removeProfile(id);
      } catch (e) {
        return { error: e.message };
      }
    },
    /** Bring a profile over from another browser. `into` is one of ours, or "new" for a profile named after it. */
    async importBrowser(arg) {
      const from = chrome.scan().imports.find((p) => p.id === arg?.id);
      if (!from) throw new Error("no such profile");
      const what = Object.fromEntries(
        ["cookies", "bookmarks", "history", "extensions"].map((k) => [k, !!arg.what?.[k]]),
      );
      userAsked(); // macOS may ask for the browser's key
      const got = await chrome.read(from.id, what);
      const p = arg.into === "new" ? addProfile(from.name) : profiles.find((x) => x.id === arg.into);
      if (!p) throw new Error("no such profile");
      const ses = sessionOf(p.id);
      let cookies = 0;
      for (let i = 0; i < got.cookies.length; i += 200) {
        const ok = await Promise.all(
          got.cookies.slice(i, i + 200).map((c) => ses.cookies.set(c).then(() => 1, () => 0)),
        );
        cookies += ok.reduce((a, b) => a + b, 0);
      }
      await ses.cookies.flushStore();
      importPlaces(p.id, got);
      if (prefs.verticalTabs) layout();
      const { extensions, failed } = await importExtensions(got.extensions);
      return {
        cookies,
        bookmarks: got.bookmarks.length,
        history: got.history.length,
        extensions,
        failed,
        noKey: got.noKey,
        profile: p.id,
      };
    },
    async importExtensions(id) {
      if (!chrome.scan().imports.some((p) => p.id === id)) throw new Error("no such profile");
      const { extensions } = await chrome.read(id, { extensions: true });
      return importExtensions(extensions, { skipInstalled: true });
    },
    /** Quit and open again if macOS still reports the old access. Opened the way Finder opens apps, so the new
     *  copy answers to macOS for itself whoever started this one. */
    relaunch() {
      if (!bundle.endsWith(".app")) return;
      userAsked();
      spawn("/bin/sh", ["-c", 'sleep 1.5; open -a "$0"', bundle], { detached: true, stdio: "ignore" }).unref();
      app.quit();
    },
    /** Where macOS gives an app Full Disk Access, which reading a protected browser's data needs. */
    openDiskAccess() {
      userAsked();
      desktop.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles");
    },
    /** Where macOS lets this app notify the user. It asks them only once, and a prompt closed unread counts as a no. */
    openNotifications() {
      const plist = path.join(bundle, "Contents", "Info.plist");
      const id = execFileSync("plutil", ["-extract", "CFBundleIdentifier", "raw", plist], { encoding: "utf8" }).trim();
      userAsked();
      desktop.openExternal("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=" + id);
    },
    newDesk(id) {
      act.newSpace(String(id));
    },
    async loadExtension() {
      userAsked();
      const r = await dialog.showOpenDialog(win(), { properties: ["openDirectory"] });
      if (r.canceled || !r.filePaths[0]) return;
      try {
        await addExtension(r.filePaths[0]);
      } catch (e) {
        return { error: e.message };
      }
    },
    openStore() {
      addTab(ownDesk(), "https://chromewebstore.google.com/").catch(() => {});
    },
    async setExtension(arg) {
      await setEnabled(String(arg?.id), !!arg?.on);
    },
    removeExtension(id) {
      removeExtension(String(id));
    },
    extensionOptions(id) {
      const u = optionsOf(String(id));
      if (u) addTab(ownDesk(), u).catch(() => {});
    },
    copy(text) {
      clipboard.writeText(String(text || "").slice(0, 500));
    },
    showIntro() {
      addTab(ownDesk(), welcomeUrl()).catch(() => {});
    },
  };
  /** The Desk of the user's own that a call comes from, if its tab shows `page`. */
  const deskShowing = (page, e) => {
    const s = spaces.get(tabs.get(e.sender.id)?.space);
    return s && !s.look && !s.muted && e.sender.getURL().startsWith(page) ? s : null;
  };
  /** Only the settings tab, showing the settings page, in a Desk of the user's own, may call these. */
  const fromSettings = (e) => !!tabs.get(e.sender.id)?.settings && !!deskShowing(SETTINGS, e);
  ipcMain.handle("settings:get", (e) => {
    if (!fromSettings(e)) throw new Error("refused");
    return settingsState();
  });
  ipcMain.handle("settings:set", async (e, key, value) => {
    if (!fromSettings(e) || !Object.hasOwn(SETTERS, key)) throw new Error("refused");
    if (!PREF_OK[key](value)) throw new Error("invalid value");
    prefs[key] = value;
    SETTERS[key](value);
    saveUi();
    push();
    return settingsState();
  });
  ipcMain.handle("settings:run", async (e, name, arg) => {
    if (!fromSettings(e) || !Object.hasOwn(RUN, name)) throw new Error("refused");
    const result = await RUN[name](arg);
    push();
    return { ...settingsState(), result };
  });
  /** What the introduction may ask for: moving in from another browser, and the start page it goes on to. */
  const INTRO = {
    browsers: () => chrome.scan(),
    icon: (_, browser) => chrome.iconOf(browser),
    bring: (s, id, what) => RUN.importBrowser({ id, into: s.profile, what }).finally(push),
    openDiskAccess: () => RUN.openDiskAccess(),
    startPage: (s) => newTabUrl(s.profile),
  };
  for (const [name, answer] of Object.entries(INTRO)) {
    ipcMain.handle("intro:" + name, (e, ...args) => {
      const s = deskShowing(WELCOME, e);
      if (!s) throw new Error("refused");
      return answer(s, ...args);
    });
  }
}

module.exports = { serveSettings };
