# @plutocrown/dsh-miloco

在 DSH 中查询和控制米家设备、管理米家自动化、接收设备事件。默认只读，事件推送需要手动开启。可以连接已有 Miloco 服务，也可以让插件安装和管理官方服务端。

## 安装发布包

将下面的路径换成下载的插件包路径，然后执行安装命令。

```sh
dsh plugin --profile web add file:/absolute/path/miloco.tgz
```

重新加载 DSH Web，刷新页面后打开 **设置 → Miloco 米家**。发布包可独立安装，无需 Bun 或本仓库。

## 源码开发与构建

开发依赖由[仓库根工程](../README.md)统一管理。

```sh
cd dsh-plugins/dsh-miloco
(cd .. && bun install --frozen-lockfile)
bun run validate
dsh plugin --profile web add "link:$PWD"
```

按当前 DSH 部署方式重新加载 Web host 后，bundle 出现在“插件”管理页，设置导航出现 **Miloco 米家**。bundle 在 Host 层注册 `miloco_cli`、`mihome_automation` 工具及 `miloco-devices`、`mihome-automation`、`miloco-event-history` Skill，普通会话与子 Agent 按 DSH 的作用域规则继承，仍受各自工具限制约束。使用原生 `skill` 工具加载相应技能即可，不添加专用预设，也无需在各预设里重复加载 `/tools`。

bundle 显式启用 Host 层原生 `tool-skill`，因此没有自行挂载技能加载器的 Minimal 等预设也能加载共享 Skill。已有的预设作用域注册仍按原生规则覆盖 Host 层，Agent 自身的工具限制照常生效。

构建可分发的发布包：

```sh
bun run validate
bun run pack
bun run verify:package
```

构建产物位于 `artifacts/`。

## 首次连接

打开 **设置 → Miloco 米家**，按面板提示完成两步。

1. **连接服务端**。首次安装选择“插件托管”，保留默认值，点击“安装 Miloco 服务端”。DSH 所在的 macOS、Linux 或 WSL 需要 Git、uv 和 pnpm。已有服务选择“连接已有服务”，填写 DSH 能访问的、含 `config.json` 和 `miloco.db` 的目录，点击“保存并检查连接”。
2. **绑定米家账号**。点击“获取授权链接”，在小米授权页登录并同意授权。将回调页的完整授权码粘贴回面板，点击“完成绑定”。已绑定的用户可以直接在对话中询问“家里有哪些设备？”。

面板顶部显示服务连接、账号绑定、设备权限和事件推送状态。点击“刷新状态”可重新检查。只查询设备时，保留默认的只读权限即可。

## 服务管理

安装和更新都会拉取[小米官方仓库](https://github.com/XiaoMi/xiaomi-miloco)默认分支的最新源码，准备 Python 环境并构建 Web 面板。关闭设置页不会中断安装。更新前先停止托管服务，再点击“更新到最新版”。下载或构建失败时保留原安装。

源码、环境和日志保存在当前 profile 的 `data/plutocrown-miloco/runtime/` 下。账号和业务数据保存在所选的数据目录中，启动前会备份配置和数据库。更换数据目录前请先停服。

米家授权和事件推送在插件的「连接设置」中完成。DSH 负责 Agent 和自动化编排。插件不会启用 Miloco 的 Agent 或导入其任务创建 Skill。

上游源码遵循 [Miloco 官方许可证](https://github.com/XiaoMi/xiaomi-miloco/blob/main/LICENSE.md)。

## 在 DSH 内查看设备和规则历史

打开 **设置 → Miloco 米家**，切换到「设备」或「规则历史」。两个页面只在打开时读取数据，允许手动刷新，不需要开启设备控制或事件推送。已有的米家 App 自动化和 Miloco 任务保持原样。

- **设备**读取官方 `/api/miot/home` 中的房间、设备名称、类别和在线状态。托管模式下首次打开时，用已安装版本的 Vite 将官方 `DevicesByRoom` 组件单独构建在内存中。组件运行在禁止联网的沙箱里，不加载官方控制台、场景操作、模型配置或 Agent 管理。没有托管源码、依赖不兼容或浏览器限制组件运行时，直接显示只读列表。
- **规则历史**用官方任务摘要列出条件和暂停状态，用官方规则日志按规则与时间筛选，默认列出全部时间、每页 50 条。暂停或已删除的任务可能没有对应的新记录。旧规则可通过「全部规则」查阅。规则防抖会影响触发时间，日志无法证明 DSH 成功收到了推送，也不等于传感器原始变化或米家云端历史。
- **会话查询**由 `miloco-devices` 指导 Agent 使用 `miloco_cli` 的 `["task","list"]` 和 `["rule","logs","--since","7d"]`。两者只读，可按真实规则 ID 查询。插件没有提供创建、启停或删除 Miloco 任务的命令。

## 可选功能

- **允许设备控制**。开启后可操作设备和修改已有自动化。开关单独保存，即时生效。
- **接收设备事件**。开启后填写推送地址，点击“写入推送配置”并重启 Miloco。面板中的“已配置”表示本地推送配置与当前 profile 匹配，实际投递需通过真实事件确认。
- **接收会话**。默认使用独立米家事件会话。打开目标对话并点击右上角的米家图标，即可指定接收会话。要恢复默认目标，点击“推送设置”中的“改用独立事件会话”。选择会话不会开启事件推送或设备控制。

配置和投递记录位于当前 profile 的 `data/plutocrown-miloco/`，私有文件使用 `0600` 权限。每个 profile 独立。配置文件损坏时报告失败，不静默重置或覆盖。

授权接口走 DSH 原生登录和 Origin 检查，不开放给模型工具。授权码只在本次 HTTP 提交期间使用，不写入设置、聊天或插件日志；浏览器不接收后端令牌。授权入口在当前插件实例内保留十分钟，并校验 profile、数据目录、流程 ID 和 OAuth state；重载插件或重新获取链接后旧入口失效。同一入口只兑换一次，超时或结果不确定时先检查账号状态，不自动重试旧授权码。令牌仍由 Miloco 保管和刷新；同账号重新授权的配置保留行为由官方后端负责。

## 米家 App 自动化

`miloco_cli` 接收 args 命令参数数组，由 TypeScript 直接调用 Miloco HTTP API，返回 JSON。支持受限的账号状态、设备查询/控制和手动场景；写入前校验真实设备、属性/动作 IID、可写权限、枚举与数值范围。它不启动 CLI 或 shell。

`mihome_automation` 使用 Node 内置只读 SQLite 访问本机 Miloco 的 OAuth 记录，并通过原生 AES/RSA 加密请求查询米家 App 真实规则与条件目录。令牌不写入插件设置、不返回模型或浏览器。支持给既有规则补充灯开启前提：先预览、编辑前私有备份、按目录串行防重复、写后真实回读；写入结果不确定时只回读，不自动重试写入。两者各有随包 Skill。

米家 App 自动化与 Miloco 内部 IoT 规则不同。本包不声称支持任意自动化创建，也不会把云端规则描述为网关离线规则。自动化原始备份保存在插件私有目录 `automation-backups/`，可能含位置资料，不应公开。

## Miloco → DSH 事件

在 **设置 → Miloco 米家 → 事件映射** 按 Event Key 编辑消息模板和投送方式。默认的 `occupancy.entered` 表示有人，`occupancy.exited` 表示无人。把两个键分别填在 Miloco 状态任务的进入、退出意图中。意图留空会跳过回调。旧 Radar 任务的有人、无人描述也能识别。

- 模板可写成 `[{{timestamp}}] {{room}}进入{{state}}状态。消息来源：{{device}}。上段{{previousState}}状态持续时间：{{duration}} min。`。`{{timestamp}}` 使用 DSH 主机的本地时间和时区偏移。按顺序取 Miloco 的 `actual_exited_at`、`actual_started_at` 或事件的 `at`，都无效时使用插件接收时间。插件用同一时间按设备计算状态持续分钟数。首次收到时显示“未知”。缺少房间名时按设备 ID 只读查询本机 Miloco 的设备目录。
- 自定义事件可以只写键，或用一行 JSON 传参数，例如 `{"eventKey":"door.open","room":"玄关","device":"门磁"}`。模板用 `{{参数名}}` 引用字符串、数字或布尔值。另有 `{{eventKey}}`、`{{timestamp}}` 和 `{{time}}`（优先使用通知头的时分秒）。缺失变量留空，变量值不作二次展开。未映射或渲染为空的事件不会进入会话。
- 只将模板结果作为消息正文，来源和权限保存在消息元数据中。事件不能授予设备控制权限。

| 投送方式 | 空闲时 | 运行中 |
| --- | --- | --- |
| 仅上下文（Context Only） | 不唤醒，等下次会话执行时读取 | 立即注入，下一步可读取 |
| 排队执行（Follow up） | 启动新一轮 | 当前轮结束后启动新一轮 |
| 即时插入（Steer） | 启动新一轮 | 下一步读取，宿主不支持时按 Follow up 处理 |

新建映射默认选择 Context Only。旧配置的 Steer 开关分别对应 Steer 和 Follow up。Context Only 直接调用 DSH 的 `inject`，入队成功即确认，不等待回复。宿主不支持注入时返回失败，不会改用会唤醒 AI 的方式。取消会话可能清除尚未读取的上下文。

### 在 DSH 查询设备事件历史

加载 `miloco-event-history`，技能会提供当前 profile 下 `data/plutocrown-miloco/event-history/` 的实际路径。每天一个 `YYYY-MM-DD.jsonl` 纯文本文件，每行一个已识别的事件。按主机本地日期分组，按 `timestamp` 排序。用 `rg -F '"eventKey":"wearable.wake"'` 等筛选，再解析 JSON 统计。手工补录的 Miloco 规则历史可使用独立的 `rules-YYYY-MM-DD.jsonl`，单独核对，避免与接收记录重复统计。

日志在选择目标会话前写入。按请求 ID 和批内序号识别事件。记录来源、时间依据、事件键、可用的房间和设备名、状态、上一段分钟数、模板结果与投送方式。`disposition` 表示匹配、过滤或跳过原因，投送结果仍由 `deliveries.json` 维护。日志包含家庭活动和模板正文，按当前用户私有权限保存，不自动清理。避免在模板中写入凭据。

日志只覆盖插件收到的有效事件。未开启推送、未到达插件、无法解析为事件键或网关离线期间的变化无法从接收日志恢复。需核对 Miloco 端的触发历史时，使用 `miloco-devices` 查询规则日志。

### 用中枢网关中转米家事件

当设备仅出现在米家自动化中时，可让米家发送中枢网关的虚拟事件，使用同一套模板和会话投送逻辑。这条路径依赖同一 DSH profile 中的「小米网关」插件及其 Agent 只读查询权限。开启「接收设备事件」后，网关来源独立工作，无需对外开放 Webhook。

1. 在米家自动化的动作中，选择中枢网关的「产生虚拟事件」，例如事件名 `wearable.wake`。保留原规则的时间和前提条件。
2. 在极客版创建独立的全局数值变量，初值为 0。用「事件发生或状态更新」监听网关的「虚拟事件发生」，事件名称须完全匹配。连接到「数值运算」，把变量加 1 写回自身。
3. 在「事件映射」添加对应的 Event Key 和消息模板，勾选「中枢网关计数器」，填写极客版规则 ID、数值运算节点 ID、全局变量 ID。可通过小米网关的规则查询查看 ID。模板可用 `{{time}}` 和 `{{count}}`，分别取自网关日志时间与计数值。普通 Webhook 不能代替此来源。
4. 刷新设置查看最近检查时间。正常每 15 秒读一次本地变量，只有增加时才核对对应规则与节点的日志。适合低频事件。两次读取之间的多次变化只取最新一次。日志可能稍后写入，超过 2 分钟的记录不回放。首次连接、重新加载或长时间离线后从当前值开始，停用期间的事件不补发。
5. 删除该映射即可停止这项投送。彻底移除时再删除米家中追加的虚拟事件动作，以及专用的极客版规则和变量。

### 接收 Miloco 原生 Webhook

开启“接收设备事件”，填写 Miloco 能访问的 DSH 地址。以下示例适用于同机部署。

```text
http://127.0.0.1:3080/plutocrown-miloco/webhook
```

本机部署可点击 **写入推送配置**。它在 Miloco 的 `config.json` 中将 `agent.platform` 设为空字符串，填写 `agent.webhook_url` 和 `agent.auth_bearer`，启用 Miloco 内置 webhook，直接调用 DSH 的 TypeScript 后端。配置前私有备份到 `dsh-webhook/previous-config.json`，重复配置不覆盖备份、不改写相同配置。重启 Miloco 后生效；配置操作不自动重启服务。插件不附带、复制或加载 Python 适配器，关闭浏览器页面后推送仍可工作。

远程部署可在本机 Miloco 配置副本上完成配置，再将三个 `agent` 字段安全合并到远程 Miloco 的配置，保留远程服务自身的账号与其他设置。URL 必须从 Miloco 主机可达，远程部署不可使用指向 DSH 的 `127.0.0.1`。HTTP 令牌只能通过可信网络传输；跨不可信网络时配置 HTTPS。不得提交或公开 `config.json`。

只有专用 Webhook 由插件独立校验当前 profile 的 Bearer 令牌，无需 DSH 登录 cookie。设置、设备和历史接口仍受 DSH 原生鉴权保护。协议为 Bearer 鉴权的 `POST /plutocrown-miloco/webhook`，仅接收 Miloco 原生 `{ action: "agent", payload: { message, sessionKey, lane, traceId, idempotencyKey, timeoutMs } }`，返回 `{ code, message, data: { runId, status } }`，状态分别为 `ok`、`error`、`timeout`。优先以 `idempotencyKey` 去重，缺省使用 `traceId`，事件 ID 使用 `miloco-` 前缀。Follow up 和 Steer 的等待上限为 90 秒或请求的更短期限。

`sessionKey` 只记为外部来源，不改变插件保存的目标会话。推送关闭、无效令牌、超大请求与不支持的 IM 通道投递会被拒绝。事件以 `miloco-event` 来源和 `authority: data_only` 入队，不调用普通用户 prompt API。可选的 `get_trace` 返回 `unavailable`，不伪造指标；`reset_sessions` 不受支持，不允许事件入口删除用户会话。

主会话选择接口为经过 DSH 登录和 Origin 校验的 `GET/POST /api/plutocrown-miloco/target`。POST 只接受 `sessionId`，校验目标会话后保存；普通设置更新不能覆盖它。新到达事件使用当时保存的目标，已入队事件保留原目标。切换主会话后，旧事件重试仍返回原投递记录，不会在新目标重放。

相同事件 ID 的并发重试共享一次投递，事件按接收顺序登记并入队，无需等待上一轮结束即可接收 Steer。通过 inbox claimed 的 RPC ID 关联原生 turn，仅收集对应会话与 turn 的结果。投递前先保存接受记录；进程中断、超时或插件卸载后的结果标为 `unconfirmed`，重试不自动重放可能已执行的事件。结果 ID 持久保留，不按短期内存缓存判重。

回滚时恢复 `dsh-webhook/previous-config.json`，然后重启 Miloco。关闭 bundle 不会删除 Miloco 账号或令牌。

## 验证

`bun run validate` 检查类型、构建，以及持久化、并发去重、会话隔离、失败恢复、只读策略、授权隔离和资源释放。`bun run scripts/verify-host.ts /path/to/dsh/runtime/node_modules` 使用临时 DSH profile 和模拟 Miloco 验证真实 Host 的登录鉴权、Origin 校验、授权完整流程及重复提交处理。`verify:package` 从实际 tarball 安装并用 Node 导入，检查原生 webhook 模块、Skill 和 locale 等发布资源，并确认没有旧 Python 助手或环境依赖。测试只使用临时目录和模拟会话，不调用真实 AI 或家居设备。界面使用 DSH 共享 React 和主题变量。

`bun run verify:source` 是需要网络的显式验收命令：在临时目录实际下载官方源码、安装锁定依赖、构建完整 Web 并导入官方入口，随后清理临时目录。它固定使用外部连接模式，不启动后端、模型或设备；常规单元测试不执行此命令。
