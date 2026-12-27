// What an agent asks the user in the browser. The question is kept on its Desk by the daemon, not by the script that
// asked: scripts are short, people are not, and whichever script looks next finds the answer there.
const LONGEST = { question: 300, option: 80, answer: 4000 }, MOST_OPTIONS = 8;
/** How long a script waits for an answer unless it says otherwise. The question itself does not run out. */
const PATIENCE = 30000, LOOK_EVERY = 300;

const isText = (value, longest) => typeof value === "string" && value.trim() !== "" && value.length <= longest;

/** Why this cannot be asked, or nothing. */
export function objection({ question, options, multiSelect, ...unknown }) {
  const [name] = Object.keys(unknown);
  if (name) return `ask does not know "${name}"; it takes question, options, multiSelect and timeout`;
  if (!isText(question, LONGEST.question)) return `question must be text of up to ${LONGEST.question} characters`;
  if (options === undefined) return multiSelect ? "multiSelect needs options to choose from" : undefined;
  const fits = Array.isArray(options) && options.length > 1 && options.length <= MOST_OPTIONS &&
    options.every((option) => isText(option, LONGEST.option)) && new Set(options).size === options.length;
  if (!fits) return `options must be 2 to ${MOST_OPTIONS} different texts of up to ${LONGEST.option} characters`;
}

/**
 * The question a Desk has once this is asked. A script that is run again asks the same thing again: until its answer
 * has been read, that is still the same question.
 */
export function asked(before, { question, options = [], multiSelect = false }) {
  const same = before && !before.read && before.question === question && before.multiSelect === !!multiSelect &&
    JSON.stringify(before.options) === JSON.stringify(options);
  return same ? before : { id: (before?.id ?? 0) + 1, question, options, multiSelect: !!multiSelect, state: "waiting" };
}

/** What the user said to it, as the bar sends it: a list of choices or one text. Anything else is no answer. */
export function answered(asking, answer) {
  const { options, multiSelect } = asking;
  const fits = multiSelect
    ? Array.isArray(answer) && answer.length > 0 && answer.every((choice) => options.includes(choice))
    : options.length
    ? options.includes(answer)
    : isText(answer, LONGEST.answer);
  return fits ? { ...asking, state: "answered", answer } : asking;
}

/** The question the user still has to answer. */
export const waiting = (desk) => desk.question?.state === "waiting" ? desk.question : undefined;

/** The user dismissed it, or the Desk is no longer the agent's to ask in. */
export function withdraw(desk) {
  if (waiting(desk)) desk.question = { ...desk.question, state: "cancelled" };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function checkTimeout(timeout) {
  if (!(Number.isFinite(timeout) && timeout >= 0)) throw new TypeError("timeout must be a number of milliseconds");
}

/** Gives a script's Desk `ask`, `answer` and a hand-off that says what for. `call` asks the daemon. */
export function addQuestions(desk, call) {
  const handOff = desk.handOff.bind(desk);
  async function say(method, ...args) {
    const reply = await call(method, desk.spaceId, ...args);
    if (!reply?.error) return reply;
    // A Desk that is no longer the agent's is explained by the kit, in the words it has for every other command.
    if (reply.error_code.startsWith("DAYBREAK_TASK_SPACE_")) await desk.tabs();
    throw Object.assign(new Error(reply.error), { error_code: reply.error_code });
  }
  async function answer({ timeout = PATIENCE } = {}) {
    checkTimeout(timeout);
    const end = Date.now() + timeout;
    for (;; await sleep(LOOK_EVERY)) {
      const asking = await say("readAnswer");
      if (asking?.state !== "waiting" || Date.now() >= end) return asking;
    }
  }
  return Object.assign(desk, {
    answer,
    async ask({ timeout = PATIENCE, ...asking } = {}) {
      checkTimeout(timeout);
      // Working in the Desk is what lets its Stop button end this script.
      await desk.tabs();
      await say("ask", asking);
      return answer({ timeout });
    },
    async handOff(reason = "") {
      await say("setHandOffReason", reason);
      return handOff();
    },
  });
}
