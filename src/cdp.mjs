// CDP over --remote-debugging-pipe: only the process that launched the browser can talk to it.
import { decode, encode, sizeOf } from "./cbor.mjs";

/** What the browser is started with to be spoken to like this. */
export const PIPE = "--remote-debugging-pipe=cbor";
/** All of a message but whose it is. */
const CONTENT = new Set(["result", "error", "params"]);

export class PipeCdp {
  constructor(write, read) {
    this.write = write;
    this.n = 0;
    this.pending = new Map();
    this.onEvent = () => {};
    let here = Buffer.alloc(0), more = [], length = 0;
    read.on("data", (b) => {
      more.push(b);
      length += b.length;
      // A long message comes in a hundred pieces: they are put together once, when the last is there.
      if (length < (sizeOf(here) ?? 0)) return;
      here = Buffer.concat([here, ...more]);
      more = [];
      for (let size; (size = sizeOf(here)) <= here.length; here = here.subarray(size)) {
        this.receive(here.subarray(0, size));
      }
      length = here.length;
    });
    for (const s of [write, read]) s.on("error", () => {});
    read.on("close", () => {
      const all = [...this.pending.values()];
      this.pending.clear();
      const closed = encode({ error: { message: "browser closed" } });
      for (const f of all) f(closed);
    });
  }
  receive(message) {
    const { id } = decode(message, CONTENT);
    if (id === undefined) return this.onEvent(decode(message));
    const f = this.pending.get(id);
    this.pending.delete(id);
    f?.(message);
  }
  /** Send one command; `done` receives the answer's bytes, which can be passed on without being read. */
  raw(method, params, sessionId, done) {
    const id = ++this.n;
    const data = encode({ id, method, params, ...(sessionId && { sessionId }) });
    this.pending.set(id, done);
    try {
      this.write.write(data);
    } catch (error) {
      this.pending.delete(id);
      throw error;
    }
    return id;
  }
  send(method, params = {}, sessionId, timeout = 15000) {
    return new Promise((ok, no) => {
      let t;
      const id = this.raw(method, params, sessionId, (answer) => {
        clearTimeout(t);
        const { result, error } = decode(answer);
        error ? no(new Error(`${method}: ${error.message}`)) : ok(result);
      });
      if (this.pending.has(id)) {
        t = setTimeout(() => {
          this.pending.delete(id);
          no(new Error(method + " timed out"));
        }, timeout);
      }
    });
  }
}
