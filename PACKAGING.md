# GitHub 上传包说明

打包日期：2026-12-25。本目录（`github-upload/`）是供 GitHub 上传的精简源码包；原始工作区未改动，本包也不包含 Git 历史或任何本机密钥。

## 包内内容

| 路径 | 说明 |
| --- | --- |
| `README.md` | 工作区根 README，原样复制 |
| `.env.example` | 工作区根环境模板，仅有占位符，原样复制 |
| `PACKAGING.md` | 本说明 |
| `auto-video/` | auto-video 源码、入口脚本、模板、样例输入、自己的 `README.md` 与 `.env.example`；不含运行环境、模型、字体和生成物 |
| `.agents/skills/short-video-production/` | `short-video-production` skill 全量文件（`SKILL.md`、参考文档、模板、脚本） |

## 已排除的内容

- **密钥与私有配置**：未包含根目录或 `auto-video/` 下的 `.env`、`.env.txt`；未复制 `.git/`、`*.pem`、`*.key` 等。
- **临时与缓存**：未包含 `.tmp/`、`.tmp-*`、`node_modules/`、`auto-video/.venv/`、`auto-video/runs/`、`__pycache__/`、`*.pyc`、日志与检查报告。
- **模型**：未包含 `auto-video/models/`（Kokoro ONNX 模型与 voices 文件）；请按 `auto-video/README.md` 自行准备。
- **生成物与样例成片**：未包含 `auto-video/projects/`、`output/`、`video67/`、`smoke-test/`、`tmp-ffmpeg/`、`.tmp-ffmpeg/`、`bin/` 及任何 MP4、抽帧图、封面、总览图。源码包不附带 `minimal-sample.mp4`。
- **字体**：未包含 `auto-video/assets/fonts/` 下的六个系统/商业字体文件（`simhei.ttf`、`msyhbd.ttc`、`impact.ttf`、`arialbd.ttf`、`georgia.ttf`、`georgiai.ttf`）。它们不是源码，体积约 27 MB，再分发需确认授权，因此未随包上传。构建阶段据 `src/pipeline.mjs` 的 `FONT_FILES` 需要其中四个文件：`simhei.ttf`、`msyhbd.ttc`、`impact.ttf`、`arialbd.ttf`；请在运行前将自己拥有合法授权的副本放到 `auto-video/assets/fonts/`，文件名保持一致（`georgia.ttf`、`georgiai.ttf` 当前代码未使用）。
- **本地运行库**：未包含 `auto-video/python/vc_runtime/` 下的 VC++ 运行库 DLL（约 1.1 MB）。`python/sitecustomize.py` 在该目录不存在时会自动跳过；如本机缺少相应运行库，请从 Microsoft 官方渠道安装 Visual C++ Redistributable。
- **非本包范围的文档**：未包含根 `docs/`、`HANDOFF-67-流行语视频.md`、`output/67_*`、HappyWan 报告等历史交付/交接材料；其他 skill、`skills-lock.json`、根 `package.json` / `package-lock.json` 也未包含。

## 密钥安全检查

- 已对包内全部候选文件与工作区当前配置的密钥值做**内存内全文精确比对**（未输出、未写入密钥值），结果为 **0 命中**。
- 已扫描 `sk-*`、GitHub token、AWS Access Key、Google API Key、Slack token、JWT、私钥头及常见凭据赋值等模式，结果为 **0 命中**。
- 包内出现的 `.env.example` 仅含占位符，例如 `your-dashscope-api-key-here` / `your-api-key-here`，不是真实凭据。
- 未复制可能记录运行细节的日志、`run.json`、`checks/` 或 `final/` 目录。

> 任何自动扫描都不能保证绝对无遗漏；上传前请再自行快速复核一次，并确保仓库权限设置正确。如曾误提交真实密钥，应立即在服务商控制台轮换。

## 使用前请补齐（均不在包内）

1. **环境变量**：如需远程百炼文本/TTS，复制 `auto-video/.env.example` 为 `auto-video/.env` 后填入真实值；仅本地模式不需要真实 Key。根 `.env.example` 是通用的占位模板，auto-video 自身读取的是 `auto-video/.env`。
2. **运行依赖**：Node.js、ffmpeg/ffprobe、HyperFrames CLI（及其 `hyperframes` skill）、Chrome/Edge、Python 虚拟环境（`kokoro-onnx`、`onnxruntime` 等）均未打包。`auto-video/README.md` 中的路径是原作者本机环境，可通过 `AUTO_VIDEO_*` 环境变量覆盖。
3. **模型与字体**：按上文说明准备 Kokoro 模型/voices 和拥有合法授权的字体文件。
4. **当前功能状态**：以 `auto-video/README.md` 为准，CLI 是可用入口；Web 工作台缺 `public/app.js`、尚未完成。源码包中不包含历史样例成片和验收输出。

## 上传前建议

本包严格按清单组织，未附带 `.gitignore`。首次 `git init` / `git add` 前建议先添加 `.gitignore`，至少排除：`.env`、`.env.*`（放行 `.env.example`）、`*.key`、`*.pem`、`auto-video/.venv/`、`auto-video/models/`、`auto-video/projects/`、`auto-video/runs/`、`node_modules/`、`__pycache__/`、`*.pyc`、`*.mp4`、`*.onnx`、`*.bin`、日志和临时目录，避免后续运行把私密配置或大文件带入提交。
