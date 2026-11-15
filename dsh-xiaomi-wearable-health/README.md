# 小米穿戴健康

`@plutocrown/dsh-xiaomi-wearable-health` 将小米运动健康的账号连接、最近同步心率与睡眠历史接入 DSH。Host、扫码授权、STS 交换、令牌续期、签名加密与数据解析全部使用 TypeScript/Node；设置页使用宿主共享 React。

## 安装

要求 DSH `>=0.2.2-rc.1`、Node `>=22`，同时满足 DSH 自身的 Node 要求。安装已构建的发布包即可，不需要 Python、mifit、Bun、TypeScript、Assistant 仓库或独立授权服务器：

```sh
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-xiaomi-wearable-health-0.1.1.tgz
```

重新加载 Web host 并刷新页面，打开 **设置 → 小米穿戴健康**。选择账号服务区域和数据日历时区，保存后点击 **获取登录二维码**，使用小米或小米运动健康 App 确认；也可以手动打开官方登录页。登录只在用户点击后发起。小米要求额外验证时，设置页提供官方验证入口，完成后重新扫码。

设置页使用 DSH 原生 `Button`、`Input` 和 `Menu`，按原生设置页的行式布局分为账号、数据设置和同步记录。字体、间距、分隔线、交互与数据展示均使用 DSH 主题变量，适配浅色、深色和自定义主题；区域选择、扫码及健康数据查询沿用同一套 Host 接口。

心率和睡眠查询由用户按钮或 Agent 工具触发，没有后台轮询健康数据。取消扫码、重新获取二维码、断开连接或卸载会取消相应任务。断开连接清除当前 profile 的凭据；其他 profile 不受影响。

## Agent 工具与 Skill

插件在 Host 层注册 `wearable_health` 工具和 `wearable-health` Skill，不要求在每个预设重复挂载。工具参数如下：

| 参数                           | 行为                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------- |
| `command: "status"`            | 返回连接状态与能力，不返回凭据、不访问小米云                                  |
| `command: "latest-heart-rate"` | 最近 72 小时内最新有效同步心率，包含测量时间、距今秒数和五分钟新鲜度标记      |
| `command: "sleep", days: 3`    | 最近 1–7 个本地日历日的睡眠记录，默认三天；保留缺失分期与未测量数值的未知状态 |

工具只开放这三个只读命令。失败、未登录、没有记录有不同的返回状态；网络异常、签名信息和原始账号响应不会作为错误交给模型。HTTP 401 时最多续期并重试一次；同令牌或续期后再次拒绝时要求重新登录，不循环续期。

数据来自小米运动健康账号的云端同步记录，未确认单设备归属。它不主动触发手环测量，不读取米家设备列表，不监听实时入睡/醒来事件。睡眠日报不能用于判断用户当前是否睡着。米家穿戴联动与该云端读取是不同接口。

## 数据存储

会话位于当前 DSH profile 的 `data/plutocrown-xiaomi-wearable-health/session.json`，沿用 mifit 的会话字段，文件权限为 `0600`，目录为 `0700`，写入使用原子替换。设置位于同目录 `settings.json`。令牌只在 Host 使用，不发送给 Client 或模型。扫码所需的登录链接和安全验证链接仅出现在用户设置接口。

## 开发与验证

源码开发使用[工作区公共工具](../README.md)，在 `dsh-plugins` 执行：

```sh
bun install --frozen-lockfile
bun run verify dsh-xiaomi-wearable-health
cd dsh-xiaomi-wearable-health
bun run verify:host /path/to/dsh/runtime/node_modules
```

生成独立归档 `artifacts/plutocrown-dsh-xiaomi-wearable-health-0.1.1.tgz`。离线测试使用合成账号和响应，覆盖独立 Java 签名向量、续期保存、取消、隔离、分页异常、新鲜度、时区和睡眠映射；临时 DSH 验证不调用真实 AI、账号或设备。协议移植来源与 MIT 授权见 `THIRD_PARTY_NOTICES`。本仓库操作不会自动发布 npm。
