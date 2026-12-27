# Third-party notices

DayBreak includes or is built from the following third-party software. Each is used under its own licence, reproduced or linked below.

## ego lite browser automation SDK, by CitroLabs: MIT

- `vendor/browser-sdk/index.js` is a single-file build of the MIT-licensed browser automation SDK from CitroLabs' [ego lite](https://github.com/citrolabs/ego-lite) (`package/ego-browser/`, commit `1d6c2e6`). Agent scripts call it to drive pages (`src/runner.mjs` provides the bindings it talks to). It is modified: every name that pointed at its original host application or at the SDK's original name now names DayBreak or "the host", including comments, messages, help text, command names, error-code prefixes (now `DAYBREAK_`), environment variables, the host interface (`globalThis.daybreakHost`), names it injects into pages, temporary file names and its state folder (`~/.daybreak/sdk-state`). When a snapshot checks that its locators each fit one element, it indexes the page and its accessibility nodes once instead of searching them for every locator, and a link that loses its locator keeps its address. While it waits for a page to load or an element to appear, it looks more often. Its functions and behaviour are otherwise unchanged.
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

DayBreak is an independent project and is not affiliated with, endorsed by or sponsored by any of the parties above.

## electron-chrome-extensions, by Samuel Maddock: MIT

- `vendor/node_modules/electron-chrome-extensions/` holds the published build of [electron-chrome-extensions](https://github.com/samuelmaddock/electron-browser-shell/tree/master/packages/electron-chrome-extensions) 4.10.0 from npm, unchanged: its main-process module and the preload script that goes with it. It gives extensions the parts of Chrome's API that Electron leaves out (tabs, windows, context menus, cookies, notifications, navigation events).

Copyright (c) 2021 Samuel Maddock. Its licence is kept beside it, in `vendor/node_modules/electron-chrome-extensions/LICENSE.md`.

## electron-chrome-web-store, by Samuel Maddock: MIT

- `vendor/node_modules/electron-chrome-web-store/` holds the main-process module of the published build of [electron-chrome-web-store](https://github.com/samuelmaddock/electron-browser-shell/tree/master/packages/electron-chrome-web-store) 0.13.0 from npm, unchanged. It fetches an extension from the Chrome Web Store, unpacks it and checks for newer versions.

Copyright (c) Samuel Maddock, under the MIT licence named in its `package.json`; the text is the one in `vendor/node_modules/electron-chrome-extensions/LICENSE.md`, from the same repository.

## pbf, by Mapbox: BSD-3-Clause

The build above bundles [pbf](https://github.com/mapbox/pbf) 4.0.2, which reads the header of the packages the store sends.

```
Copyright (c) 2024, Mapbox
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of pbf nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## adm-zip: MIT

- `vendor/node_modules/adm-zip/` (0.5.18) is the unzipping library the build above requires, from npm, unchanged, without its tests.

Copyright (c) 2012 Another-D-Mention Software and other contributors. Its licence is kept beside it, in `vendor/node_modules/adm-zip/LICENSE`.

## debug and ms: MIT

- `vendor/node_modules/debug/` (4.4.3) and `vendor/node_modules/ms/` (2.1.3) are the logging helper the two libraries above require and the one it requires in turn, from npm, unchanged.

debug: Copyright (c) 2014-2017 TJ Holowaychuk, (c) 2018-2021 Josh Junon. ms: Copyright (c) 2020 Vercel, Inc. Their licences are kept beside them, in `vendor/node_modules/debug/LICENSE` and `vendor/node_modules/ms/license.md`.
