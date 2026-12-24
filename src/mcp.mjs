// `daybreak mcp`: the browser as an MCP server on standard input and output, for agents without a shell or a way to
// run code. Both ways of working do many page actions in one call, so the model is not asked again between them.
import { createInterface } from "node:readline";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { ensure, run } from "./client.mjs";
import { paths } from "./paths.mjs";
import { ACTION_NAMES } from "./steps.mjs";

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  `The user's own browser, with the user's sign-ins. Each goal works in its own Desk in the background; pass its spaceId in later calls for the same goal.
Put every action you can already foresee in one call. browser_steps takes a list of plain actions; browser_read reads several addresses at once; browser_run takes JavaScript, for loops, conditions and picking out data. Read browser_guide once before the first browser_run.
Stop when the user takes control. Sign-ins, CAPTCHAs and permission prompts are the user's to handle. When the goal is done, call browser_finish.`;

const text = (description) => ({ type: "string", description });
const spaceId = {
  type: "integer",
  description: "The Desk of this goal, as printed by an earlier call. Leave out for a new goal.",
};
const TOPICS = readdirSync(paths.topics).map((f) => basename(f, ".md"));
const TOOLS = [
  {
    name: "browser_steps",
    description:
      "Do a list of page actions in one call, then return the page as it is afterwards, with a ref such as @21 for each control. Stops at the first action that fails. Example: open a page, fill two fields, click a button, wait for the result.",
    inputSchema: {
      type: "object",
      properties: {
        goal: text("A short name for the goal, shown to the user."),
        spaceId,
        page: text("The page to work in, such as p2. Default: the first."),
        steps: {
          type: "array",
          description: "Leave empty to only look at the page.",
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ACTION_NAMES },
              target: text(
                "A ref (@21), visible text (text=Sign in), a role (loc=role:button[name='Sign in']) or a CSS selector. `wait` waits for it to show; `text` reads every match of a CSS selector.",
              ),
              value: text(
                "open: the address. fill: the text. press: the keys, such as Enter. select: the option. scroll: pixels down, negative for up.",
              ),
            },
            required: ["action"],
          },
        },
        snapshot: { type: "boolean", description: "Return the page afterwards. Default true." },
      },
      required: ["goal"],
    },
    script: (args) => `await runSteps(${JSON.stringify(args)})`,
  },
  {
    name: "browser_read",
    description:
      "Read several addresses in one call. They load at the same time and are closed again; one that fails does not stop the others. Returns a line of JSON for each.",
    inputSchema: {
      type: "object",
      properties: {
        goal: text("A short name for the goal, shown to the user."),
        spaceId,
        urls: { type: "array", items: { type: "string" }, description: "The addresses." },
        target: text("Read only what matches this CSS selector. Default: the whole page's text."),
      },
      required: ["goal", "urls"],
    },
    script: (args) => `await readAll(${JSON.stringify(args)})`,
  },
  {
    name: "browser_run",
    description:
      'Run JavaScript that drives the browser, and return what it logs and returns. Starts with: const { task, page } = await openTask("goal", spaceId). Read browser_guide first.',
    inputSchema: { type: "object", properties: { script: text("The script.") }, required: ["script"] },
    script: (args) => args.script,
  },
  {
    name: "browser_finish",
    description: "End a goal: closes its Desk, except the pages to keep open for the user.",
    inputSchema: {
      type: "object",
      properties: {
        spaceId,
        keep: { type: "array", items: { type: "string" }, description: "Pages to keep, such as p1." },
      },
      required: ["spaceId"],
    },
    script: ({ spaceId, keep = [] }) =>
      `await (await taskSpace(${JSON.stringify(spaceId)})).finish(${JSON.stringify({ keep })}); return "finished"`,
  },
  {
    name: "browser_guide",
    description: "How to write scripts for browser_run. Topics are further reading.",
    inputSchema: { type: "object", properties: { topic: { type: "string", enum: TOPICS } } },
  },
];

const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
/** The connection of each call that is running, to end it when the client cancels. */
const running = new Map();

/** Pictures a call took, sent along: a client without a shell has no other way to look at them. */
const pictures = (output) =>
  [...output.matchAll(/^\d+\. screenshot: (\/.+\.png)$/gm)].map(([, file]) => ({
    type: "image",
    mimeType: "image/png",
    data: readFileSync(file).toString("base64"),
  }));

async function callTool(id, { name, arguments: args = {} }) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  if (!tool.script) {
    if (args.topic && !TOPICS.includes(args.topic)) throw new Error(`Unknown topic: ${args.topic}`);
    const file = args.topic ? join(paths.topics, args.topic + ".md") : paths.guide;
    return { content: [{ type: "text", text: readFileSync(file, "utf8").replaceAll("{{daybreak}}", "daybreak") }] };
  }
  const [socket] = await ensure();
  running.set(id, socket);
  let output = "";
  const add = (s) => (output += s);
  try {
    const code = await run(socket, { script: tool.script(args), cwd: homedir() }, { out: add, err: add });
    return {
      content: [
        { type: "text", text: output.trimEnd() || "Done, with no output." },
        ...(name === "browser_steps" ? pictures(output) : []),
      ],
      isError: code !== 0,
    };
  } finally {
    running.delete(id);
  }
}

const METHODS = {
  initialize: (_, { protocolVersion } = {}) => ({
    protocolVersion: VERSIONS.includes(protocolVersion) ? protocolVersion : VERSIONS[0],
    capabilities: { tools: {} },
    serverInfo: { name: "daybreak", version: "1" },
    instructions: INSTRUCTIONS,
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools: TOOLS.map(({ script: _, ...tool }) => tool) }),
  "tools/call": (id, params) =>
    callTool(id, params).catch((e) => ({ content: [{ type: "text", text: e.message }], isError: true })),
};

async function receive(line) {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return send({ id: null, error: { code: -32700, message: "Parse error" } });
  }
  if (m.method === "notifications/cancelled") return void running.get(m.params?.requestId)?.destroy();
  if (m.id === undefined) return;
  if (!Object.hasOwn(METHODS, m.method)) {
    return send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
  send({ id: m.id, result: await METHODS[m.method](m.id, m.params) });
}

/** Serves until the client closes standard input. */
export function serve() {
  createInterface({ input: process.stdin }).on("line", receive).on("close", () => {
    for (const socket of running.values()) socket.destroy();
  });
}
