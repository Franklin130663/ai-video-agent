# 端到端流程（Gate 制）

> 默认输出竖屏 9:16、1080×1920、30 fps、30–45 秒的"Hook → 信息 → 爆点 → 记忆点 → 互动"式短视频。
> 每一阶段都有可交付物和停止点；**Gate 未过不进入下一阶段**。

## 0. 适用场景与参数

| 场景 | 典型时长 | 文案重心 | 视觉建议 |
| --- | --- | --- | --- |
| 知识科普 | 30–60 s | 反常识钩子 → 3 个事实 → 总结 | 大字 + 示意图 + 数据卡 |
| 微课 / 教学 | 40–90 s | 一个问题 → 分步讲解 → 小练习 | 步骤编号、进度条、要点高亮 |
| 小故事 | 30–60 s | 冲突 → 转折 → 寓意 | 角色/场景插画、分镜子幕 |
| 广告宣传 | 15–30 s | 痛点 → 产品卖点 → 行动号召 | 品牌色、产品特写、口播+字幕 |
| 网络流行语 | 30–45 s | 起源 → 传播节点 → 真实用法/误区 → 金句收尾 | 大字冲屏、色块硬切、网感配色 |

**默认输入**：词条/主题、系列名与期号、文案要求（语气/受众/禁忌/必须出现的事实）、画幅与时长、音色偏好、素材、预算。
把这些写入 `templates/brief.md` → `output/<期号>_需求单.md`；缺项用默认值并在交付说明写明假设。

## 1. 调研素材

- 先列出要回答的 3–5 个问题（是什么、从哪来、谁把它带火、怎么用、常见误解）。
- 每个事实记录：来源 URL、发布日期、原文关键句；**至少 2 个独立来源**交叉验证。
- 区分"已确认事实 / 当事人声称 / 网友玩梗"；不把梗当权威，不编造人物/界面/截图。
- 对真实人物、品牌、歌曲、比赛，素材只用**标注来源的占位卡**或原创图形，不伪造真实界面/真人。
- 把调研结果写到 `output/<期号>_调研.md`（要点 + 来源 + 悬而未决的问题）。

## 2. 写文案

- 一句话立意；3 秒内抛出钩子（问题 / 反差 / 大字冲击）。
- 口播稿按"念出来"写：短句，每句 8–16 字；中文语速参考 **4.4–4.9 字/秒**，据此估算每段时长。
- 字幕稿可与口播稿略有不同：更短、更硬、更可视化；给关键词做高亮标记（如 `【67】`）。
- 每段给出目标时长并保证合计等于成片时长；数字/英文写清读法（如 "six seven"）。
- 写完自检：错别字、事实与调研一致、无侵权/侮辱/露骨表述、结尾有记忆点或互动问题。

## 3. 三套分镜提案（Gate 1）

- 用 `templates/storyboard-proposal.md` → `output/分镜提案-<期号>.md`。
- 三套必须真有差异：概念/视觉/节奏至少两项不同，分别写清：一句话概念、视觉规范（色板/字体/动效）、逐镜头时间表（时间必须闭合）、字幕稿、口播稿、素材清单、HappyWan 成本与降级方案。
- 附三套对比表 + 明确推荐（如"工程量最小、竖屏冲击最强、最快到可预览工程"）。
- **停止点**：请用户选 1 套 / 提修改意见。未确认前不批量生成素材、不批量 TTS、不渲染成片。

## 4. TTS 配音与配乐

1. 先出 2–3 个短样音（同一句 3–5 秒）让用户选音色和语速；不要把全片一次性批量合成。
2. 按最终口播稿分段合成，每段单独 WAV（如 `vo1.wav … voN.wav`），命名与分镜段号一致。
3. 合成后逐段核对：文本是否完整、有无吞字/漏读/多读、数字与英文读法、时长误差。
4. 语速调整与后处理（统一采样率/声道、`atempo` 微调、去首尾静音）写进可复现脚本；原始文件保留在 `assets/vo/vo_src/`。
5. BGM 与 SFX：优先用本地确定性合成（无版权风险）或已授权曲库；BGM 音量压在人声之下（约 −18 至 −22 dB 相对人声，按实际混音试听调整），片尾淡出。
6. 本机 HyperFrames CLI `tts` 仅列部分 Kokoro 音色（`--list` 可查，如 `zf_xiaobei`、`af_heart`）；若指定音色不在列表，使用上游 TTS 或复用已落盘 WAV，并在交付说明中写明实际来源。

## 5. 图形 / 工程搭建

- 优先原生 HTML/CSS/GSAP 的排版、色块、图标、数据卡（便宜、可控、可快速改）。
- 只有"实拍感/角色/复杂场景"镜头才用 HappyWan；竖屏镜头列表见 `templates/happywan-shots.template.json`。**HappyWan 被拒（403）或首镜头不可用时直接改用原生图形，不阻塞全片**；67 就是全部画面由 HTML/CSS/GSAP 完成、无 HappyWan 素材的实例。
- 工程是标准 HyperFrames 项目：`index.html` + `meta.json` + `assets/`；根 `index.html` 是渲染入口；任何 `scripts/index.html` 旧副本不参与渲染。
- 大字/字幕遵守安全区；字幕块硬收尾（opacity 0 + visibility hidden），避免残留。
- 一个根时间线注册在 `window.__timelines["<composition-id>"]`，paused；场景子时间线不要 paused；全部确定性（无 `Date.now()`/`Math.random()`/网络请求）。
- 修改 `video67/AGENTS.md`/`CLAUDE.md` 里的 `npx` 示例**不要照抄**，按本 skill 的 `references/hyperframes-cli.md` 用 `node ... plugin-cli.mjs`。

## 6. check 与 snapshot

```powershell
# 在工程目录（如 E:\AI-system\video67）下；先按 references/hyperframes-cli.md 设好 PATH 与环境变量
$node = 'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
& $node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs check --json | Out-File -Encoding utf8 ..\.tmp\<期号>_check.json
& $node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs snapshot --at 1,4,10,18,22,28,34,37 --out ..\.tmp\<期号>_snaps
```

- `check` 必须 **0 errors**；warning 逐类记录并判断是否可接受（不能只看 `ok=true`）。
- `snapshot` 抽关键时间点，**用看图工具实际看帧**，然后才渲染。
- 不要反复跑 `doctor` / `renderReady` 空转；环境探测一次即可。

## 7. 渲染

```powershell
& $node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs --script ..\.agents\skills\short-video-production\scripts\hf-run.mjs render -o ..\output\<期号>_final.mp4 --fps 30 --quality delivery
```

- 渲染前确认 `check` 通过、帧已看过；渲染后以 ffprobe 实测为准。
- 渲染耗时参考：67（38 秒 / 1140 帧 / delivery / 30 fps）约 **2 分 28 秒**。
- 渲染日志重定向可能是 UTF-16/混合编码；用 `Get-Content -Encoding utf8` 或 Node 解码读取。

## 8. 预览与总览图

- 预览：从成片缩放得到 `output/<期号>_preview.mp4`（540×960 或 720×1280，H.264 + AAC）；封面从成片抽一帧（竖版 1080×1920）。
- 总览图：`scripts/contact_sheet.py` 抽 21 帧并拼版；然后看图检查黑帧/花屏/遮挡/错位。
- 抽帧时刻应覆盖每个段落的"稳定帧"（避开纯转场瞬间）；67 的 21 个时刻见 `references/67-case.md`。

## 9. 验收（Gate 3）

- 运行 `scripts/verify_delivery.mjs`，保存 JSON 到 `output/<期号>_skill_acceptance.json`，据此写 `output/<期号>_skill验收清单.md`。
- 核对：规格/音频/全片解码、check 报告 0 errors、报告与成片时间关系、密钥泄漏扫描、视觉抽帧、已知 warning 说明。
- 把"技术验收结果"和"创意主观项"分开写：机器只能证明规格与规则，好不好看/好不好笑由用户确认。
- **本轮结束停下等用户确认**，不主动继续修改或开新工作。

## 10. 最小命令序列（新一期）

```powershell
# 0) 环境（一次）
$env:Path += ';E:\AI-system\bin'
$env:HYPERFRAMES_FFMPEG_PATH = 'E:\AI-system\bin\ffmpeg.exe'
$env:HYPERFRAMES_FFPROBE_PATH = 'E:\AI-system\bin\ffprobe.exe'
$node = 'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
Set-Location E:\AI-system

# 1) HappyWan 接口验证（只读探针，不打印密钥）
& $py scripts\happywan_probe.py

# 2) 首镜头小成本验证 → 仅在成功后批量（详见 references/happywan.md）；403 则停、转图形兜底
& $py scripts\happywan_generate.py --batch scripts\happywan_shots.json --only s01_hook
& $py scripts\happywan_generate.py --batch scripts\happywan_shots.json

# 3) 工程 check / snapshot（见第 6 节）
# 4) 渲染（见第 7 节）

# 5) 验收（在 E:\AI-system 下）
& $node .agents\skills\short-video-production\scripts\verify_delivery.mjs --project video<期号> --final output\<期号>_final.mp4 --preview output\<期号>_preview.mp4 --sheet output\<期号>_preview_sheet.jpg --poster output\<期号>_preview_poster.jpg --expect-size 1080x1920 --expect-fps 30 --expect-duration <秒> --expect-frames <帧> --expect-preview-size 540x960 --json-out output\<期号>_skill_acceptance.json
```

`$py` 用带 Pillow 的 Python（DSH 自带或项目虚拟环境均可；仅 HappyWan 脚本只需标准库 + ffprobe）。
