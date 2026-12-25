/**
 * HappyWan 视频生成接口占位（只保留契约，不发起任何网络请求）。
 *
 * 背景：仓库既有 67 号样例的 HappyWan 试跑被服务端拒绝，返回
 *   HTTP 403 · API-Key restrictions
 * 没有生成视频，也没有产生费用；具体见 output/happywan/report.md。
 *
 * 因此本应用不调用 HappyWan，成片始终由本地 HTML/CSS/GSAP + ffmpeg 渲染。
 * 后续拿到开通了视频生成权限的百炼 Key 后，可在此实现 submit/poll/download；
 * 在那之前，调用本占位函数只会立刻返回 NOT_CONFIGURED，不会访问网络。
 */
export const HAPPYWAN_PROVIDER = "happywan";
export const HAPPYWAN_PLACEHOLDER = Object.freeze({
  provider: HAPPYWAN_PROVIDER,
  available: false,
  called: false,
  history: {
    status: 403,
    reason: "API-Key restrictions",
    charged: false,
    report: "output/happywan/report.md",
  },
});

/**
 * 占位接口：保持与未来异步视频生成适配器相同的入参位置。
 * @param {{ prompt?: string, duration?: number, ratio?: string }} [_request]
 * @returns {Promise<{ok: false, code: string, provider: string, called: false, message: string}>}
 */
export async function submitHappyWanVideo(_request = {}) {
  return {
    ok: false,
    code: "HAPPYWAN_NOT_CONFIGURED",
    provider: HAPPYWAN_PROVIDER,
    called: false,
    message: "HappyWan 视频生成未启用：既有调用返回 403 API-Key restrictions；请使用本地图形渲染兜底。",
  };
}

export function getHappyWanStatus() {
  return { ...HAPPYWAN_PLACEHOLDER };
}
