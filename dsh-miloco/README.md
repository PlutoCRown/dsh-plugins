# @plutocrown/dsh-miloco

> 构建、TypeScript 配置和开发依赖由[仓库根工程配置](../README.md)统一管理。源码开发需要完整仓库；本插件的 `.tgz` 可独立安装和运行，不依赖父目录或其他插件。


界面源码使用 `src/client.tsx`；JSX 编译为宿主 React 的 `createElement`，不打包另一份 React 或 JSX runtime。

将 Miloco 设备能力、米家 App 自动化和设备事件接入 DeepSeek Harness 的原生 bundle。DSH 负责会话、模型和插件生命周期；本包负责设置界面、Host 层工具、完整官方服务端的可选托管，以及带来源的入站事件。

本包无需 Assistant 仓库、`ASSISTANT_ROOT` 或外部助手业务服务。适配层使用 TypeScript/Node，默认只读、关闭推送。用户可在 DSH 设置页手动安装完整官方 Miloco 服务端，也可继续连接已有服务。插件包只分发我们自己的适配与管理代码，不包含上游 Python、Web 或模型源码。DSH 工具仍提供设备与自动化能力；摄像头感知、模型等完整后端功能由官方面板管理。

## 安装发布包

要求 DSH `>=0.2.2-rc.1`，不是锁定某个 RC；Node 需同时满足 DSH 与本包的 `>=22.13` 要求。下载已构建的 `.tgz` 后执行：

```sh
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-miloco-0.3.0.tgz
```

发布包可独立安装，无需 Bun、TypeScript 或本仓库。重新加载 DSH Web 并刷新页面后，在设置中打开 **Miloco 米家**。安装插件本身不下载服务端；托管安装在用户点击按钮后执行，需要 Git、uv 和 pnpm ≥12.7。

## 源码开发与构建

开发工具版本统一由仓库根管理：TypeScript `7.1.0-beta`、Bun `1.4.4`。以下步骤用于源码开发，使用发布包时跳过：

```sh
cd dsh-plugins/dsh-miloco
(cd .. && bun install --frozen-lockfile)
bun run validate
dsh plugin --profile web add "link:$PWD"
```

按当前 DSH 部署方式重新加载 Web host 后，bundle 出现在“插件”管理页，设置导航出现 **Miloco 米家**。bundle 在 Host 层注册 `miloco_cli`、`mihome_automation` 工具及 `miloco-devices`、`mihome-automation` Skill，普通会话与子 Agent 按 DSH 的作用域规则继承，仍受各自工具限制约束。使用原生 `skill` 工具加载相应技能即可，不添加专用预设，也无需在各预设里重复加载 `/tools`。

bundle 显式启用 Host 层原生 `tool-skill`，因此没有自行挂载技能加载器的 Minimal 等预设也能加载共享 Skill。已有的预设作用域注册仍按原生规则覆盖 Host 层，Agent 自身的工具限制照常生效。

构建可分发的发布包：

```sh
bun run validate
bun run pack
bun run verify:package
```

生成 `artifacts/plutocrown-dsh-miloco-0.3.0.tgz`。可以通过 `dsh plugin --profile web add file:/绝对路径/包.tgz` 安装。包名已为公开发布准备，但仓库操作不会自动发布到 npm。

## 完整官方服务端

在 **Miloco 米家 → Miloco 服务端** 中选择运行方式：

- **由此插件管理**：手动点击“安装 Miloco 服务端”，下载并准备完整官方版本；安装完成后可启动、停止，并选择随 DSH 自动启动。新用户默认此模式，但没有已安装版本时不会执行下载或启动。
- **连接已有服务**：沿用数据目录和现有后端。已有 `config.json` 的用户首次升级默认保留此模式，插件不会停止外部进程，也不会覆盖授权。

支持 macOS、Linux 或 WSL，安装前需在 DSH Host 的 PATH 中提供 Git、uv、pnpm ≥12.7。下载只来自 `https://github.com/XiaoMi/xiaomi-miloco.git`。默认使用已核对的完整 commit `05cdb1c77310afcfb77e64349bfb5efbeebded05`，也可明确填写官方 tag 或完整 commit SHA；解析后保存实际 SHA，不在 DSH 每次启动时拉取 main。

安装操作依次下载完整源码、用 `uv sync --locked --no-dev --python 3.11` 准备官方 Python 环境、用 `pnpm install --frozen-lockfile` 和官方 Web build 准备面板，最后检查官方入口、模型和 Web 资源以及受版本控制的源码无修改；仅生成环境、构建产物和必要的构建元数据。安装限定到服务端源码组件，不使用 DSH 父级 pnpm workspace；仅显式允许 esbuild 运行必要构建脚本。不执行面向其他 Agent 的一键安装脚本，不安装 OpenClaw 或 Hermes。界面与源码版本记录随当前 profile 保存。

服务直接运行该版本的 `python -m miloco.main`，不加载旧项目的裁切入口、不限制官方 router、不关闭感知或监控等功能。启动配置只设置本地监听地址、端口、Python 和资源路径，并保留账号令牌、事件 webhook、官方功能与用户偏好。配置和 SQLite 数据库在启动前私有备份；SQLite 快照包含已提交的 WAL 内容。摄像头感知等功能是否启用继续由官方配置决定。

运行时源码、环境、日志与版本记录位于当前 profile 的 `data/plutocrown-miloco/runtime/`，账号与业务数据保存在设置中选择的数据目录。更改数据目录前需要停止托管服务。若该目录的原服务或端口仍在使用，托管启动会拒绝，不杀死外部进程。卸载插件会取消其安装子进程、停止其启动的服务，账号、备份和源码不会被删除。异常退出遗留的运行锁需要在确认旧实例已退出后处理，错误中提供具体锁路径。

安装在关闭设置页后继续运行，可在页面查看进度、取消、查看本机日志位置。下载、构建或入口验证失败时，不切换已安装版本并清理本次未完成目录。再次安装新版本前需停止托管进程；成功构建后才记录新版本，旧版本源码保留。启动失败会显示失败状态并保留诊断日志和数据备份，不自动回滚已发生的官方数据库迁移。日志不返回模型或浏览器，私有文件权限为 `0600`。

托管服务就绪后可打开官方 Miloco 面板，配置模型、摄像头等完整功能；面板地址是 DSH 所在主机的本机地址。从其他机器使用 DSH 时，需要自行安排到该本机面板的可信访问。米家授权仍可在本插件内完成，设备事件仍通过官方内置 webhook 接入 DSH。

下载的上游源码保留官方许可证与版权声明，使用受[官方 Miloco 许可证](https://github.com/XiaoMi/xiaomi-miloco/blob/main/LICENSE.md)约束。按需下载不改变上游的授权条件。

## 设置

- **Miloco 数据目录**：新安装默认 `$MILOCO_HOME` 或当前 profile 的 `data/plutocrown-miloco/server-data/`，既有目录保持不变，含 `config.json` 和 `miloco.db`。连接检查读取 `server.url` 和 `server.token`，访问 `/api/miot/status`；凭据不返回浏览器。目录更改后先保存设置。
- **米家账号授权**：同一设置页显示绑定状态及授权失效状态。点击“获取小米授权链接”（已绑定时为“重新授权”），打开小米官方页面登录并授权，把回调页显示的完整授权码粘贴回设置页，点击“完成绑定”。复用 Miloco 官方 `/api/miot/bind` 和 `/api/miot/authorize`，不需要独立授权页或额外端口，也不先解绑账号。
- **允许修改设备和米家自动化**：默认关闭。开启后仍需遵循用户请求；每次执行读取最新设置，保存即生效。
- **接收 Miloco 事件**：默认关闭，开关在设置页管理。
- **Miloco 主会话**：打开目标对话，点击右上角的米家图标，将该会话保存为当前 profile 的事件目标。图标高亮表示当前会话已选中。它使用官方 `conversation.session.header.utilities` slot，不读取 DOM 或猜测浏览器焦点。切换页面不会改投；点击另一个会话的图标才切换目标。设置页显示当前主会话，也可选择“使用独立事件会话”，使用 `plutocrown-miloco-inbox`；首次创建时使用 Host 当前默认预设。选择主会话不自动开启推送或设备写入权限，不改变会话预设。

旧版本的 `plutocrown-miloco`（米家助手）预设已移除。已经开始对话的会话不能通过 DSH 原生接口切换预设，旧 `plutocrown-miloco-events` 的历史保留，新事件使用上述普通会话或用户选择的主会话。本项目启动器升级 profile 时只清理指向旧预设的默认选择，保留其他用户默认值；独立部署升级前需将旧默认预设切换为仍存在的普通预设。

配置和投递记录位于当前 profile 的 `data/plutocrown-miloco/`，私有文件使用 `0600` 权限。每个 profile 独立。配置文件损坏时报告失败，不静默重置或覆盖。

设置中的“检查连接”和“配置本机事件推送”使用已保存配置，先点“保存设置”。连接检查不控制设备。旧配置中的 Python/CLI 路径会自动移除，账号目录、只读模式、推送开关和令牌保留。

授权接口走 DSH 原生登录和 Origin 检查，不开放给模型工具。授权码只在本次 HTTP 提交期间使用，不写入设置、聊天或插件日志；浏览器不接收后端令牌。授权入口在当前插件实例内保留十分钟，并校验 profile、数据目录、流程 ID 和 OAuth state；重载插件或重新获取链接后旧入口失效。同一入口只兑换一次，超时或结果不确定时先检查账号状态，不自动重试旧授权码。令牌仍由 Miloco 保管和刷新；同账号重新授权的配置保留行为由官方后端负责。

## 米家 App 自动化

`miloco_cli` 保留原工具名与 args 数组入口，由 TypeScript 直接调用 Miloco HTTP API，返回 JSON。支持受限的账号状态、设备查询/控制和手动场景；写入前校验真实设备、属性/动作 IID、可写权限、枚举与数值范围。它不启动 CLI 或 shell。

`mihome_automation` 使用 Node 内置只读 SQLite 访问本机 Miloco 的 OAuth 记录，并通过原生 AES/RSA 加密请求查询米家 App 真实规则与条件目录。令牌不写入插件设置、不返回模型或浏览器。支持给既有规则补充灯开启前提：先预览、编辑前私有备份、按目录串行防重复、写后真实回读；写入结果不确定时只回读，不自动重试写入。两者各有随包 Skill。

米家 App 自动化与 Miloco 内部 IoT 规则不同。本包不声称支持任意自动化创建，也不会把云端规则描述为网关离线规则。自动化原始备份保存在插件私有目录 `automation-backups/`，可能含位置资料，不应公开。

## Miloco → DSH 事件

在设置中开启并保存推送，填写 Miloco 能访问的完整地址，例如：

```text
http://127.0.0.1:3080/plutocrown-miloco/webhook
```

本机部署可点击 **配置本机事件推送**。它在 Miloco 的 `config.json` 中将 `agent.platform` 设为空字符串，填写 `agent.webhook_url` 和 `agent.auth_bearer`，启用 Miloco 内置 webhook，直接调用 DSH 的 TypeScript 后端。配置前私有备份到 `dsh-webhook/previous-config.json`，重复配置不覆盖备份、不改写相同配置。重启 Miloco 后生效；配置操作不自动重启服务。插件不再附带、复制或加载 Python 适配器，关闭浏览器页面后推送仍可工作。

远程部署可在本机 Miloco 配置副本上完成配置，再将三个 `agent` 字段安全合并到远程 Miloco 的配置，保留远程服务自身的账号与其他设置。URL 必须从 Miloco 主机可达，远程部署不可使用指向 DSH 的 `127.0.0.1`。HTTP 令牌只能通过可信网络传输；跨不可信网络时配置 HTTPS。不得提交或公开 `config.json`。

协议为 Bearer 鉴权的 `POST /plutocrown-miloco/webhook`，仅接收 Miloco 原生 `{ action: "agent", payload: { message, sessionKey, lane, traceId, idempotencyKey, timeoutMs } }`，返回 `{ code, message, data: { runId, status } }`，状态分别为 `ok`、`error`、`timeout`。优先以 `idempotencyKey` 去重，缺省使用 `traceId`，并保留旧适配器使用的 `miloco-` ID 前缀，避免迁移后重放同一事件。等待上限为 90 秒或请求的更短期限。

`sessionKey` 只记为外部来源，不改变插件保存的目标会话。推送关闭、无效令牌、超大请求与不支持的 IM 通道投递会被拒绝。事件以 `miloco-event` 来源和 `authority: data_only` 入队，不调用普通用户 prompt API。可选的 `get_trace` 返回 `unavailable`，不伪造指标；`reset_sessions` 不受支持，不允许事件入口删除用户会话。

旧自定义 `{ id, text, lane }` 请求及 `/adapter` 设置入口已移除。Assistant 的 `3082/run` 和业务聊天入口拒绝旧 `source: miloco` 请求；原生 `miloco-event` 入站来源和房间助手的上下文处理仍保留。3082 继续承担语音及后台任务通信，Miloco 不再经过它。历史投递记录仍用于判重，不因移除旧协议而清空。

主会话选择接口为经过 DSH 登录和 Origin 校验的 `GET/POST /api/plutocrown-miloco/target`。POST 只接受 `sessionId`，校验目标会话后保存；普通设置更新不能覆盖它。新到达事件使用当时保存的目标，已入队事件保留原目标。切换主会话后，旧事件重试仍返回原投递记录，不会在新目标重放。

相同事件 ID 的并发重试共享一次投递，同一目标会话的事件串行处理。通过 inbox claimed 的 RPC ID 关联原生 turn，仅收集对应会话与 turn 的结果。投递前先保存接受记录；进程中断、超时或插件卸载后的结果标为 `unconfirmed`，重试不自动重放可能已执行的事件。结果 ID 持久保留，不按短期内存缓存判重。

回滚时恢复 `dsh-webhook/previous-config.json`，然后重启 Miloco。更早迁移的 `agent_platform/plutocrown_dsh/previous-config.json` 保持原样。关闭 bundle 不会删除 Miloco 账号或令牌。

## 与旧 Assistant 项目的关系

旧项目启动脚本和裁切后端不再是独立插件的运行依赖。原有后端可继续作为“连接已有服务”使用，迁移至托管完整服务端由用户显式操作；不会根据旧管理项目配置重新安装、回退或启用已被用户停用的 DSH 插件。原有数据目录、只读模式、主会话选择及事件配置保留。

## 验证

`bun run validate` 检查类型、构建，以及持久化、并发去重、会话隔离、失败恢复、只读策略、授权隔离和资源释放。`bun run scripts/verify-host.ts /path/to/dsh/runtime/node_modules` 使用临时 DSH profile 和模拟 Miloco 验证真实 Host 的登录鉴权、Origin 校验、授权完整流程及重复提交处理。`verify:package` 从实际 tarball 安装并用 Node 导入，检查原生 webhook 模块、Skill 和 locale 等发布资源，并确认没有旧 Python 助手或环境依赖。测试只使用临时目录和模拟会话，不调用真实 AI 或家居设备。界面使用 DSH 共享 React 和主题变量，未执行视觉浏览器验收。

协议参数依据当前项目固定版本的 Xiaomi Miloco MIoT 接口核对，未将上游 Python SDK 打包到插件。Node 22.13 起可直接使用内置 SQLite，本包没有额外 SQLite 原生扩展依赖。

2026-11-15：已将本机部署从 `plutocrown_dsh` 自定义 Python 适配器迁移到 Miloco 内置 webhook；旧配置备份保留。类型检查、模拟事件与迁移测试、启动器检查、实际 tarball 独立安装及临时 DSH host 验证通过。使用已安装 Miloco 的内置 `WebhookAdapter` 调用运行中的 TS `get_trace` 接口成功，随后启动 Miloco，确认原生 webhook 配置保留且账号仍已绑定。未主动投递真实 AI 事件或执行设备控制，真实传感器事件验收单独进行。

`bun run verify:source` 是需要网络的显式验收命令：在临时目录实际下载官方源码、安装锁定依赖、构建完整 Web 并导入官方入口，随后清理临时目录。它固定使用外部连接模式，不启动后端、模型或设备；常规单元测试不执行此命令。
