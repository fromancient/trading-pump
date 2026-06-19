import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { coinAgeMinutes, isGraduated } from "../data/pump_fun_api.js";
import {
  baseMatureFilters,
  flow5m,
  grossMoveSinceTracked,
  passesFeeEdge,
  type MatureDecision,
} from "./reward_momentum_shared.js";

export function isPumpswapStrategy(cfg = getConfig()): boolean {
  return cfg.STRATEGY_TYPE === "pumpswap_momentum_v1";
}

export function evaluatePumpswapCandidate(coin: PumpFunCoin): MatureDecision | null {
  const cfg = getConfig();
  if (!cfg.ENABLE_PUMPSWAP_FILTER) return null;

  const base = baseMatureFilters(coin, cfg);
  if (base) return { shouldEnter: false, reason: base, score: 0, hardSkip: true };

  const ageMin = coinAgeMinutes(coin);
  if (ageMin < (cfg.PUMPSWAP_MIN_AGE_MINUTES ?? 10)) {
    return { shouldEnter: false, reason: "pumpswap_too_young", score: 0, observeOnly: true };
  }

  if (!isGraduated(coin)) {
    const vSol = (coin.virtual_sol_reserves ?? 0) / 1e9;
    const nearGrad = vSol >= (cfg.PUMPSWAP_NEAR_GRAD_VSOL ?? 80);
    if (!nearGrad) {
      return { shouldEnter: false, reason: "not_graduated", score: 0, observeOnly: true };
    }
  }

  return {
    shouldEnter: false,
    reason: "pumpswap_candidate",
    score: Math.min(100, Math.round(45 + ageMin)),
    observeOnly: true,
    entryPath: "pumpswap",
  };
}

export function evaluatePumpswapEntry(state: TokenState, prevMarketCap?: number): MatureDecision {
  const cfg = getConfig();
  const flow = flow5m(state);
  const gross = grossMoveSinceTracked(state);

  if (flow.buyCount < (cfg.PUMPSWAP_MIN_BUYS_5M ?? 8)) {
    return { shouldEnter: false, reason: "insufficient_buys_5m", score: 0, observeOnly: true };
  }
  if (flow.uniqueBuyers < (cfg.PUMPSWAP_MIN_UNIQUE_5M ?? 5)) {
    return { shouldEnter: false, reason: "insufficient_unique_5m", score: 0, observeOnly: true };
  }
  if (flow.sellCount > flow.buyCount) {
    return { shouldEnter: false, reason: "sellers_exceed_buyers", score: 0, observeOnly: true };
  }
  if (flow.sellRatio > (cfg.RM_MAX_SELL_RATIO ?? 0.45)) {
    return { shouldEnter: false, reason: "sell_ratio_high", score: 0, observeOnly: true };
  }

  const mcRising = prevMarketCap != null && (state as TokenState & { marketCap?: number }).marketCap != null
    ? ((state as TokenState & { marketCap?: number }).marketCap! > prevMarketCap)
    : gross > 0.02;

  if (!mcRising && gross < (cfg.PUMPSWAP_MIN_GROSS_MOVE ?? 0.03)) {
    return { shouldEnter: false, reason: "no_momentum", score: 0, observeOnly: true };
  }

  const expectedGross = Math.max(gross, cfg.PUMPSWAP_MIN_GROSS_MOVE ?? 0.04);
  if (!passesFeeEdge(expectedGross, cfg)) {
    return { shouldEnter: false, reason: "edge_after_fees_negative", score: 0, observeOnly: true };
  }

  const score = Math.min(100, Math.round(50 + flow.uniqueBuyers * 3 + gross * 120));
  if (score < (cfg.RM_MIN_SCORE ?? 65)) {
    return { shouldEnter: false, reason: "score_below_min", score, observeOnly: true };
  }

  return {
    shouldEnter: true,
    reason: "pumpswap_momentum",
    score,
    entryPath: "pumpswap",
  };
}
