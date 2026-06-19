import { getConfig, type StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";
import { isBlacklisted } from "../risk/blacklist.js";
import { isSpamMint } from "./pump_parse.js";
import { getCreatorLaunchesInWindow } from "./creator_score.js";
import { getPublicKeyString } from "../wallet.js";
import {
  estimateGrossPnlFromCurve,
  getPostEntryBuys,
  getPostEntrySells,
} from "./net_pnl.js";

export interface PumpSnapDecision {
  shouldEnter: boolean;
  reason: string;
  score: number;
  observeOnly: boolean;
  pending?: boolean;
  entryPath?: "event_pump";
}

const SPAM_NAME_RE = /^(test|awd|cooked|lola|bmc|hammer|claw|qyam)$/i;

function earlyExternalBuys(state: TokenState, windowMs: number) {
  const cutoff = state.createdAt + windowMs;
  return state.buys.filter(
    (b) =>
      (b.timestamp || 0) <= cutoff &&
      b.traderPublicKey &&
      b.traderPublicKey !== state.creator
  );
}

function earlyExternalSells(state: TokenState, windowMs: number) {
  const cutoff = state.createdAt + windowMs;
  return state.sells.filter(
    (s) =>
      (s.timestamp || 0) <= cutoff &&
      s.traderPublicKey &&
      s.traderPublicKey !== state.creator
  );
}

function uniqueBuyers(buys: { traderPublicKey?: string }[]): number {
  return new Set(buys.map((b) => b.traderPublicKey).filter(Boolean)).size;
}

function largestBuyerShare(buys: { traderPublicKey?: string; solAmount?: number }[]): number {
  const total = buys.reduce((s, b) => s + (b.solAmount || 0), 0);
  if (total <= 0) return 0;
  const byWallet = new Map<string, number>();
  for (const b of buys) {
    if (!b.traderPublicKey) continue;
    byWallet.set(b.traderPublicKey, (byWallet.get(b.traderPublicKey) || 0) + (b.solAmount || 0));
  }
  let max = 0;
  for (const v of byWallet.values()) max = Math.max(max, v);
  return max / total;
}

function firstTradeDelayMs(state: TokenState): number | null {
  if (!state.firstExternalBuyAt) return null;
  return state.firstExternalBuyAt - state.createdAt;
}

export function isPumpSnapStrategy(cfg: StrategyConfig): boolean {
  return (
    cfg.STRATEGY_TYPE === "pump_snap_10ms_v4" ||
    cfg.STRATEGY_TYPE === "pump_snap_10ms_v5_one_shot" ||
    cfg.STRATEGY_TYPE === "pump_snap_10ms_v6_cycle_one_position"
  );
}

export function isOneShotSession(cfg: StrategyConfig): boolean {
  return cfg.STRATEGY_TYPE === "pump_snap_10ms_v5_one_shot";
}

export function isCycleOnePosition(cfg: StrategyConfig): boolean {
  return cfg.STRATEGY_TYPE === "pump_snap_10ms_v6_cycle_one_position";
}

function grossPumpVelocity100ms(state: TokenState): number {
  const v0 = state.initialVSol;
  const v100 = state.vSolAt(100) ?? state.latestVSol;
  if (v0 <= 0) return 0;
  return (v100 - v0) / v0;
}

export function evaluatePumpSnapEntry(
  state: TokenState,
  opts: {
    wsStable: boolean;
    symbolOnCooldown: boolean;
    creatorOnCooldown: boolean;
    walletUnknown?: boolean;
  }
): PumpSnapDecision {
  const cfg = getConfig();
  const ageMs = Date.now() - state.createdAt;

  if (!cfg.ENABLE_EVENT_PUMP_MODE) {
    return { shouldEnter: false, reason: "event_pump_disabled", score: 0, observeOnly: true };
  }
  if (opts.walletUnknown) {
    return { shouldEnter: false, reason: "wallet_unknown", score: 0, observeOnly: true };
  }

  if (!opts.wsStable) {
    return { shouldEnter: false, reason: "ws_unstable", score: 0, observeOnly: false };
  }
  if (isBlacklisted(state.creator)) {
    return { shouldEnter: false, reason: "creator_blacklisted", score: 0, observeOnly: false };
  }
  if (isSpamMint(state.mint)) {
    return { shouldEnter: false, reason: "spam_mint", score: 0, observeOnly: false };
  }
  if (cfg.SKIP_USDC_QUOTES && state.quoteAsset !== "SOL") {
    return {
      shouldEnter: false,
      reason: state.quoteAsset === "USDC" ? "usdc_quote" : "unknown_quote",
      score: 0,
      observeOnly: false,
    };
  }
  if (opts.symbolOnCooldown) {
    return { shouldEnter: false, reason: "symbol_cooldown", score: 0, observeOnly: true };
  }
  if (opts.creatorOnCooldown) {
    return { shouldEnter: false, reason: "creator_cooldown", score: 0, observeOnly: true };
  }
  if (getCreatorLaunchesInWindow(state.creator) > cfg.MAX_CREATOR_LAUNCHES_WINDOW) {
    return { shouldEnter: false, reason: "creator_spam_launching", score: 0, observeOnly: true };
  }

  const sym = state.symbol.trim();
  if (sym.length <= 2 || SPAM_NAME_RE.test(sym)) {
    return { shouldEnter: false, reason: "spam_symbol", score: 0, observeOnly: true };
  }
  if (!state.name?.trim()) {
    return { shouldEnter: false, reason: "no_metadata", score: 0, observeOnly: true };
  }
  if (state.initialDevBuySol < cfg.MIN_DEV_BUY_SOL) {
    return { shouldEnter: false, reason: "dev_buy_too_small", score: 0, observeOnly: false };
  }
  if (state.initialDevBuySol > cfg.MAX_DEV_BUY_SOL) {
    return { shouldEnter: false, reason: "dev_buy_too_large_hard", score: 0, observeOnly: false };
  }

  if (ageMs < cfg.OBSERVE_MS) {
    return { shouldEnter: false, reason: "observing", score: 0, observeOnly: true, pending: true };
  }

  if (ageMs > cfg.EARLY_WINDOW_MS) {
    return { shouldEnter: false, reason: "no_early_pump", score: 0, observeOnly: true };
  }

  const entryV = state.latestVSol || state.initialVSol;
  if (entryV < cfg.ENTRY_VSOL_MIN || entryV > cfg.ENTRY_VSOL_MAX) {
    return { shouldEnter: false, reason: "entry_vsol_out_of_range", score: 0, observeOnly: true };
  }

  const earlyBuys = earlyExternalBuys(state, cfg.EARLY_WINDOW_MS);
  const earlySells = earlyExternalSells(state, cfg.EARLY_WINDOW_MS);

  if (earlySells.length > 0) {
    return { shouldEnter: false, reason: "early_sell_before_entry", score: 0, observeOnly: true };
  }

  const tradeDelay = firstTradeDelayMs(state);
  if (tradeDelay == null || tradeDelay > cfg.MAX_FIRST_TRADE_DELAY_MS) {
    return { shouldEnter: false, reason: "no_fast_first_trade", score: 0, observeOnly: true, pending: true };
  }

  if (earlyBuys.length < cfg.MIN_BUY_COUNT) {
    return { shouldEnter: false, reason: "insufficient_buy_count", score: 0, observeOnly: true, pending: true };
  }

  const buyers = uniqueBuyers(earlyBuys);
  if (buyers < cfg.MIN_UNIQUE_BUYERS) {
    return { shouldEnter: false, reason: "insufficient_unique_buyers", score: 0, observeOnly: true, pending: true };
  }

  const whaleShare = largestBuyerShare(earlyBuys);
  if (whaleShare > cfg.WHALE_PUMP_SHARE_PCT) {
    return { shouldEnter: false, reason: "whale_dominated_pump", score: 0, observeOnly: true };
  }

  const score = Math.min(
    100,
    Math.round(50 + buyers * 12 + earlyBuys.length * 8 + Math.max(0, 30 - (tradeDelay || 30)))
  );

  if (score < cfg.MIN_EVENT_PUMP_SCORE) {
    return {
      shouldEnter: false,
      reason: "score_below_min",
      score,
      observeOnly: true,
      pending: ageMs < cfg.EARLY_WINDOW_MS,
    };
  }

  const velocity = grossPumpVelocity100ms(state);
  if (velocity < cfg.MIN_GROSS_PUMP_VELOCITY_100MS) {
    return {
      shouldEnter: false,
      reason: "insufficient_pump_velocity",
      score,
      observeOnly: true,
      pending: ageMs < cfg.EARLY_WINDOW_MS,
    };
  }

  return {
    shouldEnter: true,
    reason: "event_pump",
    score,
    observeOnly: false,
    entryPath: "event_pump",
  };
}

export type PumpSnapExitReason =
  | "pump_sell_fast"
  | "pump_sell_extreme"
  | "dump_sell_fast"
  | "sell_pressure"
  | "no_pump_exit"
  | "vsol_rise_fast"
  | "vsol_rise_extreme"
  | "vsol_drop_from_high"
  | "sell_buy_ratio"
  | "whale_dump"
  | "time_exit"
  | "emergency_sell";

export interface PumpSnapExitDecision {
  shouldExit: boolean;
  reason: PumpSnapExitReason | null;
  grossPnl: number;
}

export function evaluatePumpSnapExit(state: TokenState): PumpSnapExitDecision {
  const cfg = getConfig();
  if (!state.buyAt || state.sold) {
    return { shouldExit: false, reason: null, grossPnl: 0 };
  }

  const ourWallet = getPublicKeyString();
  const gross = estimateGrossPnlFromCurve(state);
  const ageMs = Date.now() - state.buyAt;
  const entryV = state.entryVSol || state.initialVSol;
  const currentV = state.latestVSol || entryV;

  if (state.localHighVSol == null || currentV > state.localHighVSol) {
    state.localHighVSol = currentV;
  }

  if (ageMs >= cfg.MAX_HOLD_MS) {
    return { shouldExit: true, reason: "time_exit", grossPnl: gross };
  }

  if (state.emergencyExit) {
    return { shouldExit: true, reason: "emergency_sell", grossPnl: gross };
  }

  if (gross >= cfg.PUMP_SELL_EXTREME_PCT) {
    return { shouldExit: true, reason: "pump_sell_extreme", grossPnl: gross };
  }

  if (ageMs <= cfg.PUMP_SELL_FAST_MS && gross >= cfg.PUMP_SELL_FAST_PCT) {
    return { shouldExit: true, reason: "pump_sell_fast", grossPnl: gross };
  }

  if (entryV > 0 && (entryV - currentV) / entryV >= cfg.DUMP_VSOL_DROP_PCT) {
    return { shouldExit: true, reason: "dump_sell_fast", grossPnl: gross };
  }

  const postBuys = getPostEntryBuys(state, ourWallet);
  const postSells = getPostEntrySells(state, ourWallet);
  const postBuyers = new Set(postBuys.map((b) => b.traderPublicKey).filter(Boolean)).size;

  if (postSells.length > 0 && postBuyers < 2) {
    return { shouldExit: true, reason: "sell_pressure", grossPnl: gross };
  }

  if (ageMs >= cfg.NO_PUMP_MS && gross < cfg.NO_PUMP_MIN_GROSS_PCT) {
    return { shouldExit: true, reason: "no_pump_exit", grossPnl: gross };
  }

  if (ageMs <= cfg.VSOL_RISE_FAST_MS && gross >= cfg.VSOL_RISE_FAST_PCT) {
    return { shouldExit: true, reason: "vsol_rise_fast", grossPnl: gross };
  }

  if (ageMs <= cfg.VSOL_RISE_EXTREME_MS && gross >= cfg.VSOL_RISE_EXTREME_PCT) {
    return { shouldExit: true, reason: "vsol_rise_extreme", grossPnl: gross };
  }

  const high = state.localHighVSol || entryV;
  if (high > entryV && (high - currentV) / high >= cfg.VSOL_DROP_FROM_HIGH_PCT) {
    return { shouldExit: true, reason: "vsol_drop_from_high", grossPnl: gross };
  }

  if (ageMs <= cfg.SELL_BUY_RATIO_MS) {
    const postEntryBuys = state.buys.filter(
      (b) => (b.timestamp || 0) > state.buyAt! && b.traderPublicKey !== ourWallet
    );
    const postEntrySells = state.sells.filter(
      (s) => (s.timestamp || 0) > state.buyAt! && s.traderPublicKey !== ourWallet
    );
    if (postEntrySells.length >= postEntryBuys.length && postEntrySells.length > 0) {
      return { shouldExit: true, reason: "sell_buy_ratio", grossPnl: gross };
    }
  }

  const earlyPostBuys = state.buys.filter(
    (b) =>
      (b.timestamp || 0) > state.buyAt! &&
      (b.timestamp || 0) <= state.buyAt! + cfg.PUMP_SELL_FAST_MS &&
      b.traderPublicKey &&
      b.traderPublicKey !== ourWallet &&
      b.traderPublicKey !== state.creator
  );
  if (earlyPostBuys.length > 0) {
    const share = largestBuyerShare(earlyPostBuys);
    if (share > cfg.WHALE_PUMP_SHARE_PCT) {
      return { shouldExit: true, reason: "whale_dump", grossPnl: gross };
    }
  }

  return { shouldExit: false, reason: null, grossPnl: gross };
}
