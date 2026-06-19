import { getConfig } from "../config.js";
import type { EnrichedPair } from "../data/dexscreener_api.js";
import { fetchDexPairForMint } from "../data/dexscreener_api.js";
import { fetchJupiterQuote } from "../data/jupiter_quote.js";
import { pushLog } from "../storage/logger.js";
import { recordPaperTradeResult, getPaperStats } from "./paper_tracker.js";

export interface PaperPosition {
  mint: string;
  symbol: string;
  entryPriceUsd: number;
  entryAt: number;
  sizeSol: number;
  score: number;
  quoteImpact: number;
  roundTripCost: number;
  highPriceUsd: number;
  source: string;
  dexPair?: EnrichedPair;
  monitorTimer?: ReturnType<typeof setInterval>;
  tp1Taken: boolean;
  lastMarkAt: number;
  closing: boolean;
}

const positions = new Map<string, PaperPosition>();
let openPositionMint: string | null = null;
const monitorInFlight = new Set<string>();

let onPaperBuy: ((mint: string) => void) | null = null;

export function setPaperBuyCallback(cb: (mint: string) => void): void {
  onPaperBuy = cb;
}

const stats = {
  paperCandidates: 0,
  quoteOkCount: 0,
  signalPassCount: 0,
  signalRejectCount: 0,
  paperBuys: 0,
  paperSells: 0,
  paperWins: 0,
  paperLosses: 0,
  paperNetPnlSol: 0,
};

export type PaperStatKey = keyof typeof stats;

export function incrementPaperStat(key: PaperStatKey, delta = 1): void {
  stats[key] += delta;
}

export function getPaperExecutorStats() {
  return { ...stats };
}

export function resetSessionPaperStats(): void {
  stats.paperCandidates = 0;
  stats.quoteOkCount = 0;
  stats.signalPassCount = 0;
  stats.signalRejectCount = 0;
}

export function hydratePaperExecutorFromDb(): void {
  const db = getPaperStats();
  stats.paperBuys = db.total;
  stats.paperSells = db.total;
  stats.paperWins = db.wins;
  stats.paperLosses = db.losses;
  stats.paperNetPnlSol = db.netPnlSol;
}

export function hasOpenPaperPosition(): boolean {
  return openPositionMint != null && positions.has(openPositionMint);
}

export function openPaperPosition(opts: {
  mint: string;
  symbol: string;
  entryPriceUsd: number;
  sizeSol: number;
  score: number;
  quoteImpact: number;
  roundTripCost: number;
  source: string;
  dexPair?: EnrichedPair;
}): boolean {
  if (hasOpenPaperPosition()) {
    pushLog("info", `SIGNAL_REJECT ${opts.symbol} reason=position_already_open`);
    return false;
  }

  const pos: PaperPosition = {
    mint: opts.mint,
    symbol: opts.symbol,
    entryPriceUsd: opts.entryPriceUsd,
    entryAt: Date.now(),
    sizeSol: opts.sizeSol,
    score: opts.score,
    quoteImpact: opts.quoteImpact,
    roundTripCost: opts.roundTripCost,
    highPriceUsd: opts.entryPriceUsd,
    source: opts.source,
    dexPair: opts.dexPair,
    tp1Taken: false,
    lastMarkAt: 0,
    closing: false,
  };

  positions.set(opts.mint, pos);
  openPositionMint = opts.mint;

  pushLog(
    "info",
    `PAPER_BUY ${opts.symbol} mint=${opts.mint} entry=$${opts.entryPriceUsd.toFixed(8)} impact=${opts.quoteImpact.toFixed(3)}% score=${opts.score} size=${opts.sizeSol}SOL`
  );
  pushLog("info", `PAPER_EXIT_ARMED ${opts.symbol} tp1=${((getConfig().QCM_TP1_PCT ?? 0.05) * 100).toFixed(1)}% tp2=${((getConfig().QCM_TP2_PCT ?? 0.08) * 100).toFixed(1)}% sl=-${((getConfig().QCM_STOP_LOSS_PCT ?? 0.025) * 100).toFixed(1)}% max_hold=7m`);

  incrementPaperStat("paperBuys");
  onPaperBuy?.(opts.mint);

  pos.monitorTimer = setInterval(() => void monitorPaperPosition(opts.mint), 15_000);
  void monitorPaperPosition(opts.mint);

  return true;
}

async function monitorPaperPosition(mint: string): Promise<void> {
  if (monitorInFlight.has(mint)) return;
  const pos = positions.get(mint);
  if (!pos || pos.closing) return;
  monitorInFlight.add(mint);
  try {
    await runPaperMonitorTick(mint, pos);
  } finally {
    monitorInFlight.delete(mint);
  }
}

async function runPaperMonitorTick(mint: string, pos: PaperPosition): Promise<void> {

  const cfg = getConfig();
  const pair = (await fetchDexPairForMint(mint)) || pos.dexPair;
  if (!pair || pair.priceUsd <= 0) return;

  const price = pair.priceUsd;
  if (price > pos.highPriceUsd) pos.highPriceUsd = price;

  const entry = pos.entryPriceUsd;
  const pnlPct = entry > 0 ? (price - entry) / entry : 0;
  const ageSec = Math.round((Date.now() - pos.entryAt) / 1000);
  const markEveryMs = 30_000;
  if (Date.now() - pos.lastMarkAt >= markEveryMs) {
    pos.lastMarkAt = Date.now();
    pushLog(
      "info",
      `PAPER_MARK ${pos.symbol} pnl=${(pnlPct * 100).toFixed(2)}% age=${ageSec}s price=$${price.toFixed(8)}`
    );
  }

  const quote = await fetchJupiterQuote(mint, cfg.TRADE_SIZE_SOL, 100);
  if (!quote.ok) {
    await closePaperPosition(mint, price, "quote_failed_monitor");
    return;
  }

  const tp1 = cfg.QCM_TP1_PCT ?? 0.05;
  const tp2 = cfg.QCM_TP2_PCT ?? 0.08;
  const sl = -(cfg.QCM_STOP_LOSS_PCT ?? 0.025);
  const trail = cfg.QCM_TRAILING_STOP_PCT ?? 0.02;
  const maxHold = cfg.QCM_MAX_HOLD_MS ?? 420_000;

  if (pnlPct >= tp2) {
    await closePaperPosition(mint, price, "take_profit_6");
    return;
  }
  if (pnlPct >= tp1) {
    await closePaperPosition(mint, price, "take_profit_3");
    return;
  }
  if (pnlPct <= sl) {
    await closePaperPosition(mint, price, "stop_loss");
    return;
  }

  if (pos.highPriceUsd > entry && (pos.highPriceUsd - price) / pos.highPriceUsd >= trail) {
    await closePaperPosition(mint, price, "trailing_stop");
    return;
  }

  if (Date.now() - pos.entryAt >= maxHold) {
    await closePaperPosition(mint, price, "max_hold");
    return;
  }

  if (pair.sells5m > pair.buys5m * 1.5 && pnlPct < 0.01) {
    await closePaperPosition(mint, price, "sell_pressure");
  }
}

async function closePaperPosition(
  mint: string,
  exitPriceUsd: number,
  reason: string
): Promise<void> {
  const pos = positions.get(mint);
  if (!pos || pos.closing) return;
  pos.closing = true;

  if (pos.monitorTimer) {
    clearInterval(pos.monitorTimer);
    pos.monitorTimer = undefined;
  }

  const result = recordPaperTradeResult(
    {
      mint: pos.mint,
      symbol: pos.symbol,
      entryAt: pos.entryAt,
      entryPriceUsd: pos.entryPriceUsd,
      sizeSol: pos.sizeSol,
      edgeAfterFees: pos.score / 100,
      roundTripCost: pos.roundTripCost,
      reason: pos.source,
    },
    exitPriceUsd,
    reason
  );

  stats.paperSells++;
  stats.paperNetPnlSol += result.pnlSol;
  if (result.pnlSol > 0) stats.paperWins++;
  else if (result.pnlSol < 0) stats.paperLosses++;

  pushLog(
    "info",
    `PAPER_SELL ${pos.symbol} reason=${reason} exit=$${exitPriceUsd.toFixed(8)} pnl=${(result.pnlPct * 100).toFixed(2)}% fees_est=${(pos.roundTripCost * 100).toFixed(2)}% net=${result.pnlSol.toFixed(5)}SOL`
  );

  positions.delete(mint);
  if (openPositionMint === mint) openPositionMint = null;
}

export function stopAllPaperMonitors(): void {
  for (const pos of positions.values()) {
    if (pos.monitorTimer) clearInterval(pos.monitorTimer);
  }
  positions.clear();
  openPositionMint = null;
}
