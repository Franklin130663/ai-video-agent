# HappyWan 使用方式与注意事项

> HappyWan 走阿里云百炼（DashScope）**业务空间专属域名**，不是公共 `dashscope.aliyuncs.com`。
> 仓库已有可复用脚本：`scripts/happywan_probe.py`（只读探针）与 `scripts/happywan_generate.py`（生成）。

## 1. 密钥与端点（只引变量名）

- 密钥变量名：`DASHSCOPE_API_KEY`。用户说明其位于 `E:\AI-system\.env`；生成脚本默认还会读 `.env.txt`。
- 读取优先级（两个脚本一致）：已存在的环境变量 `DASHSCOPE_API_KEY` → 脚本内部读 env 文件；生成脚本可用 `--env-file` 或 `HAPPYWAN_ENV_FILE` 只传**路径**。
- **严禁**：在对话、命令回显、stdout 重定向、日志、文档、脚本示例里打印 key 或其片段；不要把 key 拼进 URL/命令行参数；不要 `Get-Content .env` 后直接输出。
- 需要确认 key 是否存在时，只打印"已加载 / 缺失"；`happywan_generate.py` 缺失 key 会以退出码 2 直接退出、不发任何请求。
- 端点：`--host` / `HAPPYWAN_HOST`、`--workspace` / `HAPPYWAN_WORKSPACE_ID`、`--region` / `HAPPYWAN_REGION`；默认业务空间域名写在脚本内（非密钥）。不要换成公共域名。

## 2. 先验证接口（一次即可）

```powershell
Set-Location E:\AI-system
& $py scripts\happywan_probe.py              # 默认：GET 一个随机任务 UUID，验证 host + 鉴权
& $py scripts\happywan_probe.py --models     # 只读列出该 key 可见的模型 ID
```

- 探针只读、不创建任务、不产生费用；输出只保留白名单字段（code/message/request_id/models_count/HTTP 状态），永不打印 header 或原始响应体。
- 判定：能返回鉴权类结果（而非 DNS/域名错误）即说明 host 可达、Key 与 workspace 绑定；`--models` 看到目标模型只说明模型在全局目录里。**探针通过 ≠ 有权调用生成模型**：67 实测探针 200、目录有 `happywan`，但首镜头 POST 仍返回 HTTP 403 `AccessDenied`（`Access denied by API-Key restrictions.`）。所以"接口验证完成"之后仍必须先出首镜头。把结论（日期、host 是否匹配、models_count、首镜头结果）记入交付说明。
- 失败最多重试 1 次；还失败就停下修端点/鉴权，不要循环探针。`--bogus` 仅用于排查端点是否真的做鉴权，`--header` 增加状态码显示，日常不用。

## 3. 先出首镜头（成本闸门）

```powershell
# 只生成一个 2–3 秒镜头，确认风格、画幅、动作后再批量
& $py scripts\happywan_generate.py --batch scripts\happywan_shots.json --only s01_hook_collision
```

- 首镜头检查项：9:16、分辨率/时长符合、主体与配色正确、没有乱码/水印/不需要的字幕、运动幅度可接受。
- 首镜头不通过：最多修正一次提示词再生成（单次运行最多 2 次提交，见下）；仍不通过就改用原生 HTML/CSS 图形镜头，别继续烧钱。
- **403 `AccessDenied` 是确定性失败，不要重试**：说明 Key 的"访问模型范围"不包含 `happywan`（或 RAM/业务空间权限不足）。不要换 `happywan-prime`、换 host 或再跑批量碰运气；修权限是用户在百炼控制台的操作。失败后把 `state.json`、`report.md` 留档，然后走图形兜底。
- 也可以单条调用：`& $py scripts\happywan_generate.py --prompt "<提示词>" --duration 3 --out output\happywan\hook.mp4`。

## 4. 批量生成

```powershell
& $py scripts\happywan_generate.py --batch scripts\happywan_shots.json
```

- 批量文件是**顶层 JSON 数组**，模板见 `templates/happywan-shots.template.json`：

```json
[
  { "name": "s01_hook", "duration": 3, "out": "output/happywan/s01_hook.mp4", "prompt": "Vertical 9:16 ..." }
]
```

- 常用参数：`--resolution`（默认 `1080P`，取 `HAPPYWAN_RESOLUTION`）、`--ratio`（默认 `9:16`）、`--duration`（默认 3，可被每条 shot 覆盖）、`--audio false`（默认关闭）、`--only a,b`（只跑指定 name）、`--max-submits 1`（更保守）、`--poll-sec`（默认 10）、`--timeout-sec`（默认 900）、`--model`（默认 `happywan`，取 `HAPPYWAN_MODEL`）、`--state`（默认 `output/happywan/state.json`）。
- `--out` 路径相对**当前工作目录**；在 `E:\AI-system` 下运行，输出统一放 `output/happywan/`，文件名与分镜镜头一一对应。
- 提示词写法（参考 67 的 14 条镜头）：
  - 开头写 `Vertical 9:16`、风格（bold flat graphic / kinetic typography / vector poster）、时长感觉（2–4 秒一个动作）。
  - 写清主体、动作顺序、构图、主色 HEX（如 electric blue #2B4BFF / lemon yellow #FFE500 / neon pink #FF3D9A / black）、硬切、无渐变。
  - 结尾常写：`No people` 或 `No real faces`、`no watermark`、`no subtitles`，避免模型自作主张加水印/字幕。
  - 一个镜头只讲一件事；同一角色/系列跨镜头沿用同一套风格描述，保持统一。
  - **建议**：关键中文文案尽量在 HTML 里叠加，不完全依赖模型生成的中文字形（模型文字可能有错字/变形）；67 的若干镜头提示词直接要求了大字，需逐条抽帧核对。
- 批量前先看 `output/happywan/state.json` 与 `output/happywan/` 里已有成功文件，避免重复生成已有镜头。

## 5. 落盘防 URL 过期

- 生成脚本自己完成"提交 → 轮询 → 下载 → 落盘"，**不把任务 URL 当素材用**。成功结果立即写入 `--out` 并在 `state.json` 记录本地路径、任务 ID、状态、ffprobe 核验结果。
- 下载采用原子替换（临时文件 → `os.replace`），中断不会留下半个 mp4 冒充成功。
- 永远引用本地落盘文件（`video67/assets/` 或 `output/happywan/` 里的 mp4），不要把远端临时链接写进 HTML、交付说明或脚本。
- 下载后脚本会 ffprobe 核验：时长与请求值差超过 0.75 s 会告警；竖屏检查 `height > width`；分辨率不符会提示。看到告警要人工判断该镜头是否可用。

## 6. 成本控制清单

- 单次运行 **最多 2 次 POST**（`--max-submits` 只能 1–2，默认 2）；只有 429/5xx/网络类瞬时失败才可能用掉第 2 次；401/403/400 等确定性失败不重试。
- 先探针（免费只读）→ 再 `--only` 首镜头 → 再批量；不要为了"多试几个版本"批量重跑。
- 优先短时长（2–3 秒/镜头），`audio=false`，只对必须"动起来/有实拍感"的镜头用 HappyWan；其余用 HTML/CSS 图形与文字（0 成本）。
- 单价按阿里云百炼当期计费，本 skill 不写死金额；如需预算上限，用"最多生成条数 × 时长"在需求单里约束，超预算先停下问用户。
- 超时不空等：脚本 `--timeout-sec` 上限 900 秒、轮询间隔 10 秒；超时/失败超过重试上限就降级为图形镜头，不无限轮询。
- 已成功镜头复用本地文件；不为同一镜头重复生成，除非用户明确要求重做。

## 7. 67 样例对照

- 计划：`scripts/happywan_shots.json` 定义 **14 个候选镜头**（2–4 秒，总 36 秒）：s01 钩子碰撞、s02 "不是六十七/ six seven"、s03 "没有含义"、s04 黑胶唱片、s05 LaMelo Ball 身高尺、s06 餐厅、s07 罚写、s08 主机、s09 年度词盖章、s10 热榜、s11 庆祝、s12 跨服警报、s13 三句话、s14 片尾；每个镜头写 `out: output/happywan/<name>.mp4`。
- 实际结果（2026-12-25，`output/happywan/report.md`）：探针验证通过（Key 与默认 workspace 端点匹配；模型目录含 happywan）；**首镜头 `s01_hook_collision` 的 1 次创建请求（1080P / 9:16 / 3s / audio=false）→ HTTP 403 `AccessDenied`**，无 `task_id`、未创建任务、未生成视频、未扣费。`submissions_total=2`（含 legacy 1 次 + 本次 1 次），`state.json` 的 `status=blocked_api_key_model_scope`，`shots.s01_hook_collision.ok=false`。**批量未执行，`output/happywan/` 只有 `state.json` 与 `report.md`，没有任何 mp4。**
- 因此 **67 成片没有使用 HappyWan 素材**：`video67/assets/` 只有 28 个 `.wav`（配音/BGM/SFX）、4 个字体文件（3 个 `.ttf` + 1 个 `.ttc`）；所有画面都是原生 HTML/CSS/GSAP 图形、大字与色块。这正是"生成被拒 → 不盲重试 → 图形兜底"的降级样例，最终仍交付 38.0 s 成片。
- 恢复条件（需要用户操作）：在百炼控制台把该 Key 的访问模型范围改为全部或加入 `happywan`，或换一把有权限的 Key（不要贴到对话/命令/日志），然后只重跑 `--only s01_hook_collision --max-submits 1` 验证；仍 403 就把 `request_id` 交阿里云工单，不再盲试。
- 本轮验收不重新调用 HappyWan（避免费用与密钥外泄风险；首镜头 403 是确定性失败，重试无意义），只核对报告、state 与批量清单结构。
- 用户已确认（2026-12-25）：保持现状——不重试、不批量生成；记录为"探测通过但生成受限，图形兜底"的已知情况。
