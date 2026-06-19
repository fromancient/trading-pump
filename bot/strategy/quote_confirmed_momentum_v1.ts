import { getConfig } from "../config.js";
import type { EnrichedPair } from "../data/dexscreener_api.js";
import { fetchDexPairForMint } from "../data/dexscreener_api.js";
import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
import { fetchJupiterQuote, logQuoteTest } from "../data/jupiter_quote.js";
import { estimateQuoteConfirmedRoundTripCost } from "./route_fees.js";
import { validateJupiterQuote } from "./quote_validator.js";
import { pushLog } from "../storage/logger.js";
import { shouldAnalyzeMint } from "./analysis_dedupe.js";
import type { MatureDecision } from "./reward_momentum_shared.js";
import {
  hasOpenPaperPosition,
  openPaperPosition,
  getPaperExecutorStats,
  incrementPaperStat,
} from "./paper_executor.js";

const processingMints = new Set<string>();

export function evaluateQuoteConfirmedLiquidCandidate(pair: EnrichedPair): MatureDecision | null {
  const cfg = getConfig();
  if (pair.liquidityUsd < (cfg.QCM_MIN_LIQUIDITY_USD ?? 20_000)) return null;
  if (pair.volume5mUsd < (cfg.QCM_MIN_VOLUME_5M_USD ?? 10_000)) return null;
  if (pair.trades5m < (cfg.QCM_MIN_TRADES_5M ?? 80)) return null;
  return {
    shouldEnter: false,
    reason: "liquid_momentum_candidate",
    score: 50,
    observeOnly: true,
    entryPath: "quote_confirmed",
  };
}

const seenLiquidMints = new Map<string, number>();
const recentQuoteOk = new Set<string>();

export interface QuoteConfirmedContext {
  isMigration?: boolean;
  migrationQuoteOk?: boolean;
}

export function isQuoteConfirmedStrategy(cfg = getConfig()): boolean {
  return cfg.STRATEGY_TYPE === "quote_confirmed_momentum_v1";
}

export function getQuoteConfirmedRuntimeStats() {
  const session = getPaperExecutorStats();
  return session;
}

function passesEntryConfirmation(
  pair: EnrichedPair,
  costs: { totalPct: number },
  scanCount: number,
  ctx: QuoteConfirmedContext = {},
  cfg = getConfig()
): string | null {
  const minScans = ctx.isMigration
    ? 1
    : (cfg.QCM_MIN_SCAN_APPEARANCES ?? 2);
  if (scanCount < minScans) {
    return `need_${minScans}_scans got=${scanCount}`;
  }

  const buyerRatio = cfg.QCM_MIN_BUYER_RATIO ?? 1.25;
  if (pair.sells5m > 0 && pair.buys5m < pair.sells5m * buyerRatio) {
    return `buyer_ratio_weak buys=${pair.buys5m} sells=${pair.sells5m}`;
  }
  if (pair.sells5m === 0 && pair.buys5m < (cfg.QCM_MIN_TRADES_5M ?? 80) * 0.6) {
    return "buy_flow_thin";
  }

  const minEdge = cfg.QCM_MIN_NET_EDGE_PCT ?? 0.012;
  const tp1 = cfg.QCM_TP1_PCT ?? 0.05;
  const feeFloor = costs.totalPct + minEdge;
  if (tp1 < feeFloor) {
    return `tp_below_fee_floor tp=${(tp1 * 100).toFixed(2)}% need=${(feeFloor * 100).toFixed(2)}%`;
  }

  return null;
}

function markLiquidSeen(mint: string): number {
  const n = (seenLiquidMints.get(mint) || 0) + 1;
  seenLiquidMints.set(mint, n);
  return n;
}

export function computeSignalScore(
  pair: EnrichedPair,
  quote: JupiterQuoteResult,
  ctx: QuoteConfirmedContext = {}
): number {
  let score = 0;
  if (quote.priceImpactPct <= 0.5) score += 30;
  else if (quote.priceImpactPct <= 1.0) score += 20;
  if (pair.liquidityUsd >= 200_000) score += 25;
  else if (pair.liquidityUsd >= 50_000) score += 20;
  else if (pair.liquidityUsd >= 20_000) score += 10;
  if (pair.volume5mUsd >= 10_000) score += 20;
  if (pair.trades5m >= 100) score += 15;
  else if (pair.trades5m >= 80) score += 10;
  if (ctx.isMigration && ctx.migrationQuoteOk) score += 15;
  const scanCount = seenLiquidMints.get(pair.mint) || 0;
  if (scanCount >= 2) score += 10;
  return score;
}

function passesPaperEntryFilters(
  pair: EnrichedPair,
  quote: JupiterQuoteResult,
  cfg = getConfig()
): string | null {
  if (!quote.ok) return `quote_${quote.errorCode || "failed"}`;
  if ((quote.routeCount ?? 0) < 1) return "no_route";
  if (quote.priceImpactPct > (cfg.QCM_MAX_QUOTE_IMPACT_PCT ?? 1.0)) return "quote_impact_high";
  if (pair.liquidityUsd < (cfg.QCM_MIN_LIQUIDITY_USD ?? 20_000)) return "liquidity_low";
  if (pair.volume5mUsd < (cfg.QCM_MIN_VOLUME_5M_USD ?? 10_000)) return "volume_5m_low";
  if (pair.trades5m < (cfg.QCM_MIN_TRADES_5M ?? 80)) return "trades_5m_low";
  if (hasOpenPaperPosition()) return "position_open";
  return null;
}

export async function processQuoteConfirmedCandidate(
  pair: EnrichedPair,
  ctx: QuoteConfirmedContext = {}
): Promise<void> {
  const cfg = getConfig();
  if (!isQuoteConfirmedStrategy(cfg) || cfg.ONLY_TEST_QUOTES) return;
  if (!shouldAnalyzeMint(pair.mint, cfg.STRATEGY_TYPE, 60_000)) return;
  if (processingMints.has(pair.mint)) return;
  processingMints.add(pair.mint);

  try {
  const scanCount = markLiquidSeen(pair.mint);
  if (scanCount === 1) {
    pushLog(
      "info",
      `LIQUID_CANDIDATE ${pair.symbol} mint=${pair.mint} liq=$${pair.liquidityUsd.toFixed(0)} vol5m=$${pair.volume5mUsd.toFixed(0)} trades=${pair.trades5m}`
    );
  }

  const quote = await fetchJupiterQuote(pair.mint, cfg.TRADE_SIZE_SOL, 100);
  const val = validateJupiterQuote(quote, { maxImpactPct: cfg.QCM_MAX_QUOTE_IMPACT_PCT ?? 1.0 });

  if (!quote.ok || !val.ok) {
    logQuoteTest(pair.symbol, pair.mint, cfg.TRADE_SIZE_SOL, quote);
    pushLog(
      "info",
      `SIGNAL_REJECT ${pair.symbol} reason=quote_failed code=${quote.errorCode || val.reason}`
    );
    incrementPaperStat("signalRejectCount");
    return;
  }

  pushLog(
    "info",
    `QUOTE_OK ${pair.symbol} mint=${pair.mint} impact=${quote.priceImpactPct.toFixed(3)}% routes=${quote.routeCount ?? 0}`
  );
  incrementPaperStat("quoteOkCount");

  const reject = passesPaperEntryFilters(pair, quote, cfg);
  if (reject) {
    pushLog("info", `SIGNAL_REJECT ${pair.symbol} reason=${reject}`);
    incrementPaperStat("signalRejectCount");
    return;
  }

  const score = computeSignalScore(pair, quote, ctx);
  pushLog("info", `SIGNAL_SCORE ${pair.symbol} score=${score} impact=${quote.priceImpactPct.toFixed(3)}%`);
  incrementPaperStat("paperCandidates");

  const minScore = cfg.QCM_MIN_SIGNAL_SCORE ?? 60;
  if (score < minScore) {
    pushLog("info", `SIGNAL_REJECT ${pair.symbol} reason=score_below_min score=${score} need=${minScore}`);
    incrementPaperStat("signalRejectCount");
    return;
  }

  const costs = estimateQuoteConfirmedRoundTripCost(cfg, quote);
  const confirmReject = passesEntryConfirmation(pair, costs, scanCount, ctx, cfg);
  if (confirmReject) {
    pushLog("info", `SIGNAL_REJECT ${pair.symbol} reason=${confirmReject}`);
    incrementPaperStat("signalRejectCount");
    return;
  }

  if (recentQuoteOk.has(pair.mint)) {
    pushLog("info", `SIGNAL_REJECT ${pair.symbol} reason=duplicate_mint_60s`);
    incrementPaperStat("signalRejectCount");
    return;
  }
  recentQuoteOk.add(pair.mint);
  setTimeout(() => recentQuoteOk.delete(pair.mint), 60_000);

  pushLog(
    "info",
    `SIGNAL_PASS ${pair.symbol} mint=${pair.mint} score=${score} est_fees=${(costs.totalPct * 100).toFixed(2)}% scans=${scanCount}`
  );
  incrementPaperStat("signalPassCount");

  openPaperPosition({
    mint: pair.mint,
    symbol: pair.symbol,
    entryPriceUsd: pair.priceUsd,
    sizeSol: cfg.TRADE_SIZE_SOL,
    score,
    quoteImpact: quote.priceImpactPct,
    roundTripCost: costs.totalPct,
    source: ctx.isMigration ? "migration" : "liquid",
    dexPair: pair,
  });
  } finally {
    processingMints.delete(pair.mint);
  }
}

export async function processQuoteConfirmedMigration(
  mint: string,
  symbol: string,
  pool?: string
): Promise<void> {
  const cfg = getConfig();
  if (!isQuoteConfirmedStrategy(cfg) || cfg.ONLY_TEST_QUOTES) return;
  if (!shouldAnalyzeMint(mint, "migration_exec", 60_000)) return;

  const fullMint = mint.trim();
  if (fullMint.length < 32) return;

  pushLog("info", `MIGRATION_QUOTE_TEST ${symbol} mint=${fullMint} pool=${pool || "unknown"}`);

  const pair = await fetchDexPairForMint(fullMint);
  if (!pair) {
    pushLog("info", `SIGNAL_REJECT ${symbol} reason=no_dex_data`);
    incrementPaperStat("signalRejectCount");
    return;
  }

  pushLog(
    "info",
    `DEX_DATA_HEALTH ok ${symbol} liq=$${pair.liquidityUsd.toFixed(0)} vol5m=$${pair.volume5mUsd.toFixed(0)}`
  );

  const quote = await fetchJupiterQuote(fullMint, cfg.TRADE_SIZE_SOL, 100);
  if (!quote.ok) {
    pushLog("info", `SIGNAL_REJECT ${symbol} reason=migration_quote_failed code=${quote.errorCode}`);
    incrementPaperStat("signalRejectCount");
    return;
  }

  pushLog(
    "info",
    `MIGRATION_QUOTE_OK ${symbol} mint=${fullMint} impact=${quote.priceImpactPct.toFixed(3)}%`
  );

  await processQuoteConfirmedCandidate(pair, { isMigration: true, migrationQuoteOk: true });
}

export function clearQuoteConfirmedState(): void {
  seenLiquidMints.clear();
  recentQuoteOk.clear();
  processingMints.clear();
}
