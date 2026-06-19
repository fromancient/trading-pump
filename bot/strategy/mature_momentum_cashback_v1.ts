import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { coinAgeMinutes, isGraduated } from "../data/pump_fun_api.js";
import {
  baseMatureFilters,
  flow5m,
  flow1m,
  grossMoveSinceTracked,
  pullbackFromHigh,
  estimateTotalFeePct,
  priceAbove5mVwap,
  type Flow5m,
  type MatureDecision,
} from "./reward_momentum_shared.js";
import { pushLog } from "../storage/logger.js";

export interface CandidateAnalysis {
  mint: string;
  symbol: string;
  ageMinutes: number;
  marketCap: number;
  cashbackEnabled: boolean;
  cashbackVerified: boolean;
  graduated: boolean;
  flow1m: ReturnType<typeof flow1m>;
  flow5m: Flow5m;
  grossMove: number;
  pullback: number;
  above5mVwap: boolean;
  slippageEstimate: number;
  estimatedFeePct: number;
  expectedCashbackPct: number;
  expectedPriceMovePct: number;
  edgeAfterFees: number;
  volume5mRising: boolean;
  stage: string;
  rejectReason?: string;
}

export function isMatureMomentumStrategy(cfg = getConfig()): boolean {
  return cfg.STRATEGY_TYPE === "mature_momentum_cashback_v1";
}

export function evaluateMatureMomentumCandidate(coin: PumpFunCoin): MatureDecision | null {
  const cfg = getConfig();
  const base = baseMatureFilters(coin, cfg);
  if (base) return { shouldEnter: false, reason: base, score: 0, hardSkip: true };

  const ageMin = coinAgeMinutes(coin);
  if (ageMin < (cfg.MIN_TOKEN_AGE_MINUTES ?? 15)) {
    return { shouldEnter: false, reason: "too_young", score: 0, observeOnly: true };
  }

  const cashback = !!coin.is_cashback_enabled;
  const graduated = isGraduated(coin);
  if (!cashback && !graduated) {
    return { shouldEnter: false, reason: "not_cashback_or_graduated", score: 0, observeOnly: true };
  }

  const score = Math.min(
    100,
    Math.round(40 + ageMin + (coin.market_cap || 0) / 100 + (cashback ? 15 : 0) + (graduated ? 10 : 0))
  );

  return {
    shouldEnter: false,
    reason: "mature_momentum_candidate",
    score,
    observeOnly: true,
    entryPath: "mature_momentum",
  };
}

let globalCashbackVerified: boolean | null = null;

export function isCashbackGloballyVerified(): boolean {
  const cfg = getConfig();
  if (!cfg.REQUIRE_CASHBACK_VERIFIED) return true;
  if (globalCashbackVerified != null) return globalCashbackVerified;
  return cfg.CASHBACK_VERIFIED_BY_DEFAULT === true;
}

export function setCashbackVerified(verified: boolean, delta = 0) {
  globalCashbackVerified = verified;
  pushLog("info", `CASHBACK_VERIFIED verified=${verified} CASHBACK_DELTA=${delta.toFixed(6)}`);
}

export function analyzeMatureCandidate(
  state: TokenState,
  coin: PumpFunCoin,
  prevMarketCap?: number
): CandidateAnalysis {
  const cfg = getConfig();
  const f1 = flow1m(state);
  const f5 = flow5m(state);
  const gross = grossMoveSinceTracked(state);
  const pullback = pullbackFromHigh(state);
  const feePct = estimateTotalFeePct(cfg);
  const expectedCashback = coin.is_cashback_enabled ? (cfg.EXPECTED_CASHBACK_PCT ?? 0.01) : 0;
  const expectedMove = Math.max(gross, pullback > 0.03 ? pullback * 0.5 : 0, cfg.RM_TAKE_PROFIT_PCT ?? 0.06);
  const edge = expectedCashback + expectedMove - feePct;
  const mc = coin.market_cap || 0;
  const volume5mRising = prevMarketCap != null ? mc >= prevMarketCap * 0.98 && f5.buyCount > 0 : f5.buyCount > 0;

  return {
    mint: coin.mint,
    symbol: coin.symbol || state.symbol,
    ageMinutes: coinAgeMinutes(coin),
    marketCap: mc,
    cashbackEnabled: !!coin.is_cashback_enabled,
    cashbackVerified: isCashbackGloballyVerified(),
    graduated: isGraduated(coin),
    flow1m: f1,
    flow5m: f5,
    grossMove: gross,
    pullback,
    above5mVwap: priceAbove5mVwap(state),
    slippageEstimate: (cfg.BUY_SLIPPAGE + cfg.SELL_SLIPPAGE) / 200,
    estimatedFeePct: feePct,
    expectedCashbackPct: expectedCashback,
    expectedPriceMovePct: expectedMove,
    edgeAfterFees: edge,
    volume5mRising,
    stage: "analyzed",
  };
}

export function logCandidateAnalysis(a: CandidateAnalysis) {
  pushLog(
    "info",
    [
      `CANDIDATE_ANALYSIS ${a.symbol}`,
      `mint=${a.mint.slice(0, 8)}`,
      `age=${a.ageMinutes.toFixed(1)}m`,
      `mc=${a.marketCap.toFixed(1)}`,
      `cashback=${a.cashbackEnabled}`,
      `cashback_verified=${a.cashbackVerified}`,
      `graduated=${a.graduated}`,
      `buyers_1m=${a.flow1m.buyCount}`,
      `buyers_5m=${a.flow5m.buyCount}`,
      `unique_5m=${a.flow5m.uniqueBuyers}`,
      `sells_5m=${a.flow5m.sellCount}`,
      `sell_ratio=${(a.flow5m.sellRatio * 100).toFixed(0)}%`,
      `gross=${(a.grossMove * 100).toFixed(2)}%`,
      `pullback=${(a.pullback * 100).toFixed(2)}%`,
      `above_vwap=${a.above5mVwap}`,
      `fee_est=${(a.estimatedFeePct * 100).toFixed(2)}%`,
      `cashback_est=${(a.expectedCashbackPct * 100).toFixed(2)}%`,
      `edge=${(a.edgeAfterFees * 100).toFixed(2)}%`,
    ].join(" ")
  );
}

export function evaluateMatureMomentumEntry(
  state: TokenState,
  coin: PumpFunCoin,
  analysis: CandidateAnalysis
): { shouldEnter: boolean; reason: string; score: number; rejectReason?: string } {
  const cfg = getConfig();

  if (analysis.ageMinutes < (cfg.MIN_TOKEN_AGE_MINUTES ?? 15)) {
    return { shouldEnter: false, reason: "too_young", score: 0, rejectReason: "age_below_min" };
  }

  const hasCashbackOrGrad =
    (analysis.cashbackEnabled && analysis.cashbackVerified) ||
    (analysis.graduated && cfg.ALLOW_NON_CASHBACK_IF_PUMPSWAP) ||
    (!cfg.REQUIRE_CASHBACK_VERIFIED && analysis.cashbackEnabled);

  if (!hasCashbackOrGrad && cfg.REQUIRE_CASHBACK_VERIFIED) {
    pushLog("info", `REJECT cashback_not_verified ${analysis.symbol} mint=${analysis.mint.slice(0, 8)}`);
    return { shouldEnter: false, reason: "cashback_not_verified", score: 0, rejectReason: "cashback_not_verified" };
  }

  if (!analysis.volume5mRising && analysis.flow5m.buyCount < 3) {
    return { shouldEnter: false, reason: "volume_flat", score: 0, rejectReason: "volume_not_rising" };
  }

  if (analysis.flow5m.uniqueBuyers < (cfg.RM_MIN_UNIQUE_5M ?? 15)) {
    return { shouldEnter: false, reason: "insufficient_unique", score: 0, rejectReason: `unique_${analysis.flow5m.uniqueBuyers}` };
  }

  if (analysis.flow5m.buyCount <= analysis.flow5m.sellCount) {
    return { shouldEnter: false, reason: "sellers_dominant", score: 0, rejectReason: "buyers_not_gt_sellers" };
  }

  if (analysis.flow5m.sellRatio > (cfg.RM_MAX_SELL_RATIO ?? 0.45)) {
    return { shouldEnter: false, reason: "sell_ratio_high", score: 0, rejectReason: "sell_ratio_high" };
  }

  if (!analysis.above5mVwap && analysis.grossMove < 0.02) {
    return { shouldEnter: false, reason: "below_vwap", score: 0, rejectReason: "below_5m_vwap" };
  }

  const pbMin = cfg.MOVERS_PULLBACK_MIN_PCT ?? 0.03;
  const pbMax = cfg.MOVERS_PULLBACK_MAX_PCT ?? 0.07;
  if (analysis.pullback < pbMin || analysis.pullback > pbMax) {
    if (analysis.grossMove < (cfg.PUMPSWAP_MIN_GROSS_MOVE ?? 0.03)) {
      return {
        shouldEnter: false,
        reason: "no_pullback_or_momentum",
        score: 0,
        rejectReason: `pullback_${(analysis.pullback * 100).toFixed(1)}%`,
      };
    }
  }

  if (analysis.slippageEstimate > (cfg.RM_MAX_SLIPPAGE_PCT ?? 0.02)) {
    return { shouldEnter: false, reason: "slippage_high", score: 0, rejectReason: "slippage_high" };
  }

  const minEdge = cfg.RM_MIN_EDGE_AFTER_FEES ?? 0.02;
  if (analysis.edgeAfterFees < minEdge) {
    pushLog(
      "info",
      `REJECT edge_after_fees_negative ${analysis.symbol} edge=${(analysis.edgeAfterFees * 100).toFixed(2)}% need=${(minEdge * 100).toFixed(0)}%`
    );
    return { shouldEnter: false, reason: "edge_negative", score: 0, rejectReason: "edge_after_fees_negative" };
  }

  const score = Math.min(
    100,
    Math.round(
      40 +
        analysis.flow5m.uniqueBuyers * 2 +
        analysis.edgeAfterFees * 200 +
        (analysis.cashbackEnabled ? 10 : 0) +
        analysis.grossMove * 50
    )
  );

  pushLog(
    "info",
    `EDGE_AFTER_FEES ${analysis.symbol} edge=${(analysis.edgeAfterFees * 100).toFixed(2)}% score=${score}`
  );
  pushLog("info", `MATURE_MOMENTUM_PASS ${analysis.symbol} mint=${analysis.mint.slice(0, 8)} score=${score}`);

  return {
    shouldEnter: true,
    reason: "mature_momentum_cashback",
    score,
  };
}
