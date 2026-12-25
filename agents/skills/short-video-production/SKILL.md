---
name: short-video-production
description: 在本机（Windows / E:\AI-system）从零制作竖屏短视频并交付验收的完整流程：需求单 → 调研 → 文案 → 3 套分镜提案 → 用户确认 → TTS 配音 → 图形/工程搭建 → HyperFrames check/snapshot → 渲染 → 验收。适用于知识科普、微课、小故事、广告宣传、网络流行语等系列短视频；含 HappyWan 视频生成、HyperFrames CLI 本机用法（node 直跑 plugin-cli.mjs，禁用 npx）、ffmpeg/ffprobe 路径、常见坑、密钥安全规范，以及 67 期《网络流行语指南：67》验收样例。
---

# 短视频制作 skill（short-video-production）

> 适用工作区：`E:\AI-system`（工程如 `video67/`，交付物在 `output/`）。
> 本 skill 是**流程 + 本机环境 + 验收**的沉淀；HyperFrames 框架本身的规则（`data-start`、`.clip`、`window.__timelines`、确定性逻辑等）仍以 `hyperframes` skill 为准，改 composition 前先读它。
> 不修改 `hyperframes*` 等既有 skill，不碰 `smoke-test/`。

## 1. 适用场景与输入

| 场景 | 典型时长 | 内容抓手 |
| --- | --- | --- |
| 知识科普 | 30–60 s | 反常识钩子 + 事实 + 示意图 |
| 微课 / 教学 | 40–90 s | 一个问题 → 分步 → 练习 |
| 小故事 | 30–60 s | 冲突 → 转折 → 寓意 |
| 广告宣传 | 15–30 s | 痛点 → 卖点 → 行动 |
| 网络流行语 | 30–45 s | 起源 → 传播节点 → 真实用法/误区 → 金句 |

**输入**（填 `templates/brief.md` → `output/<期号>_需求单.md`）：词条/主题、系列名与期号、内容类型、平台受众、文案要求（语气/受众/禁忌/必须出现的事实）、画幅与时长（默认 9:16、1080×1920、30 fps、30–45 s）、音色选择（语言/性别/风格/语速）、已有素材、BGM/SFX 要求、预算、交付节奏。

**默认闸门**：① 3 套分镜 → 用户确认；② 样音/可预览工程 → 确认；③ 成片 → 验收。**Gate 未过不批量生成、不渲染成片。**

## 2. 端到端流程（详见 `references/workflow.md`）

1. **调研素材**：3–5 个问题、每事实 ≥2 独立来源、记录 URL 与日期；区分事实/声称/玩梗；真实人物、品牌、界面只用标注来源的占位卡或原创图形，不伪造。
2. **写文案**：3 秒钩子；口播短句 8–16 字，按 4.4–4.9 字/秒估时长；字幕稿可更短并标记关键词高亮；数字/英文写清读法；自检事实、错字、侵权与敏感表达。
3. **3 套分镜提案（Gate 1）**：`templates/storyboard-proposal.md`；三套在概念/视觉/节奏至少两项不同，各有色板、逐镜头表（时间闭合）、字幕稿、口播稿、素材清单、成本与降级；附对比表与明确推荐。**停下等用户选。**
4. **TTS 配音**：先出 2–3 个短样音 → 用户选 → 再分段合成（`vo1.wav…voN.wav`）→ 逐段核对完整性与时长 → 保留 `vo_src` 原文件。语速微调/采样率统一写脚本；BGM 压在人声下、片尾淡出。本机 CLI `tts --list` 只列部分 Kokoro 音色；不在列表的音色用上游 TTS 或复用已落盘 WAV，并如实写明。
5. **图形/工程搭建**：优先原生 HTML/CSS/GSAP 排版与色块；只有实拍感/角色/复杂场景镜头才用 HappyWan（`templates/happywan-shots.template.json`）。工程入口是根 `index.html`；旧 `scripts/index.html` 不参与渲染。
6. **check 与 snapshot**：`plugin-cli.mjs check --json` 必须 0 errors，warning 逐类记录；`snapshot --at …` 抽关键帧并**实际看图**后才渲染。
7. **渲染**：`render -o output/<期号>_final.mp4 --fps 30 --quality delivery`；以 ffprobe 实测为准；67（38 s/1140 帧）约 2 分 28 秒。
8. **预览与总览**：成片 → 540×960 预览、竖版封面；`scripts/contact_sheet.py` 抽 21 帧拼 1510×4206 总览；看图检查黑帧/花屏/遮挡/错位。
9. **验收（Gate 3）**：`scripts/verify_delivery.mjs` → JSON + `output/<期号>_skill验收清单.md`（按 `checklists/acceptance.md`）；技术项与创意主观项分开；**本轮结束停下等用户确认**。

最小命令序列见 `references/workflow.md` 第 10 节。

## 3. HappyWan（详见 `references/happywan.md`）

- 走阿里云百炼**业务空间专属域名**（非公共 `dashscope.aliyuncs.com`）；脚本：`scripts/happywan_probe.py`（只读探针）、`scripts/happywan_generate.py`（生成）。
- 顺序：**探针验证（一次）→ `--only` 首镜头小成本验证 → 仅在首镜头成功后批量**。批量文件是顶层数组 `[{name,prompt,duration,out}]`；`--only a,b` 单跑指定镜头。
- 参数：`--resolution`（默认 1080P）、`--ratio`（默认 9:16）、`--duration`（默认 3）、`--audio false`（默认）、`--model`（默认 `happywan`）、`--state`（默认 `output/happywan/state.json`）、`--poll-sec 10`、`--timeout-sec 900`、`--max-submits 1..2`。
- **落盘防 URL 过期**：脚本内部完成 提交→轮询→下载→原子落盘→ffprobe 核验→写 state；素材只引用本地文件（`output/happywan/`、`video67/assets/`），绝不把远端临时链接写进 HTML/文档。
- **成本控制**：每次运行最多 2 次 POST；401/400/403 不重试，仅 429/5xx/网络瞬时错可重试；先短镜头、先 `--only`，能用 HTML 的不用 HappyWan；检查 `state.json` 避免重复生成；失败最多修正一次，超时降级为图形镜头。
- **探针通过 ≠ 生成可用**：67 实测探针 200、模型目录有 `happywan`，但首镜头创建仍返回 HTTP 403 `AccessDenied`（`Access denied by API-Key restrictions.`）——无 task_id、无 mp4、未扣费。403 是确定性失败，**不重试、不换模型/host 盲试**；留档 `state.json`/`report.md`，转原生 HTML/CSS 图形兜底，并告知用户需在百炼控制台放开 Key 的访问模型范围。
- 67 的 `scripts/happywan_shots.json` 是 14 个**计划**镜头（2–4 s，总 36 s），批量未执行；67 成片全部由原生图形/大字/色块与本地音频构成，没有 HappyWan 素材（见 `references/happywan.md` 第 7 节）。

## 4. HyperFrames CLI 速查（详见 `references/hyperframes-cli.md`）

**硬规则：禁用 `npx` / `npx.ps1`，也不要 `npm run check/render`（其脚本走 npx 且 pin 0.10.70，本机为 0.10.68）。一律：**

```powershell
node .agents/skills/hyperframes/scripts/plugin-cli.mjs <args>
```

```powershell
# 每条新会话先设一次
$env:Path += ';E:\AI-system\bin'
$env:HYPERFRAMES_FFMPEG_PATH = 'E:\AI-system\bin\ffmpeg.exe'
$env:HYPERFRAMES_FFPROBE_PATH = 'E:\AI-system\bin\ffprobe.exe'
$node = 'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'  # 若 node 不在 PATH

# 在工程目录（E:\AI-system\video67）下：
& $node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs check --json
& $node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs snapshot --at 1,4,10,18,22,28,34,37 --out ..\.tmp\snaps
& $node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs --script ..\.agents\skills\short-video-production\scripts\hf-run.mjs render -o ..\output\<期号>_final.mp4 --fps 30 --quality delivery
```

- ffmpeg/ffprobe：`E:\AI-system\bin\ffmpeg.exe`、`E:\AI-system\bin\ffprobe.exe`（直接调用也写绝对路径）。
- `scripts/hf-run.mjs`：经 `plugin-cli --script` 启动的兜底转发器——自动注入 ffmpeg/ffprobe 环境变量与 PATH，再以同一 Node 启动 CLI 并透传参数/退出码（实测 `--version` → `0.10.68`）。
- `check` 报告分节：lint / runtime / layout / motion / contrast / craft / audio / hdr；`ok=true` 不等于无 warning，必须逐类看。
- 67 实际：所有可执行节 `ok=true`、`errors=0`、`hdr.ok=undefined`；**41 warnings** = lint 22 + layout 6 + craft 13。交付说明原写"13 warnings"不完整，以原始报告为准。

## 5. 常见坑（详见 `references/pitfalls.md`）

| 坑 | 处置 |
| --- | --- |
| **PATH 不继承** | 每个新进程重新设 env；`hf-run.mjs` 自动注入；脚本里显式绝对路径/`which` 兜底 |
| **项目内 ffmpeg 不能按名执行** | 工程里没有可执行 ffmpeg；用 `E:\AI-system\bin\ffmpeg.exe` 或设 PATH + `HYPERFRAMES_FFMPEG_PATH`/`FFMPEG` |
| **npx / npx.ps1** | 不可靠且版本不一致；只用 `node …plugin-cli.mjs` |
| **MiMo 空 `toolCallId` / 裸 `<think>` / 重复输出** | 严禁自己输出；出现即停、保存进度、不重放；多步操作脚本化；按用户规则不开或最多 1 个只读子代理 |
| **winget 卡死** | 禁止 winget、重装 Node/ffmpeg；依赖已就绪 |
| **反复 doctor / renderReady 空转** | 探测一次即可；失败读一次报错，最多重试 1 次，保存进度并停 |
| **日志编码乱码/被当 binary** | render 日志按 utf-8/utf-16le 解码；Python 帮助设 `PYTHONIOENCODING=utf-8`；`$LASTEXITCODE` 避免被 `Select-Object` 管道截断干扰 |
| **仅跑 check 不抽帧** | 必须 `snapshot`/总览图并实际看图 |
| **交付文档与报告不一致** | 以 `check --json`/ffprobe 原始结果为准，验收清单列出差异 |
| **HappyWan 探针 200 但生成 403** | 只证明 Key 与端点/workspace 匹配，不证明模型权限；403 不重试，记录报告→图形兜底→让用户在控制台修权限 |
| **预览时长差** | 67 preview 38.016 s vs final 38.000 s（取整），帧数均为 1140；以成片为准 |

## 6. 密钥安全（详见 `references/security.md`，最高优先级）

- 唯一密钥变量名 `DASHSCOPE_API_KEY`；用户说明在 `E:\AI-system\.env`（生成脚本也看 `.env.txt`，可 `--env-file` 只传路径）。**严禁在对话、日志、脚本、skill 文档、命令回显中输出明文或片段。**
- 不搜索、不猜测、不硬编码 key；不 `Get-Content .env` 后回显；不把 key 作为命令行参数或拼进 URL。
- 只由脚本内部读取（HappyWan 脚本/`verify_delivery.mjs` 均已如此）；文档只写变量名或占位符。
- 交付前跑 `verify_delivery.mjs` 的密钥扫描（内部加载值，命中只报路径）；扫描按完整值匹配，片段零泄漏仍需靠规则遵守。发现泄漏：停止输出→删除/替换→用户轮换→重扫。

## 7. 脚本与模板

| 路径 | 用途 |
| --- | --- |
| `scripts/hf-run.mjs` | `plugin-cli --script` 转发到 HyperFrames CLI；自动补 ffmpeg/ffprobe env 与 PATH |
| `scripts/verify_delivery.mjs` | 验收：ffprobe 规格、全片解码、check 报告汇总、密钥扫描、输出 JSON（退出码 0/1/2） |
| `scripts/contact_sheet.py` | 通用抽帧 + 21 帧总览图（Pillow；可复现 67 的 1510×4206 版式） |
| `templates/brief.md` | 需求单（场景/输入/画幅时长/音色/预算/闸门/验收标准） |
| `templates/storyboard-proposal.md` | 3 套分镜提案模板（对比 + 单套详表 + 推荐 + 确认栏） |
| `templates/happywan-shots.template.json` | HappyWan 批量镜头数组模板 |
| `templates/delivery-notes.md` | 交付说明模板 |
| `checklists/acceptance.md` | 验收清单（复制为 `output/<期号>_skill验收清单.md`） |
| `references/workflow.md` | 端到端流程、Gate、最小命令序列 |
| `references/happywan.md` | HappyWan 使用方式、落盘、成本控制 |
| `references/hyperframes-cli.md` | CLI 速查、环境、67 check 事实 |
| `references/pitfalls.md` | 常见坑与本机实战 |
| `references/security.md` | 密钥/日志/交付安全规范 |
| `references/67-case.md` | 67 期全流程对照 + 21 帧内容 + 复现命令 |

## 8. 验收样例：67（详见 `references/67-case.md`）

- 需求：网络流行语系列第 67 期《网络流行语指南：67》，竖屏 1080×1920@30fps、38 s。
- 提案：`output/分镜提案-67.md` 三套——方案一「大字冲屏」38.0 s（选定）、方案二「问号脸小明历险记」38.5 s、方案三「《流行语观察》突发播报」42.0 s。
- 工程：`video67/`（根 `index.html` 为渲染入口）；成片：`output/67_final.mp4`；预览/总览/封面/交付说明见 `output/67_*`。
- 素材：HappyWan 首镜头 403 被拒（无 mp4、无扣费、批量未执行）；`video67/assets/` 仅 28 个 WAV + 4 个字体文件，全部画面为原生 HTML/CSS/GSAP 图形 → 也是"生成失败→图形兜底"的实测样例。
- 本轮验收（2026-12-25）：`verify_delivery.mjs` → PASS 22/23，0 失败、1 warning（41 条不阻断 warning）；最终 JSON `output/67_skill_acceptance.json`，人读清单 `output/67_skill验收清单.md`。
- 验收清单已核对：步骤、命令、路径、安全要求、check 数字与 67 成片的对应关系；并记录已知不一致（含 HappyWan 403；见 `references/67-case.md` 第 4 节）。
- 用户已确认结项（2026-12-25）：接受 PASS with notes；接受 41 条 warning 与 0.000 s 近黑首帧、不清理；人声/BGM/观感由用户本地试听确认；HappyWan 保持现状；不再重跑视频。交付说明 `output/67_交付说明.md` 已同步 warning 数与 HappyWan 403 结果。

## 9. 执行原则（防死规则）

- 主代理单线程推进；本轮不开子代理或最多 1 个只读整理子代理。
- 每步失败最多重试 1 次；异常立即保存进度并停止；不长时间 wait、不无限轮询。
- 不输出裸 `<think>`、空 `toolCallId`、连续重复 `0`。
- 不 `winget`、不重装 Node/ffmpeg、不改 `smoke-test/`、不破坏既有 skill。
- 每轮结束在验收清单与交付说明里写清"待用户确认"项，然后**停下等用户确认**，不主动继续。
