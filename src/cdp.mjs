// CDP over --remote-debugging-pipe: only the process that launched the browser can talk to it.
export class PipeCdp {
  constructor(write, read) {
    this.write = write;
    this.n = 0;
    this.pending = new Map();
    this.onEvent = () => {};
    let chunks = [];
    read.on("data", (b) => {
      for (let i; (i = b.indexOf(0)) >= 0; b = b.subarray(i + 1)) {
        chunks.push(b.subarray(0, i));
        const m = JSON.parse(Buffer.concat(chunks).toString());
        chunks = [];
        if (m.id !== undefined) {
          const f = this.pending.get(m.id);
          this.pending.delete(m.id);
          f?.(m);
        } else this.onEvent(m);
      }
      if (b.length) chunks.push(b);
    });
    for (const s of [write, read]) s.on("error", () => {});
    read.on("close", () => {
      const all = [...this.pending.values()];
      this.pending.clear();
      for (const f of all) f({ error: { message: "browser closed" } });
    });
  }
  /** Send one command; `done` receives the raw response message. */
  raw(method, params, sessionId, done) {
    const id = ++this.n;
    const data = JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }) + "\0";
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
      const id = this.raw(method, params, sessionId, (m) => {
        clearTimeout(t);
        m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result);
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
