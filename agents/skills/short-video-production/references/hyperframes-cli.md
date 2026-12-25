# HyperFrames CLI 速查（本机已固化环境）

> 本机相关 skill 位于 `E:\AI-system\.agents\skills\`：`hyperframes`、`hyperframes-cli`、`hyperframes-registry`、`media-use` 等，**不要修改它们**；短视频制作流程见同级 `short-video-production`。

## 1. 硬规则

1. **CLI 一律用 Node 直跑**：`node .agents/skills/hyperframes/scripts/plugin-cli.mjs <args>`。
2. **禁止 `npx` / `npx.ps1`**（本机执行策略/包装器不可靠，且 `video67/package.json` 里仍写着 `npx hyperframes@0.10.70`，与本机 0.10.68 不一致）。同理不要用 `npm run check` / `npm run render` 走 `npx`。
3. 禁止 `winget`、重装 Node/ffmpeg、改动 `smoke-test/`、无限 `doctor` / `renderReady` 轮询。
4. 需修改 composition 前，先加载 `hyperframes` skill 的规则（`window.__timelines` 注册、`data-start` 计时、`.clip`、确定性逻辑等）；本文件只解决"怎么在本机正确调用 CLI"。

## 2. 环境变量（每条新 PowerShell 会话都先设一次）

```powershell
$env:Path += ';E:\AI-system\bin'
$env:HYPERFRAMES_FFMPEG_PATH = 'E:\AI-system\bin\ffmpeg.exe'
$env:HYPERFRAMES_FFPROBE_PATH = 'E:\AI-system\bin\ffprobe.exe'
```

- Node：系统 PATH 里有 Node v22.24.0 时直接写 `node`。若当前终端找不到 `node`，用完整路径（本会话实测可用）：
  `C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`
- ffmpeg / ffprobe：`E:\AI-system\bin\ffmpeg.exe`、`E:\AI-system\bin\ffprobe.exe`。
- 直接用 ffmpeg 时也建议写绝对路径：`& 'E:\AI-system\bin\ffmpeg.exe' -i ...`；不要指望子进程按名找到 `ffmpeg`（见 `pitfalls.md`）。
- 项目目录：`E:\AI-system\video67`（工程根，渲染入口是根 `index.html`）。在工程目录下运行时，相对路径为 `..\.agents\skills\hyperframes\scripts\plugin-cli.mjs`。

## 3. 命令速查（67 验收实际使用的形态）

| 目的 | 命令（在 `E:\AI-system\video67` 下） |
| --- | --- |
| 版本 | `node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs --version`（或经 `hf-run.mjs`，实测输出 `0.10.68`） |
| 完整检查 | `node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs check --json` |
| 只做 lint | `node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs lint --json` |
| 抽关键帧 | `node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs snapshot --at 1,4,10,18,22,28,34,37 --out ..\.tmp\snaps` |
| 渲染成片 | 经 `--script ..\.agents\skills\short-video-production\scripts\hf-run.mjs render -o ..\output\<期号>_final.mp4 --fps 30 --quality delivery` |
| 透传脚本（兜底） | `node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs --script <script.mjs> [args...]` |
| 其他 | `preview --background/--status/--stop`、`lint --verbose`、`docs <topic>`（按需；同样走 `plugin-cli.mjs`） |

### 3.1 `check`

- 输出一份 JSON 报告；67 的报告含 8 个节：`lint / runtime / layout / motion / contrast / craft / audio / hdr`，每节有 `ok / errors / warnings / findings`。
- **必须看 `errors` 为 0 且逐类查看 `warnings`**；`ok=true` 不代表没有警告。
- 检查通过后不要反复重复跑；只有改了 HTML/素材才需要重跑并保存最新报告。
- 67 实测：全部 7 个可执行节 `ok=true`、`errors=0`；`hdr.ok=undefined`（未执行/不适用，errors=0）；warnings 共 41：lint 22 + layout 6 + craft 13。

### 3.2 `snapshot`

- `--at 1,4,5.5` 按秒抽帧；`--out <dir>` 指定输出目录；`--json` 输出机器可读结果。
- 抽帧后**必须打开图片看**，确认关键文案/构图/字幕读数；渲染前发现错位比渲染后返工便宜。
- 67 的 `video67/build/snaps12/` 里有 8 帧关键区快照（17.45–23.4 s）与 `contact-sheet.jpg`；最终成片另由 `output/67_preview_sheet.jpg` 做了 21 帧总览。

### 3.3 `render`

- 选项（`render --help`）：`-o/--output`、`-q/--quality=draft|looks|delivery`（默认 looks；delivery 高质）、`--fps`（默认 30）、`--workers`、`--format`、`--crf`、`--start/--end`、`--strict` 等。
- 67 成片等效命令：`render -o E:\AI-system\output\67_final.mp4 --fps 30 --quality delivery`，实际产物：1080×1920、30 fps、1140 帧、38.000 s、H.264 High yuv420p + AAC 48 kHz 2ch、10,813,747 字节；30 fps delivery 渲染约 2 分 28 秒。
- 渲染日志重定向可能是 UTF-16/混合编码（`read` 工具可能判为 binary）；用 `Get-Content -Encoding utf8`，或 Node 里 `TextDecoder('utf-16le')`/`utf8` 读取并只提取关键行。

### 3.4 `hf-run.mjs`（为什么需要它）

- `plugin-cli.mjs` 里 `HYPERFRAMES_CLI_ENTRY` 指向它自身，不能拿来当 CLI 入口；但 `--script <mjs> [args]` 可执行任意 Node 脚本并透传参数。
- `scripts/hf-run.mjs` 做的事：从自身位置向上定位工作区 `E:\AI-system`；找 CLI 入口（`SHORTVIDEO_HYPERFRAMES_CLI` 或 `<root>/node_modules/hyperframes/bin/hyperframes.mjs`）；补 `HYPERFRAMES_FFMPEG_PATH` / `HYPERFRAMES_FFPROBE_PATH` 到 `<root>/bin`；把 `<root>/bin` 加进子进程 `Path`；用 `process.execPath`（同一 Node）同步启动并透传退出码。
- 实测：`--version` 返回 `0.10.68`，exit 0；`render` 经它成功产出 67 成片。
- 调用形态：`node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs --script ..\.agents\skills\short-video-production\scripts\hf-run.mjs <CLI 子命令及参数>`。

## 4. 67 的 check 报告事实（验收引用）

- 报告生成时间 `2026-12-25T12:01:00.136Z`，晚于成片 mtime `2026-12-25T11:44:48.899Z`。
- lint：errors 0，warnings 22 = `gsap_tween_exceeds_duration` 2 + `composition_file_too_large` 1 + `timeline_track_too_dense` 1 + `nested_structure_needs_subcomposition` 18。
- layout：errors 0，warnings 6 = `outside_safe_zone` 6。
- craft：errors 0，warnings 13 = `first_frame_empty` 1 + `line_unread` 12。
- runtime / motion / contrast / audio：0 errors / 0 warnings；hdr：ok=undefined、0/0。
- 交付说明原有的"13 warnings 均为字幕可读时长提示"只覆盖了 craft 一类；本轮按实际报告补全为 41 warnings 并逐类列出，`ok=true` 仅代表不阻断。

## 5. 不要做的事

- 不要运行项目 `AGENTS.md`/`CLAUDE.md` 里的 `npx hyperframes ...` 示例（那是通用文档，本机不适用）。
- 不要为了让 warning 清零而大改已验收成片；warning 由用户确认是否接受。
- 不要 `doctor`/`renderReady` 循环；一次探测足够，失败按 `pitfalls.md` 处理。
