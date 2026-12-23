# ADB 二维码

> 构建、TypeScript 配置和开发依赖由[仓库根工程配置](../README.md)统一管理。源码开发需要完整仓库；本插件的 `.tgz` 可独立安装和运行，不依赖父目录或其他插件。

DSH 斜杠命令 `/adb-qr`。弹窗生成两分钟有效的无线调试配对二维码，只把已通过 `adb get-state` 验证的连接送入打开弹窗时的会话。

包名是 `@plutocrown/dsh-adb-connect`。Host 在 Node 里配对，Client 只注册官方 `commandUi` action，不改 DSH 的菜单 DOM。

插件列表使用 `./icon` 导出的手机二维码图标。聊天输入框的命令菜单使用手机图标，尺寸和颜色跟随宿主菜单。

## 安装发布包

要求 DSH `>=0.2.2-rc.1`，不是锁定某个 RC；Node 使用满足 DSH 要求的版本（本包声明 `>=22`）。下载已构建的 `.tgz` 后执行：

```sh
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-adb-connect-0.3.3.tgz
```

在 DSH 的插件管理页启用「ADB 二维码」。若旧版已通过用户的 `cordis.patch.yml` 手动插入 `plutocrown-adb-connect`，请先移除该条目以免重复注册。升级时请重载 DSH Web 后端并刷新页面，单独刷新页面可能仍在使用旧版接口。完成后，使用 `/adb-qr`。发布包可独立安装，无需 Bun、TypeScript 或本仓库；配对功能需要本机可用的 Android Platform Tools（`adb`）。

## 扫码后一直等待

「普通配对」和「助手配对」共用一张两分钟有效的系统配对码。切换标签保留原码和倒计时。普通配对只通过 mDNS 发现设备，不启动局域网监听。切换到助手配对时才绑定码中预选的电脑地址和端口，切回即关闭。若端口已被占用，或电脑换了网络，请手动重新生成二维码。

电脑收不到 mDNS 广播时，可通过手机本机发现服务，再单播回传端口。要求 Android 11 及以上、可信 Wi-Fi、双方可互访的私有 IPv4 地址。路由器隔离客户端、电脑防火墙阻止入站或手机本机 NSD 不可用时，这条路径仍可能失败。

1. 打开 `/adb-qr`，已安装 ADB Connect Helper 的手机直接选择顶部「助手配对」。有多个局域网地址时，可在「连接设置」选择手机能访问的地址。手动更换地址会生成新配对码。
2. 首次安装或升级请在「助手配对」中点「下载或更新助手」。用手机相机扫下载码，或打开链接。APK 通过局域网 HTTP 提供，请使用可信网络，安装前可核对 SHA-256。安装后点「已安装，返回配对」，原配对码过期时点击重新生成。
3. 打开 ADB Connect Helper，添加快捷设置磁贴。Android 11、12 可在快捷设置编辑页手动添加。Android 17 首次使用需要允许本地网络访问。
4. 从助手 1.4 起，短按磁贴只启动或停止发现，已打开的设置页会保留。需要进入「无线调试」时可长按磁贴。也可以点应用内的启动按钮，同时启动发现并打开「无线调试」。选择「使用二维码配对设备」，扫描电脑上的配对码。保持弹窗打开直到收到结果。遇到超时请重新生成二维码并重新启动发现。
5. 端口发送后应用自动停止，也可再点磁贴停止。切回「普通配对」、关闭弹窗、卸载插件或十分钟超时会关闭辅助服务。

助手 1.3 的磁贴显示发现服务的状态。手机轮廓表示已停止，带无线信号的手机表示发现中。发送端口后磁贴恢复已停止，已建立的 ADB 连接仍然可用。

长按磁贴只打开「无线调试」，不改变端口发现状态。助手使用系统无线调试磁贴的设置入口。部分系统只会打开开发者选项，此时手动点「无线调试」即可。助手不修改调试开关。

如果系统已进入配对中，助手仍显示仅发现调试端口，请确认当前已切换到助手配对，且手机允许助手在后台访问本地网络。助手 1.1 起会区分普通扫码、配对服务解析失败、地址不匹配和过期回传。可以在助手中查看最后一次状态。

有可用的私有 IPv4 地址时，系统配对码的服务名的 `studio-` 前缀后为十六进制编码的电脑 IPv4、监听端口和随机标识，按网络字节序排列。服务名是公开的发现信息。手机仅在两项 NSD 结果都对应本机同一 Wi-Fi 地址时发送端口。电脑按实际 TCP 来源、有效会话和服务名接收一次上报，不接受自报 IP。局域网监听器只提供随机路径的 APK 下载和端口上报，不提供 DSH 接口。配对密码不经回传端口，只有原生 ADB 配对成功、连接并验证为 `device` 后才通知会话。

## 本地构建

从源码构建需要 JDK 21、Android SDK Platform 37（`platforms;android-37.0`）和 Build Tools 37，设置 `JAVA_HOME` 和 `ANDROID_HOME`。macOS 可自动使用 Android Studio 自带 JBR 和默认 SDK 目录。Gradle Wrapper 首次构建需要下载依赖。`bun run build` 会运行 Android 单测，构建精简的 Release APK 并放入 `dist/adb-connect.apk`，随后随插件打包。默认用开发机的 Android 调试证书签名，跨机器构建时可能需要卸载旧版后再安装。正式分发请设置 `ADB_CONNECT_KEYSTORE`、`ADB_CONNECT_STORE_PASSWORD`、`ADB_CONNECT_KEY_ALIAS`、`ADB_CONNECT_KEY_PASSWORD` 并持续使用同一签名。

使用 Bun 安装依赖并构建。DSH 加载 `dist/`，不直接执行 TypeScript。
Host 构建为 Node ESM；Client 的 `src/client-entry.ts` 通过 `?react` 引入 SVG 图标并导出
`inject` / `apply`，React 弹窗位于 `src/client.tsx`，配对请求与轮询由 `src/client-session.ts` 管理。
公共构建器生成普通脚本和 DSH
ModuleLoader 注册外壳，源码无需手写 factory。构建会验证实际产物的惰性注册与插件激活。

二维码、状态、倒计时、错误提示和路径输入由 JSX 与 React state 渲染，不使用 HTML 字符串或选择器更新页面。
界面使用 DSH 原生 Modal、Button 和 Input；样式只定义二维码、内容排布和说明文字，不重画弹窗、关闭按钮或输入框。中英文文案位于 `locale/`。

打开弹窗时，插件运行 `adb devices -l`，只列出状态为 `device` 的设备。列表支持手动刷新，扫码连接成功后也会更新。点击「发送到当前会话」会重新检查设备列表和在线状态，然后用 `agent.inject()` 将该设备信息添加到打开弹窗的会话上下文。此操作不会唤醒空闲的 Agent，也不受自动通知设置影响。

「连接成功后」提供四档自动通知。「不通知」仅连接设备，「注入上下文」使用 `inject` 仅将设备信息添加到当前会话上下文而不启动新一轮对话，「排队」使用 `followup` 单独处理一轮，「插入」使用 `steer` 在当前任务的下一步读取。后两种在 Agent 空闲时都会启动一轮。默认排队，设置保存在当前 profile，以连接成功时的选择为准。

配对码过期或连接成功后，点击原二维码区域即可重新生成配对码，已连接的设备不会断开。展开「连接设置」可以直接编辑检测到的 ADB 绝对路径。未检测到 ADB 时可选择已有可执行文件，或按安装提示安装后重新检测。

React 与 React DOM 均复用 DSH 宿主的共享模块。重复打开会聚焦已有弹窗；关闭或卸载时取消本弹窗所属二维码、
中止请求、清理轮询并卸载 React root，再恢复原焦点。迟到的旧响应不会更新新弹窗。

```sh
(cd .. && bun install --frozen-lockfile)
bun run test
bun run check
bun run build
```

本地链接开发请先手动构建本插件，再通过 DSH 原生插件管理链接此目录；不使用旧 Assistant 管理脚本启动或验证。

助手启动时如果设置了 `ASSISTANT_ROOT`，ADB 路径和连接回执仍写在 `.data/phone-plugin/`。没有该变量时，写到 DSH profile home 的 `data/plutocrown-adb-connect/<profile>/`。二维码密码只留在内存，通过 stdin 交给 `adb pair`。
