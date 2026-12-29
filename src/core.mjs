// Desks, agent scripts and the rules between them. Reloaded in place during development.
import { fork } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { app, paths } from "./paths.mjs";
import { say } from "./i18n.mjs";
import { decode } from "./cbor.mjs";
const { refusal, isTargetMethod, isSecretEvent, allowedUrl } = await import(
  "./policy.mjs" + new URL(import.meta.url).search
);
const RUNNER = fileURLToPath(new URL("./runner.mjs", import.meta.url).href.split("?")[0]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const err = (error, error_code) => ({ error, error_code });

/** The scripts' environment: the SDK keeps its state and reads its settings in DayBreak's data folder. */
const sdkEnv = () => ({
  ...process.env,
  DAYBREAK_BROWSER_STATE_DIR: join(paths.root, "sdk-state"),
  DAYBREAK_BROWSER_AGENT_WORKSPACE: join(paths.root, "sdk-workspace"),
});

const { nextControl, capturePreviews } = await import(
  "./desks.mjs" + new URL(import.meta.url).search
);
const { answered, asked, objection, waiting, withdraw } = await import(
  "./questions.mjs" + new URL(import.meta.url).search
);

export function createCore({ cdp, state, log, extDir, control, shell }) {
  const { spaces, infos, openers } = state;
  const runners = new Set();
  const sessionOwner = new Map();
  const watched = new Map();
  let ext, warm, disposed = false;
  /** Pictures the Electron app already has: each is sent once, not with every refresh of the overview. */
  const sentThumbs = new Map();

  // ---- extension ----------------------------------------------------------
  async function connectExtension(reload) {
    // In the Electron build the same calls are answered by a hidden page of the app instead of an extension.
    const bridge = shell && "file://" + encodeURI(join(shell, "bridge.html"));
    if (!shell && (reload || !state.extId)) {
      state.extId = (await cdp.send("Extensions.loadUnpacked", { path: extDir })).id;
    }
    for (let i = 0; i < 200; i++) {
      // Its worker restarts when the extension reloads, so any step can meet one that has just gone and will never answer.
      const attempt = (async () => {
        const { targetInfos } = await cdp.send("Target.getTargets", {
          filter: [{ type: shell ? "page" : "service_worker" }],
        });
        const t = targetInfos.find((t) => t.url === (shell ? bridge : `chrome-extension://${state.extId}/sw.js`));
        if (!t) return;
        const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        await cdp.send("Runtime.enable", {}, sessionId);
        await cdp.send("Runtime.addBinding", { name: "agentHost" }, sessionId);
        const r = await cdp.send("Runtime.evaluate", { expression: "!!self.spaces", returnByValue: true }, sessionId);
        return r.result.value ? sessionId : undefined;
      })().catch(() => {});
      const sid = await Promise.race([attempt, sleep(600)]);
      if (sid) {
        ext = sid;
        painted = "";
        sentThumbs.clear();
        return;
      }
      if (i === 100 && !shell) await cdp.send("Extensions.loadUnpacked", { path: extDir }).catch(() => {});
      await sleep(20);
    }
    throw new Error("extension did not start");
  }
  async function call(fn, ...args) {
    if (!ext && disposed) throw new Error("no longer connected");
    if (!ext) await connectExtension();
    const r = await cdp.send("Runtime.evaluate", {
      expression: `self.spaces.${fn}(${args.map((a) => JSON.stringify(a)).join(",")})`,
      awaitPromise: true,
      returnByValue: true,
    }, ext);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }

  // ---- Desks -------------------------------------------------------------
  // space: { id, name, ownership: agent | agentDelegatedToUser | user, locked, groupId, active, tabs: Map<targetId, {tabId, grouped}>,
  // question (questions.mjs), reason: what the user is needed for after a hand-off }
  const spaceOf = (targetId) => {
    for (const s of spaces.values()) if (s.tabs.has(targetId)) return s;
  };
  const pub = (s) => ({
    id: s.id,
    taskId: s.name,
    name: s.name,
    createdBy: s.createdBy,
    ownership: s.ownership,
    profileId: s.profileId || "Default",
    profileName: s.profileName || "Default",
  });
  // agent: working. wait: the agent needs the user, who has a question to answer or was handed the page. user: the user
  // took it. done: finished, or the user's own.
  function look(s) {
    if (s.ownership === "agent") return waiting(s) ? "wait" : "agent";
    return s.ownership === "user" ? "done" : s.locked ? "user" : "wait";
  }
  /** Each profile is one set of logins. Only the Electron build has more than one. */
  const profiles = async () => (shell ? await call("profiles") : [{ id: "Default", name: "Default", isDefault: true }]);
  const profileNamed = async (want) => {
    const list = await profiles();
    return want == null ? list.find((p) => p.isDefault) : list.find((p) => p.id === want) ||
      list.find((p) => [p.id, p.name].some((x) => x.toLowerCase() === String(want).toLowerCase()));
  };
  const visibleDesks = () => [...spaces.values()].filter((s) => !s.agentBlocked);
  const broadcast = () => {
    const list = visibleDesks().map(pub);
    for (const r of runners) if (r.connected) r.send({ spaces: list });
  };
  const guard = (s) =>
    !s
      ? err("Task space not found", "DAYBREAK_TASK_SPACE_NOT_FOUND")
      : s.agentBlocked
      ? err("Agent access is off for this Desk", "DAYBREAK_TASK_SPACE_ACCESS_DENIED")
      : s.ownership === "user"
      ? err("Task space is not assigned to the agent", "DAYBREAK_TASK_SPACE_INACTIVE")
      : s.ownership !== "agent"
      ? err("manual_takeover", "DAYBREAK_TASK_SPACE_USER_IN_CONTROL")
      : null;

  let painted = "";
  async function paint() {
    const list = [...spaces.values()].filter((s) => s.tabs.size).map((s) => ({
      id: s.id,
      groupId: s.groupId,
      name: s.name,
      state: look(s),
      by: s.createdBy,
      question: waiting(s),
      reason: s.reason,
      tabIds: [...s.tabs.values()].map((t) => t.tabId),
    }));
    const key = JSON.stringify(list);
    if (key === painted) return;
    painted = key;
    await call("paint", list).catch(() => {
      painted = "";
    });
  }

  // Revoke control before waiting on queued SDK work. Enabling access never restarts a stopped script.
  function setDeskAccess(s, allowed) {
    if (!s || allowed === !s.agentBlocked) return;
    s.agentBlocked = !allowed;
    if (allowed) {
      s.locked = s.previousLock;
      delete s.previousLock;
    } else {
      s.previousLock = !!s.locked;
      Object.assign(s, nextControl(s, "stop"));
      s.status = s.reason = "";
      withdraw(s);
      for (const id of s.tabs.keys()) unwatchPage(id);
      stopScripts(s, say("用户已禁止 Agent 操作此工作台。", "The user disabled agent access for this Desk."));
    }
    broadcast();
  }

  /** Match Desks to the tab strip. A grouped tab belongs to its group; a popup joins its opener; a tab dragged out leaves. */
  async function sync() {
    const tabs = (await call("state")).filter((t) => t.targetId);
    const live = new Set(tabs.map((t) => t.targetId));
    const before = spaces.size;
    const join = new Map();
    const byGroup = new Map([...spaces.values()].map((s) => [s.groupId, s]));
    for (const t of tabs) {
      const now = byGroup.get(t.groupId);
      const was = spaceOf(t.targetId);
      if (t.agentBlocked) {
        if (!now) {
          was?.tabs.delete(t.targetId);
          continue;
        }
        setDeskAccess(now, false);
      }
      const prev = was?.tabs.get(t.targetId);
      const s = now ||
        (was && !prev.grouped
          ? was
          : !was && t.groupId === -1 && !state.seen?.has(t.targetId)
          ? spaceOf(openers.get(t.targetId))
          : undefined);
      if (was && was !== s) was.tabs.delete(t.targetId);
      if (!s) continue;
      s.tabs.set(t.targetId, {
        tabId: t.tabId,
        grouped: !!now,
        index: t.index,
        url: t.url,
        title: t.title,
        shown: t.active,
      });
      if (!now && t.normal) join.set(s.groupId, [...(join.get(s.groupId) || []), t.tabId]);
    }
    state.seen = live;
    for (const s of spaces.values()) {
      for (const id of s.tabs.keys()) if (!live.has(id)) s.tabs.delete(id);
      if (s.tabs.size === 0 && !s.opening) forgetDesk(s);
    }
    for (const [g, ids] of join) await call("join", ids, g).catch(() => {});
    if (spaces.size !== before) broadcast();
    await paint();
  }
  const tabsOf = (s) => [...s.tabs].map(([targetId, t]) => ({ targetId, ...t })).sort((a, b) => a.index - b.index);

  /**
   * Keep a tab that a script is using rendering and "focused" while it stays in the background. Chromium draws no frames
   * for a tab that is not showing unless something is consuming them, so consume a tiny screencast, though none of its
   * frames is ever sent.
   */
  function watchPage(targetId) {
    let w = watched.get(targetId);
    if (!w) {
      watched.set(targetId, w = {});
      w.ready = wake(targetId, w);
    }
    return w.ready;
  }
  async function wake(targetId, w) {
    try {
      if (shell) await call("use", targetId, true);
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      if (watched.get(targetId) !== w) return void cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {});
      w.sessionId = sessionId;
      const params = { format: "jpeg", quality: 1, maxWidth: 16, maxHeight: 16, everyNthFrame: 1e9 };
      await Promise.all([
        cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId),
        cdp.send("Page.startScreencast", params, sessionId),
      ]);
    } catch {
      // A page still waiting for its site does not answer either, and a script may be waiting with it.
      if (watched.get(targetId) === w && !inUse(targetId)) unwatchPage(targetId);
    }
  }
  function unwatchPage(targetId) {
    const w = watched.get(targetId);
    if (!w) return;
    watched.delete(targetId);
    clearTimeout(w.leaving);
    if (shell) call("use", targetId, false).catch(() => {});
    if (w.sessionId) cdp.send("Target.detachFromTarget", { sessionId: w.sessionId }).catch(() => {});
  }

  /** Rendering in the background costs battery, so it ends soon after the last script lets go of the page. */
  const inUse = (targetId) =>
    [...runners].some((r) =>
      [...r.channels.values()].some((c) => [...c.sessions.values()].some((x) => x.page === targetId))
    );
  function releasePage(targetId, after = 10000) {
    const w = watched.get(targetId);
    if (!w) return;
    clearTimeout(w.leaving);
    w.leaving = setTimeout(() => {
      // A page at rest never gives the picture it still owes, and goes on drawing for it.
      const picture = pictures.get(targetId);
      if (picture) picture.then(() => releasePage(targetId));
      else if (!inUse(targetId)) unwatchPage(targetId);
    }, after).unref();
  }

  // Changes to tabs must not interleave.
  let tail = Promise.resolve();
  const serial = (fn) => {
    const p = tail.then(fn);
    tail = p.catch(() => {});
    return p;
  };
  const settle = async (s, tabId) => {
    for (let i = 0; i < 100; i++) {
      await sync();
      const t = tabsOf(s).find((t) => t.tabId === tabId);
      if (t) return t.targetId;
      await sleep(15);
    }
  };

  async function open(name, make, createdBy, ownership = "agent") {
    const id = state.nextId++;
    const s = { id, name, createdBy, ownership, tabs: new Map(), opening: true, groupId: null };
    const { groupId, tabId, profileId, profileName } = await make();
    s.groupId = groupId;
    s.profileId = profileId;
    s.profileName = profileName;
    s.touched = Date.now();
    spaces.set(id, s);
    s.active = await settle(s, tabId);
    s.opening = false;
    broadcast();
    return s;
  }
  const changeControl = async (s, event, name) => {
    if (!s || (s.agentBlocked && event !== "stop")) return guard(s);
    const next = nextControl(s, event);
    if (!next) {
      return s.locked ? err("manual_takeover", "DAYBREAK_TASK_SPACE_USER_IN_CONTROL") : guard(s);
    }
    if (name) s.name = name;
    Object.assign(s, next);
    if (event !== "handoff") s.reason = "";
    if (next.ownership !== "agent") withdraw(s);
    for (const id of s.tabs.keys()) {
      if (next.ownership !== "agent") unwatchPage(id);
      else if (inUse(id)) await watchPage(id);
    }
    broadcast();
    await paint();
  };
  const unique = (name) => {
    const used = new Set([...spaces.values()].map((s) => s.name));
    let n = name;
    for (let i = 2; used.has(n); i++) n = `${name} ${i}`;
    return n;
  };
  const api = {
    async listTaskSpaces() {
      await sync();
      return {
        taskSpaces: visibleDesks().map((s) => ({ ...pub(s), recentTabTitles: tabsOf(s).map((t) => t.title) })),
      };
    },
    async listProfiles() {
      return {
        profiles: (await profiles()).map(({ id, name, isDefault, isPrivate }) => ({
          id,
          name,
          isDefault: !!isDefault,
          isPrivate: !!isPrivate,
        })),
      };
    },
    async createTaskSpace(_, name, profileId) {
      const profile = await profileNamed(profileId);
      if (!profile) return err(`Profile not found: ${profileId}`, "DAYBREAK_PROFILE_NOT_FOUND");
      await sync();
      if ([...spaces.values()].some((s) => s.name === name)) {
        return err(`Task space name already exists: ${name}`, "DAYBREAK_TASK_SPACE_NAME_IN_USE");
      }
      return pub(await open(name, () => call("create", name, false, profile.id), "agent"));
    },
    async claimTaskSpace(_, id, name) {
      await sync();
      const s = spaces.get(id);
      if (!s) return err(`Task space not found: ${id}`, "DAYBREAK_TASK_SPACE_NOT_FOUND");
      const error = await changeControl(s, "claim", name);
      return error ?? pub(s);
    },
    async closeTaskSpace(id) {
      const s = spaces.get(id);
      if (!s) return err(`Task space not found: ${id}`, "DAYBREAK_TASK_SPACE_NOT_FOUND");
      const g = guard(s);
      if (g) return g;
      await closeSpace(s);
      return `${id} task space closed.`;
    },
    async completeTaskSpace(id) {
      const error = await changeControl(spaces.get(id), "complete");
      return error ?? `${id} task space completed.`;
    },
    async handOffTaskSpace(id) {
      const error = await changeControl(spaces.get(id), "handoff");
      return error ?? `${id} has been handed off to the user.`;
    },
    /** What the user is to do, said before the Desk is theirs. */
    async setHandOffReason(id, text) {
      const s = spaces.get(id);
      const g = guard(s);
      if (g) return g;
      if (typeof text !== "string") return err("handOff takes one short sentence", "DAYBREAK_INVALID_ARGUMENT");
      s.reason = text.trim().slice(0, 200);
    },
    async ask(id, asking) {
      const s = spaces.get(id);
      const g = guard(s);
      if (g) return g;
      if (!shell) return err("this browser cannot show a question; ask in your own chat", "DAYBREAK_OPERATION_FAILED");
      const no = objection(asking);
      if (no) return err(no, "DAYBREAK_INVALID_ARGUMENT");
      s.question = asked(s.question, asking);
      s.touched = Date.now();
      await paint();
    },
    async readAnswer(id) {
      const s = spaces.get(id);
      const g = guard(s);
      if (g) return g;
      if (!s.question) return null;
      const { question, state, answer } = s.question;
      if (state !== "waiting") s.question.read = true;
      return { question, state, answer };
    },
    async takeOverTaskSpace(id) {
      const error = await changeControl(spaces.get(id), "resume");
      return error ?? `${id} has been taken over by the agent.`;
    },
    async setAgentTaskState(id, text) {
      const s = spaces.get(id);
      const g = guard(s);
      if (g) return g;
      s.status = String(text).slice(0, 200);
      if (shell) call("cursor", s.groupId, { label: s.status }).catch(() => {});
      return `${id} state updated.`;
    },
    /** The agent's pointer moved or pressed: the Electron build draws it over the page. */
    async cursor(id, m) {
      const s = spaces.get(id);
      if (shell && !guard(s) && s.groupId != null) call("cursor", s.groupId, m).catch(() => {});
      return "ok";
    },
    async listTabs(id) {
      await sync();
      const s = spaces.get(id);
      const g = guard(s);
      if (g) return g;
      const tabs = tabsOf(s);
      const active = tabs.find((t) => t.targetId === s.active) || tabs.find((t) => t.shown) || tabs.at(-1);
      return {
        tabs: tabs.map((t, index) => ({
          index,
          targetId: t.targetId,
          url: t.url,
          title: t.title,
          active: t === active,
          ...(openers.has(t.targetId) && { openerId: openers.get(t.targetId) }),
        })),
      };
    },
    async createTab(id, url) {
      await sync();
      const s = spaces.get(id);
      const g = guard(s);
      if (g) return g;
      if (!allowedUrl(url)) return err(`agents may not open ${url.split(":")[0]}: pages`, "DAYBREAK_INVALID_ARGUMENT");
      const targetId = await settle(s, await call("createTab", s.groupId, url));
      if (!targetId) return err("tab not created", "DAYBREAK_OPERATION_FAILED");
      // Until its page starts, a new tab looks like a blank page that has finished loading.
      for (
        let i = 0;
        i < 100 && !/^about:blank/.test(url) && /^(about:blank)?$/.test(infos.get(targetId)?.url ?? "");
        i++
      ) await sleep(15);
      s.active = targetId;
      return { targetId, url };
    },
    async activateTab(spaceId, targetId) {
      // Remembered, not shown: switching the visible tab would pull the page from under a user who is watching.
      if (!spaceOf(targetId)) await sync();
      const s = spaceOf(targetId);
      // A tab of the script's own Desk says why it may not be touched, as any other command there does (the user may
      // have taken over a moment ago); a tab anywhere else is not there at all.
      const no = s && guard(s);
      if (no && s.id === spaceId) return no;
      if (!s || no) return err("No target with given id found", "DAYBREAK_OPERATION_FAILED");
      s.active = targetId;
      return true;
    },
  };
  async function closeSpace(s) {
    forgetDesk(s);
    await call("close", [...s.tabs.values()].map((t) => t.tabId));
    broadcast();
  }
  function stopScripts(s, why) {
    for (const r of runners) {
      if (r.running && r.spaceId === s.id) {
        r.stopReason = why;
        r.kill();
      }
    }
  }

  // ---- the user's controls --------------------------------------------------
  async function onUser({ type, tabId, groupId, spaceId, profileId, on, expectedState, question, answer }) {
    if (type === "changed") return sync();
    await sync();
    if (type === "panel") return pushPanel();
    const s = spaceId != null
      ? spaces.get(spaceId)
      : [...spaces.values()].find((s) => s.groupId === groupId || [...s.tabs.values()].some((t) => t.tabId === tabId));
    log("user:", type, s?.name ?? "(own tab)");
    if (type === "reveal") {
      const t = s && (s.tabs.get(s.active) || tabsOf(s)[0]);
      if (t) await call("reveal", t.tabId);
      return;
    }
    if (type === "new") {
      let n = 2;
      while ([...spaces.values()].some((s) => s.name === `Desk ${n}`)) n++;
      return void (await open(`Desk ${n}`, () => call("create", `Desk ${n}`, true, profileId), "user", "user"));
    }
    if (type === "pin") {
      if (s) s.pinned = !!on;
      return;
    }
    if (type === "reply") {
      // The question on show may have been withdrawn, or replaced by another, a moment ago.
      if (!s || waiting(s)?.id !== question) return;
      if (answer === undefined) withdraw(s);
      else s.question = answered(s.question, answer);
      s.touched = Date.now();
      return paint();
    }
    if (type === "give") type = s ? "" : "toggle";
    if (type === "next") {
      const order = [...spaces.values()].sort((a, b) =>
        (b.ownership === "agentDelegatedToUser") - (a.ownership === "agentDelegatedToUser") || a.id - b.id
      );
      const next = s ? order[(order.indexOf(s) + 1) % order.length] : order[0];
      const t = next && (next.tabs.get(next.active) || [...next.tabs.values()][0]);
      if (t) await call("reveal", t.tabId);
      return;
    }
    // Two clicks on the same visible action are one request, never a takeover followed by a hand-back.
    if (expectedState && (!s || look(s) !== expectedState)) return;
    if (type === "toggle" && !s) {
      const made = await call("adopt", tabId);
      return void (await open(unique(made.title.slice(0, 40)), async () => ({ groupId: made.groupId, tabId }), "user"));
    }
    if (!s) return;
    if (type === "toggle") {
      await changeControl(s, "toggle");
      if (s.locked) {
        const t = [...s.tabs].find(([, t]) => t.tabId === tabId);
        if (t) s.active = t[0];
      }
    }
    if (type === "stop" || type === "close") {
      await changeControl(s, "stop");
      stopScripts(
        s,
        say(
          `用户停止了任务「${s.name}」。不要重试，等用户说明下一步。`,
          `The user stopped the task "${s.name}". Do not retry; wait for the user to say what to do next.`,
        ),
      );
      if (type === "close") await closeSpace(s);
      if (spaceId != null) await pushPanel();
    }
  }

  // ---- pictures ---------------------------------------------------------------
  /**
   * For a picture at another scale Chromium makes the page that much smaller, and gives it its size back when the
   * picture is there. A picture asked for meanwhile takes the small size for the page's own, and a session that leaves
   * meanwhile never gives it back. So a page's pictures are taken one by one, and a session stays for its own.
   */
  const pictures = new Map();
  /** Calls `take` once the pictures of this page asked for before are over. Its own is when what it returns settles. */
  function inTurn(page, take) {
    const picture = Promise.resolve(pictures.get(page)).then(take).catch(() => {});
    pictures.set(page, picture);
    picture.then(() => pictures.get(page) === picture && pictures.delete(page));
    return picture;
  }
  /** The sessions a picture is being taken through: of which page, when it is over, and what says that it is. */
  const taking = new Map();
  /**
   * Hands `done` the answer. Over is also a picture whose page has closed, crashed or gone on to another document: that
   * one starts at the right size, and the picture never comes. The session has to have its Page events on to hear of it.
   */
  function takePicture(page, sessionId, params, done) {
    let end;
    const over = new Promise((ok) => end = ok);
    taking.set(sessionId, { page, over, end });
    cdp.raw("Page.captureScreenshot", params, sessionId, (answer) => {
      done(answer);
      end();
    });
    return over.then(() => taking.delete(sessionId));
  }

  // ---- the Desk panel ---------------------------------------------------------
  const thumbs = (state.thumbs ??= new Map());
  function forgetDesk(s) {
    spaces.delete(s.id);
    thumbs.delete(s.id);
    sentThumbs.delete(s.id);
  }
  let shooting = false;
  function shown(s) {
    // Electron has a selected tab in every Desk, independently of the page the SDK last used.
    if (shell) {
      for (const [targetId, tab] of s.tabs) if (tab.shown) return { targetId, ...tab };
    }
    return s.tabs.has(s.active) ? { targetId: s.active, ...s.tabs.get(s.active) } : tabsOf(s)[0];
  }
  /** A small picture of the page a Desk is on. A page that has nothing to draw yet does not answer, so this gives up
   *  quietly. */
  async function shoot(s) {
    const tab = shown(s);
    if (!tab || s.agentBlocked || disposed || spaces.get(s.id) !== s) return;
    const { targetId, url } = tab;
    const current = () => {
      if (s.agentBlocked || disposed || spaces.get(s.id) !== s) return false;
      const selected = shown(s);
      return selected?.targetId === targetId && selected.url === url;
    };
    // A page at rest gives no picture.
    const resting = !watched.has(targetId);
    let sid;
    try {
      const deadline = performance.now() + 4000;
      await Promise.race([watchPage(targetId), sleep(4000)]);
      // A session of its own, to be let go of the moment the page goes on to another document.
      sid = (await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
      await cdp.send("Page.enable", {}, sid, 4000);
      const { cssVisualViewport: v } = await cdp.send("Page.getLayoutMetrics", {}, sid, 4000);
      const remaining = deadline - performance.now();
      // While a script takes a picture of this page the old preview will do: the next refresh is soon.
      if (remaining <= 0 || !current() || pictures.has(targetId)) return;
      // In eighths, and of a size that eight divides: a picture that comes out at a broken size is resized once more
      // and loses its colour profile, and on a wide-gamut screen its colours with it.
      const eighths = Math.min(8, Math.ceil((8 * 760) / v.clientWidth));
      const params = {
        format: "jpeg",
        quality: 72,
        optimizeForSpeed: true,
        clip: {
          x: v.pageX,
          y: v.pageY,
          width: v.clientWidth - v.clientWidth % 8,
          height: v.clientHeight - v.clientHeight % 8,
          scale: eighths / 8,
        },
      };
      let shot;
      const keep = (answer) => shot = decode(answer).result;
      await Promise.race([inTurn(targetId, () => takePicture(targetId, sid, params, keep)), sleep(remaining)]);
      if (shot?.data && current()) {
        thumbs.set(s.id, { targetId, url, at: Date.now(), data: "data:image/jpeg;base64," + shot.data });
      }
    } catch {
    } finally {
      if (resting) releasePage(targetId, 0);
      const leave = () => cdp.send("Target.detachFromTarget", { sessionId: sid }).catch(() => {});
      if (sid) Promise.resolve(taking.get(sid)?.over).then(leave);
    }
  }
  const thumbFor = (s, tab) => {
    const cached = thumbs.get(s.id);
    if (cached && (cached.targetId !== tab.targetId || cached.url !== tab.url)) thumbs.delete(s.id);
    const th = thumbs.get(s.id)?.data ?? null;
    if (!shell) return th;
    if (sentThumbs.get(s.id) === th) return undefined;
    sentThumbs.set(s.id, th);
    return th;
  };
  /** Whether a Desk needs a new picture. A page at rest hardly changes, and has to be woken for one. */
  function due(s) {
    const taken = thumbs.get(s.id)?.at;
    if (!taken || s.ownership !== "agent") return !taken;
    return watched.has(shown(s).targetId) || Date.now() - taken > 30000;
  }
  async function pushPanel() {
    const send = () =>
      call("panel", {
        hint: `${join(app, "daybreak")} skill`,
        spaces: [...spaces.values()].filter((s) => s.tabs.size).map((s) => {
          if (s.agentBlocked || s.profileId === "Private") return { id: s.id, state: look(s), thumb: null };
          const t = shown(s);
          return {
            id: s.id,
            name: s.name,
            state: look(s),
            status: s.status || "",
            profile: s.profileName || "Personal",
            tabId: t.tabId,
            title: t.title,
            url: t.url,
            thumb: thumbFor(s, t),
          };
        }),
      }).catch(() => {
        sentThumbs.clear();
      });
    await send();
    const desks = [...spaces.values()].filter((s) =>
      s.tabs.size && !s.agentBlocked && s.profileId !== "Private" && due(s)
    );
    if (shooting || !desks.length) return;
    shooting = true;
    capturePreviews(desks, shoot).then(() => serial(() => disposed ? undefined : send())).finally(() => {
      shooting = false;
    });
  }
  /** The control bar belongs to the user; an agent's own screenshots show the page without it. */
  const veil = (page, on) => {
    const t = spaceOf(page)?.tabs.get(page);
    return t?.tabId > 0 ? call("veil", t.tabId, on).catch(() => {}) : Promise.resolve();
  };

  // ---- what a script can reach ------------------------------------------------
  /** The page a target belongs to, following cross-process iframes up to their tab. */
  function pageOf(targetId, depth = 0) {
    const t = infos.get(targetId);
    if (!t || depth > 20) return undefined;
    if (t.type === "page" || t.type === "tab") return targetId;
    if (t.type !== "iframe") return undefined;
    return (t.parentId && t.parentId !== targetId && pageOf(t.parentId, depth + 1)) || state.frameOwner?.get(targetId);
  }
  const inControl = (pageId) => {
    const s = pageId && spaceOf(pageId);
    return !!s && !s.agentBlocked && s.ownership === "agent";
  };
  const reachable = (targetId) => inControl(pageOf(targetId));
  state.frameOwner ??= new Map();

  /** One CDP connection of one script. Each gets its own browser session, so scripts never share ids or events. */
  class Channel {
    constructor(runner, n) {
      this.runner = runner;
      this.n = n;
      this.sessions = new Map();
      this.queue = cdp.send("Target.attachToBrowserTarget").then(({ sessionId }) => {
        this.root = sessionId;
        sessionOwner.set(sessionId, this);
      });
    }
    /** Hands the script a message, or an answer (`answer`) as it came: only the script knows what it needs of it. */
    post(m) {
      if (this.runner.connected) this.runner.send({ ch: this.n, m });
    }
    /** The user has the page now. */
    refuse(id) {
      this.post({ sendError: ["manual_takeover", "DAYBREAK_TASK_SPACE_USER_IN_CONTROL"], id });
    }
    /** Keep arrival order; only the very first command waits for the session to exist. */
    command(m) {
      if (this.root) this.run(m);
      else this.queue = this.queue.then(() => this.run(m));
    }
    run({ id, method, params = {}, sessionId }) {
      const fail = (message) => this.post({ id, error: { message }, ...(sessionId && { sessionId }) });
      const own = sessionId && this.sessions.get(sessionId);
      if (sessionId && !own) return fail("Session with given id not found.");
      if (own && !inControl(own.page)) {
        return method === "Target.detachFromTarget" ? this.forward(id, method, params, sessionId) : this.refuse(id);
      }
      const no = refusal(method, params, !sessionId);
      if (no) return fail(no);
      if (own) {
        const s = spaceOf(own.page);
        if (s) s.touched = Date.now();
      }
      if (method === "Page.captureScreenshot" && own) {
        return void inTurn(own.page, () => this.photograph(own.page, id, params, sessionId));
      }
      if (isTargetMethod(method)) {
        if (params.targetId !== undefined && !reachable(params.targetId)) return fail("No target with given id found");
        if (params.sessionId !== undefined && !this.sessions.has(params.sessionId)) {
          return fail("Session with given id not found.");
        }
        if (method === "Target.attachToTarget") params = { targetId: params.targetId, flatten: true };
        if (method === "Target.setAutoAttach") params = { ...params, flatten: true };
        if (method === "Target.getTargetInfo" && params.targetId === undefined && !sessionId) {
          return fail("targetId is required");
        }
        if (method === "Target.getTargets") {
          return cdp.raw(method, {}, this.root, (answer) => {
            const { targetInfos = [] } = decode(answer).result ?? {};
            for (const t of targetInfos) infos.set(t.targetId, t);
            this.post({
              id,
              ...(sessionId && { sessionId }),
              result: { targetInfos: targetInfos.filter((t) => reachable(t.targetId)) },
            });
          });
        }
        if (method !== "Target.setAutoAttach" && method !== "Target.detachFromTarget") {
          return this.forward(id, method, params, undefined, sessionId);
        }
      }
      this.forward(id, method, params, sessionId);
    }
    async photograph(page, id, params, sessionId) {
      // Any of this may have changed while the picture waited for its turn.
      if (!this.sessions.has(sessionId)) return;
      if (!inControl(page)) return this.refuse(id);
      await veil(page, true);
      await takePicture(page, sessionId, params, (answer) => this.post({ id, sessionId, answer }));
      veil(page, false);
    }
    forward(id, method, params, sessionId, as = sessionId) {
      cdp.raw(method, params, sessionId || this.root, (answer) => {
        const reply = () => this.post({ id, sessionId: as, answer });
        const attached = method === "Target.attachToTarget" && decode(answer).result;
        if (!attached) return reply();
        this.adopt(attached.sessionId, pageOf(params.targetId), params.targetId);
        // Input sent to a tab that is still asleep is lost, so the script gets the page once it is awake.
        Promise.race([watched.get(params.targetId)?.ready, sleep(2000)]).then(reply);
      });
    }
    adopt(sid, page, targetId) {
      if (this.sessions.has(sid)) return;
      this.sessions.set(sid, { page });
      sessionOwner.set(sid, this);
      if (targetId === page) {
        cdp.raw("Emulation.setFocusEmulationEnabled", { enabled: true }, sid, () => {});
        watchPage(page);
      }
    }
    event({ method, params, sessionId }) {
      const root = sessionId === this.root;
      const own = this.sessions.get(sessionId);
      if (method === "Target.attachedToTarget") {
        const t = params.targetInfo;
        infos.set(t.targetId, t);
        if (!root && own && t.type === "iframe") state.frameOwner.set(t.targetId, own.page);
        this.adopt(params.sessionId, root ? pageOf(t.targetId) : own?.page, t.targetId);
      }
      if (method === "Target.detachedFromTarget") {
        this.sessions.delete(params.sessionId);
        sessionOwner.delete(params.sessionId);
      }
      if (root && method.startsWith("Target.target")) {
        const id = params.targetInfo?.targetId || params.targetId;
        if (method === "Target.targetDestroyed" ? !this.known?.has(id) : !reachable(id)) return;
        (this.known ??= new Set()).add(id);
      }
      // Nothing that happens while the user is in control reaches the agent.
      if (own && !inControl(own.page)) return;
      if (isSecretEvent(method)) return;
      this.post({ method, params, ...(!root && { sessionId }) });
    }
    /** Everything is let go of at once, but for a page whose picture is still being taken. */
    close() {
      const waits = [...this.sessions.keys()].map((s) => taking.get(s)?.over).filter(Boolean);
      for (const [s, x] of this.sessions) {
        sessionOwner.delete(s);
        if (x.page) releasePage(x.page);
        if (waits.length && !taking.has(s)) cdp.raw("Target.detachFromTarget", { sessionId: s }, this.root, () => {});
      }
      this.sessions.clear();
      Promise.all([this.queue, ...waits]).then(() => {
        sessionOwner.delete(this.root);
        cdp.send("Target.detachFromTarget", { sessionId: this.root }).catch(() => {});
      });
    }
  }

  // ---- browser events -------------------------------------------------------
  function noteTarget(t) {
    infos.set(t.targetId, t);
    if (!t.openerId) return;
    openers.set(t.targetId, t.openerId);
    // A popup belongs to its opener's Desk from its first moment.
    const s = t.type === "page" && !spaceOf(t.targetId) && !state.seen?.has(t.targetId) && spaceOf(t.openerId);
    if (!s) return;
    s.tabs.set(t.targetId, { tabId: -1, grouped: false, index: 1e6, url: t.url, title: t.title });
    if (!inControl(t.targetId)) return;
    // Out of sight it has no size until it is in use, and would lay itself out for none.
    watchPage(t.targetId);
    releasePage(t.targetId);
  }
  cdp.onEvent = (m) => {
    if (m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") noteTarget(m.params.targetInfo);
    if (m.method === "Runtime.bindingCalled" && m.sessionId === ext) {
      const action = JSON.parse(m.params.payload);
      if (shell && action.type === "deskAccess") {
        const desk = [...spaces.values()].find((s) => s.groupId === action.groupId);
        if (!action.on) setDeskAccess(desk, false);
        return void serial(async () => {
          setDeskAccess(desk, action.on);
          await sync();
        }).catch((e) => log("Desk access update failed:", e.message));
      }
      return void serial(() => onUser(action)).catch((e) => log("control failed:", e.message));
    }
    if (m.method === "Target.detachedFromTarget" && m.params.sessionId === ext) ext = undefined;
    if (m.method === "Target.detachedFromTarget") taking.get(m.params.sessionId)?.end();
    if (m.method === "Page.frameNavigated" && !m.params.frame.parentId) taking.get(m.sessionId)?.end();
    if (m.method === "Target.targetCrashed") {
      for (const picture of taking.values()) if (picture.page === m.params.targetId) picture.end();
    }
    sessionOwner.get(m.sessionId)?.event(m);
    if (m.method === "Target.targetDestroyed" && !m.sessionId) {
      infos.delete(m.params.targetId);
      watched.delete(m.params.targetId);
      state.frameOwner.delete(m.params.targetId);
    }
  };

  // ---- scripts --------------------------------------------------------------
  function spawnRunner(sdkPath) {
    const r = fork(RUNNER, [], { silent: true, cwd: app, env: sdkEnv(), serialization: "advanced" });
    r.sdkPath = sdkPath;
    r.channels = new Map();
    runners.add(r);
    r.on("message", async (m) => {
      if (m.ch) {
        let c = r.channels.get(m.ch);
        if (!c) r.channels.set(m.ch, c = new Channel(r, m.ch));
        return c.command(m.m);
      }
      if (m.space !== undefined) {
        r.spaceId = m.space;
        return;
      }
      let result;
      try {
        result = !Object.hasOwn(api, m.method)
          ? err("unknown call", "DAYBREAK_INVALID_ARGUMENT")
          : m.method === "cursor" // display only: never queued behind real work
          ? await api.cursor(...m.args)
          : await serial(() => api[m.method](...m.args));
      } catch (e) {
        result = err(e.message, "DAYBREAK_OPERATION_FAILED");
      }
      if (r.connected) r.send({ n: m.n, result });
    });
    r.on("error", () => {});
    r.on("close", () => {
      runners.delete(r);
      for (const c of r.channels.values()) c.close();
      if (warm === r) warm = undefined;
    });
    r.send({ prepare: { sdkPath } });
    return r;
  }
  /** A runner with the SDK already loaded, so a script starts at once. */
  const prewarm = () => {
    if (!disposed && !warm) warm = spawnRunner(paths.sdk);
  };

  function run(c, req) {
    const sdk = req.sdkPath || paths.sdk;
    let r;
    if (warm && warm.sdkPath === sdk && warm.connected) {
      r = warm;
      warm = undefined;
    } else r = spawnRunner(sdk);
    r.running = true;
    state.runs++;
    const out = (k) => (d) => c.writable && c.write(JSON.stringify({ [k]: d.toString() }) + "\n");
    r.stdout.setEncoding("utf8").on("data", out("out"));
    r.stderr.setEncoding("utf8").on("data", out("err"));
    r.on("close", (code) => {
      if (r.stopReason) out("err")(r.stopReason + "\n");
      c.end(JSON.stringify({ exit: r.stopReason ? 1 : code ?? 1 }) + "\n");
    });
    c.on("close", () => r.kill());
    r.send({ start: { script: req.script, cwd: req.cwd, spaces: visibleDesks().map(pub) } });
    setTimeout(prewarm, 50);
  }
  function connect(c) {
    c.on("error", () => {});
    createInterface({ input: c }).once("line", async (line) => {
      const req = JSON.parse(line);
      if (req.status) {
        await serial(sync).catch(() => {});
        return c.end(
          JSON.stringify({
            status: {
              pid: process.pid,
              uptime: Date.now() - state.startedAt,
              runs: state.runs,
              dev: !!state.dev,
              engine: state.engine || "chrome",
              version: state.version,
              reloads: state.reloads || [],
              rss: process.memoryUsage().rss,
              browserPid: state.browserPid,
              spaces: visibleDesks().map((s) => ({
                ...pub(s),
                status: s.status,
                tabs: tabsOf(s).map(({ title, url }) => ({ title, url })),
              })),
            },
          }) + "\n",
        );
      }
      if (req.reload && control) return c.end(JSON.stringify(await control.reload(req.reload)) + "\n");
      if (req.watch !== undefined && control) {
        control.setWatch(!!req.watch);
        return c.end("{}\n");
      }
      if (req.show) {
        await (typeof req.show === "number"
          ? serial(() => onUser({ type: "reveal", spaceId: req.show }))
          : call("front")).catch((e) => log("show failed:", e.message));
        return c.end("{}\n");
      }
      // The answer is the end of the connection, which comes when the browser has closed and this process ends.
      if (req.stop) return process.kill(process.pid, "SIGTERM");
      run(c, req);
    });
  }

  // An agent's Desk that nobody has used for half an hour is closed. Not the user's own, pinned ones, or ones waiting for the user.
  // How long: DAYBREAK_IDLE_MINUTES, else the browser's Settings (0 means never), else half an hour.
  const idleMs = async () => {
    const env = process.env.DAYBREAK_IDLE_MINUTES;
    const m = env ? Number(env) : shell ? (await call("prefs").catch(() => ({}))).idleMinutes ?? 30 : 30;
    return m > 0 ? m * 60000 : Infinity;
  };
  const sweep = setInterval(() =>
    serial(async () => {
      const IDLE = await idleMs();
      for (const s of [...spaces.values()]) {
        if (
          s.createdBy === "agent" && look(s) === "agent" && !s.pinned && !s.opening &&
          Date.now() - (s.touched || Date.now()) > IDLE && ![...runners].some((r) => r.running && r.spaceId === s.id)
        ) {
          log("closing idle Desk:", s.name);
          await closeSpace(s);
        }
      }
    }).catch(() => {}), 60000);
  sweep.unref();

  const ready = (async () => {
    prewarm(); // it needs nothing of the browser, so it gets ready meanwhile
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    for (const t of (await cdp.send("Target.getTargets")).targetInfos) noteTarget(t);
    await connectExtension();
    painted = "";
    await serial(sync);
  })();

  return {
    ready,
    connect,
    async idle() {
      for (let i = 0; i < 600 && [...runners].some((r) => r.running); i++) await sleep(100);
      await tail;
    },
    async reloadExtension() {
      if (shell) await call("reloadUi");
      else {
        ext = undefined;
        await connectExtension(true);
      }
      painted = "";
      await serial(sync);
    },
    async dispose() {
      disposed = true;
      clearInterval(sweep);
      for (const r of runners) r.kill();
      for (const id of [...watched.keys()]) unwatchPage(id);
      if (ext) await cdp.send("Target.detachFromTarget", { sessionId: ext }).catch(() => {});
    },
  };
}
