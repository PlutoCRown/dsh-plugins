# @plutocrown/dsh-xiaomi-gateway

> 构建、TypeScript 配置和开发依赖由[仓库根工程配置](../README.md)统一管理。源码开发需要完整仓库；本插件的 `.tgz` 可独立安装和运行，不依赖父目录或其他插件。


界面源码使用 `src/client.tsx`；JSX 编译为宿主 React 的 `createElement`，不打包另一份 React 或 JSX runtime。

将实体小米中枢网关的「米家自动化极客版」接入 DeepSeek Harness 左侧边栏，并在 DSH 设置中独立管理米家账号与自动登录。

本包独立于 Assistant 仓库、Miloco 和 macOS 菜单栏，不需要 `ASSISTANT_ROOT`。扫码登录、令牌刷新和加密取码均由 TypeScript/Node 完成，无需配置或安装 Python。官方页面在运行时从用户配置的网关读取，本包不打包或复制小米前端资源，不重写自动化编辑器。

## 安装发布包

要求 DSH `>=0.2.2-rc.1`，不是锁定某个 RC；Node 使用满足 DSH 要求的版本（本包声明 `>=22`）。下载已构建的 `.tgz` 后执行：

```sh
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-xiaomi-gateway-0.2.0.tgz
```

重新加载 DSH Web 并刷新页面后，在 **小米网关** 设置中填写实体网关地址。发布包可独立安装，无需 Bun、TypeScript、Python、Miloco 或本仓库。

## 源码开发与构建

开发工具版本统一由仓库根管理：TypeScript `7.1.0-beta`、Bun `1.4.4`。使用 DSH 共享 React、原生 `sidebar.panellist` / `main` 插槽、独立 `settings.section`、中英文 locale、包图标和 bundle patch。以下步骤用于源码开发，使用发布包时跳过：

```sh
(cd .. && bun install --frozen-lockfile)
bun run validate
dsh plugin --profile web add "link:$PWD"
```

按部署方式重新加载 Web host，左侧边栏出现 **小米网关**。官方页面直接铺满主区域，没有额外标题栏、工具栏或外框。左下角悬浮齿轮打开设置弹窗；DSH 设置导航也保留 **小米网关** 独立设置页。重新连接操作位于设置中。

```sh
bun run pack
bun run verify:package
bun run verify:host /path/to/dsh/runtime/node_modules
```

生成 `artifacts/plutocrown-dsh-xiaomi-gateway-0.2.0.tgz`；可用 `dsh plugin --profile web add file:/绝对路径/包.tgz` 安装。发布包包含 Node ESM、类型声明、DSH 浏览器模块、locale 和原生 TypeScript 登录/取码实现，不包含环境、账号、测试或小米前端资源。不会自动发布到 npm。

## 设置与账号

- **网关地址**：设备的 http(s) 根地址。只访问该地址的官方首页和固定 `/centrallinkws/` 端点；不是任意 HTTP/RPC 代理。
- **网关 DID**：可留空。取码时通过已授权的米家账号查询 `xiaomi.gateway.hub1`，优先匹配设备 IP，多台不明确时要求填写 DID。无需 Miloco 查询设备身份。
- **自动替我登录网关**：默认关闭。关闭后不取码，仍可在官方数字键盘中手动登录。开启后只在登录表单出现时按需获取一次性码。保存设置会重新连接已经打开的网关页面。
扫码、更换账号、移除本机授权均在设置页完成。首次授权完成后不自动打开网关。旧配置中的 Python 路径自动移除，网关选择、自动登录开关和已有账号文件继续保留。

账号与设置保存在当前 DSH profile 的 `data/plutocrown-xiaomi-gateway/`，私有目录 0700、原子替换文件 0600，多个 profile 独立。米家账号密码不由设置页收集，云端令牌不返回浏览器。六位码只通过插件内存和该网关页面的私有请求按需传递，不写日志、磁盘、URL 或命令参数。移除授权会中止并等待正在进行的扫码/取码请求，避免旧请求写回账号。卸载插件关闭所有请求与网络资源，保留已保存的设置与授权。

## 自动登录状态提示

开启自动登录时，左下角设置按钮上方的小 Toast 显示取码中、已提交等待连接和登录完成。等待期间明确提示无需手动输入，完成后约 3 秒自动收起。失败或连接超过 30 秒仍未确认时提供检查设置/重新连接的提示，不重复请求登录码。Toast 不显示六位码、不拦截页面操作，支持屏幕阅读器和减少动画设置。

关闭自动登录时，页面不请求登录码，也不显示代登录提示。切换 DSH 栏目保留当前页面；退出文档会清理请求、Toast 定时器和 WebSocket。

连接断开后，当前页面停止自动登录并取消未完成的取码提交；官方表单短暂消失或重新挂载不会触发新一轮取码。通过设置中的「重新连接」创建新页面后才能再次自动登录，避免连接失败时无限消耗登录码。替换旧连接时，其迟到事件不会影响新连接。

服务日志中的 `[xiaomi-gateway] frame` / `transport` 记录登录阶段、连接替换、关闭代码、帧数量和耗时。页面关联 ID 独立随机生成；不记录页面访问能力、登录码、消息内容、自由格式错误原因或账号凭据。

## 内嵌与连接生命周期

DSH 的鉴权 API 创建短期页面访问能力；插件按需启动独立来源的本机 HTTP 网关入口，通过 `postMessage` 将能力交给确切的 iframe 窗口，再交换独立 HttpOnly cookie。访问能力不出现在 URL。入口使用固定 Host 检查、同源变更请求检查和授权 WebSocket upgrade，DSH cookie 不转发给设备。

官方页面运行在隔离来源的 sandbox iframe，不能直接读取 DSH 主页面或设置。该入口只提供官方网关页面、HTML 声明的固定小米 CDN 脚本，以及网关连接，不提供米家账号设置 API。切换 DSH 栏目时隐藏并保留同一个 iframe；明确重新连接、保存设置或卸载插件才释放对应连接。连接过期后可点重新连接。

HTTP Web host 支持本机与当前绑定的局域网地址。插件只绑定 DSH 的具体监听地址，必要时额外绑定 loopback，不监听所有网卡。HTTPS Web host 的内嵌需要为隔离来源部署 HTTPS；当前版本会明确提示，不降级或放宽浏览器安全策略。插件停用后不会留下独立常驻进程或端口。

已验证的 WebKit 路由修复随迁移保留：对运行时取得的官方脚本，仅将明确的 `window.location.hash=变量` 改为同文档 `history.pushState`，通知 `popstate` 与 `hashchange` 监听器，避免切换栏目重载文档、丢失加密会话。旧连接替换时隔离其迟到事件，真实断线仍使用官方重连流程。

## Assistant 工作区迁移

工作区的 `scripts/start_harness_web.py` 首次升级到 profile v18 时链接并启用此 bundle，一次性导入旧 `.data/gateway/mihome-auth.json` 与网关地址。已有授权时保留原自动登录行为；此后不覆盖插件设置、不重新启用用户停用的 bundle，也不会在用户移除授权后再次导入旧账号。旧目录仅作为迁移来源保留，不再运行旧菜单栏网关窗口或管理页网关 API。

## 验证

离线测试覆盖持久化、幂等迁移、profile 隔离、关闭自动登录时零取码、授权失败、固定 RPC 边界、受控代理与 WebSocket 二进制转发、连接/请求资源释放。`verify:package` 从真实 tarball 安装并用 Node 导入；`verify:host` 使用临时 DSH profile 验证鉴权和原生 bundle 注册，不提交模型请求、不接触真实账号或家居设备。视觉验收需用户明确授权，默认不使用浏览器视觉工具。

原生请求编码使用 RC4-drop1024 与请求签名，通过旧 mijiaAPI 5.0.0 的离线固定向量核对；仅开放固定的网关取码 RPC。账号续接地址与重定向限制在 HTTPS 小米域名内，凭据不跟随 API POST 重定向。发布包不含 Python 助手或环境依赖。
