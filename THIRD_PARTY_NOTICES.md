# Third-party notices

Daybreak includes or is built from the following third-party software. Each is used under its own licence, reproduced or linked below.

## ego lite browser automation SDK, by CitroLabs: MIT

- `vendor/browser-sdk/index.js` is a single-file build of the MIT-licensed browser automation SDK from CitroLabs' [ego lite](https://github.com/citrolabs/ego-lite) (`package/ego-browser/`, commit `1d6c2e6`). Agent scripts call it to drive pages (`src/runner.mjs` provides the bindings it talks to). It is modified: every name that pointed at its original host application or at the SDK's original name now names Daybreak or "the host", including comments, messages, help text, command names, error-code prefixes (now `DAYBREAK_`), environment variables, the host interface (`globalThis.daybreakHost`), names it injects into pages, temporary file names and its state folder (`~/.daybreak/sdk-state`). Its functions and behaviour are otherwise unchanged.
- `guide.md` (the agent skill's guide) is adapted from that project's MIT-licensed guide.

Its licence, also in `vendor/browser-sdk/LICENSE`:

```
MIT License

Copyright (c) 2026 CitroLabs

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Acorn: MIT

The SDK build above bundles the [Acorn](https://github.com/acornjs/acorn) JavaScript parser.

```
MIT License

Copyright (C) 2012-2022 by various contributors (see AUTHORS)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Electron and Chromium

The macOS app is built on [Electron](https://github.com/electron/electron) (MIT, Copyright (c) Electron contributors and GitHub Inc.), which includes Chromium and its third-party components under their own licences. Electron is not in this repository: `daybreak install` or `mac/fetch-electron.sh` downloads the official release and checks its checksum. The built app carries both licence files in `Contents/Resources/`: `LICENSE.electron.txt` and `LICENSES.chromium.html`.

## Tools used only to build

[dmgbuild](https://github.com/dmgbuild/dmgbuild) (MIT) lays out the disk image window when it is installed. It is not included in the app or the disk image.

Daybreak is an independent project and is not affiliated with, endorsed by or sponsored by any of the parties above.
