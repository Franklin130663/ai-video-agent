# auto-video · 把素材变成一条片

素材进 → 成片出：读取文本素材 → 生成结构化分镜 → 本地 Kokoro 配音（或百炼 TTS）→ 构建 HTML/CSS/GSAP 竖屏分镜工程 → HyperFrames 静态检查与抽帧 → 渲染 H.264/AAC MP4 → 验收与交付文档。

这是「方案二：确定性工作流」；「方案一：AI 自主创作」仅通过分镜规划适配器预留，不在本轮范围内。所有中文排版、动效与图形都在本地生成，不依赖 AI 视频。

## 当前状态（2026-12-25，按最新要求收尾）

- **CLI 是当前可用入口**；本地完整管线此前已真实跑通一次：6 镜、TTS 38.89s、成片 **42.70s / 1080×1920 / 30fps / H.264 + AAC**、约 13.8 MB，位于 `projects/minimal-sample/final/minimal-sample.mp4`。
- 按用户最新指令，**已停止真实渲染调试与浏览器查找**，不再下载模型或安装依赖；当前目录只做收尾与文档化。
- **验收/文档集成尚未重新完整跑一次**：`run.json` 还是集成前的旧状态（`storyboard.keywords` 显示 `***`、没有 `acceptance` 字段）；`final/acceptance.json` 是独立验收脚本的 17/17 通过报告；`final/delivery-notes.md`、`final/acceptance-checklist.md` 尚未生成。脱敏与验收统计 bug 已在源码修正，下次显式运行 CLI 时会生效。
- **本地 Web 工作台未完成**：`server.mjs` 后端与 `public/index.html`、`public/styles.css` 已写，但 `public/app.js` 尚不存在，`server.mjs` 也未做启动联调。当前不要把它当作可用入口（启动后页面无法交互）。
- 百炼文本/TTS 适配器已实现，但没有真实 Key 可联调，未验证远程成功路径；本地渲染不依赖它们。
- HappyWan 仅保留安全占位与 403 说明，见下文。

## 应用入口

| 入口 | 文件 | 状态 |
| --- | --- | --- |
| 命令行生产管线（推荐） | `run-pipeline.mjs` | 可用；本地模式已端到端验证 |
| 独立验收 | `scripts/verify-delivery.mjs` | 可用；对已有成片运行过 17/17 通过 |
| 本地 Web 工作台 | `server.mjs` + `public/` | **未完成**：缺 `public/app.js`，未联调 |
| HappyWan 接口占位 | `src/happywan.mjs` | 仅占位，不发请求；未接入管线 |

## 运行环境与路径兜底

本机已装好以下依赖，不需要重新安装或下载：

| 依赖 | 已安装路径 / 版本 | 环境变量覆盖 |
| --- | --- | --- |
| Node.js（运行 CLI 与 HyperFrames） | `C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`（v24.22.3） | 设 `PATH` 后可直接用 `node` |
| ffmpeg（转码、抽帧、验收） | **`E:\AI-system\bin\ffmpeg.exe`** | `AUTO_VIDEO_FFMPEG`，其次 `HYPERFRAMES_FFMPEG_PATH` |
| ffprobe（规格探测） | **`E:\AI-system\bin\ffprobe.exe`** | `AUTO_VIDEO_FFPROBE`，其次 `HYPERFRAMES_FFPROBE_PATH` |
| 渲染浏览器（仅渲染阶段需要） | **`C:\Program Files\Google\Chrome\Application\chrome.exe`** | `AUTO_VIDEO_BROWSER`，其次 `HYPERFRAMES_BROWSER_PATH` / `CHROME_PATH` |
| HyperFrames CLI | `E:\AI-system\node_modules\hyperframes\bin\hyperframes.mjs`（用 Node 直接运行，禁止 npx） | `AUTO_VIDEO_HYPERFRAMES_CLI` / `HYPERFRAMES_CLI` |
| Python 虚拟环境 | `auto-video\.venv\Scripts\python.exe`（已装 kokoro-onnx、onnxruntime 1.20.1、phonemizer 等） | `AUTO_VIDEO_PYTHON` |
| Kokoro 模型 | `auto-video\models\kokoro\kokoro-v1.0.onnx`、`voices-v1.0.bin`（已下载） | `AUTO_VIDEO_KOKORO_MODEL` / `AUTO_VIDEO_KOKORO_VOICES` |

### 路径兜底的实现位置

`src/config.mjs` 的 `resolveRuntime()` 按固定顺序解析，不做 PATH 全盘搜索：

- **ffmpeg / ffprobe**：显式环境变量 → 已知的 `E:\AI-system\bin\ffmpeg.exe`、`E:\AI-system\bin\ffprobe.exe` → `PATH`。`buildChildEnv()` 把解析结果写入 `HYPERFRAMES_FFMPEG_PATH` / `HYPERFRAMES_FFPROBE_PATH`。
- **浏览器**：`AUTO_VIDEO_BROWSER` → `HYPERFRAMES_BROWSER_PATH` → `CHROME_PATH` → `C:\Program Files\Google\Chrome\Application\chrome.exe` → `C:\Program Files (x86)\Google\Chrome\Application\chrome.exe` → `%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe` → Edge 的 x86 / x64 安装路径。解析结果写入子进程的 `HYPERFRAMES_BROWSER_PATH`。
- 换机器时只需在 `auto-video\.env` 或环境变量中覆盖路径，无需改源码。`.env.example` 已列出全部可选项与占位符（不含真实 Key）。
- 本机 Python 扩展需要较新的 VC 运行库：`auto-video\python\vc_runtime\` 与 `auto-video\python\sitecustomize.py` 已就位，`src/config.mjs` 会通过 `PYTHONPATH` 注入，无需手动设置。

> 注意：上面第二个 Chrome 路径（x86）和 Edge 条目只是兜底候选，本机此前未逐一验证；已知可用的浏览器路径是 `C:\Program Files\Google\Chrome\Application\chrome.exe`。如需继续渲染，请优先保证该路径存在或显式设置 `AUTO_VIDEO_BROWSER`。

## 运行命令

以下均在仓库根目录 `E:\AI-system` 的 PowerShell 中执行。当前 shell 的 `node` 不一定在 PATH 中，先用真实 Node 路径：

```powershell
$node = 'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'

# 1) 环境自检：ffmpeg / ffprobe / HyperFrames / Python / Kokoro / 浏览器 / 密钥状态（不打印密钥）
& $node auto-video\run-pipeline.mjs --doctor

# 2) 完整本地流程（最小样例；会重新渲染，耗时约 3–5 分钟）
& $node auto-video\run-pipeline.mjs `
  --materials auto-video\samples\minimal\materials\brief.md `
  --out auto-video\projects\minimal-sample `
  --name minimal-sample `
  --duration 45 --llm local --tts local --force

# 3) 只构建工程并检查、不调用浏览器渲染（用于快速验证文案/分镜/截图）
& $node auto-video\run-pipeline.mjs `
  --materials auto-video\samples\minimal\materials\brief.md `
  --out auto-video\projects\preview --name preview --llm local --tts local --no-render

# 4) 对已有成片独立做技术验收（写 final/acceptance.json，不重新渲染）
& $node auto-video\scripts\verify-delivery.mjs --out auto-video\projects\minimal-sample

# 5) 查看帮助 / 音色列表
& $node auto-video\run-pipeline.mjs --help
& $node auto-video\run-pipeline.mjs --list-voices
```

常用选项：`--materials`（文件或目录）、`--materialsText`（直接粘贴文案）、`--storyboard`（自带分镜 JSON）、`--title`、`--keywords`、`--series`、`--episode`、`--requirements`、`--duration 10–180`、`--name`、`--out`、`--force`、`--quality draft|looks|delivery|standard|high`、`--llm auto|local|bailian`、`--tts auto|local|bailian`、`--voice`、`--speed 0.6–1.6`、`--quiet`、`--json`。完整说明见 `& $node auto-video\run-pipeline.mjs --help`。

Web 工作台（**未完成，仅保留代码**，默认 `http://127.0.0.1:4310`）：

```powershell
& $node auto-video\server.mjs
# 目前 public/app.js 缺失，页面无法完成交互；请等后续补齐后再使用
```

## 已有文件

| 范围 | 文件 | 说明 |
| --- | --- | --- |
| 入口 | `run-pipeline.mjs` | CLI：参数解析、`--doctor`、`--list-voices`、调用管线、输出摘要 |
| 后端 | `server.mjs` | 本地 Web 后端（占位未完成）；静态服务、任务 API、媒体 Range/下载 |
| 源码 | `src/pipeline.mjs` | 8 阶段确定性管线（读取素材、分镜、TTS、构建、check、snapshot、render、finalize） |
| 源码 | `src/materials.mjs`、`src/storyboard.mjs`、`src/llm.mjs` | 素材读取、结构化素材解析、本地规则分镜、百炼文本适配器 |
| 源码 | `src/tts.mjs`、`python/tts_kokoro.py` | 本地 Kokoro 与百炼 Qwen TTS 适配器；Python 合成脚本与结果清单 |
| 源码 | `src/composition.mjs`、`templates/composition.css`、`templates/vendor/gsap.min.js` | HyperFrames 组合生成、6 种竖屏版式、GSAP 动效 |
| 源码 | `src/config.mjs`、`src/paths.mjs`、`src/utils.mjs`、`src/exec.mjs`、`src/http.mjs` | 运行时/路径兜底、子进程与 HTTP 工具 |
| 源码 | `src/logger.mjs`、`src/redact.mjs`、`src/env.mjs`、`src/errors.mjs` | 日志、脱敏、.env 读取、错误模型 |
| 源码 | `src/verify.mjs`、`src/docs.mjs`、`src/happywan.mjs` | 交付验收、交付说明/验收清单生成、HappyWan 安全占位 |
| 脚本 | `scripts/verify-delivery.mjs` | 独立验收入口（H.264/1080×1920/AAC/30fps/时长/全片解码/交付物/字幕/密钥扫描） |
| 前端骨架 | `public/index.html`、`public/styles.css` | 工作台页面与样式；**缺 `public/app.js`、`favicon.svg`，未联调** |
| 样例 | `samples/minimal/materials/brief.md`、`samples/sample-storyboard.json` | 6 镜最小素材与分镜样例 |
| 字体等 | `assets/fonts/`（simhei、msyhbd、impact、arialbd、georgia、georgiai） | 本地排版字体，渲染不依赖在线字体 |
| 环境模板 | `.env.example` | 仅占位符；真实 `.env`、`uploads/`、`projects/` 等由 `.gitignore` 排除 |
| 模型与依赖 | `models/kokoro/`、`.venv/`、`python/vc_runtime/`、`python/sitecustomize.py` | 已下载/安装完成，勿重复下载或安装 |
| 样例工程 | `projects/minimal-sample/project/`、`audio/`、`checks/`、`snapshots/`、`logs/` | 工程源码、6 段配音、check.json、抽帧、日志 |
| 样例成片 | `projects/minimal-sample/final/minimal-sample.mp4`（13.8 MB，42.70s） | **可播放成片**；同目录有 cover.jpg、contact-sheet.jpg、subtitles.srt、storyboard.json、manifest.json、probe.json、acceptance.json |
| 既有参考 | `..\output\happywan\report.md`、`..\output\67_交付说明.md`、`..\HANDOFF-67-流行语视频.md` | HappyWan 403 记录与 67 号样例背景；本轮未修改这些文件或 67 号产物 |

尚未完成/不存在的文件：`public/app.js`、`public/favicon.svg`、`final/delivery-notes.md`、`final/acceptance-checklist.md`、测试用例（`test/` 为空）、根目录本应用的 `package.json`。项目按纯 Node ESM 直接运行，不需要 `npm install`。

## 已知限制

1. **Web 工作台未完成**：后端路由和页面骨架已写，但缺前端逻辑 `public/app.js`，服务未启动验证；当前只能用 CLI。
2. **样例交付文档未重新生成**：`projects/minimal-sample/run.json` 是集成验收/文档模块之前的旧记录（`keywords` 仍为 `***`，无 `acceptance`）；`delivery-notes.md`、`acceptance-checklist.md` 缺失；`final/acceptance.json` 来自独立脚本，17/17 通过。源码已修，但按最新指令没有再次运行完整渲染。
3. **本机真实渲染依赖指定 Chrome 路径**；若该路径失效需设置 `AUTO_VIDEO_BROWSER`，否则渲染阶段报错。x86 Chrome / Edge 条目只是固定候选，未逐项验证；不自动在线查找或安装浏览器。
4. **百炼远程能力未联调**：未配置可用 Key，`--llm auto/bailian`、`--tts auto/bailian` 的真实调用路径没有端到端成功记录；仅实现并检查了请求结构、错误处理与 `auto` 降级逻辑。`bailian` 显式模式失败不会静默回退。
5. **HappyWan 不调用**：既有 67 号尝试返回 **HTTP 403 · API-Key restrictions**，没有产出视频、没有扣费；本应用只用图形渲染。`src/happywan.mjs` 是立即返回 `HAPPYWAN_NOT_CONFIGURED` 的占位，不访问网络、不接入管线。
6. **输入范围有限**：只解析 `.md` / `.txt` / `.json` / `.srt` / `.vtt` / `.csv` 与直接文本；图片、视频、PDF 仅能被列在清单中，不做 OCR / 转写 / 内容理解。
7. **版式与规格固定**：仅支持竖屏 9:16、1080×1920、30fps、H.264 + AAC；时长参数范围 10–180 秒（默认目标 45 秒）；本地规则分镜会把素材切成最多 6 镜，不追求任意镜头数。
8. **动画图形片不是 AI 视频**：无数字人口播、口型同步、真实视频生成或自动配乐；配音为 Kokoro 中文女声/男声，成片自带字幕条并另出 SRT。
9. **单任务、无自动重试队列**：Web 后端设计为同一时间只跑一条；CLI 失败后需人工查看 `run.json` / `logs/run.log` 再决定是否重跑；无 `--resume` 断点续跑。
10. **未建立自动化测试套件**：`test/` 为空；已做的是语法检查、元数据/时长/抽帧人工验收与一次完整本地成片运行。用户最新指令要求停止继续调试渲染，因此未再补测试或重跑。

## HappyWan 403 说明

- 既有记录：HappyWan 视频合成请求被服务端以 **403 API-Key restrictions** 拒绝，未生成视频、未扣费；详情见 `output/happywan/report.md`。
- 本应用的处理：**不使用 HappyWan**。画面完全由本地 HTML/CSS/GSAP 分镜渲染，音频由本地 Kokoro 合成，整体不依赖远程视频权限。
- 代码中的占位：`src/happywan.mjs` 只导出 `HAPPYWAN_PLACEHOLDER`、`submitHappyWanVideo()`、`getHappyWanStatus()`；调用返回 `{ ok: false, code: "HAPPYWAN_NOT_CONFIGURED", called: false }`，**不导入 HTTP 模块、不发出任何请求**，也没有任何管线导入它。后续获得视频权限后再实现真实适配器。
- 在未确认 Key 的视频权限前，不要用该 Key 重试 HappyWan；也不要为了测试而再次消耗额度。

## 密钥与安全

- 真实 `DASHSCOPE_API_KEY` 只从进程环境或 `auto-video/.env` 读取；`.env` 不入库，`.env.example` 只有占位符。
- 控制台、`logs/run.log`、`run.json`、交付文档在写入前统一脱敏；`verify.mjs` 还会扫描输出目录文本文件是否出现完整 Key 值（只报路径/计数，不打印值）。
- 不要把 Key 放进命令行参数或提交到 Git；推荐使用环境变量 `/ auto-video/.env`。
- 本轮没有发起新的远程调用，没有修改 `.agents/skills/short-video-production/`、smoke-test 或 67 号产物。

## 最小样例验收摘要（既有实际运行）

- 成片：`projects/minimal-sample/final/minimal-sample.mp4`，**14,461,599 bytes ≈ 13.8 MB**，**42.70s**，1080×1920，30fps，H.264 + AAC，48 kHz 双声道。
- 流程：素材 414 字 → 6 镜「刚认识就叫宝贝？」→ Kokoro 本地 TTS 38.89s（语速自动由 1.02 调至 1.22 以落入目标时长）→ HyperFrames check errors=0、warnings=83 → render 111.3s → 独立验收 **17/17 通过**（`final/acceptance.json`，`checkedAt=2026-12-25T13:08:59.091Z`）。
- 本机已停止进一步渲染调试；如要重新生成完整交付文档，按上文命令 2 显式运行一次完整流程即可（会覆盖样例产物并耗时约 3–5 分钟）。

## 当前待用户确认

1. 是否接受当前 CLI 作为应用主入口（Web 工作台暂不交付）。
2. 是否需要在获得可用百炼 Key 后，单独验证远程文本/TTS 适配器与失败回退（会发起真实调用并可能产生费用，需你明确同意）。
3. 是否进入下一轮补齐 Web 前端/重跑样例/补测试；本轮按“只做最小收尾”不继续。
