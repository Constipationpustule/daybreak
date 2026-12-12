<p align="center"><img src="docs/banner.png" alt="Daybreak：天亮之前，都办好了。" width="100%"></p>

给 AI Agent 用的 macOS 浏览器。Agent 用你的登录状态在后台办网页上的事，你照常用电脑，随时可以接手。免费开源（MIT），不用注册，不收集数据，没有自己的服务器。

<img src="docs/overview.png" alt="工作台总览：几个 Agent 各自在自己的工作台里干活，一个在等你处理" width="100%">

## 能做什么

- **替你办网页上的事**：打开网站、读页面、点击、填表、下载、截图，用的是你已经登录的账号，不用把密码交给 Agent。
- **在后台干活**：不抢焦点，不弹窗。每个任务一个工作台（一组标签页），可以同时跑好几个。
- **看得见它在干什么**：Agent 的鼠标画在页面上，滑到哪、点了哪、正在做什么，一眼就能看到。
- **随时接手**：遇到登录、验证码、两步验证，Agent 会把页面交给你；你也可以随时接管、交还或停止。
- **边界清楚**：Agent 只能碰自己工作台里的页面，拿不到 Cookie、你自己的标签页和本机文件。
- **分开账号**：用 Profile 把个人、工作等不同的登录分开；临时的事交给隐私工作台，关掉就什么都不留。
- **从 Chrome 搬过来**：Chrome、Edge、Brave、Arc 的 Profile 一键导入，登录状态、书签、历史和扩展都带上。
- **也是日常浏览器**：标签、书签、历史、下载、页内查找、网站权限、Chrome 扩展，中英文界面，浅色和深色。
- **适用任何 Agent**：只要能运行命令就行。安装时会把使用说明写成通用技能，常见的编程 Agent 会自动用上。

<table>
  <tr>
    <td><img src="docs/agent-working.png" alt="Agent 正在比价，页面四周亮起蓝边，底部是控制条"></td>
    <td><img src="docs/needs-you.png" alt="遇到登录，Agent 把页面交给你，控制条变成黄色"></td>
  </tr>
  <tr>
    <td align="center">Agent 在后台比价，你随时可以接管</td>
    <td align="center">遇到登录，Agent 把页面交给你</td>
  </tr>
</table>

## 安装

需要 macOS。

### 下载安装包

1. 在 [Releases](https://github.com/Constipationpustule/daybreak/releases/latest) 下载 `Daybreak-<版本>.dmg`（适用于 Apple 芯片的 Mac），打开后把 Daybreak 拖进「应用程序」。
2. 第一次打开：安装包**没有经过 Apple 签名和公证**（那需要付费的 Apple 开发者账号），所以直接双击会提示“未打开 Daybreak”。点“完成”，然后打开 系统设置 → 隐私与安全性，在页面下方找到 Daybreak，点“仍要打开”并确认。之后就能正常打开了。
   不想点设置的话，也可以在终端运行：

   ```sh
   xattr -dr com.apple.quarantine /Applications/Daybreak.app
   ```

3. 让 Agent 能用上它：在终端运行一次下面这条命令，它会把 `daybreak` 命令装到 `~/.local/bin`，把使用说明装成 Agent 技能。

   ```sh
   /Applications/Daybreak.app/Contents/Resources/daybreak/daybreak install
   ```

代码全部开源，不放心安装包的话可以从源码安装，效果一样。

### 从源码安装

不需要 Node.js。在项目目录里运行：

```sh
./daybreak install
```

它会下载固定版本的 Electron 并校验，生成 `/Applications/Daybreak.app`，把 `daybreak` 命令装到 `~/.local/bin`，再打开一段简短的使用介绍。

卸载用 `daybreak uninstall`，登录数据默认保留；加 `--purge` 一起删除。

## 使用

对你的 Agent 说：

> 用 daybreak 打开 example.com，截一张图给我。

Agent 会按安装好的技能说明，通过 `daybreak run` 执行脚本。你也可以自己用这些命令：

| 命令                | 作用                                   |
| ------------------- | -------------------------------------- |
| `daybreak start`    | 启动浏览器                             |
| `daybreak show [n]` | 把浏览器调到前面，带编号就切到那个任务 |
| `daybreak status`   | 查看正在进行的任务                     |
| `daybreak stop`     | 关闭浏览器                             |
| `daybreak skill`    | 打印给 Agent 看的使用说明              |

常用快捷键：

| 快捷键 | 作用                        |
| ------ | --------------------------- |
| ⌥S     | 打开或关闭工作台总览        |
| ⌘⇧Y    | 接管当前 Agent 页面，或交还 |
| ⌘⇧P    | 新建隐私工作台              |
| ⌘,     | 设置                        |

## 登录状态怎么共用

登录状态（Cookie、本地存储、缓存）跟着 **Profile** 走，不跟着工作台走：

- 同一个 Profile 里的所有工作台共用一套登录，包括你自己的标签页和 Agent 的工作台。你在自己的标签页里登录过的网站，Agent 打开时已经是登录状态。
- 不同 Profile 之间完全隔离。比如在“工作” Profile 里登录公司账号，“个人” Profile 里看不到。
- Agent 新建工作台时默认用默认 Profile，也可以指定别的 Profile：`taskSpace(name, { profileId })`。
- 标签页不能移到另一个 Profile 的工作台里，一个页面不会换登录。
- Agent 能以你的身份打开网站，但读不到 Cookie 本身：读写 Cookie 的接口都被拦下，它看到的网络记录里也没有 Cookie 头。
- 浏览记录、书签和地址栏建议也按 Profile 分开，Agent 打开的页面不会记进去。
- 在 设置 → 隐私与安全 里可以按 Profile 清除浏览记录、Cookie 和缓存。删除一个 Profile 会同时删掉它的全部登录。
- **隐私工作台**（⌘⇧P）有自己的一套登录，只放在内存里：不记历史，不能加书签，扩展不在里面运行，最后一个隐私工作台关掉时登录和 Cookie 全部清空。Agent 也可以用：`taskSpace(name, { profileId: "Private" })`。

## 从 Chrome 搬过来

在 设置 → Profile → 从其他浏览器导入 里，能看到这台 Mac 上 Chrome、Edge、Brave、Arc、Chromium 的每个 Profile。选一个，再选导入到哪个 Profile（默认新建一个同名的），勾上要带的东西：

- **登录状态**：导入 Cookie，导完不用重新登录。浏览器把 Cookie 加密存放，读取时 macOS 会请你允许 Daybreak 使用一次那个浏览器的钥匙串。保存的密码不会导入。
- **书签**和**历史**：并进这个 Profile，新标签页和地址栏建议里马上就有。
- **扩展**：复制一份到 Daybreak 自己的目录，之后那个浏览器更新或删掉扩展都不影响这里。

导入读的是文件副本，不会改动原来的浏览器。导入之后两边各自独立，不会继续同步。

## 扩展

在 设置 → 扩展 里可以从文件夹加载已解压的扩展，也可以开关和移除扩展；有扩展时工具栏会出现拼图按钮，点开就是各个扩展的弹窗。扩展在每个 Profile 的页面里运行，你的工作台和 Agent 的工作台都一样，隐私工作台除外。

扩展跑在 Electron 上，作用于网页的扩展（屏蔽广告、翻译、改样式、填表这类）都能正常用；需要完整浏览器接口的扩展，弹窗或部分功能可能不完整。暂时不能直接从 Chrome 应用商店安装，可以先装进 Chrome 再导入。

## 安全与隐私

- 浏览数据和登录状态只存在本机 `~/.daybreak/`。以你的系统账号运行的其它程序也能读到它们。
- 上面的边界能防 Agent 出错、防网页诱导 Agent 越界，防不住本机上的恶意程序。
- Electron 版本是固定的，不会自动更新。Chromium 的安全修复要等项目升级 Electron 后，重新运行 `./daybreak install` 才会生效。
- 本软件按原样提供，不附带任何担保。

## 开发

| 目录      | 内容                                                        |
| --------- | ----------------------------------------------------------- |
| `src/`    | 后台进程和命令行：管理任务、检查权限、运行 Agent 脚本、安装 |
| `shell/`  | Electron 应用：窗口、标签页、工作台，以及 `ui/` 里的界面    |
| `ext/`    | 没有 Electron 时，给普通 Chromium 用的扩展                  |
| `mac/`    | 打包、签名、图标，以及让浏览器不抢焦点的小程序              |
| `vendor/` | 第三方网页操作 SDK（构建产物）                              |
| `test/`   | 测试和界面截图脚本                                          |

用 `./daybreak install --dev` 安装时，应用直接运行源码目录里的代码，改了界面和大部分后台逻辑会自动生效。源码目录在桌面、文稿这类受保护的文件夹里时，第一次启动 macOS 会请你允许 Daybreak 访问那个文件夹。

```sh
sh test/run.sh     # 全部测试
deno task fmt      # 格式化
deno task check    # 格式、lint 和脚本语法检查，CI 也跑这一条
```

格式规则写在 `deno.json` 和 `.editorconfig` 里。界面文案在 `shell/ui/strings.js`，中英文两份要一起改。

### 打包 macOS 安装包

在 [GitHub Actions 的 Package macOS 页面](https://github.com/Constipationpustule/daybreak/actions/workflows/package.yml) 点 **Run workflow**，选择分支后运行。完成后，在该次运行的 **Artifacts** 下载适合你 Mac 的 DMG。Apple 芯片选 `arm64`，Intel 选 `x86_64`。

测试包的文件名包含版本号和提交号，保留 14 天。工作流使用临时签名，未经 Apple 公证，不会创建或更新 Release。运行摘要中提供了每个文件的 SHA-256 校验值。

也可以在本机打包。

```sh
sh mac/build.sh --dmg Daybreak.dmg                        # 只做本机签名
sh mac/build.sh --sign --notarize --dmg Daybreak.dmg      # 正式签名并公证，需要 Developer ID 证书
sh mac/build.sh --check                                   # 查看签名和公证还缺什么
```

## 许可

[MIT](LICENSE)。Daybreak 参考 [ego lite](https://github.com/citrolabs/ego-lite) 改编而来：网页操作 SDK 和 Agent 使用说明基于 CitroLabs 以 MIT 许可开源的 ego lite 代码，浏览器本身（界面、后台和权限控制）是 Daybreak 自己写的，基于 Electron。完整的第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。Daybreak 是独立项目，和这些第三方没有隶属或合作关系。
