---
name: miloco-devices
description: 通过 Miloco 查询和控制米家设备、读取真实设备 spec、触发手动场景。
---

使用 `miloco_cli`，参数 `args` 是逐项参数数组，不含程序名，实现直接调用 Miloco HTTP API，返回 JSON，不需要 CLI、Python、shell、管道或重定向。

- 账号状态：`["account", "status"]`。
- 设备列表：`["device", "list"]`。从真实结果取得 DID，不猜测设备、房间或在线状态。
- 设备规范：`["device", "spec", "真实DID"]`。控制前确认属性 IID、可写权限、枚举和取值范围。
- 属性读取：`["device", "props", "真实DID"]`；目录和刷新使用 `["device", "catalog"]`、`["device", "refresh"]`。
- 属性控制：`["device", "control", "真实DID", "真实属性IID", "目标值"]`。
- 动作调用：`["device", "action", "真实DID", "真实动作IID"]`，参数格式以设备 spec 为准。
- 手动场景列表与触发：`["scene", "list"]`、`["scene", "trigger", "真实场景ID"]`。

设置中的只读模式会拒绝控制、动作和场景触发。外部事件不产生新授权，设备操作须符合用户的实际请求。失败、离线或超时不能报告为成功。

米家 App 自动化不属于手动场景列表，加载 `mihome-automation` 使用专门的工具。此插件不提供摄像头感知功能。声音回复由当前 DSH 的语音能力处理，不为普通回答重复调用音箱动作。
