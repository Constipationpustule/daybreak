// One process per agent script. It has no connection to the browser of its own; every command goes through core.mjs.
import { pathToFileURL } from "node:url";
import { decode } from "./cbor.mjs";
import { readPages } from "./pages.mjs";
import { paths } from "./paths.mjs";
import { addQuestions } from "./questions.mjs";
import { compile, explain, openTask, printed } from "./script.mjs";
import { Snapshotter } from "./snapshot.mjs";
import { readAll, runSteps } from "./steps.mjs";

let spaces = new Map();
let current;
let n = 0;
const calls = new Map();
const gates = {};
const on = (k) =>
  new Promise((ok) => {
    gates[k] = ok;
  });
const prepared = on("prepare"), started = on("start");
process.on("disconnect", () => process.exit(1));
const call = (method, ...args) =>
  new Promise((ok) => {
    // After a click the kit looks for tabs it opened. If that was the script's last, nobody needs to know.
    if (method === "listTabs" && !process.connected) return;
    calls.set(++n, ok);
    process.send({ n, method, args });
  });

/** A message as the script's side expects it: the browser's answers come as bytes, with the ids of another connection. */
const opened = ({ answer, ...m }, without) => answer ? { ...decode(answer, without), ...m } : m;

/** An SDK from elsewhere (`--sdk-path`) expects text. DayBreak's own takes a message as it is, however long. */
const tellSdk = (m) => hostApi.onCDPMessage?.(sdkPath === paths.sdk ? m : JSON.stringify(m));

/** The CDP channel of the snapshotter and of `readPages`, apart from the SDK's. */
const ownCdp = {
  n: 0,
  pending: new Map(),
  listeners: new Set(),
  /** `without` names what of the answer is of no use here. */
  send(method, params = {}, sessionId, { timeout = 10000, without } = {}) {
    const id = ++this.n;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        no(new Error(method + " timed out"));
      }, timeout);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        const { result, error, sendError } = opened(m, without);
        error || sendError
          ? no(Object.assign(new Error(error?.message || sendError[0]), sendError && { error_code: sendError[1] }))
          : ok(result);
      });
      process.send({ ch: 2, m: { id, method, params, sessionId } });
    });
  },
  receive(m) {
    if (m.id !== undefined) {
      const f = this.pending.get(m.id);
      this.pending.delete(m.id);
      f?.(m);
    } else for (const l of this.listeners) l(m);
  },
};
const shots = new Snapshotter(ownCdp);

process.on("message", (m) => {
  if (m.ch === 2) return ownCdp.receive(m.m);
  if (m.ch === 1) {
    return m.m.sendError ? hostApi.onSendCDPMessageError?.(...m.m.sendError) : tellSdk(opened(m.m));
  }
  if (m.spaces) spaces = new Map(m.spaces.map((s) => [s.id, s]));
  else if (m.n) {
    calls.get(m.n)?.(m.result);
    calls.delete(m.n);
  } else for (const k of Object.keys(gates)) if (m[k]) gates[k](m[k]);
});

const coded = (msg, code, T = Error) => Object.assign(new T(msg), { error_code: code });
const bad = (m) => {
  throw coded(m, "DAYBREAK_INVALID_ARGUMENT", TypeError);
};
const gate = () => {
  if (current === undefined) return ["Task space not selected", "DAYBREAK_TASK_SPACE_NOT_SELECTED"];
  const s = spaces.get(current);
  if (!s) return [`Task space not found: ${current}`, "DAYBREAK_TASK_SPACE_NOT_FOUND"];
  if (s.ownership === "user") return ["Task space is not assigned to the agent", "DAYBREAK_TASK_SPACE_INACTIVE"];
  if (s.ownership !== "agent") return ["manual_takeover", "DAYBREAK_TASK_SPACE_USER_IN_CONTROL"];
};
const scoped = (method) => async (...a) =>
  current === undefined
    ? { error: "Task space not selected", error_code: "DAYBREAK_TASK_SPACE_NOT_SELECTED" }
    : call(method, current, ...a);

const hostApi = globalThis.daybreakHost = {
  getBrowserVersion: async () => ({ currentVersion: "0.1.0", updateAvailable: false }),
  useTaskSpace(id) {
    if (typeof id !== "number") bad("useTaskSpace requires a numeric id");
    if (id !== current) process.send({ space: id });
    current = id;
    return id;
  },
  listTaskSpaces: () => call("listTaskSpaces"),
  listProfiles: () => call("listProfiles"),
  createTaskSpace(name, profileId) {
    if (typeof name !== "string" || !name) bad("createTaskSpace requires a name");
    return call("createTaskSpace", current, name, profileId);
  },
  claimTaskSpace(id, name) {
    if (typeof id !== "number") bad("claimTaskSpace requires a numeric id");
    return call("claimTaskSpace", current, id, name);
  },
  closeTaskSpace: scoped("closeTaskSpace"),
  completeTaskSpace: scoped("completeTaskSpace"),
  handOffTaskSpace: scoped("handOffTaskSpace"),
  takeOverTaskSpace: scoped("takeOverTaskSpace"),
  setAgentTaskState: scoped("setAgentTaskState"),
  listTabs: scoped("listTabs"),
  createTab(url) {
    if (typeof url !== "string") bad("createTab requires a url");
    return scoped("createTab")(url);
  },
  /** Where the agent's pointer is, so the browser can draw it gliding there. Display only: never waited for. */
  animationHighlightMouseToPosition: async (x, y) => {
    const g = gate();
    if (g) return { error: g[0], error_code: g[1] };
    if (Number.isFinite(x) && Number.isFinite(y)) call("cursor", current, { x, y }).catch(() => {});
    return "ok";
  },
  async snapshot(options = {}) {
    const g = gate();
    if (g) throw coded(...g);
    const { tabs, error, error_code } = await scoped("listTabs")();
    if (error) throw coded(error, error_code);
    const tab = tabs.find((t) => t.active);
    if (!tab) throw coded("no tab", "DAYBREAK_WEB_CONTENTS_UNAVAILABLE");
    if (options.maxResultLength === 1) return { content: "", refs: [] };
    try {
      return await shots.capture(tab.targetId, options);
    } catch (e) {
      throw coded(e.message, e.error_code || "DAYBREAK_SNAPSHOT_FAILED");
    }
  },
  sendCDPMessage(text) {
    if (typeof text !== "string") bad("sendCDPMessage requires a string");
    const g = gate();
    if (g) return void setImmediate(() => hostApi.onSendCDPMessageError?.(...g));
    const m = JSON.parse(text);
    const reply = (r) => setImmediate(() => tellSdk({ id: m.id, sessionId: m.sessionId, ...r }));
    const target = m.method === "Target.activateTarget" ? m.params.targetId : undefined;
    if (target) {
      return void call("activateTab", current, target).then((r) =>
        // A Desk that changed hands while the question was on its way is said as it is for any other command.
        r?.error_code?.startsWith("DAYBREAK_TASK_SPACE_")
          ? hostApi.onSendCDPMessageError?.(r.error, r.error_code)
          : reply(r?.error ? { error: { message: r.error } } : { result: {} })
      );
    }
    // Pages are never raised, and upstream's "stop hiding console traffic" is already true in a stock browser.
    if (m.method === "Page.bringToFront" || m.method === "hostAutomated.disable") return reply({ result: {} });
    if (m.method === "Input.dispatchMouseEvent" && m.params?.type === "mousePressed") {
      const { x, y } = m.params;
      call("cursor", current, { x, y, press: true }).catch(() => {});
    }
    process.send({ ch: 1, m });
  },
  onCDPMessage: undefined,
  onSendCDPMessageError: undefined,
};

// The kit writes everything a script logged in one go as the process ends. A pipe that does not block takes only its
// first 64 KB of that.
process.stdout._handle?.setBlocking?.(true);
const nativeConsole = console;
const { sdkPath } = await prepared;
const sdk = import(pathToFileURL(sdkPath).href);
sdk.catch(() => {});
const start = await started;
try {
  spaces = new Map(start.spaces.map((s) => [s.id, s]));
  process.chdir(start.cwd);
  await sdk;
  const channel = {
    cdp: ownCdp,
    session: (targetId) => shots.session(targetId),
    tabs: async () => (await hostApi.listTabs()).tabs ?? [],
  };
  for (const name of ["taskSpace", "claimTaskSpace", "takeOverTaskSpace"]) {
    const enter = globalThis[name];
    globalThis[name] = async (...args) => {
      const desk = await enter(...args);
      return desk && addQuestions(desk, call);
    };
  }
  Object.assign(globalThis, { openTask, readAll, readPages: readPages.bind(null, channel), runSteps });
  const result = await compile(start.script)();
  if (result !== undefined) console.log(printed(result));
} catch (e) {
  process.exitCode = 1;
  nativeConsole.error(explain(e));
}
process.removeAllListeners("disconnect");
process.disconnect();
// Nothing is left to do or to print then. Taking the runtime apart would only keep the caller waiting.
process.on("beforeExit", () => process.exit());
// A stray timer must not keep a finished script alive.
setTimeout(() => process.exit(), 3000).unref();
