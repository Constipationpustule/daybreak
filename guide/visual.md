# Visual pages: screenshot, mouse, and keyboard

Use a screenshot with mouse and keyboard operations for canvas, rich-text, spreadsheets, maps, and other interfaces that lack useful DOM semantics:

```js
const path = await page.screenshot({ path: "/absolute/path/before.png" });
await page.mouse.click(420, 260, { label: "open spreadsheet cell" });
await page.mouse.wheel(0, 600, { label: "scroll project board" });
await page.keyboard.paste("hello\tworld");
console.log({ screenshot: path });
```

`path` must be absolute; relative paths are rejected. Omit `path` to write into the system temporary directory and use the returned file path.

Inspect the screenshot with an image-viewing tool. Coordinates use CSS pixels; keyboard names and `+`-separated chords follow Playwright syntax. Use `ControlOrMeta` for portable shortcuts and verify the resulting page state. `mouse.wheel()` performs a short wheel-input motion at the current mouse position and resolves when that motion completes. In each script invocation, move or click over the intended scrollable area before using it.

On macOS and Windows, `keyboard.paste()` sends the native paste shortcut and then restores the user's clipboard. Pass `{ text, html }` when a rich editor needs structured clipboard content; `text` is the plain-text fallback. On other platforms, use `keyboard.insertText()` for plain text.

For rich-text editors and editable grids, validate a small edit before repeating it at scale. Canvas-backed editors may not expose visible content through DOM text or selectors; verify those results with a screenshot or an application-specific visible state.

`page.screenshot()` can sometimes fail after about 15s with `DAYBREAK_PAGE_UNRESPONSIVE` on `Page.captureScreenshot`, even if `page.evaluate()` still works. Retry at most once. For a canvas, read its pixels through `page.evaluate()` with `canvas.toDataURL("image/png")` (tainted canvases throw; WebGL may read blank).
