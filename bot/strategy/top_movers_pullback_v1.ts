import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { coinAgeMinutes } from "../data/pump_fun_api.js";
import {
  baseMatureFilters,
  flow5m,
  grossMoveSinceTracked,
  pullbackFromHigh,
  passesFeeEdge,
  type MatureDecision,
} from "./reward_momentum_shared.js";

export function isTopMoversStrategy(cfg = getConfig()): boolean {
  return cfg.STRATEGY_TYPE === "top_movers_pullback_v1";
}

export function evaluateTopMoverCandidate(
  coin: PumpFunCoin,
  marketCapRank: number
): MatureDecision | null {
  const cfg = getConfig();
  if (!cfg.ENABLE_TOP_MOVERS_FILTER) return null;

  const base = baseMatureFilters(coin, cfg);
  if (base) return { shouldEnter: false, reason: base, score: 0, hardSkip: true };

  const ageMin = coinAgeMinutes(coin);
  if (ageMin < (cfg.MOVERS_MIN_AGE_MINUTES ?? 15)) {
    return { shouldEnter: false, reason: "mover_too_young", score: 0, observeOnly: true };
  }

  const maxRank = cfg.MOVERS_MAX_RANK ?? 80;
  if (marketCapRank > maxRank) {
    return { shouldEnter: false, reason: "not_top_mover", score: 0, observeOnly: true };
  }

  return {
    shouldEnter: false,
    reason: "top_mover_candidate",
    score: Math.min(100, Math.round(60 + (maxRank - marketCapRank) / 2)),
    observeOnly: true,
    entryPath: "top_mover",
  };
}

export function evaluateTopMoverEntry(state: TokenState): MatureDecision {
  const cfg = getConfig();
  const flow = flow5m(state);
  const gross = grossMoveSinceTracked(state);
  const pullback = pullbackFromHigh(state);

  const pbMin = cfg.MOVERS_PULLBACK_MIN_PCT ?? 0.03;
  const pbMax = cfg.MOVERS_PULLBACK_MAX_PCT ?? 0.06;

  if (pullback < pbMin || pullback > pbMax) {
    return {
      shouldEnter: false,
      reason: pullback < pbMin ? "no_pullback" : "pullback_too_deep",
      score: 0,
      observeOnly: true,
    };
  }

  if (flow.buyCount < (cfg.MOVERS_MIN_BUYS_5M ?? 6)) {
    return { shouldEnter: false, reason: "insufficient_buys_5m", score: 0, observeOnly: true };
  }
  if (flow.uniqueBuyers < (cfg.MOVERS_MIN_UNIQUE_5M ?? 4)) {
    return { shouldEnter: false, reason: "insufficient_unique_5m", score: 0, observeOnly: true };
  }
  if (flow.sellRatio > (cfg.RM_MAX_SELL_RATIO ?? 0.45)) {
    return { shouldEnter: false, reason: "sell_ratio_high", score: 0, observeOnly: true };
  }

  const expectedGross = Math.max(gross + pullback * 0.5, cfg.MOVERS_MIN_EXPECTED_GROSS ?? 0.04);
  if (!passesFeeEdge(expectedGross, cfg)) {
    return { shouldEnter: false, reason: "edge_after_fees_negative", score: 0, observeOnly: true };
  }

  const score = Math.min(100, Math.round(55 + flow.uniqueBuyers * 4 + pullback * 200));
  if (score < (cfg.RM_MIN_SCORE ?? 65)) {
    return { shouldEnter: false, reason: "score_below_min", score, observeOnly: true };
  }

  return {
    shouldEnter: true,
    reason: "top_mover_pullback",
    score,
    entryPath: "top_mover",
  };
}
