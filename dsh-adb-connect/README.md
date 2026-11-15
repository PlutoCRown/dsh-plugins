# ADB 二维码

> 构建、TypeScript 配置和开发依赖由[仓库根工程配置](../README.md)统一管理。源码开发需要完整仓库；本插件的 `.tgz` 可独立安装和运行，不依赖父目录或其他插件。

DSH 斜杠命令 `/adb-qr`。弹窗生成两分钟有效的无线调试配对二维码，只把已通过 `adb get-state` 验证的连接送入打开弹窗时的会话。

包名是 `@plutocrown/dsh-adb-connect`。Host 在 Node 里配对，Client 只注册官方 `commandUi` action，不改 DSH 的菜单 DOM。

聊天输入框的命令菜单使用 DSH 原生 `IconLinkOutline16` 链接图标，尺寸和颜色跟随宿主菜单，不额外打包图标库。

## 安装发布包

要求 DSH `>=0.2.2-rc.1`，不是锁定某个 RC；Node 使用满足 DSH 要求的版本（本包声明 `>=22`）。下载已构建的 `.tgz` 后执行：

```sh
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-adb-connect-0.1.0.tgz
```

重新加载 DSH Web 并刷新页面后，使用 `/adb-qr`。发布包可独立安装，无需 Bun、TypeScript 或本仓库；配对功能需要本机可用的 Android Platform Tools（`adb`）。

## 本地构建

使用 Bun 安装依赖并构建。DSH 加载 `dist/`，不直接执行 TypeScript。
Host 构建为 Node ESM；Client 的 `src/client-entry.ts` 用标准 import 引入宿主图标并导出
`inject` / `apply`，React 弹窗位于 `src/client.tsx`，配对请求与轮询由 `src/client-session.ts` 管理。
公共构建器生成普通脚本和 DSH
ModuleLoader 注册外壳，源码无需手写 factory。构建会验证实际产物的惰性注册与插件激活。

二维码、状态、倒计时、错误提示和路径输入由 JSX 与 React state 渲染，不使用 HTML 字符串或选择器更新页面。
界面使用 DSH 原生 Modal、Button 和 Input；样式只定义二维码、内容排布和说明文字，不重画弹窗、关闭按钮或输入框。中英文文案位于 `locale/`。

弹窗中的“连接通知”开关决定成功后如何投递消息：默认关闭，使用 `followup`，排队在独立一轮处理；开启后使用 `steer`，让运行中的 Agent 在下一个步骤读取。Agent 空闲时两种类型都会启动一轮。设置保存在当前 profile，类型在连接成功时确定，并随回执一起保存。接收会话始终是打开二维码时的会话。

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
