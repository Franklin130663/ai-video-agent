import { AppError } from "./errors.mjs";

const LAYOUT_DEFAULTS = {
  hero: { kicker: "先别划走", title: "这件事，没那么简单。" },
  statement: { kicker: "划重点", title: "看懂这三点，再做判断。" },
  stamp: { kicker: "拆开来看", title: "拆开来看，就看这三件事。" },
  quote: { kicker: "记住这句话", title: "让你安心的，从来不是表面。" },
  list: { kicker: "马上能用", title: "下次遇到，先看这三样。" },
  outro: { kicker: "轮到你了", title: "别被表面，偷走了判断。" },
};
const FALLBACK_KEYWORDS = ["看事实", "看行动", "看边界"];
const STOP_WORDS = new Set([
  "这个", "那个", "我们", "你们", "他们", "她们", "什么", "不是", "就是", "可以", "如果", "因为", "所以", "但是",
  "一个", "没有", "自己", "时候", "事情", "真的", "其实", "以及", "或者", "不要", "不会", "你的", "我的", "他的",
  "这些", "那些", "这样", "那样", "已经", "还是", "只是", "而是", "然后", "而且", "一定", "可能", "应该", "需要",
  "为什么", "怎么样", "是不是", "有没有", "是否", "让你", "把你", "把你", "我们", "他们", "开始", "看起来",
]);

export function charCount(value) {
  return [...String(value ?? "")].length;
}

export function clipText(value, max) {
  const chars = [...String(value ?? "")];
  if (chars.length <= max) return chars.join("");
  return `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

function cleanInline(value, max = Infinity) {
  let text = String(value ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/^\s*(?:[-*+]|\d+[.)、])\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (Number.isFinite(max)) text = clipText(text, max);
  return text;
}

export function splitKeywords(raw) {
  const list = Array.isArray(raw)
    ? raw.map((item) => cleanInline(item))
    : String(raw ?? "")
        .split(/[,，、/|｜;；\s]+/)
        .map((item) => cleanInline(item));
  const out = [];
  for (const word of list) {
    const w = cleanInline(word, 6);
    if (w && !out.includes(w)) out.push(w);
    if (out.length >= 3) break;
  }
  return out;
}

function normaliseKeywords(raw, pad = FALLBACK_KEYWORDS) {
  const words = splitKeywords(raw);
  let i = 0;
  while (words.length < 3) words.push(pad[i++ % pad.length]);
  return words.slice(0, 3);
}

/** Parse the optional "## kicker / 标题：… / 口播：…" material format. */
export function parseStructuredBrief(text) {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n");
  const meta = { title: "", series: "", episode: "", keywords: "", heroMark: "", heroLabel: "", notes: [] };
  const sections = [];
  let current = null;

  const assignMeta = (key, value) => {
    const k = key.trim().toLowerCase();
    const v = cleanInline(value);
    if (!v) return;
    if (["标题", "title"].includes(k) && !meta.title) meta.title = v;
    else if (["系列", "series"].includes(k)) meta.series = v;
    else if (["集数", "episode", "期数"].includes(k)) meta.episode = v;
    else if (["关键词", "keywords", "keyword"].includes(k)) meta.keywords = v;
    else if (["主角词", "heromark", "hero-mark"].includes(k)) meta.heroMark = v;
    else if (["副标题", "herolabel", "hero-label"].includes(k)) meta.heroLabel = v;
    else meta.notes.push(`${key}：${v}`);
  };
  const assignSection = (key, value) => {
    const k = key.trim().toLowerCase();
    const v = cleanInline(value);
    if (!v) return;
    if (["标题", "title"].includes(k)) current.title = v;
    else if (["口播", "narration", "文案", "script", "口播文案"].includes(k)) current.narration += (current.narration ? " " : "") + v;
    else if (["副标题", "kicker", "标签"].includes(k)) current.kicker = v;
    else current.narration += (current.narration ? " " : "") + `${key}：${v}`;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#\s+/.test(line) && !/^##\s+/.test(line)) {
      if (!current && !meta.title) meta.title = cleanInline(line.replace(/^#\s+/, ""));
      continue;
    }
    if (/^##\s+/.test(line)) {
      current = { kicker: cleanInline(line.replace(/^##\s+/, ""), 12), title: "", narration: "" };
      sections.push(current);
      continue;
    }
    const kv = line.match(/^([^:：]{1,12})[:：]\s*(.*)$/);
    if (kv && !/^https?$/.test(kv[1].trim())) {
      const key = kv[1].trim();
      const value = kv[2];
      if (current && /^(标题|title|口播|narration|文案|script|口播文案|副标题|kicker|标签)$/i.test(key)) {
        assignSection(key, value);
        continue;
      }
      if (!current && /^(标题|title|系列|series|集数|episode|期数|关键词|keywords?|主角词|hero-?mark|副标题|hero-?label)$/i.test(key)) {
        assignMeta(key, value);
        continue;
      }
    }
    if (/^---+$/.test(line)) continue;
    if (current) current.narration += (current.narration ? " " : "") + cleanInline(line);
    else if (!meta.notes) meta.notes.push(cleanInline(line));
    else meta.notes.push(cleanInline(line));
  }
  const structured = sections.length >= 3 && sections.filter((s) => s.narration.trim()).length >= 3;
  return { meta, sections, structured };
}

function extractTitle(text, fallback = "一分钟讲明白") {
  const lines = String(text ?? "").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^#\s+(.+)$/);
    if (h) return cleanInline(h[1], 28);
    const kv = line.match(/^(?:标题|title)[:：]\s*(.+)$/i);
    if (kv) return cleanInline(kv[1], 28);
  }
  return fallback;
}

function extractSentences(text) {
  const cleaned = String(text ?? "")
    .replace(/^#{1,6}\s+.*$/gm, "")
    .replace(/[*_`>]/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((item) => cleanInline(item.replace(/^\s*(?:[-*+]|\d+[.)、])\s+/, "")))
    .filter((item) => charCount(item) >= 4);
}

function inferKeywords(text, explicit) {
  const words = splitKeywords(explicit);
  if (words.length >= 3) return words.slice(0, 3);
  const counts = new Map();
  const sequences = String(text ?? "").match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const seq of sequences) {
    const chars = [...seq];
    for (let size = 2; size <= 4; size += 1) {
      for (let i = 0; i + size <= chars.length; i += 1) {
        const gram = chars.slice(i, i + size).join("");
        if (STOP_WORDS.has(gram)) continue;
        counts.set(gram, (counts.get(gram) || 0) + 1);
      }
    }
  }
  const ranked = [...counts.entries()]
    .filter(([word, count]) => count >= 2 && charCount(word) >= 2)
    .sort((a, b) => b[1] - a[1] || charCount(b[0]) - charCount(a[0]))
    .map(([word]) => word);
  for (const candidate of ranked) {
    if (words.length >= 3) break;
    if (words.some((word) => word.includes(candidate) || candidate.includes(word))) continue;
    words.push(clipText(candidate, 6));
  }
  let i = 0;
  while (words.length < 3) words.push(FALLBACK_KEYWORDS[i++ % FALLBACK_KEYWORDS.length]);
  return words.slice(0, 3);
}

function defaultKickers(count) {
  if (count === 3) return ["先别划走", "拆开来看", "轮到你了"];
  if (count === 4) return ["先别划走", "划重点", "马上能用", "轮到你了"];
  if (count === 5) return ["先别划走", "划重点", "拆开来看", "马上能用", "轮到你了"];
  return ["先别划走", "划重点", "拆开来看", "记住这句话", "马上能用", "轮到你了"];
}

/** Constants: story/writing limits that keep every layout readable. */
export const STORYBOARD_LIMITS = {
  minBeats: 3,
  maxBeats: 8,
  maxTitle: 30,
  maxKicker: 12,
  maxNarration: 160,
  maxKeyword: 6,
};

/**
 * Validate and normalise an arbitrary storyboard object. With clip=false,
 * overlong values are returned as errors instead of being truncated.
 */
export function validateStoryboard(input, { clip = false } = {}) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["storyboard must be a JSON object"], storyboard: null };
  }
  const beatsIn = Array.isArray(input.beats) ? input.beats : [];
  if (beatsIn.length < STORYBOARD_LIMITS.minBeats || beatsIn.length > STORYBOARD_LIMITS.maxBeats) {
    errors.push(`beats must contain between ${STORYBOARD_LIMITS.minBeats} and ${STORYBOARD_LIMITS.maxBeats} items`);
  }
  const keywords = normaliseKeywords(input.keywords);
  const series = clipText(cleanInline(input.series) || "一分钟讲明白", 14);
  const episode = clipText(cleanInline(input.episode) || "EP.01", 8);
  const title = cleanInline(input.title, clip ? 30 : Infinity) || "一分钟讲明白";
  if (charCount(title) > 30) errors.push(`title is longer than ${STORYBOARD_LIMITS.maxTitle} characters`);
  const heroMark = clipText(cleanInline(input.heroMark || keywords[0]), 4) || "故事";
  const heroLabel = clipText(cleanInline(input.heroLabel) || "先别急着下结论", 10);
  const kicks = defaultKickers(beatsIn.length);
  const beats = [];
  beatsIn.forEach((beat, index) => {
    if (!beat || typeof beat !== "object") {
      errors.push(`beat ${index + 1} must be an object`);
      return;
    }
    let titleText = cleanInline(beat.title, clip ? STORYBOARD_LIMITS.maxTitle : Infinity);
    let kickerText = cleanInline(beat.kicker, clip ? STORYBOARD_LIMITS.maxKicker : Infinity);
    let narrationText = cleanInline(beat.narration, clip ? STORYBOARD_LIMITS.maxNarration : Infinity);
    if (!titleText) titleText = kickerText || kicks[index % kicks.length];
    if (!kickerText) kickerText = kicks[index % kicks.length];
    if (!narrationText) errors.push(`beat ${index + 1} needs narration text`);
    if (charCount(titleText) > STORYBOARD_LIMITS.maxTitle) errors.push(`beat ${index + 1} title is too long (max ${STORYBOARD_LIMITS.maxTitle})`);
    if (charCount(kickerText) > STORYBOARD_LIMITS.maxKicker) errors.push(`beat ${index + 1} kicker is too long (max ${STORYBOARD_LIMITS.maxKicker})`);
    if (charCount(narrationText) > STORYBOARD_LIMITS.maxNarration) {
      errors.push(`beat ${index + 1} narration is too long (max ${STORYBOARD_LIMITS.maxNarration})`);
    }
    if (!clip && narrationText && charCount(narrationText) < 6) errors.push(`beat ${index + 1} narration is too short`);
    const rawId = String(beat.id || "").trim();
    const id = /^[a-z0-9][a-z0-9_-]{0,23}$/i.test(rawId) ? rawId : `beat-${index + 1}`;
    beats.push({ id, kicker: kickerText || kicks[index % kicks.length], title: titleText || `第 ${index + 1} 镜`, narration: narrationText });
  });
  return {
    ok: errors.length === 0,
    errors,
    storyboard: errors.length
      ? null
      : { title, series, episode, heroMark, heroLabel, keywords, beats },
  };
}

/** Validate or throw an AppError with stage "storyboard". */
export function normalizeStoryboard(input, { clip = false, source = "storyboard" } = {}) {
  const result = validateStoryboard(input, { clip });
  if (!result.ok) {
    throw new AppError(`${source} is invalid: ${result.errors.slice(0, 4).join("; ")}`, {
      code: "STORYBOARD_INVALID",
      stage: "storyboard",
      details: { errors: result.errors },
    });
  }
  return result.storyboard;
}

/** Deterministic materials -> storyboard. Works with no API key and no network. */
export function buildDeterministicStoryboard({ materialsText = "", title = "", keywords = "", series = "", episode = "", requirements = "", duration = 40, style = "collage" } = {}) {
  const parsed = parseStructuredBrief(materialsText);
  const finalTitle = cleanInline(title, 28) || parsed.meta.title || extractTitle(materialsText) || "一分钟讲明白";
  const finalKeywords = normaliseKeywords(keywords || parsed.meta.keywords, inferKeywords(materialsText, keywords || parsed.meta.keywords));
  const finalSeries = cleanInline(series, 14) || cleanInline(parsed.meta.series, 14) || "一分钟讲明白";
  const finalEpisode = cleanInline(episode, 8) || cleanInline(parsed.meta.episode, 8) || "EP.01";
  const heroMark = clipText(cleanInline(parsed.meta.heroMark) || finalKeywords[0], 4);
  const heroLabel = clipText(cleanInline(parsed.meta.heroLabel) || "先别急着下结论", 10);
  const target = Math.max(10, Math.min(180, Number(duration) || 40));

  if (parsed.structured) {
    const beats = parsed.sections.slice(0, STORYBOARD_LIMITS.maxBeats).map((section, i) => ({
      id: `beat-${i + 1}`,
      kicker: clipText(section.kicker || LAYOUT_DEFAULTS[layoutFor(i, parsed.sections.length)].kicker, STORYBOARD_LIMITS.maxKicker),
      title: clipText(cleanInline(section.title), STORYBOARD_LIMITS.maxTitle) || clipText(section.kicker, STORYBOARD_LIMITS.maxTitle),
      narration: clipText(cleanInline(section.narration), STORYBOARD_LIMITS.maxNarration),
    }));
    return normalizeStoryboard({ title: finalTitle, series: finalSeries, episode: finalEpisode, heroMark, heroLabel, keywords: finalKeywords, beats });
  }

  // Fallback for ordinary prose: a generic 6-beat explainer built around the
  // supplied title, keywords and whichever source sentences fit a short beat.
  const beats = 6;
  const kickers = defaultKickers(beats);
  const budgetTotal = Math.max(60, Math.round((target - 0.63 * beats) * 4.5));
  const perBeat = Math.max(18, Math.floor(budgetTotal / beats));
  const sentences = extractSentences(materialsText);
  const sentence = (i, max) => {
    const raw = sentences[Math.min(i, Math.max(0, sentences.length - 1))] || "";
    const clean = cleanInline(raw, max);
    return clean.replace(/[。；;，,、]$/, "");
  };
  const fill = (primary, fallback) => {
    let text = primary;
    if (charCount(text) < 12) text = `${text}，${fallback}`;
    return clipText(text, Math.max(28, perBeat + 8));
  };
  const [k0, k1, k2] = finalKeywords;
  const topic = clipText(finalTitle.replace(/[？?！!。.]$/g, ""), 12);
  const narrations = [
    fill(sentence(0, perBeat), "先别急着下结论，这件事没那么简单"),
    fill(sentence(1, perBeat), `看懂${k0}和${k1}，比看表面更重要`),
    fill(`拆开来看，就看三件事：${k0}、${k1}、${k2}。`, "先把它们一个个看清楚"),
    fill(`真正让人安心的，从来不是表面功夫，而是${k1}和${k2}。`, "是说到做到，是件件有着落"),
    fill(`下次再遇到${topic}，先看三样：${k0}、${k1}、${k2}。`, "先从这三个角度想一想"),
    fill("别被表面偷走判断。你遇到过吗？评论区聊聊。", "也欢迎说说你的看法"),
  ];
  const titles = [
    finalTitle,
    `看懂${k0}，比看表面更重要。`,
    `拆开来看，就看这三件事。`,
    `让你安心的，从来不是表面。`,
    `下次遇到，先看这三样。`,
    `别被表面，偷走了判断。`,
  ];
  const resultBeats = titles.map((t, i) => ({ id: `beat-${i + 1}`, kicker: kickers[i], title: clipText(t, STORYBOARD_LIMITS.maxTitle), narration: narrations[i] }));
  return normalizeStoryboard({
    title: finalTitle,
    series: finalSeries,
    episode: finalEpisode,
    heroMark,
    heroLabel,
    keywords: finalKeywords,
    beats: resultBeats,
  });
}

function layoutFor(index, count) {
  if (index === 0) return "hero";
  if (index === count - 1) return "outro";
  return ["statement", "stamp", "quote", "list"][(index - 1) % 4];
}

/** Prompt and JSON schema guidance for an optional LLM storyboard provider. */
export function buildStoryboardPrompt({ materialsText, title = "", keywords = "", requirements = "", duration = 40 }) {
  const target = Math.max(10, Math.min(180, Number(duration) || 40));
  const beats = 6;
  const budgetTotal = Math.max(60, Math.round((target - 0.63 * beats) * 4.5));
  const perBeat = Math.max(18, Math.floor(budgetTotal / beats));
  const system = [
    "你是一个竖屏知识短视频的策划编辑。请把用户素材改编成一个 6 镜头的拼贴风解释视频分镜。",
    "只输出一个合法 JSON 对象，不要 Markdown 代码块，不要解释。",
    `JSON 字段：title(全片主标题，<=24字), series(默认"一分钟讲明白"), episode(默认"EP.01"), heroMark(2-4字开场大字), heroLabel(<=10字), keywords(恰好3个短词，每个2-6字), beats(恰好6项)。`,
    "每个 beat 含 id、kicker(<=10字)、title(<=24字)、narration(口播稿)。",
    "6 个镜头依次承担：1 钩子(hero)、2 观点(statement)、3 拆解(stamp)、4 金句(quote)、5 行动清单(list)、6 互动收尾(outro)。",
    `总口播控制在 ${Math.round(budgetTotal * 0.88)}-${budgetTotal} 字，每镜约 ${Math.max(18, perBeat - 6)}-${perBeat + 4} 字；句子短、口语化、可直接朗读，不要 emoji、不要标签、不要书面引用。`,
    "第1镜以标题问题/反常识钩子开场；第3镜用“拆开来看，就看三件事”；第5镜用“先看三样”并回扣三个关键词；第6镜向观众提问并引导评论。",
    "不得编造素材中不存在的具体数据、机构、人物。若素材只有主题，用通用但成立的表达。",
  ].join("\n");
  const user = [
    title ? `主标题（优先采用）：${title}` : "",
    keywords ? `关键词（3 个，优先采用）：${keywords}` : "",
    requirements ? `额外要求：${requirements}` : "",
    "素材：",
    String(materialsText || "").slice(0, 12000) || "（无素材，请围绕主标题原创）",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user, budgetTotal, perBeat };
}
