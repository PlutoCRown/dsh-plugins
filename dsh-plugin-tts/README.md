# @plutocrown/dsh-plugin-tts

> 已弃用。此目录保留旧版朗读源码和使用说明。小爱播报改用 [小爱语音工具](../dsh-open-xiaoai/README.md)，无需安装本插件。

> 构建、TypeScript 配置和开发依赖由[仓库根工程配置](../README.md)统一管理。源码开发需要完整仓库；本插件的 `.tgz` 可独立安装和运行，不依赖父目录或其他插件。

这是 [@memef1f1y/dsh-plugin-tts](https://github.com/1624318455/dsh-plugin-tts) **0.7.2** 的 fork。合成链路（Edge TTS、Index-TTS2、CosyVoice、GPT-SoVITS、Google Cloud TTS）沿用上游实现，Host 按提供方拆成 TypeScript 模块，浏览器界面改为 React 函数组件。

和上游的差别：

- 包名是 `@plutocrown/dsh-plugin-tts`，bundle id 是 `plutocrown-tts`。
- 不提供「朗读选中文本」。选中文字只保留 DSH 自己的「引用文本」。
- 已移除 RVC 音色转换及其 Python 服务、模型包管理；其余朗读方式保留。
- 语音设置页不显示额外的吸顶导航或搜索栏；各语音提供者共用配置面板与表单行样式。音色选择器限制在面板宽度内，长名称省略显示，窄面板的标签和控件自动分行。

## 安装

要求 DSH `>=0.2.2-rc.1`，Node `>=22`。先卸掉上游包，避免两套朗读按钮叠在一起：

```sh
dsh plugin --profile web remove @memef1f1y/dsh-plugin-tts
dsh plugin --profile web add file:/absolute/path/plutocrown-dsh-plugin-tts-0.1.0.tgz
```

重新加载 DSH Web 后，可在回复操作行点击朗读按钮，在插件设置的「语音」页选择语音服务。

服务地址、Cloud 凭据和用量记录保存在 `~/.dsh/tts/`（可用 `DSH_TTS_HOME` 指定目录）；音色、语速等界面偏好保存在浏览器中。

## 浏览器朗读

在 DSH「设置 → 语音 → TTS 提供者」中选择「浏览器朗读」，即可使用当前设备提供的音色。支持试听、消息朗读、自动朗读、暂停、继续和停止，以及语速、音调、音量设置；长文本在前端逐段播放，切换提供者、归档正在朗读的会话或停用插件时取消队列。

- 直接调用浏览器 Web Speech API，不向 DSH Host 发送文本进行合成，也不需要启动额外服务或配置 API 密钥。
- 音色列表会随浏览器加载而更新，并标注本地／在线；在线音色仍需要联网。具体音色和调节效果取决于浏览器、系统与已安装语音包。
- 音色及参数保存在当前浏览器中。保存的音色在当前设备不可用时提示重新选择，不会偷偷换用其他音色。
- 语速、音调和音量调整在下次朗读时生效。自动朗读受浏览器播放策略限制，提示被拦截时先手动点击朗读或试听。
- 浏览器 API 不提供音频文件导出和独立输出设备选择；要下载音频，请选择其他提供者。事件语音提醒仍使用该模块单独设置的 Edge TTS 音色。

## Breeze TTS 2

新增本地 Breeze（MLX）适配器。它通过 HTTP 调用独立服务，短文本返回完整 WAV，长文本复用插件的分段队列，不依赖 Assistant 管理界面。

- 服务端安装与配置见 [services/breeze/README.md](services/breeze/README.md)，源码、锁文件随 npm 包提供。
- 启动服务后，在「语音」里选择 Breeze TTS 2，默认服务地址为 `http://127.0.0.1:7891`，点击「保存并检查连接」。
- 默认使用服务上配置的模型、参考音频、参考文本、CFG、种子和 token 上限。设置页中的覆盖值留空时继续使用服务配置。
- 自定义参考音频与参考文本一起填写；音频路径属于运行 Breeze 的电脑。模型在服务配置中选择。
- 配置指纹会参与音频缓存，避免服务参考音色改变后播放旧的缓存。连接检查只查询状态，不执行合成。
- Breeze 的服务环境、模型和参考音频由服务独立管理；安装 DSH 插件不会自动下载模型或启动 Python。
