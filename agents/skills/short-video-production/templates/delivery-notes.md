# 《<片名>》交付说明

## 1. 一句话

<片名> 已完成：__ 秒 / 1080×1920 / 30 fps / H.264 + AAC，成片见 `output/<期号>_final.mp4`。

## 2. 交付物清单

| 文件 | 说明 |
| --- | --- |
| `output/<期号>_final.mp4` | 成片（高清、含音频） |
| `output/<期号>_preview.mp4` | 轻量预览（540×960） |
| `output/<期号>_preview_sheet.jpg` | 21 帧审核总览图 |
| `output/<期号>_preview_poster.jpg` | 竖版封面 |
| `output/<期号>_交付说明.md` | 本说明 |
| `output/<期号>_skill验收清单.md` | 验收清单 + 证据 |
| `output/<期号>_skill_acceptance.json` | 验收结果机器可读版 |
| `video<期号>/` | 可编辑 HyperFrames 工程（含素材） |
| `output/<期号>_timeline.json` | 时间线数据（可选） |

## 3. 成片规格（来自 ffprobe）

| 项 | 值 |
| --- | --- |
| 分辨率 | 1080×1920（9:16） |
| 帧率 / 帧数 / 时长 | 30 fps / ____ 帧 / __.___ 秒 |
| 视频编码 | H.264 High，yuv420p，~____ Mbps |
| 音频 | AAC 48 kHz 2 声道 __.___ 秒 |
| 文件大小 | __ 字节（__ MiB） |
| 全片解码 | `ffmpeg -f null -` 退出码 0 |

## 4. 内容与创意

- 词条/主题：__；成片结构：0–3 秒钩子 → … → 收尾互动。
- 事实来源（至少 2 个，带日期）：__
- 配音：音色 __，语速 __，7 段/__ 段口播，原始素材在 `assets/vo/vo_src/`。
- BGM 与 SFX：来源/合成方式、版权状态。

## 5. Skill 验收结果

- 验收命令与结果：PASS __/__（0 失败，__ warning）。
- 已知 warning 类别：__（逐类说明是否阻断）。
- 详见 `output/<期号>_skill验收清单.md`。

## 6. 已知限制与待用户确认

- 创意主观项（画面好看程度、梗是否好笑、音色是否合适）：__
- 技术限制（warning 是否可接受、check 缓存是否最新）：__
- 下一步仅两项可选：① 用户验收通过后结项；② 按反馈修改后重跑验收（本轮不主动继续）。

## 7. 复现入口

```powershell
$node = 'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
Set-Location E:\AI-system
& $node .agents\skills\short-video-production\scripts\verify_delivery.mjs --project video<期号> --final output\<期号>_final.mp4 --preview output\<期号>_preview.mp4 --sheet output\<期号>_preview_sheet.jpg --poster output\<期号>_preview_poster.jpg --expect-size 1080x1920 --expect-fps 30 --expect-duration __ --expect-frames ____ --expect-preview-size 540x960
```
