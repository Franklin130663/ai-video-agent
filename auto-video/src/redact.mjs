/**
 * Redaction helpers. Secrets are read from the environment (values of variables
 * whose names look sensitive) and never printed or written to run artifacts.
 */
// Only treat a key as sensitive when "key/token/..." is a whole word segment
// (DASHSCOPE_API_KEY, access_token, clientSecret …). A naive substring match
// wrongly redacts editorial fields such as `keywords` and `keyStatus`.
const SENSITIVE_NAME =
  /(?:^|[_-])(?:API[_-]?KEY|KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|AUTHORIZATION)(?:$|[_-])|(?:apiKey|accessToken|refreshToken|clientSecret|secretKey|privateKey|authorization)$/i;

export function createRedactor(extraSecrets = []) {
  const secrets = new Set();
  for (const value of extraSecrets) {
    if (typeof value === "string" && value.length >= 6) secrets.add(value);
  }
  for (const [name, value] of Object.entries(process.env)) {
    if (SENSITIVE_NAME.test(name) && typeof value === "string" && value.length >= 6) {
      secrets.add(value);
    }
  }
  const ordered = [...secrets].sort((a, b) => b.length - a.length);

  return function redact(input) {
    let text = String(input ?? "");
    for (const secret of ordered) {
      if (secret && text.includes(secret)) text = text.split(secret).join("***");
    }
    text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer ***");
    text = text.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-***");
    text = text.replace(
      /((?:api[_-]?key|access[_-]?token|authorization)["']?\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{8,})/gi,
      "$1***",
    );
    return text;
  };
}

export function redactObject(value, redact) {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map((item) => redactObject(item, redact));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_NAME.test(key) && !/^(has|needs|requires|configured)/i.test(key)) {
        out[key] = item ? "***" : item;
      } else {
        out[key] = redactObject(item, redact);
      }
    }
    return out;
  }
  return value;
}
