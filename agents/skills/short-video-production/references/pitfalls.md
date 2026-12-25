# 常见坑与处置（本机实战）

> 总原则：**失败最多重试 1 次**；异常先保存进度（把已完成产物、当前命令、原始报错写到 `.tmp/` 或交付文档），再停下或换确定性方案。不长时间 wait、不无限重试。

## 1. PATH 不继承 / `node`、`ffmpeg` 找不到

- 现象：在某个终端里 `ffmpeg -version` 或 `node -v` 能跑，换到工具子进程或 `plugin-cli --script` 启动的 Node 子进程就 `ENOENT` / "不是内部或外部命令"。
- 原因：每次调用是新进程，PATH 不保证继承之前的 `$env:Path += ...`；插件启动的 CLI 子进程也不一定带父 shell 的环境。
- 处置：
  - 每条新会话先执行 `references/hyperframes-cli.md` 第 2 节的三行环境变量。
  - `node` 不在 PATH 时用完整路径（本机：`C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`）。
  - 走 `--script` 时用 `scripts/hf-run.mjs`，它会自动给子进程注入 `HYPERFRAMES_FFMPEG_PATH` / `HYPERFRAMES_FFPROBE_PATH` 并把 `E:\AI-system\bin` 加进子进程 `Path`。
  - 自己写脚本时：显式传绝对路径或 `shutil.which` 兜底，不依赖调用者 shell 的 PATH。

## 2. 项目内 ffmpeg 不能按名执行

- 现象：在 `video67` 目录或工程脚本里直接写 `ffmpeg ...` 找不到命令/退出非 0；但 `E:\AI-system\bin\ffmpeg.exe` 存在且可运行。
- 原因：工程目录里没有可执行的 ffmpeg（也没有可用的 npm 静态包）；ffmpeg 只装在 `E:\AI-system\bin`，不在默认 PATH。HyperFrames 优先读 `HYPERFRAMES_FFMPEG_PATH`，否则才在 PATH 里找。
- 处置：始终给绝对路径，或先 `$env:Path += ';E:\AI-system\bin'` 并设 `HYPERFRAMES_FFMPEG_PATH` / `HYPERFRAMES_FFPROBE_PATH`。`video67/scripts/rebuild_audio.py` 用 `FFMPEG` 环境变量或 PATH 中 ffmpeg——调用前必须设 PATH 或 `$env:FFMPEG='E:\AI-system\bin\ffmpeg.exe'`。本 skill 的 `contact_sheet.py`、`verify_delivery.mjs` 已内置"先找 `<workspace>/bin`，再找 PATH"。

## 3. `npx` / `npx.ps1` 不可靠

- 现象：`npx hyperframes ...` 被 PowerShell 执行策略/损坏的 `npx.ps1` 拦截，或拉到与项目 pin 不同的版本（`video67/package.json` 里是 `hyperframes@0.10.70`，本机实际 `0.10.68`）。
- 处置：只用 `node .agents/skills/hyperframes/scripts/plugin-cli.mjs ...`；项目 `AGENTS.md`/`CLAUDE.md` 中的 `npx` 命令只是通用示例，**不要照抄**。也不要用 `npm run check` / `npm run render`。

## 4. `winget` 卡死

- 现象：`winget install ...` 卡在源更新/协议确认/下载，长时间无输出，占用整个会话。
- 处置：**本机禁止 winget**；Node、ffmpeg、chrome-headless-shell 已落盘，HappyWan 的端点与 Key 鉴权已验证（但生成模型权限见第 10 条）；不需要也不允许重装 Node/ffmpeg。缺依赖时先找已有落盘工具或问用户，不自行装包/升级。

## 5. 不要反复 `doctor` / `renderReady` 空转

- 现象：环境或渲染不就绪时不断重跑 `doctor`、轮询 `renderReady`，每次都慢且结论相同。
- 处置：环境探测一次（版本号 / `check` 一次 / `doctor` 一次）就够；失败读一次原始报错定位；最多重试 1 次；仍失败就保存进度（命令、日志路径、错误行、已产出文件）并停下等用户。渲染用一次命令 + 看日志尾，不写 while 循环轮询。HappyWan 的轮询由脚本内部 `--poll-sec 10 --timeout-sec 900` 控制，不要在外面再包一层循环。

## 6. MiMo 空 `toolCallId` / 裸 `<think>` / 重复输出

- 现象（历史已知风险）：某些模型/兼容层会产出没有 id 的工具调用（空 `toolCallId`）、或者把思考标签裸输出、或连续重复无意义 token，导致工具调用失败、对话卡死。
- 处置：
  - 严禁自己输出裸 `<think>`、空 `toolCallId`、连续重复的 `0`；需要思考就用正常文字或工具。
  - 一旦出现异常输出/工具调用报错：立即停止该轮，不重放不确定的输入；把进度写盘（已完成文件 + 下一步命令），然后停下或切换稳定模型/`subagent` 前仔细评估——按用户防死规则，本轮**不开子代理或最多 1 个只读整理子代理**。
  - 把易错的多步操作固化成确定性脚本（本 skill 的 `hf-run.mjs` / `verify_delivery.mjs` / `contact_sheet.py`），减少对模型多轮 tool-call 的依赖。

## 7. 日志/帮助文本编码

- 现象：PowerShell 重定向的 render 日志、Python 中文 `--help` 在当前工具里显示乱码或被 `read` 判为 binary；管道 `| Select-Object -Last N` 可能让 `$LASTEXITCODE` 变成 1（是管道截断的假失败）。
- 处置：设 `$env:PYTHONIOENCODING = 'utf-8'` / `[Console]::OutputEncoding = [Text.Encoding]::UTF8`；日志用 `Get-Content -Encoding utf8` 或 Node 按 utf-16le/utf-8 解码；判断命令成败看真实 CLI 输出与产物（exit code 用 `$LASTEXITCODE` 前不要接 `Select-Object` 截断，或先 `2>&1 | Tee-Object`）。

## 8. 交付说明/报告与实际不一致

- 67 的 `交付说明` 写"13 warnings 均为字幕可读时长提示"，实际最新 check 报告是 **41 warnings**（lint 22 + layout 6 + craft 13，其中 craft 含 1 条 `first_frame_empty`、12 条 `line_unread`），0 errors。验收以 `check --json` 原始报告为准，文档要引用实际数字并逐类说明。
- `output/preview_frames/` 里有历史遗留帧（36 个文件），不代表终版只抽了 21 帧；终版总览图以 21 个指定时刻为准（见 `scripts/make_67_preview.py` 的 `DEFAULT_TIMES`）。
- 预览 mp4 时长 38.016 s、成片 38.000 s（编码取整），帧数同为 1140；验收以成片为准，预览允许小偏差。

## 9. 安全红线（任何情况下）

- `DASHSCOPE_API_KEY` 只在 `E:\AI-system\.env`（脚本默认还会看 `.env.txt`）或进程环境中，由脚本内部读取；**不要** `Get-Content .env`、不要把值/片段放进命令、日志、stdout 重定向、脚本、markdown、对话、错误信息。
- 写文档只写变量名 `DASHSCOPE_API_KEY`，或用 `<从 .env 读取>` 占位；交付前跑 `verify_delivery.mjs` 的密钥扫描（它会内部加载密钥并按完整值匹配，命中只报路径不打印值）。
- 发现泄漏迹象（日志/文件出现疑似 key）：立即停止对外输出，删除/替换泄漏文件，轮换密钥由用户处理；本 skill 文档本身不得含任何真实 key。

## 10. HappyWan 探针 200 但生成 403 `AccessDenied`

- 现象：`happywan_probe.py` 对随机任务 GET 返回 200（Key 与 workspace 端点匹配、鉴权被接受），`--models` 也能看到 `happywan`；但首镜头 POST 返回 **HTTP 403 `AccessDenied` / `Access denied by API-Key restrictions.`**，无 `task_id`、无 mp4、无扣费。
- 原因：Key 的"访问模型范围"自定义权限不包含 `happywan`（或 RAM/业务空间权限不足）；模型目录是全局的，不代表该 Key 被授权；换 Base URL/模型/host 不能绕过。
- 处置：403 是确定性失败，**不重试、不跑批量、不盲试 `happywan-prime`**。保留 `output/happywan/state.json` 与 `report.md`（含错误码、request_id、参数），把交付改为原生 HTML/CSS/GSAP 图形兜底（67 即如此），并在交付说明写明"HappyWan 未产出、需用户在百炼控制台放开 Key 模型范围或换有权限的 Key 后，仅重跑 `--only s01_hook_collision --max-submits 1` 验证"。
- 成本：403 拒绝不会创建任务/扣费；67 的 `submissions_total=2` 含 legacy 1 次 + 本次 1 次；预算保护（`--max-submits`）仍应保持。
