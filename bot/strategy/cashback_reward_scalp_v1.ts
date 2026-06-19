import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import {
  baseMatureFilters,
  flow5m,
  grossMoveSinceTracked,
  passesFeeEdge,
  type MatureDecision,
} from "./reward_momentum_shared.js";

export function isCashbackStrategy(cfg = getConfig()): boolean {
  return cfg.STRATEGY_TYPE === "cashback_reward_scalp_v1";
}

export function evaluateCashbackCandidate(coin: PumpFunCoin): MatureDecision | null {
  const cfg = getConfig();
  if (!cfg.ENABLE_CASHBACK_FILTER) return null;

  const base = baseMatureFilters(coin, cfg);
  if (base) return { shouldEnter: false, reason: base, score: 0, hardSkip: true };

  if (!coin.is_cashback_enabled) {
    return { shouldEnter: false, reason: "not_cashback", score: 0, observeOnly: true };
  }

  const ageMin = (Date.now() - (coin.created_timestamp || 0)) / 60_000;
  if (ageMin < (cfg.CASHBACK_MIN_AGE_MINUTES ?? 5)) {
    return { shouldEnter: false, reason: "cashback_too_young", score: 0, observeOnly: true };
  }

  return {
    shouldEnter: false,
    reason: "cashback_candidate",
    score: Math.min(100, Math.round(50 + (coin.reply_count || 0) / 10)),
    observeOnly: true,
    entryPath: "cashback",
  };
}

export function evaluateCashbackEntry(state: TokenState): MatureDecision {
  const cfg = getConfig();
  const flow = flow5m(state);
  const gross = grossMoveSinceTracked(state);

  if (flow.buyCount < (cfg.RM_MIN_BUYERS_5M ?? 20)) {
    return { shouldEnter: false, reason: "insufficient_buyers_5m", score: 0, observeOnly: true };
  }
  if (flow.uniqueBuyers < (cfg.RM_MIN_UNIQUE_5M ?? 12)) {
    return { shouldEnter: false, reason: "insufficient_unique_5m", score: 0, observeOnly: true };
  }
  if (flow.sellRatio > (cfg.RM_MAX_SELL_RATIO ?? 0.45)) {
    return { shouldEnter: false, reason: "sell_ratio_high", score: 0, observeOnly: true };
  }

  const expectedGross = Math.max(gross, cfg.RM_TAKE_PROFIT_PCT ?? 0.06);
  if (!passesFeeEdge(expectedGross, cfg)) {
    return { shouldEnter: false, reason: "edge_after_fees_negative", score: 0, observeOnly: true };
  }

  const score = Math.min(
    100,
    Math.round(40 + flow.uniqueBuyers * 2 + flow.buyCount + gross * 100)
  );
  if (score < (cfg.RM_MIN_SCORE ?? 70)) {
    return { shouldEnter: false, reason: "score_below_min", score, observeOnly: true };
  }

  return {
    shouldEnter: true,
    reason: "cashback_reward",
    score,
    entryPath: "cashback",
  };
}
