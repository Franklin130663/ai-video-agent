import fs from "node:fs";
import path from "node:path";

export class HttpError extends Error {
  constructor(message, { status = 0, code = "HTTP_ERROR", retryable = false, body = "", url = "" } = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.body = body;
    this.url = url;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function extractErrorMessage(data, text) {
  if (data && typeof data === "object") {
    const candidates = [data.error?.message, data.error?.code, data.message, data.msg, data.error_msg, data.output?.message];
    for (const value of candidates) {
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, 600);
    }
  }
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  return raw.slice(0, 600);
}

/**
 * JSON request with bounded retries. 4xx responses (other than 408/429) are
 * never retried; 429/5xx and transport failures are.
 */
export async function requestJson(url, { method = "POST", headers = {}, body, timeoutMs = 60000, retries = 2, retryBaseMs = 1500, logger, label = "http" } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      const requestId = res.headers.get("x-request-id") || data?.request_id || "";
      if (res.ok && data && typeof data === "object") {
        logger?.event?.({ stage: label, event: "http_ok", status: res.status, durationMs: Date.now() - started });
        return { status: res.status, data, text, requestId, headers: res.headers };
      }
      const message = extractErrorMessage(data, text) || `HTTP ${res.status}`;
      const retryable = RETRYABLE_STATUS.has(res.status);
      const error = new HttpError(`${label} failed: HTTP ${res.status}${requestId ? ` (request_id ${requestId})` : ""}: ${message}`, {
        status: res.status,
        code: `HTTP_${res.status}`,
        retryable,
        body: text.slice(0, 2000),
        url,
      });
      if (!retryable || attempt >= retries) throw error;
      lastError = error;
      logger?.warn?.(`${label}: HTTP ${res.status}，${Math.round(retryBaseMs * 2 ** attempt / 1000)}s 后重试（${attempt + 1}/${retries}）`);
    } catch (error) {
      if (error instanceof HttpError) {
        if (!error.retryable) throw error;
        lastError = error;
      } else {
        lastError = new HttpError(`${label} network error: ${error?.name === "TimeoutError" ? "timeout" : error?.message || String(error)}`, {
          code: error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK_ERROR",
          retryable: true,
          url,
        });
        if (attempt >= retries) throw lastError;
        logger?.warn?.(`${label}: ${lastError.message}，重试（${attempt + 1}/${retries}）`);
      }
      await sleep(retryBaseMs * 2 ** attempt);
    }
  }
  throw lastError || new Error(`${label} failed`);
}

/** Download a (small) binary resource to `dest`, writing atomically. */
export async function downloadFile(url, dest, { headers = {}, timeoutMs = 120000, retries = 2, retryBaseMs = 1500, maxBytes = 60 * 1024 * 1024, label = "download" } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const error = new HttpError(`${label} failed: HTTP ${res.status}: ${extractErrorMessage(null, text)}`, {
          status: res.status,
          code: `HTTP_${res.status}`,
          retryable: RETRYABLE_STATUS.has(res.status),
          body: text.slice(0, 1000),
          url,
        });
        if (!error.retryable || attempt >= retries) throw error;
        lastError = error;
      } else {
        const length = Number(res.headers.get("content-length") || 0);
        if (length > maxBytes) throw new HttpError(`${label} is too large (${length} bytes)`, { code: "TOO_LARGE", url });
        const buffer = Buffer.from(await res.arrayBuffer());
        if (!buffer.length) throw new HttpError(`${label} returned an empty body`, { code: "EMPTY_DOWNLOAD", url });
        if (buffer.length > maxBytes) throw new HttpError(`${label} is too large (${buffer.length} bytes)`, { code: "TOO_LARGE", url });
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const part = `${dest}.part`;
        fs.writeFileSync(part, buffer);
        fs.renameSync(part, dest);
        return { bytes: buffer.length, contentType: res.headers.get("content-type") || "", url };
      }
    } catch (error) {
      if (error instanceof HttpError && !error.retryable) throw error;
      lastError = error instanceof HttpError
        ? error
        : new HttpError(`${label} network error: ${error?.name === "TimeoutError" ? "timeout" : error?.message || String(error)}`, {
            code: error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK_ERROR",
            retryable: true,
            url,
          });
      if (attempt >= retries) throw lastError;
    }
    await sleep(retryBaseMs * 2 ** attempt);
  }
  throw lastError || new Error(`${label} failed`);
}

export function isAbortLike(error) {
  return error?.name === "TimeoutError" || error?.name === "AbortError" || error?.code === "TIMEOUT";
}
