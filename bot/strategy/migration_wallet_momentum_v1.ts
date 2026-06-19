import { getConfig } from "../config.js";
import type { EnrichedPair } from "../data/dexscreener_api.js";
import {
  estimatePullbackPct,
  vwapReclaimProxy,
} from "../data/dexscreener_api.js";
import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
import { countTrackedWalletBuys } from "../data/wallet_cohort.js";
import { estimateRoundTripCost } from "./route_fees.js";
import {
  computeRealisticEdge,
  logQuoteRejection,
  validateEdge,
  validateJupiterQuote,
} from "./quote_validator.js";
import { pushLog } from "../storage/logger.js";
import type { MatureDecision } from "./reward_momentum_shared.js";

export interface MigrationEvent {
  mint: string;
  symbol: string;
  migratedAt: number;
  pool?: string;
}

export interface MigrationAnalysis {
  mint: string;
  symbol: string;
  migrationAgeMinutes: number;
  liquidityUsd: number;
  volume5mUsd: number;
  volume1mUsd: number;
  buyers1m: number;
  sellers1m: number;
  buyers5m: number;
  sellers5m: number;
  uniqueTraders5m: number;
  pullbackPct: number;
  vwapReclaim: boolean;
  quotePriceImpactPct: number | null;
  quoteOk: boolean;
  roundTripCostPct: number;
  expectedMovePct: number;
  edgeAfterFees: number | null;
  migrationScore: number;
  trackedWalletBuys: number;
  rejectReason?: string;
}

export function isMigrationWalletStrategy(cfg = getConfig()): boolean {
  return cfg.STRATEGY_TYPE === "migration_wallet_momentum_v1";
}

export function passesMigrationUniverse(
  pair: EnrichedPair,
  migrationAgeMin: number,
  cfg = getConfig()
): string | null {
  if (pair.liquidityUsd < (cfg.LM_MIN_LIQUIDITY_USD ?? 15_000)) return "liquidity_below_min";
  if (pair.volume5mUsd < (cfg.LM_MIN_VOLUME_5M_USD ?? 10_000)) return "volume_5m_below_min";
  if (pair.trades5m < (cfg.LM_MIN_TRADES_5M ?? 80)) return "trades_5m_below_min";
  if (pair.uniqueTraders5m < (cfg.LM_MIN_UNIQUE_TRADERS_5M ?? 40)) return "unique_traders_below_min";
  if (pair.buys5m < 20) return "buyers_5m_below_min";
  if (migrationAgeMin < (cfg.MIGRATION_AGE_MIN_MINUTES ?? 1)) return "migration_too_fresh";
  if (migrationAgeMin > (cfg.MIGRATION_AGE_MAX_MINUTES ?? 30)) return "migration_too_old";
  return null;
}

export function evaluateMigrationCandidate(
  pair: EnrichedPair,
  migrationAgeMin: number
): MatureDecision | null {
  const reject = passesMigrationUniverse(pair, migrationAgeMin);
  if (reject) return { shouldEnter: false, reason: reject, score: 0, hardSkip: true };

  const score = Math.min(
    100,
    Math.round(
      40 +
        pair.liquidityUsd / 1500 +
        pair.volume5mUsd / 800 +
        pair.trades5m / 4 +
        (migrationAgeMin <= 10 ? 15 : 0)
    )
  );

  return {
    shouldEnter: false,
    reason: "migration_candidate",
    score,
    observeOnly: true,
    entryPath: "migration_momentum",
  };
}

function estimateBuyers1m(pair: EnrichedPair): { buys: number; sells: number; vol: number } {
  const total = pair.trades5m || 0;
  const buys5 = pair.buys5m || 0;
  const sells5 = pair.sells5m || 0;
  const vol5 = pair.volume5mUsd || 0;
  return {
    buys: Math.max(1, Math.round(buys5 / 5)),
    sells: Math.max(0, Math.round(sells5 / 5)),
    vol: vol5 / 5,
  };
}

export function computeMigrationScore(
  pair: EnrichedPair,
  migrationAgeMin: number,
  trackedWallets: number
): number {
  let score = 0;
  if (migrationAgeMin >= 1 && migrationAgeMin <= 10) score += 25;
  if (pair.liquidityUsd >= 25_000) score += 15;
  if (pair.volume5mUsd >= 15_000) score += 15;
  if (pair.buys5m > pair.sells5m * 1.2) score += 15;
  if (pair.trades5m >= 100) score += 10;
  if (trackedWallets >= 2) score += 20;
  return Math.min(100, score);
}

export function analyzeMigrationCandidate(
  pair: EnrichedPair,
  migrationAgeMin: number,
  buyQuote: JupiterQuoteResult | null
): MigrationAnalysis {
  const cfg = getConfig();
  const flow1m = estimateBuyers1m(pair);
  const pullback = estimatePullbackPct(pair);
  const vwapReclaim = vwapReclaimProxy(pair, cfg.MW_BUYERS_1M_RATIO ?? 1.3);
  const quoteVal = validateJupiterQuote(buyQuote, {
    maxImpactPct: (cfg.LM_MAX_QUOTE_PRICE_IMPACT ?? 0.015) * 100,
    brokenThresholdPct: 50,
  });
  const costs = estimateRoundTripCost(cfg, quoteVal.ok ? buyQuote : null);
  const tracked = countTrackedWalletBuys(pair.mint);
  const migrationScore = computeMigrationScore(pair, migrationAgeMin, tracked);

  const tp = cfg.RM_TAKE_PROFIT_PCT ?? 0.06;
  const expectedMove = Math.min(tp, Math.max(0.025, pullback > 0.02 ? pullback * 0.6 : 0.03));
  const edge = quoteVal.ok
    ? computeRealisticEdge(expectedMove, costs.totalPct, 0)
    : null;

  return {
    mint: pair.mint,
    symbol: pair.symbol,
    migrationAgeMinutes: migrationAgeMin,
    liquidityUsd: pair.liquidityUsd,
    volume5mUsd: pair.volume5mUsd,
    volume1mUsd: flow1m.vol,
    buyers1m: flow1m.buys,
    sellers1m: flow1m.sells,
    buyers5m: pair.buys5m,
    sellers5m: pair.sells5m,
    uniqueTraders5m: pair.uniqueTraders5m,
    pullbackPct: pullback,
    vwapReclaim,
    quotePriceImpactPct: quoteVal.impactPct,
    quoteOk: quoteVal.ok,
    roundTripCostPct: costs.totalPct,
    expectedMovePct: expectedMove,
    edgeAfterFees: edge,
    migrationScore,
    trackedWalletBuys: tracked,
  };
}

export function logMigrationAnalysis(a: MigrationAnalysis) {
  const impact =
    a.quotePriceImpactPct != null ? `${a.quotePriceImpactPct.toFixed(2)}%` : "failed";
  pushLog(
    "info",
    [
      "MIGRATION_ANALYSIS",
      a.symbol,
      `mint=${a.mint.slice(0, 8)}`,
      `mig_age=${a.migrationAgeMinutes.toFixed(1)}m`,
      `liq=$${a.liquidityUsd.toFixed(0)}`,
      `vol_5m=$${a.volume5mUsd.toFixed(0)}`,
      `buyers_1m=${a.buyers1m}`,
      `sellers_1m=${a.sellers1m}`,
      `buyers_5m=${a.buyers5m}`,
      `unique_5m=${a.uniqueTraders5m}`,
      `pullback=${(a.pullbackPct * 100).toFixed(2)}%`,
      `vwap_reclaim=${a.vwapReclaim}`,
      `quote_impact=${impact}`,
      `quote_status=${a.quoteOk ? "ok" : "failed"}`,
      `round_trip=${(a.roundTripCostPct * 100).toFixed(2)}%`,
      `edge=${a.edgeAfterFees != null ? (a.edgeAfterFees * 100).toFixed(2) + "%" : "null"}`,
      `mig_score=${a.migrationScore}`,
      `tracked_wallets=${a.trackedWalletBuys}`,
    ].join(" ")
  );
}

export function evaluateMigrationEntry(
  analysis: MigrationAnalysis,
  buyQuote: JupiterQuoteResult | null
): { shouldEnter: boolean; reason: string; score: number; rejectReason?: string } {
  const cfg = getConfig();
  const quoteVal = validateJupiterQuote(buyQuote, {
    maxImpactPct: (cfg.LM_MAX_QUOTE_PRICE_IMPACT ?? 0.015) * 100,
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

  const pbMin = cfg.MW_PULLBACK_MIN_PCT ?? 0.02;
  const pbMax = cfg.MW_PULLBACK_MAX_PCT ?? 0.05;
  if (analysis.pullbackPct < pbMin || analysis.pullbackPct > pbMax) {
    return {
      shouldEnter: false,
      reason: "pullback_out_of_range",
      score: 0,
      rejectReason: `pullback_${(analysis.pullbackPct * 100).toFixed(1)}%`,
    };
  }

  if (!analysis.vwapReclaim) {
    return { shouldEnter: false, reason: "no_vwap", score: 0, rejectReason: "vwap_not_reclaimed" };
  }

  const ratio1m = cfg.MW_BUYERS_1M_RATIO ?? 1.3;
  if (analysis.buyers1m <= analysis.sellers1m * ratio1m) {
    return { shouldEnter: false, reason: "buyers_1m_weak", score: 0, rejectReason: "buyers_1m_weak" };
  }

  const ratio5m = cfg.MW_BUYERS_5M_RATIO ?? 1.2;
  if (analysis.buyers5m <= analysis.sellers5m * ratio5m) {
    return { shouldEnter: false, reason: "buyers_5m_weak", score: 0, rejectReason: "buyers_5m_weak" };
  }

  const vol1mMin = (analysis.volume5mUsd / 5) * (cfg.MW_VOLUME_1M_RATIO ?? 1.2);
  if (analysis.volume1mUsd < vol1mMin) {
    return { shouldEnter: false, reason: "volume_1m_flat", score: 0, rejectReason: "volume_1m_flat" };
  }

  const maxRoundTrip = cfg.LM_MAX_ROUND_TRIP_COST ?? 0.025;
  if (analysis.roundTripCostPct > maxRoundTrip) {
    return { shouldEnter: false, reason: "round_trip_high", score: 0, rejectReason: "round_trip_cost_high" };
  }

  const minEdge = cfg.LM_MIN_EDGE_AFTER_FEES ?? 0.025;
  if (analysis.edgeAfterFees == null || analysis.edgeAfterFees < minEdge) {
    pushLog(
      "info",
      `REJECT edge_after_fees_negative ${analysis.symbol} edge=${((analysis.edgeAfterFees ?? 0) * 100).toFixed(2)}%`
    );
    return { shouldEnter: false, reason: "edge_negative", score: 0, rejectReason: "edge_after_fees_negative" };
  }

  const minScore = cfg.MW_MIN_MIGRATION_SCORE ?? 85;
  const hasWalletSignal = analysis.trackedWalletBuys >= (cfg.MW_TRACKED_WALLET_MIN ?? 2);
  if (!hasWalletSignal && analysis.migrationScore < minScore) {
    return {
      shouldEnter: false,
      reason: "no_wallet_or_score",
      score: analysis.migrationScore,
      rejectReason: `score_${analysis.migrationScore}`,
    };
  }

  if (hasWalletSignal) {
    pushLog(
      "info",
      `WALLET_COHORT_SIGNAL ${analysis.symbol} mint=${analysis.mint.slice(0, 8)} wallets=${analysis.trackedWalletBuys}`
    );
  }

  pushLog(
    "info",
    `MIGRATION_MOMENTUM_PASS ${analysis.symbol} edge=${((analysis.edgeAfterFees ?? 0) * 100).toFixed(2)}% score=${analysis.migrationScore}`
  );

  return {
    shouldEnter: true,
    reason: "migration_wallet_momentum",
    score: analysis.migrationScore,
  };
}
