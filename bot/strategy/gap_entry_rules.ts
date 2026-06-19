import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import { isBlacklisted } from "../risk/blacklist.js";
import { isWhitelisted } from "../risk/whitelist.js";

export interface GapEntryDecision {
  shouldEnter: boolean;
  score: number;
  reason: string;
  initialDevBuySol: number;
}

/** Sum creator buys in the bundle observation window after create. */
export function getCreatorBuySol(state: TokenState): number {
  let total = state.initialDevBuySol;
  const windowEnd = state.createdAt + getConfig().GAP_BUNDLE_WINDOW_MS;
  for (const b of state.buys) {
    if (b.traderPublicKey === state.creator && (b.timestamp || 0) <= windowEnd) {
      total += b.solAmount || 0;
    }
  }
  return total;
}

/** Multiple instant buys in first ~500ms suggests bundled/sniped launch. */
export function detectBundle(state: TokenState): boolean {
  const cfg = getConfig();
  const windowEnd = state.createdAt + cfg.GAP_BUNDLE_WINDOW_MS;
  const earlyBuys = state.buys.filter((b) => (b.timestamp || 0) <= windowEnd);
  if (earlyBuys.length >= cfg.GAP_BUNDLE_MIN_BUYS) return true;

  // Multiple distinct buyers within 200ms = coordinated bundle
  const first200 = state.buys.filter(
    (b) => (b.timestamp || 0) <= state.createdAt + 200
  );
  const unique = new Set(first200.map((b) => b.traderPublicKey));
  if (unique.size >= cfg.GAP_BUNDLE_MIN_BUYS) return true;

  return false;
}

export function evaluateGapEntry(state: TokenState): GapEntryDecision {
  const cfg = getConfig();
  const devBuy = getCreatorBuySol(state);
  state.initialDevBuySol = devBuy;
  state.bundleDetected = detectBundle(state);

  let score = 0;

  if (isBlacklisted(state.creator)) {
    return { shouldEnter: false, score: 0, reason: "creator_blacklisted", initialDevBuySol: devBuy };
  }

  if (state.bundleDetected) {
    return { shouldEnter: false, score: 0, reason: "bundle_detected", initialDevBuySol: devBuy };
  }

  if (devBuy > cfg.GAP_SKIP_DEV_BUY_SOL) {
    return { shouldEnter: false, score: 0, reason: "dev_buy_too_large", initialDevBuySol: devBuy };
  }

  if (devBuy <= cfg.GAP_MAX_DEV_BUY_SOL) {
    score += 40;
  } else if (devBuy <= cfg.GAP_SMALL_DEV_BUY_SOL) {
    score += 20;
  } else {
    return { shouldEnter: false, score, reason: "dev_buy_marginal", initialDevBuySol: devBuy };
  }

  if (isWhitelisted(state.creator)) {
    score += cfg.GAP_WHITELIST_BONUS;
  }

  if (!state.name && !state.symbol) {
    score -= 10;
  } else {
    score += 10;
  }

  // Zero/tiny dev buy = ideal gap
  if (devBuy === 0) score += 15;

  const minScore = isWhitelisted(state.creator) ? 50 : 55;
  const shouldEnter = score >= minScore;

  return {
    shouldEnter,
    score,
    reason: shouldEnter ? "gap_tiny_dev_buy" : "gap_low_score",
    initialDevBuySol: devBuy,
  };
}
