# @plutocrown/dsh-open-xiaoai

小爱音箱原生识别接入 DSH。包含 **设置 → 小爱音箱** 页面和对话右上角的音箱按钮，识别文字直接成为选定原生会话中的用户消息。

```text
音箱原生唤醒 / ASR → Open-XiaoAI 客户端 → 本插件 WebSocket → DSH 原生会话
```

运行时只需要 Node、DSH 和已部署 Open-XiaoAI 客户端的音箱。不依赖 Assistant 项目、Python、旧管理页、Home Agent、8767 或 3082，不创建专用 preset。当前版本只迁移输入，回答在 DSH 中查看，不自动合成或播放语音。

## 安装和设置

构建与开发依赖遵循[插件工作区约定](../README.md)。从源码构建需要完整工作区；生成的 `.tgz` 可独立安装。

```sh
# 在 dsh-plugins 工作区
bun install --frozen-lockfile
bun run pack dsh-open-xiaoai
```

在 DSH 插件管理中安装 `artifacts/plutocrown-dsh-open-xiaoai-0.1.2.tgz` 并启用；也可使用官方 CLI 安装依赖后，在插件管理中启用 bundle：

```sh
dsh plugin --profile web add /absolute/path/plutocrown-dsh-open-xiaoai-0.1.2.tgz
```

1. 打开 **设置 → 小爱音箱**。填写音箱 IP、音箱可访问的 DSH 主机地址、监听 IP 和端口。默认端口为 `4399`，默认关闭接入和接管。
2. 开启接入并保存，点击“显示音箱专用连接地址”。将此地址写入已部署客户端的 `server.txt`；地址包含私有令牌，不应公开。
3. 打开希望接收语音的对话，点击右上角的小爱音箱图标。高亮表示当前 profile 的主会话；选择会话不自动开启接管。
4. 回到设置页，开启“将原生识别交给 DSH 回答”并保存。音箱麦克风需开启。

页面同时提供连接、型号、固件、客户端版本、麦克风和播放状态，以及刷新、重连、麦克风开关和暂停播放。最近识别与交接结果仅在内存中展示；消息正文由 DSH 会话正常持久化。

主会话按钮使用官方 `conversation.session.header.utilities` slot；设置页使用 `settings.section`。不读取 DOM、页面焦点或最近打开的 Tab。设置 UI 用 TSX 和 DSH 共享 React、locale 及主题变量构建。

## 投递与会话隔离

- 只接收原生 `SpeechRecognizer.RecognizeResult` 且 `is_final: true` 的非空文字，不采集 PCM，不启动第二套 ASR。
- 只接受指定设备 IP、私有 URL 令牌的 WebSocket，拒绝浏览器 Origin。控制接口由 DSH 原生登录和 Origin 校验保护，不向浏览器或模型提供任意 Shell 接口。
- 交接前先持久化原生对话 ID 的 SHA256 摘要，再通过固定命令中断 `mico_aivs_lab` 的原生回答，然后调用 DSH `createUserMessage` / `agent.followup`。中断的是原生语音服务，不是重启音箱。
- 输入进入用户选定会话，保留该会话的 preset、模型、上下文和工具配置；不会自动新建或另选会话。未选择主会话时无法开启接管。
- 主会话正在运行、交接忙碌、存储失败、连接中断或目标不可访问时不延后执行。失败或状态不确定的事件也保持去重，避免重试重复执行用户的设备指令。
- 切换主会话只影响新到达事件，已经接纳的事件保持原目标。原生 dialog ID 不用于指定或创建 DSH 会话。清除主会话会同时暂停接管。
- 按 profile 保存配置与最近 4096 个事件摘要。插件重载、客户端断线重连后仍去重；超过保留范围的旧事件不提供无限期去重保证。
- 断线会取消旧连接的 RPC，重连不会继承旧请求；插件卸载会关闭连接、计时器和监听端口。

文件位于当前 DSH profile 的 `data/plutocrown-open-xiaoai/`，私有 JSON 文件权限 `0600`。不提交连接令牌、设备配置或历史消息。

## 从旧管理项目迁移

迁移工具只在显式运行时读取旧目录，插件运行时不探测或访问旧项目。先停止旧接入，且在首次启用新插件前运行：

```sh
node /path/to/plugin/dist/migrate.js /path/to/old-project/.data/xiaoai /path/to/dsh/profiles/web
```

它导入原音箱地址、端口、令牌及去重摘要，保持原音箱 `server.txt` 可以继续使用；不改写旧文件。目标配置已存在时不覆盖用户设置。迁移会开启监听，但保持 **接管关闭、主会话未选择**，随后由用户在 DSH 选择目标并启用。

音箱端继续使用原有 Open-XiaoAI 客户端，不需要再次刷机。主机地址、端口或令牌改变时，需要相应更新音箱连接文件。本包不包含刷机、SSH 部署或固件下载工具。

## 验证

```sh
bun run validate dsh-open-xiaoai
bun run verify:package dsh-open-xiaoai
# 在插件目录；参数为当前原生 DSH 安装的 node_modules
bun run verify:host /path/to/dsh/node_modules
```

离线测试覆盖持久化、重连去重、目标会话隔离、忙碌与失败处理、RPC 生命周期和端口释放。Host 验收使用临时原生 DSH profile、模拟音箱和进程内固定回复，验证设置鉴权及原生用户回合；不启动旧管理项目，不调用真实 AI 或家居设备。界面未使用视觉浏览器验收。
