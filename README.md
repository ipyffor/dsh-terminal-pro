# dsh-terminal-pro

DeepSeek Harness 的现代终端插件：基于 DSH 内置终端控制器（Web API Gateway + Terminal Controller），支持 Web 端通过 `ds-harness-remote` 连接桌面端终端。界面使用 xterm.js 6 + WebGL 渲染，支持多标签、搜索、链接、Unicode 11、剪贴板、字体连字与 Sixel/图片。

> 与旧的 `dsh-neovim-terminal` 独立：旧插件保留不变，本插件是全新实现，注册为 “Terminal Pro / 终端 Pro” 标签页。

## 功能

- **真终端 / Neovim 兼容**：原始按键事件直接转发到 PTY；`Ctrl+C`、`Ctrl+W`、`Esc`、`i` 等按键不会被插件改写。插件只接管 `Ctrl/Cmd+Shift+...` 组合键。
- **渲染性能**：WebGL 渲染器（不可用时自动回退 DOM），xterm 输出走非 React 的 imperative bridge，集中以 `view.acknowledge(revision)` 做流控背压。
- **现代终端能力**：Search（查找高亮/大小写/正则）、WebLinks、Unicode 11、Clipboard OSC 52、WebGL、字体连字、图片协议、链接点击、右键菜单、复制/粘贴、可选选中即复制。
- **多标签**：最多 16 个标签，标签状态按会话持久化；只挂载当前激活标签的 xterm 实例，切走即释放 xterm、保留 Host 终端窗口。
- **会话保活**：通过 `webTerminals.retainTabs()` 与内置侧边栏终端合并发布，使用 DSH 官方的 `TerminalWindowHold`（官方 retention/ack 路径），不会关闭 Agent 或侧边栏终端。
- **调用生态兼容**：复用 `ctx.webTerminals`、`ctx.remote.terminal`、`ctx.sidebarRight` 的公开契约；同时通过 `watch` 调用生态开放将已存在的 Agent 终端重新打开到 Pro 标签页；支持 `handBack` 归还控制权、rename、reconnect、retry。
- **国际化**：内置简体中文 / English 词典，跟随 DSH locale 服务。
- **主题联动**：订阅 `theme/change`，读取 DSH 的终端 CSS 变量（`--dsw-alias-bg-base`、`--terminal-cursor` 等）实时更新 xterm 主题；设置中可自定义终端字体与字号，也可勾选“跟随 DSH”使用 DSH 主题字体/字号。字体列表来自系统字体（Local Font Access API）与插件注入的 `@font-face` 字体（`document.fonts`），不可用时自动降级。
- **健壮性**：`issue` 状态可视化（`missingTerminal`/`inputFull`/`terminalLimit`/`attachmentEnded`/`invalidOutput`），断线提示重连；WebGL 上下文丢失自动回退；无 `webTerminals` 服务时安全降级不抛异常。

## 快捷键

仅在专注终端时生效，且只有显式声明的组合会被插件消费：

| 操作 | 快捷键（Shift 必选） |
| --- | --- |
| 搜索 | `Ctrl/Cmd+Shift+F` |
| 复制 | `Ctrl/Cmd+Shift+C` |
| 粘贴 | `Ctrl/Cmd+Shift+V` |
| 新建标签 | `Ctrl/Cmd+Shift+T` |
| 关闭标签 | `Ctrl/Cmd+Shift+W` |
| 下一标签 | `Ctrl/Cmd+Shift+PageDown` / `Ctrl/Cmd+Shift+]` |
| 上一标签 | `Ctrl/Cmd+Shift+PageUp` / `Ctrl/Cmd+Shift+[` |
| 切换标签 | `Ctrl/Cmd+Shift+1..9` |

其余按键（含 `Ctrl+C`、`Ctrl+V`、`Ctrl+W`、`Esc`、`i` 等）全部原样送入终端。

## 架构

```
src/host/index.js          Cordis Host anchor（无副作用，用于打包/注册）
src/client/index.js        React 外壳：conversation.view 标签 + 设置面板 + 菜单
src/client/workspace.js    标签/视图生命周期、lazy TerminalView、保留协调
src/client/surface.js      imperative xterm 挂载：addons、WebGL、输入、搜索、粘贴
src/client/bridge.js       渲染桥：state.render revision 确认、流控、fit 几何
src/client/retention.js    retainTabs 合并发布（侧边栏 + 本插件）
src/client/chatApi.js      跨插件 API：sendToInput 纯文本追加到聊天草稿
src/client/*.js            纯模块：tabs/prefs/input/paste/shortcuts/theme/ime/clipboard/locale
```

核心数据流：

1. **输出**：`TerminalView.state.render` → `createRenderBridge` → `terminal.write(data, done)` → `view.acknowledge(revision)`；同一 revision 不会重复确认，旧 revision 在新 revision 到来时补确认，`dispose` 会确认未完成的 revision。
2. **输入**：xterm `onData`/`onBinary` → `view.write(data, typed)`（`typed` 判定遵循 DSH 的 250ms 输入手势与 focus report 规则），IME 组合输入通过 `observeImeCommits` 独立观察避免重复发送。
3. **尺寸**：`ResizeObserver` → `fit.proposeDimensions()` → 按 `environment.maxCols/maxRows` 反向裁剪 → 本地 `terminal.resize` + `view.resize(cols, rows)`；非 writable 时只按快照尺寸对齐，不向 Host 发 resize。
4. **持久化**：标签和偏好存储在 `localStorage`（`dsh-terminal-pro:tabs:<sessionId>` / `dsh-terminal-pro:prefs`）；存储异常被静默忽略。

## 跨插件接口：发送文本到聊天输入框

插件在浏览器端通过 Cordis 提供 `terminalPro` service，可供其他 DSH 插件调用：

```js
// 另一个 DSH 客户端插件
export const inject = ['terminalPro'];
export function apply(ctx) {
  const result = ctx.terminalPro.sendToInput(sessionId, '要发送的纯文本', {
    submit: false, // true 时追加成功后自动提交
    focus: false,  // true 时追加后把焦点还给聊天输入框
  });
  if (!result.ok) console.warn(result.result, result.reason);
}
```

- 文本默认以**纯文本段落**追加到指定会话的聊天草稿末尾，不会生成引用块；`\r\n`/`\r` 会归一化为 `\n`。空文本、非字符串和不存在的会话会被拒绝。
- `submit` 默认 `false`；仅当文本成功追加后才会调用官方 `SessionInput.submit()`，`result.ok === true` 且 `submitted === true` 表示已触发提交。
- `focus` 默认 `false`，由调用方决定是否聚焦输入框。
- 调用方插件需在 `dsh.client.inject` 中加入 `"dsh-terminal-pro"` 以保证模块加载顺序；`sessionId` 必须对应一个已保留（retained）的会话 binding。
- 本接口只提供 API，不内置触发器；快捷键、命令、终端自定义动作等触发方式由调用方自行实现。终端内 shell 进程到聊天框的通道由下面的 `dsh-send` 提供。
- 返回值：成功为 `{ ok: true, result: 'applied', submitted }`；失败为 `{ ok: false, result: 'blocked' | 'preserved' | 'invalid' | 'unavailable', reason }`。`submit` 调用失败时仍保留已追加文本，并返回 `ok: true, submitted: false, reason: 'submit-failed' | 'submit-unavailable'`。

## 终端内发送到聊天输入框：`dsh-send`

终端标签连接后，插件会自动向 shell 注入 `dsh-send` 函数（通过 `curl`/`base64` 写入临时脚本并 `source`，shell 实际也可用 `dsh-send`）：

```sh
dsh-send "这段输出发到聊天输入框"        # 追加纯文本到当前会话草稿
dsh-send -s "直接发送"                  # 追加后自动提交
git diff | dsh-send                     # 从标准输入读取
git log --oneline -20 | dsh-send -s     # 从标准输入读取并发送
```

- 支持 POSIX shell（bash/zsh/sh/dash/ksh）与 fish；不支持的 shell（如 pwsh/cmd）会跳过注入。
- 会话每个终端实例生成随机 16 位十六进制 token，脚本通过 OSC 7777（`ESC]7777;<token>;<submit>;<base64-text>BEL`）经 `/dev/tty` 发回浏览器端；客户端校验 token 匹配后才调用 `terminalPro.sendToInput`，其他终端/进程伪造的同号序列不会命中。
- 可在设置面板中关闭“dsh-send 命令”，关闭后不再注入；重新开启时对仍打开的终端补注入。
- 注入的脚本只写临时文件并 `source`，不修改 shell 启动文件；`TERM`/`DSH_TP_TOKEN` 仅作用于当前 shell 进程。
- 右键菜单也提供**发送到输入框**与**发送并提交**：选中终端文本后可直接发送到当前会话聊天输入框。

## 构建与测试

依赖：Node.js >= 22.19.0（开发环境 Node 24.18.0）。项目为 self-contained，依赖已安装并锁定在 `package-lock.json`。

```bash
cd packages/dsh-terminal-pro
npm install
npm run build        # esbuild 打包 src/client/index.js → src/client.js
npm test             # 96 个 node:test 测试
npm run test:bench   # 渲染桥吞吐基准（单终端）
npm run test:bench:multi # 16 标签多终端压力/挂载数/React 渲染次数检查
```

测试覆盖：

- `manifest.test.mjs`：package 导出、8 个 client inject 依赖、Cordis patch、Host anchor
- `bridge.test.mjs`：render revision 确认顺序、快照/输出、dispose 确认、fit 几何裁剪
- `bundle.test.mjs`：真实 loader 契约（`window.__ModuleLoader__.load`）、仅外部依赖 `react`、`apply` 注册与 teardown、缺失服务降级
- `chatApi.test.mjs`：跨插件 `sendToInput` 的追加、提交/聚焦选项、参数校验、服务缺失与异常路径
- `workspace.test.mjs`：lazy view 创建、关闭顺序、Agent 终端重开去重、rename/retry/reconnect、保留合并
- `retention.test.mjs`：侧边栏 + 自有标签合并发布、去重、异常容忍
- `shellCommand/injection.test.mjs`：`dsh-send` OSC 7777 注入、token、真实 bash 执行、延迟/开关/外部终端边界
- `tabs/prefs/theme/locale/shortcuts/input/paste.test.mjs`：纯模块状态、快捷键边界、键入判定、粘贴分块、连字/IME 等

`npm run build` 生成的 `src/client.js` 是浏览器端入口；改 `src/client/*.js` 后必须重新运行 build 再让 DSH 加载。

## 安装到 DSH

本包位于 `/home/gotpl/personal/terminal/packages/dsh-terminal-pro`。两种方式：

1. **本地 link（推荐开发）**：在 profile 的 `package.json` 中加入 `"dsh-terminal-pro": "link:/home/gotpl/personal/terminal/packages/dsh-terminal-pro"`，并把 `"dsh-terminal-pro"` 加到 `dsh.profile.bundles`；然后在 DSH 中重启/重载 profile（当前 desktop profile 已按此方式挂载）。
2. **通过插件管理器安装**：若 dsh-market / plugin manager 支持按目录安装，指向本包目录即可。

> 修改 DSH profile（`~/.dsh/profiles/<profile>/package.json`）属于工作区外操作；本仓库不会自动修改。请按你使用的 profile（desktop/web）手动添加，然后重启 DSH 或重载 profile；浏览器刷新后出现 “终端 Pro / Terminal Pro” 标签页。

## 兼容性与边界

- **Web → 桌面端**：通过内置 `webTerminals` 服务，实际走 `dsh-api-remotes` 的 `remote.terminal` + `dsh-api-gateway`，兼容 `ds-harness-remote` 场景，不依赖本机端口或自建 WebSocket。
- **不修改 DSH 内核**：只使用公开的 Cordis 服务与 `conversation.view` slot。
- **非目标**：分屏/窗格布局、自定义 WebSocket / Ghostty 协议、修改 DSH 终端控制器。
- **WebGL 限制**：浏览器不允许时自动降级 DOM 渲染；Ligatures 需要浏览器 `navigator.fonts`/`queryLocalFonts` 支持，不可用时自动忽略不影响终端使用。
- **默认关闭**：字体连字与图片协议默认关闭（可在“设置”中开启），WebGL 默认开启。

## 许可与第三方

MIT。第三方依赖（xterm.js 6 及其 addons、React、esbuild 等）均为 MIT，详见 `THIRD_PARTY_NOTICES.md`。构建产物 `src/client.js` 已内联 xterm 与全部 addons，唯一外部依赖为宿主提供的 `react`。
