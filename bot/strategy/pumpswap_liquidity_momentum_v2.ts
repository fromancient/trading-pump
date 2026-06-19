import { getConfig } from "../config.js";
import type { EnrichedPair } from "../data/dexscreener_api.js";
import {
  estimatePullbackPct,
  trend15mUp,
  volume5mRising,
  vwapReclaimProxy,
} from "../data/dexscreener_api.js";
import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
import { estimateRoundTripCost } from "./route_fees.js";
import {
  computeRealisticEdge,
  logQuoteRejection,
  validateEdge,
  validateJupiterQuote,
} from "./quote_validator.js";
import { pushLog } from "../storage/logger.js";
import type { MatureDecision } from "./reward_momentum_shared.js";

export interface LiquidAnalysis {
  mint: string;
  symbol: string;
  pairAddress: string;
  liquidityUsd: number;
  volume5mUsd: number;
  volume30mUsd: number;
  marketCapUsd: number;
  ageMinutes: number;
  buyers5m: number;
  sellers5m: number;
  trades5m: number;
  uniqueTraders5m: number;
  pullbackPct: number;
  trend15mUp: boolean;
  volume5mRising: boolean;
  vwapReclaim: boolean;
  quotePriceImpactPct: number | null;
  quoteOk: boolean;
  roundTripCostPct: number;
  expectedMovePct: number;
  cashbackBonusPct: number;
  edgeAfterFees: number | null;
  rejectReason?: string;
}

export function isLiquidMomentumStrategy(cfg = getConfig()): boolean {
  return cfg.STRATEGY_TYPE === "pumpswap_liquidity_momentum_v2";
}

export function passesUniverseFilter(pair: EnrichedPair, cfg = getConfig()): string | null {
  if (pair.buys5m < 20) return "buyers_5m_below_min";
  if (pair.uniqueTraders5m < 15) return "unique_5m_below_min";
  if (!pair.graduated && pair.dexId !== "pumpswap") {
    if (!/pump|raydium/i.test(pair.dexId)) return "not_graduated";
  }
  if (pair.ageMinutes < (cfg.LM_MIN_AGE_MINUTES ?? 30)) return "too_young";
  if (pair.marketCapUsd < (cfg.LM_MIN_MARKET_CAP_USD ?? 50_000)) return "mc_below_min";
  if (pair.liquidityUsd < (cfg.LM_MIN_LIQUIDITY_USD ?? 15_000)) return "liquidity_below_min";
  if (pair.volume5mUsd < (cfg.LM_MIN_VOLUME_5M_USD ?? 10_000)) return "volume_5m_below_min";
  if (pair.trades5m < (cfg.LM_MIN_TRADES_5M ?? 80)) return "trades_5m_below_min";
  if (pair.uniqueTraders5m < (cfg.LM_MIN_UNIQUE_TRADERS_5M ?? 40)) return "unique_traders_below_min";
  if (pair.spreadPct > (cfg.LM_MAX_SPREAD_PCT ?? 0.015)) return "spread_high";
  return null;
}

export function evaluateLiquidCandidate(pair: EnrichedPair): MatureDecision | null {
  const reject = passesUniverseFilter(pair);
  if (reject) return { shouldEnter: false, reason: reject, score: 0, hardSkip: true };

  const score = Math.min(
    100,
    Math.round(
      30 +
        pair.liquidityUsd / 2000 +
        pair.volume5mUsd / 1000 +
        pair.trades5m / 5 +
        pair.uniqueTraders5m
    )
  );

  return {
    shouldEnter: false,
    reason: "liquid_momentum_candidate",
    score,
    observeOnly: true,
    entryPath: "liquid_momentum",
  };
}

export function analyzeLiquidCandidate(
  pair: EnrichedPair,
  buyQuote: JupiterQuoteResult | null,
  cashbackEnabled = false,
  cashbackVerified = false
): LiquidAnalysis {
  const cfg = getConfig();
  const pullback = estimatePullbackPct(pair);
  const trendUp = trend15mUp(pair);
  const volRising = volume5mRising(pair, cfg.LM_VOLUME_5M_VS_30M_RATIO ?? 1.5);
  const vwapReclaim = vwapReclaimProxy(pair, cfg.LM_BUYER_SELLER_RATIO ?? 1.25);
  const quoteVal = validateJupiterQuote(buyQuote, {
    maxImpactPct: (cfg.LM_MAX_QUOTE_PRICE_IMPACT ?? 0.01) * 100,
  });
  const costs = estimateRoundTripCost(cfg, quoteVal.ok ? buyQuote : null);

  const tp = cfg.RM_TAKE_PROFIT_PCT ?? 0.06;
  const expectedMove = Math.min(tp, Math.max(0.03, pullback > 0.02 ? pullback * 0.5 : 0.03));

  const cashbackBonus =
    cashbackEnabled && cashbackVerified && cfg.CASHBACK_BONUS_ONLY !== false
      ? cfg.EXPECTED_CASHBACK_PCT ?? 0
      : 0;

  const edge = quoteVal.ok
    ? computeRealisticEdge(expectedMove, costs.totalPct, cashbackBonus)
    : null;

  return {
    mint: pair.mint,
    symbol: pair.symbol,
    pairAddress: pair.pairAddress,
    liquidityUsd: pair.liquidityUsd,
    volume5mUsd: pair.volume5mUsd,
    volume30mUsd: pair.volume30mUsd,
    marketCapUsd: pair.marketCapUsd,
    ageMinutes: pair.ageMinutes,
    buyers5m: pair.buys5m,
    sellers5m: pair.sells5m,
    trades5m: pair.trades5m,
    uniqueTraders5m: pair.uniqueTraders5m,
    pullbackPct: pullback,
    trend15mUp: trendUp,
    volume5mRising: volRising,
    vwapReclaim,
    quotePriceImpactPct: quoteVal.impactPct,
    quoteOk: quoteVal.ok,
    roundTripCostPct: costs.totalPct,
    expectedMovePct: expectedMove,
    cashbackBonusPct: cashbackBonus,
    edgeAfterFees: edge,
  };
}

export function logLiquidAnalysis(a: LiquidAnalysis) {
  const impact = a.quotePriceImpactPct != null ? `${a.quotePriceImpactPct.toFixed(2)}%` : "failed";
  pushLog(
    "info",
    [
      "LIQUID_ANALYSIS",
      a.symbol,
      `mint=${a.mint.slice(0, 8)}`,
      `liq=$${a.liquidityUsd.toFixed(0)}`,
      `vol_5m=$${a.volume5mUsd.toFixed(0)}`,
      `buyers_5m=${a.buyers5m}`,
      `unique_5m=${a.uniqueTraders5m}`,
      `pullback=${(a.pullbackPct * 100).toFixed(2)}%`,
      `quote_impact=${impact}`,
      `quote_status=${a.quoteOk ? "ok" : "failed"}`,
      `round_trip=${(a.roundTripCostPct * 100).toFixed(2)}%`,
      `edge=${a.edgeAfterFees != null ? (a.edgeAfterFees * 100).toFixed(2) + "%" : "null"}`,
    ].join(" ")
  );
}

export function logJupiterQuote(
  mint: string,
  symbol: string,
  buyQuote: JupiterQuoteResult,
  costs: ReturnType<typeof estimateRoundTripCost>
) {
  const val = validateJupiterQuote(buyQuote, { maxImpactPct: 100 });
  pushLog(
    "info",
    [
      "JUPITER_QUOTE",
      symbol,
      `mint=${mint.slice(0, 8)}`,
      `price_impact=${val.impactPct?.toFixed(3) ?? "?"}%`,
      `route=${costs.route}`,
      `round_trip_cost=${(costs.totalPct * 100).toFixed(2)}%`,
      buyQuote.ok ? "quote_ok=true" : `quote_ok=false err=${buyQuote.error}`,
    ].join(" ")
  );
}

export function evaluateLiquidEntry(
  analysis: LiquidAnalysis,
  buyQuote: JupiterQuoteResult | null
): {
  shouldEnter: boolean;
  reason: string;
  score: number;
  rejectReason?: string;
} {
  const cfg = getConfig();
  const quoteVal = validateJupiterQuote(buyQuote, {
    maxImpactPct: (cfg.LM_MAX_QUOTE_PRICE_IMPACT ?? 0.01) * 100,
  });

  if (!quoteVal.ok) {
    logQuoteRejection(analysis.symbol, analysis.mint, quoteVal);
    return {
      shouldEnter: false,
      reason: buyQuote?.errorCode || quoteVal.reason || "no_quote",
      score: 0,
      rejectReason: `quote_failed_${buyQuote?.errorCode || quoteVal.reason}`,
    };
  }

  const edgeCheck = validateEdge(analysis.edgeAfterFees ?? 0, analysis.symbol, 0.3);
  if (!edgeCheck.valid) {
    return { shouldEnter: false, reason: "edge_invalid", score: 0, rejectReason: "edge_invalid" };
  }

  if (!analysis.trend15mUp) {
    return { shouldEnter: false, reason: "trend_not_up", score: 0, rejectReason: "trend_15m_down" };
  }
  if (!analysis.volume5mRising) {
    return { shouldEnter: false, reason: "volume_flat", score: 0, rejectReason: "volume_not_rising" };
  }
  if (analysis.buyers5m <= analysis.sellers5m * (cfg.LM_BUYER_SELLER_RATIO ?? 1.25)) {
    return { shouldEnter: false, reason: "buyers_weak", score: 0, rejectReason: "buyers_not_gt_sellers" };
  }

  const pbMin = cfg.LM_PULLBACK_MIN_PCT ?? 0.03;
  const pbMax = cfg.LM_PULLBACK_MAX_PCT ?? 0.07;
  if (analysis.pullbackPct < pbMin || analysis.pullbackPct > pbMax) {
    return {
      shouldEnter: false,
      reason: "pullback_out_of_range",
      score: 0,
      rejectReason: `pullback_${(analysis.pullbackPct * 100).toFixed(1)}%`,
    };
  }

  if (!analysis.vwapReclaim) {
    return { shouldEnter: false, reason: "no_vwap_reclaim", score: 0, rejectReason: "vwap_not_reclaimed" };
  }

  const maxRoundTrip = cfg.LM_MAX_ROUND_TRIP_COST ?? 0.025;
  if (analysis.roundTripCostPct > maxRoundTrip) {
    return { shouldEnter: false, reason: "round_trip_high", score: 0, rejectReason: "round_trip_cost_high" };
  }

  const minEdge = cfg.LM_MIN_EDGE_AFTER_FEES ?? 0.03;
  if (analysis.edgeAfterFees == null || analysis.edgeAfterFees < minEdge) {
    pushLog(
      "info",
      `REJECT edge_after_fees_negative ${analysis.symbol} edge=${((analysis.edgeAfterFees ?? 0) * 100).toFixed(2)}%`
    );
    return { shouldEnter: false, reason: "edge_negative", score: 0, rejectReason: "edge_after_fees_negative" };
  }

  const score = Math.min(
    100,
    Math.round(50 + analysis.edgeAfterFees * 200 + analysis.uniqueTraders5m + analysis.liquidityUsd / 5000)
  );

  pushLog(
    "info",
    `LIQUID_MOMENTUM_PASS ${analysis.symbol} mint=${analysis.mint.slice(0, 8)} edge=${((analysis.edgeAfterFees ?? 0) * 100).toFixed(2)}% score=${score}`
  );

  return { shouldEnter: true, reason: "pumpswap_liquidity_momentum", score };
}
