// What surrounds an agent's script: no browser needed. Run: node --test test/script.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { compile, explain, openTask, printed } from "../src/script.mjs";

const failure = async (source) => {
  try {
    await compile(source)();
  } catch (e) {
    return explain(e);
  }
  assert.fail("the script should have failed");
};

test("a script can await, import and return", async () => {
  const source = `const { join } = await import("node:path"); return join("a", "b") // last line`;
  assert.equal(await compile(source)(), "a/b");
  assert.equal(await compile("1 + 1")(), undefined);
});

test("a script that imports causes no warnings", async (t) => {
  const warnings = [];
  const note = (w) => warnings.push(w.message);
  process.on("warning", note);
  t.after(() => process.off("warning", note));
  await compile(`await import("node:fs/promises")`)();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(warnings, []);
});

test("errors name the script's own line and none of our files", async () => {
  assert.equal(await failure(`const a = 1;\n\nthrow new Error("boom");`), "Error: boom\n    at (script:3:7)");
  const syntax = await failure("const a = 1;\nconst b = ;");
  assert.match(syntax, /^script:2\nconst b = ;\n/);
  assert.match(syntax, /SyntaxError: Unexpected token ';'$/);
  assert.match(
    await failure("const page = {};\npage.locator('x');"),
    /at \(script:2:6\)\nOnly the methods in the guide/,
  );
  assert.equal(explain("plain"), "plain");
});

test("returned values are printed whole", () => {
  assert.equal(printed("text"), "text");
  assert.equal(JSON.parse(printed(Array.from({ length: 500 }, (_, i) => i))).length, 500);
  assert.equal(printed(5n), "5");
  const loop = {};
  loop.self = loop;
  assert.equal(printed(loop), "[object Object]");
});

test("openTask enters a Desk the way its state asks for", async (t) => {
  const names = ["listTaskSpaces", "taskSpace", "claimTaskSpace", "takeOverTaskSpace"];
  t.after(() => names.forEach((name) => delete globalThis[name]));
  const entered = async (ownership, spaceId, pages = ["p1"], tabs = []) => {
    const calls = [];
    const task = {
      pages: () => pages,
      tabs: () => tabs,
      adopt: (page) => "adopted " + page,
      newPage: () => "new",
    };
    globalThis.listTaskSpaces = () => (ownership ? [{ id: 7, ownership }] : []);
    for (const name of names.slice(1)) {
      globalThis[name] = (which) => {
        calls.push([name, which]);
        return task;
      };
    }
    const { page } = await openTask("goal", spaceId);
    return [...calls.flat(), page];
  };
  assert.deepEqual(await entered("agent", undefined), ["taskSpace", "goal", "p1"]);
  assert.deepEqual(await entered("agent", 7), ["taskSpace", 7, "p1"]);
  assert.deepEqual(await entered("agentDelegatedToUser", 7), ["takeOverTaskSpace", 7, "p1"]);
  assert.deepEqual(await entered("user", 7, [], [{ page: "kept" }]), ["claimTaskSpace", 7, "adopted kept"]);
  assert.deepEqual(await entered(null, 7, []), ["taskSpace", "goal", "new"]);
});
