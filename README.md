# DSH Plugins

本仓库集中维护 DeepSeek Harness 插件。开发、构建、类型检查和发布验证共用一套工具；每个插件保留独立包名、版本、运行依赖、导出与 DSH 声明，并单独生成可安装的 `.tgz`。

| 目录 | 版本 | 入口 | 功能 | 包名 | 相近项目 |
| --- | --- | --- | --- | --- | --- |
| [dsh-adb-connect](dsh-adb-connect/README.md) | 0.3.3 | `/adb-qr` | ADB 配对、在线设备上下文、Android 快捷磁贴与局域网辅助连接 | `@plutocrown/dsh-adb-connect` | [dsh-android-tool](https://github.com/TouMingQAQ/dsh-android-tool)（二维码配对）、[dsh-adb-ultimate](https://github.com/newborne/dsh-adb-ultimate)（配对码与设备管理） |
| [dsh-miloco](dsh-miloco/README.md) | 0.3.1 | 设置 → Miloco 米家 | 米家设备、自动化及事件接入 | `@plutocrown/dsh-miloco` | [dsh-miloco-bridge](https://github.com/exa160/dsh-miloco-bridge)、[mira_miloco](https://github.com/Stella-Mira/mira_miloco) |
| [dsh-open-xiaoai](dsh-open-xiaoai/README.md) | 0.8.1 | 主会话页签与设置 → 小爱音箱 | 语音接管、原生播报、Breeze 与预制语音库 | `@plutocrown/dsh-open-xiaoai` | [Open-XiaoAI](https://github.com/idootop/open-xiaoai)（音箱端客户端） |
| [dsh-plugin-classifier](dsh-plugin-classifier/README.md) | 0.2.2 | 会话页签 → 插件分类 | 查看当前会话预设与全局已启用插件的静态能力 | `@plutocrown/dsh-plugin-classifier` | [dsh-capability-menu](https://github.com/PKUfudawei/dsh-capability-menu)、[dsh-plugin-security-review](https://github.com/ateen18/dsh-plugin-security-review)、[dsh-community-plugins](https://github.com/HubaKing/dsh-community-plugins) |
| [dsh-xiaomi-gateway](dsh-xiaomi-gateway/README.md) | 0.2.1 | 侧边栏 | 小米网关页面与可选自动登录 | `@plutocrown/dsh-xiaomi-gateway` | [@eyaeya/xgg-cli](https://github.com/eyaeya/xiaomi-central-hub-gateway-cli)（中枢极客版命令行）、[dsh-mijia-sidebar](https://github.com/EchoChan314/dsh-mijia-sidebar)（侧边栏设备控制） |
| [dsh-skill-manager](dsh-skill-manager/README.md) | 0.1.0 | 设置页 | 按模式开关技能 | `@plutocrown/dsh-skill-manager` | [dsh-mode-skills](https://github.com/xiaohai-78/dsh-mode-skills)（0.5.1，侧栏；功能参照，本仓库重写）、[dsh-skills-manager](https://github.com/penglai-doll/dsh-skills-manager)、[dsh-modes](https://github.com/xiaohai-78/dsh-modes)、[dsh-skill-mgr](https://github.com/icrefin/dsh-skill-mgr)、`@linxin666/dsh-client-ui-skill-explorer`（不好用，还自定义 UI） |
| [dsh-plugin-tts](dsh-plugin-tts/README.md) | 0.1.0 | 已弃用 | 旧版浏览器朗读 | `@plutocrown/dsh-plugin-tts` | [@memef1f1y/dsh-plugin-tts](https://github.com/1624318455/dsh-plugin-tts)（0.7.2，本仓库 fork）、[voice_for_dsh](https://github.com/junarch/voice_for_dsh)、[dsh-speak](https://github.com/Alan2Z/dsh-speak)、[dsh-local-tts](https://github.com/lihaiyang616/dsh-local-tts)、[dsh-talk](https://github.com/perrylink/dsh-talk)、[dsh-tts-speakout](https://dshmp.com/zh/plugins/dsh-tts-speakout) |
| [dsh-mobile-remote](https://github.com/0231071/dsh-mobile-remote)（尚未放入） | 0.1.0 | 设置 → 手机连接 | 扫码用局域网地址打开同一份 DSH | | [dsh-mobile](https://github.com/saya-ch/dsh-mobile)、[dsh-plugin-qr-connect](https://github.com/mervyn-teo/dsh-plugin-qr-connect)、[dsh-pair](https://github.com/Dy1an5/dsh-pair)、[dsh-remote-web-ui](https://github.com/zhu1090093659/dsh-web-ui/blob/ef3ef0dbcb057135c41bcd2b9b5cf85cfb3716e8/packages/dsh-remote-web-ui/README.md)、`@linxin666/dsh-remote-bridge` |

## 开发

本仓库插件尚未首次发布，不维护历史配置、旧数据格式或旧 Assistant 管理项目的兼容入口。首次发布前，配置与数据按当前版本设计；新增功能不引入旧字段转换、旧目录导入或历史版本迁移分支。

构建 `dsh-adb-connect`（含全仓构建）还需要 JDK 21 和 Android SDK 37，详见[辅助应用构建说明](dsh-adb-connect/README.md#本地构建)。

在本仓库根目录执行，使用 Bun `1.4.4` 和 Node `>=22.13`：

```sh
bun install --frozen-lockfile
bun run check             # 共享工具及全部插件的类型检查
bun run test              # 运行已有离线测试；没有测试的插件跳过
bun run build             # 为每个插件生成自己的 dist/
bun run validate          # 类型检查、已有离线测试、构建
```

命令可指定一个或多个插件目录名，也支持完整包名：

```sh
bun run validate dsh-miloco
bun run build dsh-adb-connect dsh-xiaomi-gateway
```

进入任意插件目录后，`bun run check` / `build` / `test` / `validate` 等命令仍可使用；它们调用父目录的共用工具。依赖统一在仓库根安装，提交一份根 `bun.lock`。源码构建需要完整仓库；仅复制一个插件源码目录不会携带开发工具。

### 界面资源

静态样式使用独立 `.css` 文件，图标使用各插件 `src/icons/`（或 `src/client/icons/`）中的 `.svg` 文件：

```ts
import css from './client.css' with { type: 'text' };
import SettingsIcon from './icons/settings.svg?react';
```

共用构建工具把 CSS 文本和 SVG React 组件合入客户端脚本。样式仍由插件或组件生命周期负责挂载和卸载；SVG 使用 DSH 提供的 React，保留 `currentColor` 和传入的尺寸、样式及无障碍属性。消费者安装单个插件包即可，不需要 SVG 构建依赖，也不会为这些资源额外发起请求。

## 单独安装与发布包

```sh
bun run pack                         # 检查、测试、构建后分别打包
bun run pack dsh-miloco               # 只打包一个插件
bun run verify:package dsh-miloco     # 验证已有的实际 tarball
bun run verify                       # 全部检查、打包及独立安装验证
```

归档输出到各插件自己的 `artifacts/`。消费者只需要其中一个包：

```sh
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-miloco-0.3.1.tgz
```

每次发行验证都会在仓库外的临时目录安装该插件，使用生产依赖并用 Node 导入 Host、检查浏览器脚本。归档不含共享工具、源码测试、环境或凭据，不允许以 `workspace:` / `file:` / `link:` 引用父仓库或兄弟插件。安装和运行不需要本仓库、Bun、TypeScript 或其他插件；设备服务及具体功能的外部要求见各包 README。

需要 `link:` 开发时，先构建对应插件，再将插件目录链接到 DSH；不要链接本仓库根。各包原有 `private` / `publishConfig` 策略保留，打包命令不会自动发布 npm，也不会重启本机 DSH。
