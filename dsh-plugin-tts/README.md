# @plutocrown/dsh-plugin-tts

> 构建、TypeScript 配置和开发依赖由[仓库根工程配置](../README.md)统一管理。源码开发需要完整仓库；本插件的 `.tgz` 可独立安装和运行，不依赖父目录或其他插件。

这是 [@memef1f1y/dsh-plugin-tts](https://github.com/1624318455/dsh-plugin-tts) **0.7.2** 的 fork。合成链路（Edge TTS、RVC、Index-TTS2、CosyVoice、GPT-SoVITS、Google Cloud TTS）沿用上游实现，Host 按提供方拆成 TypeScript 模块，浏览器界面改为 React 函数组件。

和上游的差别：

- 包名是 `@plutocrown/dsh-plugin-tts`，bundle id 是 `plutocrown-tts`。
- 不提供「朗读选中文本」。选中文字只保留 DSH 自己的「引用文本」。
- 本地 RVC 服务脚本仍是 `rvc-server.py`，用法与上游指南相同。

## 安装

要求 DSH `>=0.2.2-rc.1`，Node `>=22`。先卸掉上游包，避免两套朗读按钮叠在一起：

```sh
dsh plugin --profile web remove @memef1f1y/dsh-plugin-tts
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-plugin-tts-0.1.0.tgz
```

重新加载 DSH Web 后，回复操作行和插件设置里的「语音」页仍然是原来的入口。
