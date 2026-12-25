export class AppError extends Error {
  constructor(message, { code = "APP_ERROR", stage = "unknown", retryable = false, details = null, cause = null } = {}) {
    super(String(message || code));
    this.name = "AppError";
    this.code = code;
    this.stage = stage;
    this.retryable = Boolean(retryable);
    this.details = details;
    if (cause) this.cause = cause;
  }
}

export class ProviderError extends AppError {
  constructor(message, { provider = "provider", code = "PROVIDER_ERROR", status = null, retryable = false, details = null } = {}) {
    super(message, { code, stage: `provider:${provider}`, retryable, details });
    this.name = "ProviderError";
    this.provider = provider;
    this.status = status;
  }
}

/** Serialisable, already-redacted error description for manifests, logs and HTTP. */
export function errorInfo(error, redact = (value) => String(value)) {
  const isApp = error instanceof AppError;
  return {
    code: isApp ? error.code : "UNEXPECTED_ERROR",
    stage: isApp ? error.stage : "unknown",
    message: redact(String(error?.message || error || "unknown error")),
    retryable: Boolean(error?.retryable),
    status: error?.status ?? null,
    provider: error?.provider ?? null,
  };
}
