# DSH 插件分类

> 构建、TypeScript 配置和开发依赖由[仓库根工程配置](../README.md)统一管理。源码开发需要完整仓库；本插件的 `.tgz` 可独立安装和运行，不依赖父目录或其他插件。

界面源码使用 `src/client.tsx`；JSX 编译为宿主 React 的 `createElement`，不打包另一份 React 或 JSX runtime。

在 DSH Web 会话中，选择与「对话」「上下文」并列的 **插件分类** 页签。窗口较窄时可以在同一行的「…」菜单找到它。入口使用原生 `conversation.view`，仅对拥有插件清单读取权限的用户显示。

- **预设** 显示当前会话实际加载的预设模块。即使另一个会话使用同名预设的其他版本，也只读取当前会话加入的版本。
- **全局** 显示 DSH 正在运行、各会话共享的插件。
- **全部** 合并两种来源，优先显示预设模块。同一模块出现多次时只展示一张卡片，保留来源标记。未运行的条目和仅安装的包不列入清单。

模块列表来自运行状态。能力标签来自静态分析，可能包含已加载模块内部尚未触发的条件分支。

## 安装发布包

要求 DSH `>=0.3.0-alpha.1` 和 Node.js `>=22`。下载已构建的 `.tgz` 后执行

```sh
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-plugin-classifier-0.2.2.tgz
```

重新加载 DSH Web 并刷新页面后打开已有会话。发布包可独立安装，无需 Bun、TypeScript 或本仓库。

## 标签

| 标签   | 判定证据                                                                     | Hover 文案                                    |
| ------ | ---------------------------------------------------------------------------- | --------------------------------------------- |
| 第三方 | 所属 npm 包不在 `@deepseek-ai/` scope                                        | 这个插件由第三方提供                          |
| 上下文 | 静态发现提示词/上下文操作、可能改写请求的生命周期钩子，或提供模型工具 schema | 该插件会修改 Agent 运行的上下文               |
| Tool   | 发现连接到工具注册的定义，或存在无法解析名称的工具注册证据                   | 该插件为 Agent 提供工具                       |
| Skill  | 发现 Skill 注册、提供方、目录声明或随包 `SKILL.md`                           | 该插件为 Agent 提供 Skill 或 Skill 目录 |
| UI     | 发现 UI slot 注册，动态 slot 或直接浏览器 API 操作证据                       | 该插件调整了用户界面；附使用的 slot 名称列表  |
| 自定义 | 包声明 `dsh.client`                                                          | 该插件会在你的浏览器运行自定义内容            |

点击整张卡片展开/收起工具名称、操作接口、UI slots 和 Skill 内容。界面不展示源文件位置、Host/Client 后缀或扫描范围；JSON 报告仍保留完整证据。事件钩子以事件名作标题、接口名作描述。

支持文本搜索、标签筛选、扫描进度、单个状态按钮（刷新/暂停/继续），以及“图标＋导出”。面板操作按钮复用 DSH 原生图标。

标签说明使用 HTML `popover="hint"` / `popovertarget`，悬停或键盘聚焦即显示，支持点击、Escape、滚动长内容；不使用浏览器的原生 `title` 提示。卡片、按钮和提示颜色分别沿用官方 `settings-card-fill/stroke`、`bg-module-platform`、`tooltip-bg` 等语义 token。

## 缓存

- 每次打开面板都从当前会话重新获取清单。关闭面板或切换会话会取消浏览器中的未完成请求。只有静态分析报告可跨会话复用。
- Host 提供批量 `snapshot` 接口，一次取回清单及已缓存报告，不再为每个插件重新请求并展示扫描进度。
- 报告持久化到 `$DSH_HOME/cache/plutocrown-plugin-classifier/<profile>/`；文件 0600，目录 0700。
- 同一进程内的命中只读内存；新进程首次恢复时校验相关文件/目录的 mtime、ctime、大小，不重新解析源代码。新增、删除、修改文件或包版本/扫描器版本变化会使相应缓存失效。
- 手动“重新扫描”清空缓存并执行新的分析；未完成时按钮切换为继续扫描。相同进程中直接编辑源文件后也应手动重扫。
- 单次树过大或校验不完整时只使用内存缓存；缓存写入失败不阻塞审计。

## 分析方式与边界

- 使用 Acorn 解析发布后的 JS AST，识别常见的导入别名、变量、上下文解构及返回工具定义的本地工厂。
- 沿包内相对 import / chunk 引用扫描，读取 bundle YAML；`!!js` 保留为文字，不执行。
- 不导入受审计模块，不调用工具，不激活停用插件，不更改 profile 配置。
- 工具按静态识别的名称去重。Bash 的多处注册只计一个 `bash`；文件工具包含五个潜在工具，即使 `apply_patch` 当前未启用。
- 生命周期钩子只证明有相关操作入口，可能是观察行为；界面展示事件名与 API，不执行钩子或推测其运行结果。
- Skill 文件、目录声明、动态提供方和直接注册分别显示；随包文件不等于已经挂载。
- 其他操作仅补充可直接静态解析的参数：路由路径/匹配类型/声明的方法、服务名、凭据 API 动作和键名、工具策略 allow/deny 目标。解析不出的参数不展示；不保存凭据值或其他载荷。
- 外部依赖里的工厂、运行时计算名称、MCP 远端目录、未知动态构造与 TS-only 入口可能无法完整枚举，显示到“无法静态确定”。“未检出”不表示没有。
- 第三方标签按包名判断，不是来源可信度或安全认证。Client 标签仅表示含浏览器侧代码，不自动等同于 UI 注入或模型工具。

## 结构

- `src/catalog.ts`：用会话的 Agent 上下文查询实际预设组合，合并运行中的全局条目并解析所属包。
- `src/scanner.ts`：只读 AST / YAML / Skill 资源分析。
- `src/cache.ts`：带文件元数据校验的内存与跨进程磁盘缓存。
- `src/index.ts`：认证后的只读 HTTP API、扫描缓存及有限并发。
- `src/client.tsx`：注册会话页签，按会话 ID 读取清单和报告。
- `cordis.patch.yml`：插入分类插件条目。

Host 在 Node.js 进程里读取文件并分析；Client 运行在浏览器中，负责页签渲染与交互，通过同源认证接口获取报告。分类扩展没有注册 Agent 工具。

## 本地开发

使用 **Bun 1.4.4** 管理依赖、构建及打包；使用 **TypeScript 7.1.0-beta** 执行严格类型检查和声明生成，版本统一固定在仓库根的 `package.json` / `bun.lock`。

```sh
(cd .. && bun install --frozen-lockfile)
bun run check          # 严格类型检查
bun run build          # Bun.build → dist/，tsc → .d.ts
bun run pack           # 自动执行类型检查、构建，生成 artifacts/*.tgz
bun run verify:package # 从实际 tarball 验证入口、资源、生产安装和 Node 加载
```

源码统一在 `src/`；DSH 的 Host 与 Client exports 指向 `dist/`，不直接加载 TypeScript。Host 构建目标为 Node ESM，运行时无需 Bun；Client 保留 DSH ModuleLoader 工厂，由宿主注入 React 与原生图标，不包含第二份 React。Acorn/YAML 保留为生产依赖。

`bun pm pack` 的 `prepack` 钩子同样会运行类型检查及构建。`artifacts/`、`dist/`、本地日志和测试输出均不提交。GitHub Actions 使用相同 Bun 版本、冻结锁文件，打包后验证实际归档。

先构建，再在 DSH 插件管理器安装本目录（`link:`）或 Bun 生成的 `.tgz`。管理器的 `installBundle` 会返回是否实时应用；官方 CLI 也可安装到 profile，但当前进程需重启以加载新版 Host：

```sh
dsh plugin --profile web add link:/absolute/path/to/dsh-plugins/dsh-plugin-classifier
```

修改 Host 源码后需要重启 DSH，使 Node 加载新模块；仅替换磁盘文件不等于现有进程使用新代码。本项目的依赖安装和发行包打包全部使用 Bun。DSH profile 的最终安装由其官方插件管理器管理，管理器内部的包管理器仍由 DSH 决定。

`dev/` 包含本机认证 Remote 与只读回归脚本。凭据由启动环境提供，或读取本项目测试 DSH 进程自己的 `outputs/dsh-development.log`；不读取个人浏览器资料。`outputs/` 被 Git 忽略，可能包含本地路径和启动 URL，勿上传。

## 会话接口验证

在自己的测试进程中设置 `DSH_LAUNCH_URL` 和已有测试会话的 `DSH_SESSION_ID` 后，运行 `bun dev/verify.ts` 抽查样本或 `bun dev/verify-all.ts` 扫描该会话的完整清单。

原生认证接口位于 `/api/plutocrown-plugin-classifier/`。`catalog`、`snapshot`、`scan` 均要求 `sessionId`。`scan` 仅接受当前会话清单中的模块 ID。可用两个不同预设的会话检查清单差异和缓存隔离。

## 相邻项目

- [dsh-capability-menu](https://github.com/PKUfudawei/dsh-capability-menu)：已注册 Tools / Skills 的查看与暴露策略。
- [dsh-capability-panel](https://github.com/pure-craft/dsh-capability-panel)：会话与设置里的运行时能力面板。
- [dsh-plugin-security-review](https://github.com/ateen18/dsh-plugin-security-review)：设置中的插件静态安全审查和文件行证据。
- [dsh-community-plugins](https://github.com/HubaKing/dsh-community-plugins)：离线插件兼容性、slot 契约和风险检查。

本项目聚焦当前会话已启用模块的静态潜在能力，不修改运行时工具开关。
