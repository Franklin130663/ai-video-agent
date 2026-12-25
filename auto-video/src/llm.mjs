import { buildDeterministicStoryboard, buildStoryboardPrompt, normalizeStoryboard } from "./storyboard.mjs";
import { requestJson } from "./http.mjs";
import { AppError, ProviderError } from "./errors.mjs";

export const DEFAULT_BAILIAN_LLM_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
export const DEFAULT_BAILIAN_LLM_MODEL = "qwen-plus";

/** Extract the first parsable JSON object from a model response. */
export function extractJsonObject(raw) {
  let text = String(raw ?? "").trim();
  if (!text) return null;
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    const direct = JSON.parse(text);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) return direct;
  } catch {}
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const candidate = JSON.parse(text.slice(start, end + 1));
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) return candidate;
    } catch {}
  }
  return null;
}

function coerceModelStoryboard(raw) {
  if (!raw || typeof raw !== "object") return null;
  const pick = (...keys) => {
    for (const key of keys) {
      if (raw[key] !== undefined && raw[key] !== null && raw[key] !== "") return raw[key];
    }
    return undefined;
  };
  let beatsRaw = pick("beats", "scenes", "shots", "segments");
  if (typeof beatsRaw === "string") {
    try {
      beatsRaw = JSON.parse(beatsRaw);
    } catch {}
  }
  if (!Array.isArray(beatsRaw)) return null;
  const beats = beatsRaw.map((beat, i) => {
    if (!beat || typeof beat !== "object") return { id: `beat-${i + 1}`, kicker: "", title: "", narration: "" };
    return {
      id: beat.id,
      kicker: beat.kicker ?? beat.label ?? beat.tag ?? beat["字幕标签"] ?? "",
      title: beat.title ?? beat.headline ?? beat["标题"] ?? "",
      narration: beat.narration ?? beat.script ?? beat.voiceover ?? beat["口播"] ?? beat["口播稿"] ?? "",
    };
  });
  return {
    title: pick("title", "mainTitle", "主标题"),
    series: pick("series", "栏目", "系列"),
    episode: pick("episode", "期数", "集数"),
    heroMark: pick("heroMark", "hero_mark", "主角词"),
    heroLabel: pick("heroLabel", "hero_label", "副标题"),
    keywords: pick("keywords", "keyword", "关键词"),
    beats,
  };
}

/**
 * Ask Bailian (OpenAI-compatible mode) for a structured storyboard.
 * Throws ProviderError on network / auth / parse failures after bounded retry.
 */
export async function planStoryboardWithLlm({ materialsText = "", title = "", keywords = "", requirements = "", duration = 40, env = process.env, model = "", baseUrl = "", timeoutMs = 90000, retries = 1, logger } = {}) {
  const apiKey = String(env.DASHSCOPE_API_KEY || "").trim();
  if (!apiKey) {
    throw new ProviderError("百炼分镜规划需要 DASHSCOPE_API_KEY。请在 .env 中设置，或使用 --llm deterministic 走本地规则分镜。", {
      provider: "bailian-llm",
      code: "MISSING_API_KEY",
      details: { envNames: ["DASHSCOPE_API_KEY"] },
    });
  }
  const url = String(baseUrl || env.DASHSCOPE_LLM_URL || DEFAULT_BAILIAN_LLM_URL).trim();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") throw new Error("must use https");
  } catch {
    throw new ProviderError("百炼 LLM 地址无效（DASHSCOPE_LLM_URL 必须是 https 地址）", { provider: "bailian-llm", code: "BAD_ENDPOINT" });
  }
  const chosenModel = String(model || env.DASHSCOPE_LLM_MODEL || DEFAULT_BAILIAN_LLM_MODEL).trim();
  const prompt = buildStoryboardPrompt({ materialsText, title, keywords, requirements, duration });
  const warnings = [];
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      response = await requestJson(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: {
          model: chosenModel,
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
          temperature: 0.65,
          max_tokens: 1800,
          response_format: { type: "json_object" },
        },
        timeoutMs,
        retries,
        logger,
        label: "llm-storyboard",
      });
    } catch (error) {
      const status = Number(error?.status) || 0;
      let code = error?.code || "LLM_ERROR";
      if (status === 401 || status === 403) code = "AUTH_ERROR";
      else if (status === 429) code = "RATE_LIMIT";
      else if (status >= 500) code = "UPSTREAM_5XX";
      const hint =
        status === 401 || status === 403
          ? "（请检查 DASHSCOPE_API_KEY 是否有效，以及百炼账号是否开通 qwen-plus 的调用权限）"
          : status === 429
            ? "（请求过于频繁或额度不足）"
            : "";
      lastError = new ProviderError(`百炼分镜规划失败：${error?.message || String(error)}${hint}`, {
        provider: "bailian-llm",
        code,
        status,
        retryable: Boolean(error?.retryable),
        details: { model: chosenModel },
        cause: error,
      });
      // Auth / bad request errors will not improve on a second identical call.
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) throw lastError;
      if (attempt === 1) throw lastError;
      continue;
    }
    const data = response.data;
    const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
    const content = choice?.message?.content;
    const text = Array.isArray(content) ? content.map((part) => part?.text || "").join("") : content;
    const raw = extractJsonObject(text);
    if (!raw) {
      lastError = new ProviderError(`百炼返回的分镜不是合法 JSON${response.requestId ? `（request_id ${response.requestId}）` : ""}`, {
        provider: "bailian-llm",
        code: "BAD_MODEL_OUTPUT",
        details: { requestId: response.requestId || "", finishReason: choice?.finish_reason || "" },
      });
      warnings.push(`第 ${attempt + 1} 次分镜结果无法解析，正在重试`);
      logger?.warn?.(warnings[warnings.length - 1]);
      continue;
    }
    const coerced = coerceModelStoryboard(raw);
    if (!coerced) {
      lastError = new ProviderError("百炼返回的 JSON 缺少 beats 数组", { provider: "bailian-llm", code: "BAD_MODEL_OUTPUT", details: { requestId: response.requestId || "" } });
      warnings.push(`第 ${attempt + 1} 次分镜结构不完整，正在重试`);
      logger?.warn?.(warnings[warnings.length - 1]);
      continue;
    }
    if (!coerced.title && title) coerced.title = title;
    if (!coerced.keywords && keywords) coerced.keywords = keywords;
    const result = normalizeStoryboard(coerced, { clip: true, source: "百炼 LLM 分镜" });
    const warningsOut = [...warnings];
    const rawCount = raw?.beats?.length ?? 0;
    if (rawCount !== 6) warningsOut.push(`模型返回了 ${rawCount} 个镜头（期望 6 个），已按实际镜头数适配版式`);
    logger?.info?.(`百炼分镜完成：${chosenModel}，${result.beats.length} 个镜头，request_id ${response.requestId || "-"}`);
    return {
      storyboard: result,
      provider: "bailian-llm",
      model: chosenModel,
      requestId: response.requestId || "",
      usage: data?.usage || null,
      warnings: warningsOut,
    };
  }
  throw lastError || new ProviderError("百炼分镜规划失败", { provider: "bailian-llm", code: "LLM_ERROR" });
}

/**
 * High-level storyboard planner: `llm`: auto | deterministic | bailian.
 * auto uses Bailian when DASHSCOPE_API_KEY is present and falls back to the
 * deterministic local planner after a failure. Without a key it stays local.
 */
export async function planStoryboard({ materialsText = "", title = "", keywords = "", series = "", episode = "", requirements = "", duration = 40, llm = "auto", model = "", baseUrl = "", env = process.env, logger, timeoutMs = 90000, retries = 1 } = {}) {
  const wanted = String(llm || "auto").toLowerCase();
  if (!["auto", "deterministic", "local", "bailian"].includes(wanted)) {
    throw new AppError(`未知的分镜方式 "${llm}"，可选 auto / deterministic / bailian`, { code: "BAD_LLM_PROVIDER", stage: "storyboard" });
  }
  const local = () =>
    buildDeterministicStoryboard({
      materialsText,
      title,
      keywords: keywords || undefined,
      series: series || undefined,
      episode: episode || undefined,
      requirements,
      duration,
    });
  const hasKey = Boolean(String(env.DASHSCOPE_API_KEY || "").trim());
  const chosen = wanted === "auto" ? (hasKey ? "bailian" : "deterministic") : wanted === "local" ? "deterministic" : wanted;
  if (chosen === "deterministic") {
    const storyboard = local();
    logger?.info?.(`本地规则分镜完成：${storyboard.beats.length} 个镜头`);
    return { storyboard, provider: "deterministic", model: "", requestId: "", usage: null, warnings: [] };
  }
  try {
    const result = await planStoryboardWithLlm({ materialsText, title, keywords, series, episode, requirements, duration, env, model, baseUrl, timeoutMs, retries, logger });
    return { ...result, source: "llm" };
  } catch (error) {
    if (wanted === "bailian") throw error;
    const note = `百炼分镜不可用，已自动回退本地规则分镜：${error?.message || String(error)}`;
    logger?.warn(note);
    const storyboard = local();
    return {
      storyboard,
      provider: "deterministic",
      model: "",
      requestId: "",
      usage: null,
      warnings: [note],
      fallbackReason: error?.message || String(error),
      source: "fallback",
    };
  }
}
