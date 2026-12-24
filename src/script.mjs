// What surrounds an agent's script in its own process: compiling it, printing what it returns, explaining an error.
import { Script } from "node:vm";

/** The script as an async function. */
export function compile(source) {
  const code = `(async () => {\n${source}\n})`;
  try {
    return (0, eval)(`${code}\n//# sourceURL=script`);
  } catch (e) {
    // The same error, with the line it is on.
    new Script(code, { filename: "script", lineOffset: -1 });
    throw e;
  }
}

/** A returned value as text: whole, unlike a logged one, whose long lists are cut short. */
export function printed(value) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** An error without the frames of our own code, which say nothing about the script. */
export function explain(error) {
  if (typeof error?.stack !== "string") return String(error);
  const frame = /^(\s+at .*)\bscript:(\d+)/;
  const lines = error.stack.split("\n").filter((line) => !/^\s+at /.test(line) || frame.test(line))
    // One less: `compile` puts a line of its own before the script's first.
    .map((line) => line.replace(frame, (_, at, n) => `${at.replace("eval ", "")}script:${n - 1}`));
  if (error instanceof TypeError && /is not a function$/.test(error.message)) {
    lines.push("Only the methods in the guide exist (this is not Playwright); help() lists them.");
  }
  return lines.join("\n");
}

/** The Desk for a goal and a Page to work in: the Desk an earlier reply printed, or a new one. */
export async function openTask(name, spaceId) {
  const { listTaskSpaces, taskSpace, claimTaskSpace, takeOverTaskSpace } = globalThis;
  const earlier = spaceId == null ? undefined : (await listTaskSpaces()).find((s) => s.id === spaceId);
  const enter = { user: claimTaskSpace, agentDelegatedToUser: takeOverTaskSpace }[earlier?.ownership] ?? taskSpace;
  const task = await enter(earlier ? spaceId : name);
  const [page] = await task.pages();
  if (page) return { task, page };
  // A claimed Desk's tabs have no labels yet.
  const [tab] = await task.tabs();
  return { task, page: tab ? await task.adopt(tab.page) : await task.newPage() };
}
