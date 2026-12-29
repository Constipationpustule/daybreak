# daybreak

A browser the user and their agents share: your tabs sit in their own tab group, use the user's sign-ins, and never come to the front.

Call `help()` or `help("page.click")` to print signatures and uncommon options of APIs named below; it prints by itself, so do not wrap it in `console.log`. The browser starts by itself when a script needs it; if it cannot start, the error names the log file.

## Run browser scripts

Pass the script to `{{daybreak}} run`.

```bash
{{daybreak}} run <<'EOF'
const { task, page } = await openTask("inspect example page");
await page.goto("https://example.com");
console.log(await page.snapshot());
return { spaceId: task.spaceId, page: page.label };
EOF
```

This command is all you need: do not also set up `daybreak mcp`, which offers the same browser to agents that cannot run commands.

What the script returns is printed last, objects as JSON. Return data rather than logging it: logged lists stop at 100 items. If the command reports a sandbox, run it again outside the sandbox.

Let one script do a whole step: loop, branch, wait and filter in code, and return only what the next decision needs. To read several addresses, use `readPages`, which loads up to six at the same time; `page.goto` calls wait for each other even inside `Promise.all`:

```js
const { task } = await openTask("compare plans", 7);
const urls = ["https://example.com/a", "https://example.com/b", "https://example.com/c"];
return await readPages(task, urls, (page) => page.evaluate(() => document.querySelector(".price")?.textContent.trim()));
```

It opens a Page for each address, calls your function once it has loaded, closes the Page, and returns `{ url, value }` or `{ url, error }` for each address in order. A last argument `{ timeout }` changes the 15000 ms each address may take. The list may be long, but do not send one site many requests in a row.

When a sandbox blocks heredoc input, use `{{daybreak}} run -e '<code>'` instead. Use single quotes around the code and double quotes for JavaScript strings; single quotes within the code require shell quoting.

The script always runs in Node.js, not in the web Page. Browser helpers and Node.js APIs belong in the script; Page globals such as `window`, `document`, `location`, and DOM APIs do not. Put browser-side JavaScript inside `page.evaluate()`. Do not import Playwright or launch another browser.

The Node.js runtime uses ESM. When a script needs local files, load built-ins with dynamic imports such as `await import("node:fs/promises")`. The script does not run in your shell's working directory, so use absolute paths for every file it reads or writes. It also does not inherit your shell's environment variables: `process.env` will not contain values you set before running it, so write every input directly into the script.

It exposes a small custom API. It is not Playwright, even where names and options look similar. Use only the TaskSpace, Page, FileChooser, mouse, and keyboard APIs listed in this guide. Do not infer methods such as `locator()`, `getByRole()`, `context()`, `expect()`, or `route()`. When the listed API does not cover an operation, use `page.evaluate()` or `page.cdp()` instead of guessing another method.

Only these pointer actions accept an optional `label` option: `click()`, `dblclick()`, `hover()`, `dragAndDrop()`, `mouse.click()`, `mouse.move()`, and `mouse.wheel()`. Pass a concise 3-6 word description that says what the action does. Other methods, such as `fill()`, `press()`, `focus()`, `selectOption()`, `waitForSelector()`, `keyboard.*()`, `mouse.down()`, and `mouse.up()`, reject a `label` option. The `label` in `selectOption(selector, { label })` is different: it selects the option whose visible text matches.

When the user explicitly asks for this browser, start with a real browser command and diagnose the CLI or installation only if it fails.

## Desks, rounds, and pages

- One user goal keeps one TaskSpace across your replies while that space exists. Use multiple spaces only when the user explicitly requests them.
- Start and end each reply's browser work as described in "Starting and ending a reply" below. Task space names are unique; prefer the numeric id once you have it.
- Never use a new TaskSpace to recover from a stuck, blocked, timed-out, or unexpected Page. Recover within the existing space; if it cannot continue, stop and ask the user.
- Every invocation starts a new Node.js process. Task spaces, tabs, and Page labels persist; JavaScript variables do not.
- A new task space starts with Page `p1`; navigate it instead of opening another Page.
- Reuse a Page with `goto()` instead of opening a new Page for every URL.
- All time values are milliseconds.

Each browser profile is a separate set of logins, shared by every Desk that uses it. `await profiles()` lists them (`id`, `name`, `isDefault`, `isPrivate`). To work in an account that lives in another profile, create the Desk with `await taskSpace(name, { profileId })`; the profile's name works in place of its id. Without one, a new Desk uses the default profile. Confirm the visible account before acting. For work that should leave nothing behind (no logins kept, no history), use the private profile: `await taskSpace(name, { profileId: "Private" })`; it starts signed out of everything, and its logins are wiped when the last private Desk closes.

Supported TaskSpace API:

- State: `spaceId`, `name`, `ownership`, `page(label)`, `userPage()`
- Pages: `await task.pages()`, `await task.tabs()`, `newPage()`, `adopt(page, { as? })`, `release(label)`
- Control: `waitForControl(options)`, `handOff(reason?)`, `finish({ keep })`
- Questions: `ask({ question, options?, multiSelect?, timeout? })`, `answer({ timeout? })`
- Advanced: `cdp(method, params, options)`

Pages receive permanent labels such as `p1`, `p2`, and `p3`. Prefer these labels to custom `{ as }` values. Reuse or close Pages as the task proceeds; the runtime reports the configured Page budget when it is reached.

`task.page(label)` only refers to a Page that already exists; it never creates one, and its handle is always truthy, so `task.page("p2") || await task.newPage()` and `if (!page)` do not detect a missing label. Use labels printed by earlier output or by `await task.pages()`. When multiple Pages must stay open, call `await task.newPage()` for another blank Page and navigate it with `goto()`.

`await task.pages()` returns managed Pages. `await task.tabs()` returns every tab in the space as `{ label?, page, targetId, title, url, active, openedBy }`. A tab without a label is unmanaged; adopt it before operating:

```js
const active = (await task.tabs()).find((item) => item.active);
if (active && !active.label) {
  const page = await task.adopt(active.page);
  console.log({ page: page.label, url: await page.url() });
}
```

`release(label)` returns an unknown-origin Page to the user without closing its tab. Close Agent-created Pages with `page.close()`. Treat `openedBy: "unknown"` as user-owned when deciding whether a Page may be closed.

## Page operations

Page API:

- State and observation: `label`, `spaceId`, `openedBy`, `targetId`, `url()`, `title()`, `info()`, `snapshot()`, `screenshot()`
- Navigation and waits: `goto()`, `reload()`, `waitForURL()`, `waitForEvent()`, `waitForSelector()`, `waitForLoadState()`, `waitForFunction()`, `waitForTimeout()`
- Elements: `click()`, `dblclick()`, `hover()`, `dragAndDrop()`, `fill()`, `selectOption()`, `focus()`, `press()`, `setInputFiles()`, `waitForFileChooser()`, `close()`
- Dialogs: `acceptDialog(promptText?)`, `dismissDialog()`
- Pointer: `mouse.click()`, `move()`, `down()`, `up()`, `wheel()`
- Keyboard: `keyboard.down()`, `up()`, `press()`, `type()`, `insertText()`, `paste()`
- Page code and protocols: `evaluate(fnOrString, argument)`, `fetch(url, options)`, `cdp(method, params, options)`, `events()`

`page.evaluate()` callbacks run only inside the Page; they cannot read variables or Node.js modules from the surrounding script. Define browser-side helpers inside the callback or pass one JSON-serializable value as its second argument.

`goto()` and `reload()` stop a navigation that has not committed by their timeout, so the Page stays usable on its previous document; retry with a longer timeout. Any other call on a Page whose navigation is pending (after a link click, for example) waits one bounded period, then fails with `DAYBREAK_PAGE_UNRESPONSIVE` and stops that navigation; the error says which document the Page shows now and how to load the pending one. `evaluate()` reports the same outcome as `DAYBREAK_PAGE_EVALUATION_TIMED_OUT` with `stopped` set.

Work efficiently:

- Each time you observe, collect only the cheapest page state sufficient to choose the next action. Use a snapshot for semantic or locator ground truth and a screenshot for visual confirmation; do not request both by default.
- If an action does not produce the expected result, inspect the current page before deciding whether to retry. Do not blindly repeat it or immediately fall back to coordinates or raw CDP.
- Once the page clearly shows the requested result, stop; do not confirm the same result through multiple surfaces.

### Semantic pages: snapshot and selectors

Prefer snapshots and semantic selectors for ordinary DOM pages. Use screenshots and coordinates only when useful DOM semantics are unavailable.

Before choosing an unfamiliar target, take a snapshot. When the current state is sufficient to plan several actions on the same Page, complete them in one script invocation, then observe the result once. Observe between actions only when an intermediate result changes what should happen next. Keep the action sequence, the wait for its final expected state, and the next snapshot in the same script invocation. Print the snapshot last so the next round can act on it directly. The final snapshot is the next round's starting view of the changed page; without it, that round usually has to spend a separate browser call observing before it can choose the next target, which wastes compute.

Wait for the expected result: use `waitForURL()` for navigation, `waitForSelector()` for element state, or `waitForFunction()` for application state. Avoid fixed delays when an observable condition exists. Wait in the script that started the work: about ten seconds after a script ends, its Pages rest as any background tab does, with nothing drawn and slow timers, until a script uses them again. Actions stop waiting for a missing target once the page is idle, so `waitForSelector()` first when an element is expected later. A snapshot captures the current moment; it does not wait for the page to become stable. `page.snapshot()` captures the current viewport. For content outside it, use `page.snapshot({ scope: "full_page" })`. When the document scrolls past the viewport, the snapshot ends with a `[more content below the viewport: ...]` line: nodes are omitted, not absent. If the expected result may land below the fold, scroll or use `full_page` before concluding it did not appear.

The default viewport snapshot includes visible iframe content returned by the browser. To focus on a frame's subtree, reuse the ref printed on its `iframe` line:

```js
console.log(await page.snapshot({ scope: "subtree", root: "@12" }));
```

Use the refs returned by the subtree for actions inside the iframe. A subtree snapshot does not scope later locator actions; they still prefer actionable matches in the top document before searching frames.

`waitForLoadState()` defaults to `load`. `waitForFunction()` takes Playwright's args (`undefined` before options if no arg) but returns `true`, not the predicate's value:

```js
await page.waitForFunction(() => window.ready, undefined, { timeout: 5000 });
```

```js
// Next round: act using the previous output, verify, then prepare the next round.
const page = task.page("p1");
await page.fill("@21", "user@example.com");
await page.click("loc=role:button[name='Sign in']");
await page.waitForSelector("loc=css:#account-home", { state: "visible" });
console.log(await page.snapshot());
```

Element actions accept:

- snapshot refs such as `@21` or `ref=21`
- `text=...` for page content
- `loc=css:`, `loc=role:`, and `loc=href:` locators
- `xpath=...`
- raw CSS selectors

Selector actions require exactly one match. Unquoted text normalizes whitespace, ignores case, and matches a substring; quoted text such as `text="Save changes"` is exact and case-sensitive.

A small Playwright-compatible selector subset is also accepted: `css=...`, terminal `:has-text("...")` and `:text-is("...")`, `>> nth=N` after a CSS, text, or href selector (`N` is `-1` or non-negative), plus `loc=role:...[name*="..."]` for accessible-name substrings. Other Playwright selector syntax is not supported.

When a selector identifies a wrapper, `focus()` and `press()` may use its interactive ancestor or unique editable descendant; `fill()` and `setInputFiles()` only continue to a unique compatible control.

`click()`, `fill()`, `hover()`, and `dragAndDrop()` automatically bring their target into view with browser wheel input, falling back to a programmatic scroll when the wheel does not move the target. Do not pre-scroll solely to make a DOM target actionable.

Snapshot node names are accessibility roles. Quotes right after a role are the element's accessible name (`button "Save"`), quotes after a colon only its text (`paragraph: "Sold out"`), and a line of nothing but quotes is text. The `root` line gives the page's address, and links on the same site show theirs without the site: to open one instead of clicking it, use `page.goto(new URL("/plans", await page.url()).href)`. A link with `loc=href:...` leads to that address and shows no separate `url`.

Use a ref now or `loc=...` to find the element again. After the page changes, take a new snapshot. When a useful node has no ref, construct a selector from its role, text, or surrounding context. CSS searches nested open shadow roots. Actions use an actionable match in the top document first, then search frames when the top document has none. Multiple actionable matches in the selected document or frame are ambiguous.

Select options by value, visible label, or zero-based index. A string matches either value or label; pass an array for a multiple select:

```js
await page.selectOption("select[name=month]", { label: "October" });
```

Pass `null` or `[]` to clear the current selection.

### Visual pages, files and requests

Read these when the task needs them:

- `{{daybreak}} skill visual`: canvas, spreadsheets, maps and rich-text editors, worked by screenshot, mouse and keyboard.
- `{{daybreak}} skill files`: uploads, downloads, and `page.fetch()` requests with the page's sign-in.

### Page JavaScript and CDP

Use `page.evaluate()` for bulk extraction or complex in-page work. It returns a JSON-serializable value:

```js
const rows = await page.evaluate(
  ({ selector, limit }) =>
    [...document.querySelectorAll(selector)].slice(0, limit).map((node) => ({
      text: node.textContent?.trim(),
      href: node.querySelector("a")?.href,
    })),
  { selector: "article", limit: 20 },
);
```

`page.evaluate()` has no timeout option. Keep long work in bounded calls; on a safety timeout, use `executionStopped` and `mayHaveLateEffects` to decide whether an unsafe follow-up requires reloading or closing the Page first.

Use documented Page methods first. If a wrapper is missing or does not work reliably on the current page, use `page.cdp()` as a lower-level path for diagnosis or control. It accepts Page, Runtime, DOM, Network, Input, and similar commands; use `task.cdp()` for the few Target commands that are available. Commands that reach cookies, stored site data, request interception, browser settings or tabs outside your space are refused, as are addresses other than http, https, data, blob and about:blank. Do not look for a way around a refusal; tell the user. Both reject a misplaced `sessionId` in params. Raw CDP invalidates refs. Do not persist `page.targetId` across rounds.

## Action receipts, popups, and dialogs

When an action is expected to open a new Page, start the wait before the action:

```js
const popupPromise = page.waitForEvent("popup");
await page.click('a[target="_blank"]');
const popupPage = await popupPromise;
await popupPage.waitForLoadState();
```

High-level actions also report immediately observed popups in `receipt.popups` as `{ label, targetId }`. Resolve the Page with `task.page(receipt.popups[0].label)` and continue there; wait for its URL when the destination matters.

To read page console messages while debugging, call `page.cdp("Runtime.enable")` and listen for `Runtime.consoleAPICalled`.

A synchronous JavaScript dialog may appear as `receipt.dialog` or in `page.info()`. Handle it before continuing:

```js
await page.acceptDialog("prompt response");
// Or: await page.dismissDialog();
```

A receipt describes only the dispatched action and immediate popup or dialog observations; it does not verify the resulting application state.

## Starting and ending a reply

Begin the first script of each reply with `openTask(name, spaceId)`. A new goal gets a new space, so leave `spaceId` out. A user message that continues an earlier goal, such as a further question, a correction, or a request to continue, passes the `spaceId` your last reply printed, whatever state that reply left the space in:

```js
const { task, page } = await openTask("descriptive goal name", 7);
return { spaceId: task.spaceId, page: page.label, tabs: await task.tabs() };
```

It resumes the space, claims it back if you finished it with kept Pages, or makes a new one if it was closed. `page` is the first Page; the others are in `await task.pages()`. Pass only the id of a space you used for this goal. Later scripts of the same reply use `await taskSpace(7)`.

`finish()` ends all Page labels, kept Pages included. Until you claim a space you finished with kept Pages, neither `taskSpace()` nor `takeOverTaskSpace()` can resume it. After the claim, adopt each tab you kept and use the label `adopt()` returns.

End each reply's browser work with one `finish()` in a separate last script, run after earlier output has shown that the request is done, and wait for it before you report. A space finished too early must not take more work in this reply:

```js
const task = await taskSpace(7); // the taskSpaceId printed earlier in this reply
// Default: close the space, including tabs you kept in an earlier reply.
await task.finish({ keep: [] });

// Exception, instead of the default: keep only the result Page for the user.
await task.finish({ keep: ["p2"] });
```

Keeping Pages is a rare exception: retain only necessary Pages when the user explicitly asks, or when the result must remain in the browser for the user to view or continue working with. Pages merely visited, search results, and intermediate steps do not need to remain open.

After `finish()`, do not operate any Page in the same script.

## Asking the user

A question about what is on the page belongs beside the page: which of these flights, is this the right address, may I press this button. Ask it in the browser:

```js
const task = await taskSpace(7);
const reply = await task.ask({
  question: "Two tables are free on Friday. Which one do you want?",
  options: ["19:00, by the window", "20:30, in the garden", "Neither"],
});
return reply; // { question, state: "answered", answer: "20:30, in the garden" }
```

It appears in the control bar of that space and among the spaces that need the user; if the user is in another app, they are notified. Bring the page to the state the question is about first, and use the user's language. `options` is 2 to 8 short texts, and the user picks one; with `multiSelect: true` they pick any number and `answer` is an array. Leave `options` out for an answer in the user's own words. A question has up to 300 characters, an option up to 80.

Ask in your own chat instead when the question is not about a page (what the goal is, how to proceed, whether you are done), when you have several at once, or when the browser says it cannot show questions. Never ask for a password, a code or a card number in either place: hand the page over, so the user types it where it belongs.

`ask()` waits up to 30000 ms; `timeout` changes that, and `0` does not wait. `state` is one of:

- `answered`: `answer` holds what the user chose or wrote.
- `waiting`: there is no answer yet. The question stays where it is after the script ends, for as long as the space exists.
- `cancelled`: the user closed the question, took over or stopped the task, or you handed the space over or finished it. Do not ask the same thing again; without an answer, take the cautious choice or ask in your chat.

A later script reads the answer, or waits for it another 30000 ms:

```js
const task = await taskSpace(7);
return await task.answer(); // null if nothing was asked here
```

After two or three `waiting` replies, tell the user in your chat what you asked and in which space, and end the round. You stay in control while a question is open, so you may go on with work that does not depend on it. A space has one question at a time: a new one replaces the one before. Running the same script again does not ask twice; the same words are a new question only once their answer has been read.

## User control

Stop when the user takes control or the space is inactive or unassigned. Do not retry or route around the stop. The user takes a space over with the Agent button in the toolbar, by dragging a tab out of the group, or by stopping it. A space the user took can only be given back by the user, with the same button. Permission prompts, device choosers, and other browser-owned prompts require the user to handle them.

When the user must act in the browser (login without credentials the user gave, CAPTCHA or human verification, 2FA, or other manual step), call `await task.handOff("Sign in to your account, then give the page back.")`, end the round, and explain what they should do. The sentence is shown on the page and wherever the browser says that the space needs the user, so say in their language what to do there, in up to 200 characters. The browser stays in the background, so tell the user which browser and which tab group to open. Do not guess credentials or work around it silently. After the user confirms, resume the same space:

```js
const task = await takeOverTaskSpace(7);
const userPage = task.userPage();
```

Adopt `userPage` if it is unmanaged. Use `waitForControl()` only when the current script must wait in place.

Claim any other user-owned or inactive space only when the user explicitly asks; the space you finished for the current goal is claimed as in "Starting and ending a reply".

User-created and unknown-origin tabs are protected; if any remain, `keep: []` does not close the whole space, and the script output says so. Tabs you kept in an earlier reply stay yours after a claim and do not block closing. The blank tab that `page.close()` leaves when it closes the last Page is SDK-owned and never blocks closing. Do not close unwanted Pages one by one at completion; list the Pages to keep instead. Do not call `finish()` when the task stops for user control or an error.

## Clearing cookies, cache, and storage

You cannot clear cookies, cache or storage. Ask the user to do it in the browser's settings.
