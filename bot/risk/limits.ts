import { getConfig } from "../config.js";
import { logger } from "../storage/logger.js";

interface RiskState {
  tradesThisHour: number[];
  hourStart: number;
  dailyPnlSol: number;
  dayStart: string;
  consecutiveLosses: number;
  failedTxTimestamps: number[];
  halted: boolean;
  haltReason: string | null;
}

const state: RiskState = {
  tradesThisHour: [],
  hourStart: Date.now(),
  dailyPnlSol: 0,
  dayStart: new Date().toISOString().slice(0, 10),
  consecutiveLosses: 0,
  failedTxTimestamps: [],
  halted: false,
  haltReason: null,
};

function resetHourIfNeeded() {
  if (Date.now() - state.hourStart > 3600_000) {
    state.tradesThisHour = [];
    state.hourStart = Date.now();
  }
}

function resetDayIfNeeded() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== state.dayStart) {
    state.dailyPnlSol = 0;
    state.dayStart = today;
  }
}

export function getRiskBlockReason(): string | null {
  const cfg = getConfig();
  resetHourIfNeeded();
  resetDayIfNeeded();

  if (state.halted) return state.haltReason || "halted";

  const recentFails = state.failedTxTimestamps.filter((t) => Date.now() - t < 600_000);
  state.failedTxTimestamps = recentFails;
  if (recentFails.length >= cfg.MAX_FAILED_TX_PER_10MIN) {
    state.halted = true;
    state.haltReason = "too_many_failed_tx";
    logger.warn("Risk halt: too many failed transactions");
    return "too_many_failed_tx";
  }

  if (state.tradesThisHour.length >= cfg.MAX_TRADES_PER_HOUR) {
    return "max_trades_per_hour";
  }

  if (state.dailyPnlSol <= -cfg.MAX_DAILY_LOSS_SOL) {
    state.halted = true;
    state.haltReason = "daily_loss_limit";
    logger.warn({ dailyPnl: state.dailyPnlSol }, "Risk halt: daily loss limit");
    return "daily_loss_limit";
  }

  if (state.consecutiveLosses >= cfg.STOP_AFTER_CONSECUTIVE_LOSSES) {
    state.halted = true;
    state.haltReason = "consecutive_losses";
    logger.warn("Risk halt: consecutive losses");
    return "consecutive_losses";
  }

  return null;
}

export function riskBlocked(): boolean {
  return getRiskBlockReason() != null;
}

export function hasOpenPosition(openCount: number): boolean {
  return openCount >= 1;
}

export function recordTradeEntry() {
  resetHourIfNeeded();
  state.tradesThisHour.push(Date.now());
}

export function recordTradeResult(pnlSol: number) {
  resetDayIfNeeded();
  state.dailyPnlSol += pnlSol;
  if (pnlSol < 0) state.consecutiveLosses++;
  else state.consecutiveLosses = 0;
}

export function recordFailedTx() {
  state.failedTxTimestamps.push(Date.now());
}

export function getRiskStatus() {
  const cfg = getConfig();
  return {
    halted: state.halted,
    haltReason: state.haltReason,
    tradesThisHour: state.tradesThisHour.length,
    maxTradesPerHour: cfg.MAX_TRADES_PER_HOUR,
    dailyPnlSol: state.dailyPnlSol,
    maxDailyLossSol: cfg.MAX_DAILY_LOSS_SOL,
    consecutiveLosses: state.consecutiveLosses,
    maxConsecutiveLosses: cfg.STOP_AFTER_CONSECUTIVE_LOSSES,
    recentFailedTx: state.failedTxTimestamps.filter(
      (t) => Date.now() - t < 600_000
    ).length,
  };
}

export function resetRiskHalt() {
  state.halted = false;
  state.haltReason = null;
  state.consecutiveLosses = 0;
}

export function getMaxTradeSize(walletSol: number): number {
  const cfg = getConfig();
  const pctLimit = walletSol * 0.01;
  return Math.min(cfg.TRADE_SIZE_SOL, pctLimit);
}
