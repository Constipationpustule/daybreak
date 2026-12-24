# Files and requests

Set an existing file input with absolute paths:

```js
await page.setInputFiles("input[type=file]", ["/absolute/path/report.pdf"]);
```

If a click creates the file input, start waiting before the click:

```js
const chooserPromise = page.waitForFileChooser({ timeout: 10_000 });
await page.click("button.upload");
const chooser = await chooserPromise;
const result = await chooser.setFiles("/absolute/path/report.pdf");
```

An upload-triggered JavaScript dialog may be returned as `result.dialog`; when present, handle it with the dialog methods above.

For a browser download, arm the event before the triggering action and save the returned artifact to an absolute path in the same script:

```js
const downloadPromise = page.waitForEvent("download", { timeout: 30_000 });
await page.click("button.download");
const download = await downloadPromise;
console.log({
  url: download.url(),
  suggestedFilename: download.suggestedFilename(),
});
await download.saveAs("/absolute/path/report.pdf");
```

`download.saveAs()` waits for completion and creates missing parent directories. `download.path()` returns the round-local temporary file; `failure()`, `cancel()`, and `delete()` manage its lifecycle. Temporary download files are removed when the SDK round is disposed, so call `saveAs()` before the script ends. Do not set a download directory with raw CDP; the download wait manages the browser's single shared download setting.

`page.fetch()` runs `window.fetch()` in the Page: relative URLs, cookies, and service workers use that Page, and browser CORS still applies. It returns `{ ok, status, statusText, url, headers, body }`:

```js
const response = await page.fetch("/api/items", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ limit: 20 }),
  timeout: 10_000,
});
```

Save binary responses without converting them to text:

```js
await page.fetch("/image.png", { saveAs: "/absolute/path/image.png" });
```

Use standard Node.js `fetch()` for background requests that do not need Page browser semantics.
