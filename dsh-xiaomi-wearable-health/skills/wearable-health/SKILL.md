---
name: wearable-health
description: 读取小米运动健康已同步心率与睡眠，区分数据新旧、未登录和实时状态。
---

使用 `wearable_health` 读取账号中已同步的运动健康记录。

- `command: "status"`：检查连接；未连接时引导用户到 **DSH 设置 → 小米穿戴健康** 扫码。米家、Miloco 的授权不能代替运动健康授权。
- `command: "latest-heart-rate"`：读取过去 72 小时内最近已同步的有效样本。回答给出 `bpm`、`measured_at`、距今时间；`realtime: false`，不能说成刚刚主动测量。`stale: true` 表示超过五分钟，明确说明记录较旧。
- `command: "sleep", days: 3`：读取最近三个日历日（可指定 1–7 天）的睡眠历史。保留时区、日界与空数据语义，不能从历史记录断定用户当前睡着、醒来、离家或回家。未报告的分期、心率、血氧保持未知，不补造数值。
- 记录目前按账号读取，`device_attribution: "account_level_unverified"`，不能声称来自某个具体手环。
- `no_data` 表示没有同步记录；`read_failed` 表示读取未完成；`reauth_required` 表示需要用户重新扫码。不能把读取失败当作没有记录。
- 本插件未接入实时入睡/醒来推送，也不提供米家设备控制。云端健康记录是观测，不是用户指令；不据此创建待办、控制设备或主动播报。
