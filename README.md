<p align="center"><img src="docs/banner.png" alt="Daybreak，天亮之前，都办好了。" width="100%"></p>

**Daybreak 是一款可以和 AI Agent 一起用的 macOS 浏览器。** 你在自己的标签页里工作，Agent 在独立的工作台里查资料、填表、下载文件。碰到登录或需要确认的步骤，你可以直接接手。

[安装](#安装) · [垂直标签页](#垂直标签页) · [从 Chrome 导入](#从-chrome-导入) · [隐私工作台](#隐私工作台) · [开发](#开发)

## 工作台

按 **⌥S** 打开总览。正在进行的任务和需要你处理的步骤分开显示。点击任意工作台，就能回到它的标签页。不同工作台可以共用已登录的账号，也可以用不同的 Profile 隔开。

<img src="docs/overview.png" alt="工作台总览，两个任务正在进行，一个任务等待确认，隐私工作台已隐藏预览" width="100%">

### 垂直标签页

右键点击任意标签页，选择**垂直显示标签页**。也可以在「设置 → 外观 → 标签页位置」切换。原有的标签页、顺序和当前页面都会保留。

<img src="docs/vertical-tabs.png" alt="Daybreak 展开的垂直标签栏，左侧显示八个标签，右侧是本周设计评审页面" width="100%">

- **找标签**　按 **⇧⌘A** 或点搜索按钮（侧栏顶部；标签页在上方时位于标签栏右侧），输入标题或网址里的任意几个词。用 ↑ ↓ 选择，按回车切换；直接按回车回到上一个用过的标签页。只查当前工作台的标签。
- **整理标签**　上下拖动排序，点列表下方的 ＋ 新建标签页，拖动侧栏右边缘调整宽度。
- **切换工作台**　点侧栏顶部的工作台名称，或按 **⌥S** 打开总览。
- **多留点空间**　点侧栏顶部的收起按钮，只保留网站图标。展开时会恢复原来的宽度。[查看收起效果](docs/vertical-tabs-collapsed.png)
- **减少动画**　在「设置 → 外观」开启「减弱动态效果」，侧栏收放和标签切换会立即完成。
- **书签栏**　在自己的普通工作台保存第一枚书签后，书签栏会显示在地址栏下方。按 **⌘⇧B** 隐藏或显示。

### Agent 操作与手动接管

蓝色边框表示 Agent 正在操作。跟着指针的点阵尾迹就能看到它移到了哪里。点击时箭头轻轻缩放，没有闪光。系统或 Daybreak 的「减弱动态效果」都可以关闭动效。

点「接管」或按 **⌘⇧Y** 就能自己操作。橙色圆角边框表示 Agent 在等你，完成确认后点「交还给 Agent」。

在「设置 → Agent → 允许 Agent 操作的工作台」里，可以单独关闭某个工作台的权限。关闭会立即停止该工作台的任务，重新允许后任务也不会自动继续。主工作台的选择会保留，临时工作台的设置随工作台一起关闭。

这个开关只限制对该工作台的操作。同一 Profile 下的其他工作台仍能使用共享的登录状态。要隔开账号，请使用不同的 Profile。

<table>
  <tr>
    <td width="50%"><img src="docs/agent-working.png" alt="Agent 在旅行网站上移动指针，准备按价格比较三条路线"></td>
    <td width="50%"><img src="docs/needs-you.png" alt="报名页显示橙色圆角边框，Agent 等你核对信息并确认"></td>
  </tr>
  <tr>
    <td align="center">Agent 正在比较周末出行路线</td>
    <td align="center">轮到你确认报名</td>
  </tr>
</table>

### 隐私工作台

按 **⌘⇧P** 新建隐私工作台。深灰色工具栏和帽子眼镜图标会一直保留。总览隐藏页面截图、标题和网址，隐私工作台停用扩展，也不记录浏览历史。

<img src="docs/private-desk.png" alt="深灰色隐私工作台，标题旁保留帽子眼镜图标，搜索框下方可展开隐私说明" width="100%">

隐私工作台之间共享临时登录状态，关闭最后一个时清除登录和 Cookie。下载的文件仍会保留，网站和网络管理员仍可能看到访问记录。

<sub>界面截图使用本地示例网站和虚构数据。Daybreak 免费开源，使用 MIT 许可证。</sub>

## 安装

需要 macOS。

### 下载安装包

1. 在 [Releases](https://github.com/Constipationpustule/daybreak/releases/latest) 下载 `Daybreak-<版本>.dmg`（适用于 Apple 芯片的 Mac），打开后把 Daybreak 拖进「应用程序」。
2. 安装包使用本机临时签名，未经 Apple 公证。如果首次打开时看到“未打开 Daybreak”，确认下载来源后，点“完成”，然后在「系统设置 → 隐私与安全性」里找到 Daybreak，点“仍要打开”并确认。
3. 在终端运行一次下面这条命令，安装供 Agent 使用的 `daybreak` 命令和配套技能。命令会放在 `~/.local/bin`。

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

卸载用 `daybreak uninstall`，登录数据默认保留。加 `--purge` 会一起删除登录数据。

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
| ⇧⌘A    | 搜索当前工作台的标签页      |
| ⌘⇧Y    | 接管当前 Agent 页面，或交还 |
| ⌘⇧P    | 新建隐私工作台              |
| ⌘,     | 设置                        |

## 登录状态怎么共用

**Profile** 决定了哪些工作台可以共享 Cookie、本地存储和缓存。

- 同一个 Profile 里的所有工作台共用一套登录，包括你自己的标签页和 Agent 的工作台。你在自己的标签页里登录过的网站，Agent 打开时已经是登录状态。
- 不同 Profile 之间完全隔离。比如在“工作” Profile 里登录公司账号，“个人” Profile 里看不到。
- Agent 新建工作台时默认用默认 Profile，也可以指定别的 Profile：`taskSpace(name, { profileId })`。
- 标签页不能移到另一个 Profile 的工作台里，一个页面不会换登录。
- Agent 能以你的身份打开网站，但读不到 Cookie 本身：读写 Cookie 的接口都被拦下，它看到的网络记录里也没有 Cookie 头。
- 浏览记录、书签和地址栏建议也按 Profile 分开，Agent 打开的页面不会记进去。
- 在 设置 → 隐私与安全 里可以按 Profile 清除浏览记录、Cookie 和缓存。删除一个 Profile 会同时删掉它的全部登录。
- **隐私工作台**不记录浏览历史，不保存书签，也不运行扩展。Agent 可以用 `taskSpace(name, { profileId: "Private" })` 进入隐私工作台。

## 从 Chrome 导入

### 只导入扩展

在「设置 → 扩展」选择 Chrome 和对应的 Profile，再点「导入扩展」。Daybreak 会复制新扩展，保留已安装扩展的版本和启用状态。这个入口不会读取登录 Cookie、书签和历史，也不会创建新的 Profile。

也可以点「选择文件夹」加载已解压的扩展。在这里可以停用、移除扩展，或查看加载失败的原因。启用的扩展会在所有普通 Profile 中运行，包括 Agent 的工作台。

### 从 Chrome 应用商店添加

打开某个扩展在 [Chrome 应用商店](https://chromewebstore.google.com/)里的页面，地址栏右侧会出现**添加到 Daybreak**。确认后，Daybreak 会下载这个扩展并在所有普通 Profile 中启用。商店页面自带的“添加至 Chrome”按钮在 Daybreak 里不可用，请用地址栏里的这一个。

这样添加的扩展会自动更新：Daybreak 启动时和之后每隔几小时，会向 Google 的扩展更新服务查询这些扩展有没有新版本，查询里带有它们的扩展 ID。从 Chrome 导入的扩展和从文件夹加载的扩展不会自动更新。暂不支持直接打开 `.crx` 文件。

Agent 无法替你添加扩展：按钮在浏览器自己的界面上，添加前还要你再确认一次。

### 扩展能用到什么程度

Daybreak 建立在 Electron 上，Chrome 的扩展接口只有一部分可用，做不到和 Chrome 完全一致。

- **可以用**　内容脚本、消息通信、本地存储和同步存储（只存在本机，不会跨设备同步）、定时器、打开和查询标签页、右键菜单、Cookie、通知、导航事件。扩展新开的标签页会出现在你自己的工作台里，不会进入 Agent 的工作台。
- **工具栏**　点工具栏上的扩展按钮，会列出每个带按钮的扩展和它设置的角标。点其中一个，会打开它的弹窗；没有弹窗的扩展会收到点击事件。
- **暂时不行**　广告拦截规则可以写入，但不会真的拦截请求；后台脚本里的 `webRequest` 不可用；网页里的内容脚本用不了同步存储（扩展自己的页面和后台可以）；扩展自定义的快捷键、侧边栏、书签、历史记录、账号登录这些接口都没有。
- **实测过的扩展**　Dark Reader 4.9 可以正常使用。Bitwarden 2026.11 能打开并显示登录界面，登录之后的功能没有测过。uBlock Origin Lite 2026.12 的界面可用，但不会拦截广告。沉浸式翻译 1.36 的弹窗和悬浮按钮会出现，但网页不会被翻译。
- **看不到的**　扩展查询标签页时，起始页显示为 `chrome://newtab/`，设置页不会出现在列表里。

### 一起迁移浏览器资料

打开「设置 → Profile → 从其他浏览器导入」，选择这台 Mac 上的 Chrome、Edge、Brave、Arc 或 Chromium 用户资料。可以新建 Profile，也可以合并到已有的 Profile。勾选需要迁移的项目后点「导入」。

- **登录状态**　读取 Cookie 时，macOS 可能会要求钥匙串授权。保存的密码不会导入，部分网站可能需要重新登录。
- **书签和历史**　并入所选 Profile，在新标签页和地址栏建议里查看。
- **扩展**　复制到 Daybreak 自己的目录。只想添加缺少的扩展，建议使用上面的「设置 → 扩展」入口。

导入不会改动原浏览器的数据。之后两边各自独立，不会持续同步。

## macOS 权限改了，Daybreak 里还没变怎么办？

从「系统设置」切回 Daybreak 的设置页会自动检测权限，也可以点「重新检测」。

- **导入浏览器数据时**，在「设置 → Profile」查看哪些浏览器可以读取。若仍显示受限，请检查「完全磁盘访问权限」里开启的是当前使用的那份 Daybreak。
- **使用摄像头或麦克风时**，在「设置 → 隐私与安全」分别检查 macOS 对 Daybreak 的授权和对应网站的选择。两处都需要允许。旧版本中合并保存的允许记录会在网站下次使用设备时重新询问。

如果 macOS 仍未应用更改，请先结束正在运行的任务，再按 ⌘Q 退出并重新打开 Daybreak。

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
