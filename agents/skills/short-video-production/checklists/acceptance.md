# 验收清单（可复制到 `output/<期号>_skill验收清单.md`）

> 用法：把 `<...>` 换成本期实际值。自动检查由 `scripts/verify_delivery.mjs` 给出证据；标 `[人工]` 的由人/代理看图或试听判定。
> 结论规则：**FAIL=任一阻断项失败**；`PASS`=无 FAIL；存在未解释的 WARN 时只能判 `PASS with notes`，且必须写明接受理由与用户确认状态。

## 0. 验收信息

| 项 | 值 |
| --- | --- |
| 期号 / 片名 | <期号> / 《<片名>》 |
| 验收日期 | 2026-__-__ |
| 验收对象 | `output/<期号>_final.mp4`（+ preview / sheet / poster / 交付说明） |
| 验收命令 / 脚本版本 | `scripts/verify_delivery.mjs`（short-video-production） |
| 验收结果文件 | `output/<期号>_skill_acceptance.json` |
| 最终结论 | PASS / PASS with notes / FAIL（待用户最终确认） |

## A. 交付物与成片规格（自动，阻断）

- [ ] `deliverable.final.exists`：成片存在，大小 > 0（实际：__ B / __ MiB）。
- [ ] `final.probe`：H.264（High，yuv420p）+ AAC 48 kHz 2ch；分辨率 1080×1920（或约定值）；fps 30；帧数 __；时长 __.___ s（误差 ≤ ±0.05 s）。
- [ ] `final.fullDecode`：`ffmpeg -f null -` 退出码 0、无解码错误。
- [ ] `deliverable.preview.exists` + `preview.probe`：预览规格符合（如 540×960、同 fps、同帧数），全片可解码。
- [ ] `deliverable.sheet.exists` + `sheet.probe`：总览图存在且为图片（如 1510×4206 mjpeg），帧数 = 21。
- [ ] `deliverable.poster.exists` + `poster.probe`：封面存在（如 1080×1920 mjpeg）。
- [ ] 交付说明存在且列出全部交付物、规格、已知限制（`output/<期号>_交付说明.md`）。
- [ ] 可选：成片/预览/封面文件名与编号正确、无临时文件混入交付清单。

## B. 工程 check（自动 + 人读原始报告）

- [ ] `check.report.ok = true`，`browserSkipped = false`（真实跑了浏览器检查）。
- [ ] 各节 `errors = 0`（lint / runtime / layout / motion / contrast / craft / audio / hdr；hdr 允许 `ok=undefined` 且 errors=0）。
- [ ] `check.report.zeroErrors = true`。
- [ ] warning 逐类列出并解释（不阻断但必须写）：
  - lint ____ 条：__________（例：gsap_tween_exceeds_duration / composition_file_too_large / timeline_track_too_dense / nested_structure_needs_subcomposition）
  - layout ____ 条：__________（例：outside_safe_zone）
  - craft ____ 条：__________（例：first_frame_empty / line_unread）
  - 其他：__________
- [ ] 报告时间晚于成片文件时间（或注明"自上次渲染后工程未改动"的证据）；若报告早于成片，FAIL 或重跑 check。
- [ ] 若交付说明/其它文档中的 warning 数字与原始报告不一致：以原始报告为准，并在验收清单记录差异。

## C. 密钥与安全（自动 + 人工规则，阻断）

- [ ] `security.secretsLoaded`：已从 `.env`/`.env.txt`/环境变量内部加载待检密钥值（实际：__ 个；不显示值）。
- [ ] `security.noSecretLeak`：扫描范围内无完整密钥命中（实际：__ 个文本文件 / __ MiB；跳过二进制 __ 个）。
- [ ] 人工确认扫描范围外（二进制/媒体/被跳过目录）不含密钥文本；文档、模板、脚本、日志、对话只出现变量名 `DASHSCOPE_API_KEY` 或占位符。
- [ ] 交付物未打包 `.env`/`.env.txt`/调试日志。
- [ ] 已知限制：脚本按完整密钥值匹配，不能证明"片段"零泄漏；规则层面仍需遵守 `references/security.md`。

## D. 视觉抽帧（人工看图，阻断）

- [ ] 总览图 21 帧全部过目：无黑帧、花屏、错位、裁切、遮挡、字幕重叠、明显错字（如发现，记录帧时间与问题）。
- [ ] 首帧/尾帧正常（注意 craft 的 `first_frame_empty` 若存在，确认是否可接受）。
- [ ] 关键信息（钩子、事实、金句、片尾）在抽帧中可见且与分镜一致。
- [ ] 用通用脚本重抽的总览与原总览帧数/尺寸一致（如 67：1510×4206、21 帧）；重抽只看稳定帧。
- [ ] 创意主观项（好不好看/好不好笑/音色是否合适）单列，交用户确认，不写"自动通过"。

## E. 声音（人工 + 自动，阻断/可降级）

- [ ] 成片音轨存在：AAC、48 kHz、2ch、时长与成片一致。
- [ ] 逐段试听/已知记录：人声清晰、无吞字漏读、BGM 不压人声、无爆音/长静音（如为无声版需在需求单约定并记录）。
- [ ] TTS 音色/语速与用户确认一致；样音确认记录存在（Gate 2）。
- [ ] 素材/音乐版权来源清楚；HappyWan 素材已本地落盘（不引用临时 URL）。

## F. 流程与文档（人工，按需阻断）

- [ ] 需求单/调研/文案/3 套分镜提案存在；提案含对比 + 推荐。
- [ ] Gate 1：用户确认了方案（记录日期与选择）；Gate 2：可预览工程/样音已确认（或注明用户授权合并在最终验收）。
- [ ] 交付说明与实际产物一致；已知不一致已列出。
- [ ] 进度/日志/`.tmp` 可追溯，关键命令可复现。
- [ ] 本轮未改既有 `hyperframes*` 等 skill、未改 `smoke-test/`、未 `npx`/`winget`/重装运行时（可用文件哈希/清单证明）。

## G. 判定与签字

- 自动项：`verify_delivery.mjs` 输出 `PASS x/y（0 失败，z warning）`；JSON 附后。
- 警告接受理由（逐条）：
  1. __________
- 阻断问题：无 / 列出（附截图路径、日志行）。
- 建议改进（非本轮范围）：__________
- 用户最终确认：待确认 / 通过 / 需修改（日期：____）。

## 附：验收命令（把 `<期号>` 等替换为实际值）

```powershell
$node = 'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
Set-Location E:\AI-system
& $node .agents\skills\short-video-production\scripts\verify_delivery.mjs --project video<期号> --final output\<期号>_final.mp4 --preview output\<期号>_preview.mp4 --sheet output\<期号>_preview_sheet.jpg --poster output\<期号>_preview_poster.jpg --expect-size 1080x1920 --expect-fps 30 --expect-duration <秒> --expect-frames <帧> --expect-preview-size 540x960 --json-out output\<期号>_skill_acceptance.json
```

退出码：0=无 FAIL（可含 WARN）；1=有 FAIL；2=用法/环境错误。先看 JSON 的 `summary` 与 `items[].status`，再看 console 输出。
