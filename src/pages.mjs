// Loads several web pages at the same time. The SDK holds one lock for a whole Desk while a page loads, so
// `page.goto` calls wait for each other; here pages load over a channel of their own.
const TOGETHER = 6;
/** How many pages the SDK lets a Desk have. */
const MOST = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lostDesk = (error) => error.error_code?.startsWith("DAYBREAK_TASK_SPACE_");

/** Resolves once the page has loaded, or at the deadline if its document is there but something in it still loads. */
async function load({ cdp, session }, targetId, url, timeout) {
  const deadline = Date.now() + timeout;
  const left = () => Math.max(1, deadline - Date.now());
  const sid = await session(targetId);
  await cdp.send("Page.enable", {}, sid, { timeout: left() });
  // Sent once a page that forwards to another has loaded the last one. Its `readyState` says "complete" too early.
  let loaded = false;
  const listen = ({ method, params, sessionId }) => {
    if (sessionId === sid && method === "Page.frameStoppedLoading" && params.frameId === targetId) loaded = true;
  };
  cdp.listeners.add(listen);
  try {
    const { errorText } = await cdp.send("Page.navigate", { url }, sid, { timeout: left() });
    if (errorText) throw new Error(errorText);
    const state = async () => {
      try {
        const { result } = await cdp.send("Runtime.evaluate", { expression: "document.readyState" }, sid, {
          timeout: 1000,
        });
        return result.value;
      } catch (e) {
        if (lostDesk(e)) throw e;
        // Between two pages there is no document for a moment.
      }
    };
    while (!loaded && Date.now() < deadline) {
      await sleep(Math.min(50, left()));
      await state();
    }
    if (!loaded && !["interactive", "complete"].includes(await state())) {
      throw new Error(`not loaded after ${timeout} ms`);
    }
  } finally {
    cdp.listeners.delete(listen);
  }
}

/** Closes a page and the windows it opened. It may be gone already: a page can close itself. */
async function close({ cdp, tabs }, page) {
  const opened = (await tabs()).filter((tab) => tab.openerId === page.targetId);
  for (const { targetId } of opened) await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  await page.close().catch((e) => {
    if (lostDesk(e)) throw e;
  });
}

/**
 * Opens each address in a page of its own, calls `read(page, url)` once it has loaded, and closes it. Returns
 * `{ url, value }` or `{ url, error }` for each address, in order.
 */
export async function readPages(channel, task, urls, read, { timeout = 15000 } = {}) {
  const results = [];
  const waiting = [...urls.entries()];
  const room = MOST - (await task.pages()).length;
  let working = Math.max(1, Math.min(TOGETHER, room, urls.length));
  const readNext = async () => {
    const next = waiting.shift();
    const [i, url] = next;
    let page;
    try {
      page = await task.newPage();
      await load(channel, page.targetId, url, timeout);
      results[i] = { url, value: await read(page, url) };
    } catch (e) {
      if (lostDesk(e)) throw e;
      // Windows that pages opened take room too: leave the address to the workers that still have a page.
      if (e.code === "DAYBREAK_PAGE_BUDGET_REACHED" && !page && working > 1) {
        waiting.unshift(next);
        return false;
      }
      results[i] = { url, error: e.message };
    }
    if (page) await close(channel, page);
    return true;
  };
  const worker = async () => {
    try {
      while (waiting.length && await readNext());
    } catch (e) {
      waiting.length = 0;
      throw e;
    } finally {
      working--;
    }
  };
  const workers = Array.from({ length: working }, worker);
  const failed = (await Promise.allSettled(workers)).find((w) => w.status === "rejected");
  if (failed) throw failed.reason;
  return results;
}
