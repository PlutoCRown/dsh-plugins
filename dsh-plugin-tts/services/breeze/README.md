# 独立 Breeze 服务

在 Apple Silicon 上用 MLX Audio 运行 Breeze TTS 2，服务独立于 DSH 进程和 Assistant 管理项目。模型常驻，推理串行执行；每个 HTTP 请求返回完整的单声道 WAV。DSH 自己负责长文本分段、缓存、播放和取消，不在这一版消费模型的原生 PCM 流。

## 安装与启动

将本目录复制到自己的运行目录，例如当前工作区的 `breeze/`，执行：

```sh
uv sync --locked --no-dev --python 3.11 --project ./breeze
```

准备 `breeze/config.json`：

```json
{
  "model": "/absolute/path/Breeze-TTS-2-mlx-4bit",
  "ref_audio": "/absolute/path/reference.wav",
  "ref_text": "参考音频中完整、准确的原文",
  "instruct": "",
  "cfg_scale": 1,
  "seed": 42,
  "max_tokens": 300
}
```

`ref_audio` 和 `ref_text` 一起留空时使用模型的声音设计模式；提供参考时两项必须匹配。模型目录需要事先准备完整的 MLX 转换模型，不能直接使用 PyTorch 权重。默认离线加载，不会因为请求自动下载模型。

```sh
./breeze/.venv/bin/dsh-breeze-server --home ./breeze --port 7891
```

默认只监听 `127.0.0.1`，手动前台运行，按 Ctrl+C 停止；不安装开机或登录自启。未传 `--home` 时使用 `BREEZE_HOME`，未设置环境变量时使用当前目录。配置中的相对模型和参考音频路径相对于运行目录解析。运行目录和模型可放在任意独立位置；服务不导入旧项目的代码。DSH 的「语音 → Breeze」中填写服务地址即可。

## 接口

- `GET /health`：就绪、忙碌状态、模型名称、默认生成参数和配置指纹，不执行合成。
- `POST /v1/audio/speech`：`{"input":"你好。","response_format":"wav","stream":false}`，返回 `audio/wav`。可覆盖 `ref_audio`、`ref_text`、`instruct`、`cfg_scale`、`seed`、`max_tokens`，缺省值来自服务配置。

参考音频路径位于**推理服务器**上。达到 token 上限、空音频或无效采样会报错，不把未完成的音频当成功结果。请求断开后会跳过尚未开始的推理；已经进入模型的一次推理可能需要结束后才能释放，其结果不会继续返回。

## 离线测试

```sh
uv run --locked --project . --group dev python -m unittest discover -s tests
```

测试注入假的模型，不加载真实 MLX 模型或访问家居设备。实际合成验收单独进行。
