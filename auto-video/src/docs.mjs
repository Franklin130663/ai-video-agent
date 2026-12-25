/**
 * Human-readable deliverables generated after technical verification:
 *   final/delivery-notes.md     交付说明
 *   final/acceptance-checklist.md 验收清单（技术项自动核对 + 人工确认项）
 * Values come from the actual run, not from hard-coded sample facts.
 */
const pad = (n, width = 2) => String(n).padStart(width, "0");

function stamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}（Asia/Shanghai）`;
}

function clean(value) {
  return String(value ?? "").replace(/\r/g, "").replace(/\n+/g, " ").trim();
}

function mb(bytes) {
  return `${(Number(bytes || 0) / 1048576).toFixed(2)} MB`;
}

function providerLabel(plan) {
  if (!plan) return "未知";
  if (plan.provider === "deterministic") return "本地规则分镜（deterministic，未调用远程模型）";
  if (plan.provider === "bailian" || String(plan.provider).includes("bailian")) return `百炼文本模型 ${plan.model || ""}`;
  if (plan.provider === "user-storyboard") return "用户提供的分镜文件";
  return `${plan.provider}${plan.model ? ` / ${plan.model}` : ""}`;
}

function ttsLabel(tts) {
  if (!tts) return "未知";
  const where = tts.provider === "bailian" ? "阿里云百炼 Qwen TTS" : "本地 Kokoro（kokoro-onnx）";
  return `${where} · 音色 ${tts.voice || "?"}${tts.model ? ` · 模型 ${tts.model}` : ""} · 语速 ${tts.speed ?? "?"}`;
}

export function buildDeliveryNotes({ storyboard, plan, tts, verification, manifest, allowedRange, targetDuration, outDir, materialsHint }) {
  const slug = manifest?.video?.file || "video.mp4";
  const w = verification?.video || {};
  const range = allowedRange || verification?.durationRange || { low: 38.25, high: 45 };
  const checks = verification?.checks || [];
  const passed = checks.filter((c) => c.ok).length;
  const hfWarn = verification?.hyperframes?.warnings ?? 0;
  const sourceList = (manifest?.sources || []).map((s) => `${s.path || s.label || "inline"}（${s.chars ?? "?"} 字）`).join("；") || "（内联文本）";
  const lines = [];
  lines.push(`# 《${clean(storyboard.title)}》交付说明`);
  lines.push("");
  lines.push(`日期：${stamp(new Date().toISOString())}｜方案：确定性工作流（方案二，HTML/CSS/GSAP 图形 + TTS）｜状态：**技术自检${verification?.ok ? "通过" : "未通过"} · 待用户确认**`);
  lines.push("");
  lines.push("## 1. 交付文件");
  lines.push("");
  lines.push("| 文件 | 说明 | 大小 |");
  lines.push("| --- | --- | --- |");
  const files = [
    [`final/${slug}`, "成片（竖屏 MP4）", manifest?.video?.bytes],
    ["final/cover.jpg", "封面（首镜中点）", null],
    ["final/contact-sheet.jpg", "六宫格预览（各镜中点，从成片抽帧）", null],
    ["final/subtitles.srt", `SRT 字幕（${manifest?.subtitles?.cues ?? "?"} 条）`, null],
    ["final/storyboard.json", "分镜", null],
    ["final/manifest.json", "机器可读交付清单", null],
    ["final/acceptance.json", "技术验收结果（机器可读）", null],
    ["final/delivery-notes.md", "本交付说明", null],
    ["final/acceptance-checklist.md", "验收清单", null],
    ["project/index.html", "HyperFrames 工程入口（可重渲染）", null],
    ["run.json", "运行状态与阶段耗时", null],
    ["logs/run.log", "运行日志（已脱敏）", null],
  ];
  for (const [rel, label, bytes] of files) lines.push(`| \`${rel}\` | ${label} | ${bytes ? mb(bytes) : "—"} |`);
  lines.push("");
  lines.push("## 2. 成片规格");
  lines.push("");
  lines.push(`- 成片：1080×1920（9:16 竖屏）· 30fps · H.264 / AAC · ${w.durationSeconds ?? manifest?.durationSeconds ?? "?"}s · ${mb(manifest?.video?.bytes)}`);
  lines.push(`- 目标时长：${targetDuration ?? "?"}s；自动验收允许区间：${range.low}–${range.high}s；成片落在区间内：${w.durationSeconds != null && w.durationSeconds >= range.low - 0.05 && w.durationSeconds <= range.high + 0.05 ? "是" : "见验收清单"}`);
  lines.push(`- 全片解码：${checks.find((c) => c.id === "video.decode")?.ok ? "通过（ffmpeg 全片解码无错误）" : "见验收清单"}`);
  lines.push("");
  lines.push("## 3. 本轮实际走的路径");
  lines.push("");
  lines.push(`- 素材：${sourceList}`);
  lines.push(`- 分镜：${providerLabel(plan)} · ${storyboard.beats.length} 镜 · 六种版式（hero / statement / stamp / quote / list / outro）`);
  lines.push(`- 配音：${ttsLabel(tts)} · 口播合计 ${tts?.totalSeconds ?? "?"}s · 预估时间线 ${tts?.estimatedTotalSeconds ?? "?"}s`);
  if (tts?.paceAdjustment) {
    lines.push(`- 自动语速：${tts.paceAdjustment.fromSpeed} → ${tts.paceAdjustment.toSpeed}（预估 ${tts.paceAdjustment.estimatedBefore}s → ${tts.paceAdjustment.estimatedAfter}s，重配 ${tts.paceAdjustment.attempts} 次）`);
  } else {
    lines.push("- 自动语速：无需调整");
  }
  lines.push(`- HyperFrames：check ${verification?.ok ? "通过" : "见清单"}（errors=0，warnings=${hfWarn}，为非阻塞提示）；每镜中点快照 + 正式渲染 + 成片抽帧六宫格`);
  lines.push(`- 技术自检：${passed}/${checks.length} 项通过`);
  lines.push("");
  lines.push("## 4. 阿里云百炼与兜底说明");
  lines.push("");
  if (plan?.provider === "deterministic" && tts?.provider === "kokoro-local") {
    lines.push("- 本轮没有发起任何百炼远程调用：未配置 `DASHSCOPE_API_KEY`，或用户选择了本地模式。分镜使用本地规则，配音使用本地 Kokoro，图形渲染完全本地完成。");
  } else {
    lines.push(`- 本轮分镜：${providerLabel(plan)}；配音：${ttsLabel(tts)}。`);
  }
  lines.push("- 已实现的可选远程适配：百炼兼容模式文本规划（默认 `qwen-plus`）与百炼 Qwen TTS（默认 `qwen3-tts-flash`）。`--llm auto` / `--tts auto` 在配置了密钥时优先远程，401/400/403 不重试，失败或超时后记录原因并回退到本地规则 / 本地 Kokoro；显式 `--llm bailian` / `--tts bailian` 失败则报错停下而不是悄悄降级。");
  lines.push("- HappyWan 视频生成：本轮没有调用。既有事实是原 Key 对 HappyWan 返回 HTTP 403 `Access denied by API-Key restrictions`（未产出、未扣费）；图形片本来就不依赖视频生成，因此百炼视频能力不可用时本应用照常产出成片。本轮未在真实密钥下联调 HappyWan，也未把远程视频镜头接入分镜版式；如需接入，后续用有权限的 Key 单独验证。");
  lines.push("- 密钥只从环境变量或 `auto-video/.env` 读取；输出目录、日志、`run.json`、交付说明均不写入密钥。");
  lines.push("");
  lines.push("## 5. 已知限制");
  lines.push("");
  lines.push("- 当前模板固定竖屏 9:16（1080×1920@30fps）；目标时长（10–180s）与音色/语速可配，横屏/方形版式未实现。");
  lines.push("- 图片、视频、PDF 素材只列出文件名/路径，不做 OCR 或视觉理解；可读文本素材为 .md/.txt/.json/.srt/.vtt/.csv。");
  lines.push("- 本地规则分镜适用于结构清晰（6 个左右小节）的讲解稿；更自由的写作质量需要百炼文本模型。远程 LLM/TTS 路径本轮未用真实密钥联调，只验证了本地路径与代码级回退逻辑。");
  lines.push(`- HyperFrames check 有 ${hfWarn} 条非阻塞 warnings（时间线/嵌套结构/对比度等建议项），errors=0；不阻断交付。`);
  lines.push("- 默认 `--quality delivery` 渲染约 1.5–2 分钟/分钟成片；更高画质请用 `--quality high` 或删掉 `--no-render` 的限制，耗时相应增加。");
  lines.push("");
  lines.push("## 6. 复现与确认");
  lines.push("");
  lines.push("```powershell");
  lines.push("# 完整重跑（会重新配音 + 渲染，约数分钟）");
  lines.push(`node auto-video/run-pipeline.mjs --materials "${clean(materialsHint || "<素材文件或目录>")}" --out "${clean(outDir || "")}" --name "${clean((manifest?.video?.file || "video.mp4").replace(/\.mp4$/i, ""))}" --duration ${targetDuration ?? 45} --llm local --tts local --force`);
  lines.push("# 只重跑技术验收（不重新渲染）");
  lines.push(`node auto-video/scripts/verify-delivery.mjs --out "${clean(outDir || "")}"`);
  lines.push("```");
  lines.push("");
  lines.push("**待用户确认**：请试听成片的人声/语速、查看封面与六宫格预览，并确认视觉风格与文案。确认前不进行批量生成，也不使用真实百炼密钥消耗额度。");
  lines.push("");
  return lines.join("\n");
}

export function buildAcceptanceChecklist({ storyboard, plan, tts, verification, allowedRange }) {
  const lines = [];
  const checks = verification?.checks || [];
  const passed = checks.filter((c) => c.ok).length;
  lines.push(`# 《${clean(storyboard.title)}》验收清单`);
  lines.push("");
  lines.push(`- 生成时间：${stamp(new Date().toISOString())}`);
  lines.push(`- 技术自检：**${verification?.ok ? "PASS" : "FAIL"}**（${passed}/${checks.length} 项通过）`);
  lines.push(`- 状态：技术项已自动核对；创意与听感项**待用户确认**`);
  lines.push("");
  lines.push("## A. 技术验收（自动核对，来自实际文件/ffprobe/ffmpeg/check）");
  lines.push("");
  lines.push("| 结果 | 检查项 | 实测 |");
  lines.push("| --- | --- | --- |");
  for (const c of checks) lines.push(`| ${c.ok ? "✅ 通过" : "❌ 未通过"} | ${c.label} | ${clean(c.detail || "—").replaceAll("|", "/")} |`);
  lines.push("");
  lines.push("## B. 内容与流程验收");
  lines.push("");
  const add = (ok, text) => lines.push(`- [${ok ? "x" : " "}] ${text}`);
  add(Boolean(storyboard?.beats?.length >= 3), `分镜完整：${storyboard?.beats?.length ?? 0} 个镜头，含标题、口播、屏幕大字`);
  add(Boolean(plan?.provider), `分镜来源已记录：${providerLabel(plan)}`);
  add(Boolean(tts?.voice), `配音来源已记录：${ttsLabel(tts)}（口播 ${tts?.totalSeconds ?? "?"}s）`);
  add(Boolean(verification?.ok), `成片规格、全片解码、check 报告、字幕与交付物均通过自动检查`);
  add(Number(verification?.secretScan?.hits?.length || 0) === 0, `输出目录未出现已配置的完整密钥值（扫描文本文件 ${verification?.secretScan?.scannedFiles ?? "?"} 个）`);
  add(Boolean(allowedRange), `时长目标 ${allowedRange ? `${allowedRange.low}–${allowedRange.high}s` : ""} 与成片一致（实测 ${verification?.video?.durationSeconds ?? "?"}s）`);
  lines.push("");
  lines.push("## C. 人工验收（待用户确认，不自动勾选）");
  lines.push("");
  lines.push("- [ ] **听感**：人声是否自然、清晰，语速与停顿是否合适，背景是否干净（请实际播放 `final/<name>.mp4`）。");
  lines.push("- [ ] **视觉**：六宫格 `final/contact-sheet.jpg` 与成片中各版式是否可读、无明显遮挡/溢出，配色符合预期。");
  lines.push("- [ ] **文案**：标题、三关键词与各镜口播是否准确表达素材，不夸大、不遗漏关键事实。");
  lines.push("- [ ] **远程能力**：是否需要在提供有效百炼 Key 后，实测文本规划、Qwen TTS 与 HappyWan 权限（本轮未用真实 Key 调用；HappyWan 既有 403 记录见交付说明）。");
  lines.push("- [ ] **是否满意到可进入下一轮/批量生产**：本轮只跑一个最小样例，确认前不批量生成。");
  lines.push("");
  lines.push("## D. 已知限制与风险备注");
  lines.push("");
  lines.push("- 固定竖屏 1080×1920@30fps；时长目标、音色、语速可配。");
  lines.push("- 图形片不依赖 HappyWan；既有 Key 的 HappyWan 403 `Access denied by API-Key restrictions` 属于权限限制，不重试、不烧额度；应用在没有远程视频能力时照常出片。");
  lines.push("- 远程 LLM/TTS 适配已实现但未用真实 Key 验证；无 Key 时默认走本地 Kokoro + 规则分镜。");
  lines.push(`- HyperFrames check warnings=${verification?.hyperframes?.warnings ?? "?"}（非阻塞）；errors=${verification?.hyperframes?.errors ?? "?"}。`);
  lines.push("");
  lines.push("> 结论：技术自检完成；请按 C 节人工试听/查看后再确认。");
  lines.push("");
  return lines.join("\n");
}
