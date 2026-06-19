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

export type ParticipationLane = "create_snap" | "fast_flow" | "follow_through";

export interface ParticipationDecision {
  shouldEnter: boolean;
  reason: string;
  score: number;
  observeOnly: boolean;
  pending?: boolean;
  queueFollowThrough?: boolean;
  hardSkip?: boolean;
  entryPath?: ParticipationLane;
  lane?: ParticipationLane;
}

export interface TokenFlowMetrics {
  buyCount: number;
  uniqueBuyers: number;
  sellCount: number;
  grossMove: number;
  ageMs: number;
}

/** Reasons that should queue follow-through instead of final skip. */
export const SOFT_QUEUE_FT = new Set([
  "fast_lane_too_late",
  "fast_flow_too_late",
  "no_fast_first_trade",
  "insufficient_buy_count",
  "insufficient_unique_buyers",
  "insufficient_gross_move",
  "score_below_min",
  "expected_gross_too_low",
  "entry_vsol_out_of_range",
  "soft_vsol_high",
  "creator_spam_soft_penalty",
  "dev_buy_too_small",
  "dev_buy_out_of_create_range",
  "create_snap_too_late",
  "spam_symbol",
  "creator_spam_launching",
  "observing_ft",
  "no_lane_pass",
]);

const SPAM_NAME_RE = /^(test|awd|cooked|lola|bmc|hammer|claw|qyam)$/i;

export function isParticipationStrategy(cfg: StrategyConfig): boolean {
  return (
    cfg.STRATEGY_TYPE === "participation_scalp_v7" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v8" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v9_force_engage" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v10_follow_through_only"
  );
}

export function isParticipationV9(cfg: StrategyConfig): boolean {
  return cfg.STRATEGY_TYPE === "participation_scalp_v9_force_engage";
}

export function isFollowThroughOnly(cfg: StrategyConfig): boolean {
  return cfg.STRATEGY_TYPE === "participation_scalp_v10_follow_through_only";
}

export function isCycleOnePosition(cfg: StrategyConfig): boolean {
  return (
    cfg.STRATEGY_TYPE === "pump_snap_10ms_v6_cycle_one_position" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v7" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v8" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v9_force_engage" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v10_follow_through_only"
  );
}

export function shouldQueueFollowThrough(reason: string): boolean {
  return SOFT_QUEUE_FT.has(reason);
}

function externalBuysInWindow(state: TokenState, windowMs: number) {
  const cutoff = state.createdAt + windowMs;
  return state.buys.filter(
    (b) =>
      (b.timestamp || 0) <= cutoff &&
      b.traderPublicKey &&
      b.traderPublicKey !== state.creator
  );
}

function externalSellsInWindow(state: TokenState, windowMs: number) {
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

export function grossMoveSinceLaunch(state: TokenState): number {
  const v0 = state.initialVSol;
  const v = state.latestVSol || v0;
  if (v0 <= 0) return 0;
  return (v - v0) / v0;
}

export function getTokenFlowMetrics(state: TokenState, laneChecked?: string): TokenFlowMetrics {
  const ageMs = Date.now() - state.createdAt;
  const buys = externalBuysInWindow(state, ageMs);
  const sells = externalSellsInWindow(state, ageMs);
  return {
    buyCount: buys.length,
    uniqueBuyers: uniqueBuyers(buys),
    sellCount: sells.length,
    grossMove: grossMoveSinceLaunch(state),
    ageMs,
  };
}

function firstTradeDelayMs(state: TokenState): number | null {
  if (!state.firstExternalBuyAt) return null;
  return state.firstExternalBuyAt - state.createdAt;
}

function hardSkip(
  state: TokenState,
  opts: { wsStable: boolean; walletUnknown?: boolean }
): ParticipationDecision | null {
  const cfg = getConfig();
  if (!opts.wsStable) {
    return { shouldEnter: false, reason: "ws_unstable", score: 0, observeOnly: false, hardSkip: true };
  }
  if (opts.walletUnknown) {
    return { shouldEnter: false, reason: "wallet_unknown", score: 0, observeOnly: true, hardSkip: true };
  }
  if (isBlacklisted(state.creator)) {
    return { shouldEnter: false, reason: "creator_blacklisted", score: 0, observeOnly: false, hardSkip: true };
  }
  if (isSpamMint(state.mint)) {
    return { shouldEnter: false, reason: "spam_mint", score: 0, observeOnly: false, hardSkip: true };
  }
  if (cfg.SKIP_USDC_QUOTES && state.quoteAsset !== "SOL") {
    return {
      shouldEnter: false,
      reason: state.quoteAsset === "USDC" ? "usdc_quote" : "unknown_quote",
      score: 0,
      observeOnly: false,
      hardSkip: true,
    };
  }
  const entryV = state.latestVSol || state.initialVSol;
  if (entryV > cfg.HARD_VSOL_MAX) {
    return { shouldEnter: false, reason: "hard_vsol_too_high", score: 0, observeOnly: false, hardSkip: true };
  }
  if (state.initialDevBuySol < cfg.DEV_BUY_HARD_SKIP_MIN) {
    return { shouldEnter: false, reason: "dev_buy_too_small", score: 0, observeOnly: false, hardSkip: true };
  }
  if (state.initialDevBuySol > cfg.DEV_BUY_HARD_SKIP_MAX) {
    return { shouldEnter: false, reason: "dev_buy_too_large", score: 0, observeOnly: false, hardSkip: true };
  }
  return null;
}

function softOrQueue(reason: string, score: number, pending = true): ParticipationDecision {
  const queue = shouldQueueFollowThrough(reason);
  return {
    shouldEnter: false,
    reason,
    score,
    observeOnly: true,
    pending,
    queueFollowThrough: queue,
    hardSkip: !queue,
  };
}

export function passesFollowThroughFlow(
  state: TokenState,
  cfg = getConfig()
): { pass: boolean; mode?: "strong" | "aggressive" } {
  const metrics = getTokenFlowMetrics(state);
  const gross = metrics.grossMove;
  const grossMax = cfg.FT_GROSS_MOVE_MAX ?? 0.2;

  if (gross > grossMax) return { pass: false };

  const strong =
    metrics.buyCount >= (cfg.FT_STRONG_BUY_COUNT ?? 3) &&
    metrics.uniqueBuyers >= (cfg.FT_STRONG_UNIQUE ?? 3) &&
    gross >= (cfg.FT_STRONG_GROSS_MIN ?? 0.08) &&
    gross <= grossMax &&
    metrics.sellCount <= (cfg.FT_STRONG_MAX_SELLS ?? 1);

  const aggressive =
    metrics.buyCount >= (cfg.FT_AGG_BUY_COUNT ?? 2) &&
    metrics.uniqueBuyers >= (cfg.FT_AGG_UNIQUE ?? 2) &&
    gross >= (cfg.FT_AGG_GROSS_MIN ?? 0.1) &&
    gross <= grossMax &&
    metrics.sellCount <= (cfg.FT_AGG_MAX_SELLS ?? 0);

  if (strong) return { pass: true, mode: "strong" };
  if (aggressive) return { pass: true, mode: "aggressive" };
  return { pass: false };
}

function evaluateCreateSnapLane(
  state: TokenState,
  opts: { symbolOnCooldown: boolean; creatorOnCooldown: boolean }
): ParticipationDecision {
  const cfg = getConfig();
  const ageMs = Date.now() - state.createdAt;

  if (!cfg.ENABLE_CREATE_SNAP_LANE) {
    return { shouldEnter: false, reason: "create_snap_disabled", score: 0, observeOnly: true };
  }
  if (ageMs > cfg.CREATE_SNAP_MAX_AGE_MS) {
    return softOrQueue("create_snap_too_late", 0, false);
  }

  const sym = state.symbol.trim();
  if (sym.length <= 2 || SPAM_NAME_RE.test(sym)) {
    return softOrQueue("spam_symbol", 0, false);
  }
  if (!state.name?.trim()) {
    return { shouldEnter: false, reason: "no_metadata", score: 0, observeOnly: true, hardSkip: true };
  }

  const dev = state.initialDevBuySol;
  if (dev < cfg.CREATE_SNAP_DEV_BUY_MIN || dev > cfg.CREATE_SNAP_DEV_BUY_MAX) {
    return softOrQueue("dev_buy_out_of_create_range", 0, false);
  }

  const entryV = state.latestVSol || state.initialVSol;
  if (entryV < cfg.CREATE_SNAP_VSOL_MIN || entryV > cfg.CREATE_SNAP_VSOL_MAX) {
    return softOrQueue("entry_vsol_out_of_range", 0, false);
  }

  if (getCreatorLaunchesInWindow(state.creator) > cfg.MAX_CREATOR_LAUNCHES_WINDOW + 1) {
    return softOrQueue("creator_spam_launching", 0, false);
  }
  if (opts.symbolOnCooldown || opts.creatorOnCooldown) {
    return { shouldEnter: false, reason: "cooldown", score: 0, observeOnly: true };
  }

  const score = Math.min(100, Math.round(70 + dev * 40));
  const minScore = cfg.CREATE_SNAP_MIN_SCORE ?? 88;
  if (score < minScore) {
    return softOrQueue("score_below_min", score, false);
  }

  if (!cfg.CREATE_SNAP_LIVE) {
    return {
      shouldEnter: false,
      reason: "create_snap_observe",
      score,
      observeOnly: true,
      queueFollowThrough: true,
    };
  }

  return {
    shouldEnter: true,
    reason: "create_snap",
    score,
    observeOnly: false,
    entryPath: "create_snap",
    lane: "create_snap",
  };
}

function evaluateFastFlowLane(
  state: TokenState,
  opts: { symbolOnCooldown: boolean; creatorOnCooldown: boolean }
): ParticipationDecision {
  const cfg = getConfig();
  if (isFollowThroughOnly(cfg) || !cfg.ENABLE_FAST_FLOW_LANE) {
    return { shouldEnter: false, reason: "fast_flow_disabled", score: 0, observeOnly: true };
  }
  const ageMs = Date.now() - state.createdAt;
  if (ageMs < cfg.FAST_FLOW_OBSERVE_MS) {
    return { shouldEnter: false, reason: "observing", score: 0, observeOnly: true, pending: true };
  }
  if (ageMs > cfg.FAST_FLOW_MAX_AGE_MS) {
    return softOrQueue("fast_flow_too_late", 0, false);
  }

  const entryV = state.latestVSol || state.initialVSol;
  if (entryV < cfg.ENTRY_VSOL_MIN || entryV > cfg.FAST_FLOW_VSOL_MAX) {
    return softOrQueue("entry_vsol_out_of_range", 0, ageMs < cfg.FAST_FLOW_MAX_AGE_MS);
  }

  if (getCreatorLaunchesInWindow(state.creator) > cfg.MAX_CREATOR_LAUNCHES_WINDOW) {
    return softOrQueue("creator_spam_launching", 0, true);
  }
  if (opts.symbolOnCooldown || opts.creatorOnCooldown) {
    return { shouldEnter: false, reason: "cooldown", score: 0, observeOnly: true };
  }

  const sym = state.symbol.trim();
  if (sym.length <= 2 || SPAM_NAME_RE.test(sym)) {
    return softOrQueue("spam_symbol", 0, false);
  }

  const windowMs = cfg.FAST_FLOW_BUY_WINDOW_MS;
  const earlyBuys = externalBuysInWindow(state, windowMs);
  const earlySells = externalSellsInWindow(state, windowMs);

  if (earlySells.length > cfg.FAST_FLOW_MAX_EARLY_SELLS) {
    return softOrQueue("early_sell_before_entry", 0, false);
  }

  const tradeDelay = firstTradeDelayMs(state);
  if (tradeDelay == null || tradeDelay > cfg.FAST_FLOW_MAX_FIRST_TRADE_DELAY_MS) {
    return softOrQueue("no_fast_first_trade", 0, ageMs < cfg.FAST_FLOW_MAX_AGE_MS);
  }
  if (earlyBuys.length < cfg.FAST_FLOW_MIN_BUY_COUNT) {
    return softOrQueue("insufficient_buy_count", 0, ageMs < cfg.FAST_FLOW_MAX_AGE_MS);
  }
  const buyers = uniqueBuyers(earlyBuys);
  if (buyers < cfg.FAST_FLOW_MIN_UNIQUE_BUYERS) {
    return softOrQueue("insufficient_unique_buyers", 0, ageMs < cfg.FAST_FLOW_MAX_AGE_MS);
  }

  const grossMove = grossMoveSinceLaunch(state);
  const score = Math.min(
    100,
    Math.round(40 + buyers * 10 + earlyBuys.length * 6 + grossMove * 80)
  );
  if (score < cfg.FAST_FLOW_MIN_SCORE) {
    return softOrQueue("score_below_min", score, ageMs < cfg.FAST_FLOW_MAX_AGE_MS);
  }

  return {
    shouldEnter: true,
    reason: "fast_flow",
    score,
    observeOnly: false,
    entryPath: "fast_flow",
    lane: "fast_flow",
  };
}

function evaluateFollowThroughLane(
  state: TokenState,
  opts: { symbolOnCooldown: boolean; creatorOnCooldown: boolean }
): ParticipationDecision {
  const cfg = getConfig();
  const ageMs = Date.now() - state.createdAt;

  if (!cfg.ENABLE_FOLLOW_THROUGH_LANE || cfg.FOLLOW_THROUGH_LIVE === false) {
    return { shouldEnter: false, reason: "follow_lane_disabled", score: 0, observeOnly: true };
  }
  if (ageMs < cfg.FT_CHECK_MIN_MS) {
    return { shouldEnter: false, reason: "observing_ft", score: 0, observeOnly: true, pending: true };
  }
  if (ageMs > cfg.FT_MAX_ENTRY_AGE_MS) {
    return { shouldEnter: false, reason: "no_follow_through", score: 0, observeOnly: true, hardSkip: true };
  }

  const entryV = state.latestVSol || state.initialVSol;
  if (entryV < cfg.ENTRY_VSOL_MIN) {
    return softOrQueue("entry_vsol_too_low", 0, true);
  }
  if (entryV > cfg.FT_ENTRY_VSOL_MAX) {
    if (entryV <= cfg.HARD_VSOL_MAX) {
      return softOrQueue("soft_vsol_high", 0, false);
    }
    return { shouldEnter: false, reason: "hard_vsol_too_high", score: 0, observeOnly: false, hardSkip: true };
  }

  const launchHigh = state.localHighVSol ?? state.latestVSol ?? entryV;
  const currentV = state.latestVSol || entryV;
  if (launchHigh > entryV && (launchHigh - currentV) / launchHigh > cfg.FT_MAX_DUMP_FROM_HIGH_PCT) {
    return softOrQueue("dump_from_high", 0, false);
  }

  const windowMs = ageMs;
  const buys = externalBuysInWindow(state, windowMs);
  const sells = externalSellsInWindow(state, windowMs);
  const metrics = getTokenFlowMetrics(state);
  const grossMove = metrics.grossMove;
  const flow = passesFollowThroughFlow(state, cfg);

  if (grossMove > (cfg.FT_GROSS_MOVE_MAX ?? 0.2)) {
    return softOrQueue("pump_too_hot", metrics.buyCount, ageMs < cfg.FT_MAX_ENTRY_AGE_MS);
  }

  if (!flow.pass) {
    if (sells.length > buys.length) {
      return softOrQueue("sell_pressure_early", 0, ageMs < cfg.FT_MAX_ENTRY_AGE_MS);
    }
    if (metrics.buyCount < (cfg.FT_STRONG_BUY_COUNT ?? 3)) {
      return softOrQueue("insufficient_buy_count", 0, ageMs < cfg.FT_MAX_ENTRY_AGE_MS);
    }
    if (metrics.uniqueBuyers < (cfg.FT_AGG_UNIQUE ?? 2)) {
      return softOrQueue("insufficient_unique_buyers", 0, ageMs < cfg.FT_MAX_ENTRY_AGE_MS);
    }
    if (grossMove < (cfg.FT_MIN_GROSS_MOVE ?? 0.08)) {
      return softOrQueue("insufficient_gross_move", 0, ageMs < cfg.FT_MAX_ENTRY_AGE_MS);
    }
    return softOrQueue("flow_below_threshold", 0, ageMs < cfg.FT_MAX_ENTRY_AGE_MS);
  }

  const score = Math.min(100, Math.round(50 + metrics.uniqueBuyers * 8 + metrics.buyCount * 5 + grossMove * 100));
  if (score < cfg.FT_MIN_SCORE) {
    return softOrQueue("score_below_min", score, ageMs < cfg.FT_MAX_ENTRY_AGE_MS);
  }

  return {
    shouldEnter: true,
    reason: flow.mode === "aggressive" ? "follow_through_aggressive" : "follow_through",
    score,
    observeOnly: false,
    entryPath: "follow_through",
    lane: "follow_through",
  };
}

/** v7 compat: fast_pump maps to fast_flow */
export function normalizeLane(lane: string): ParticipationLane {
  if (lane === "fast_pump") return "fast_flow";
  if (lane === "create_snap" || lane === "fast_flow" || lane === "follow_through") return lane;
  return "fast_flow";
}

export function evaluateParticipationEntry(
  state: TokenState,
  lane: ParticipationLane | "fast_pump",
  opts: { wsStable: boolean; symbolOnCooldown: boolean; creatorOnCooldown: boolean; walletUnknown?: boolean }
): ParticipationDecision {
  const normalized = normalizeLane(lane);
  const hard = hardSkip(state, opts);
  if (hard) return hard;

  if (normalized === "create_snap") return evaluateCreateSnapLane(state, opts);
  if (normalized === "fast_flow") return evaluateFastFlowLane(state, opts);
  return evaluateFollowThroughLane(state, opts);
}

export type ParticipationExitReason =
  | "take_profit_fast"
  | "take_profit_extreme"
  | "trailing_drop"
  | "no_pump_exit"
  | "sell_pressure"
  | "flat_exit"
  | "time_exit"
  | "max_hold_force"
  | "emergency_sell";

export interface ParticipationExitDecision {
  shouldExit: boolean;
  reason: ParticipationExitReason | null;
  grossPnl: number;
}

export function evaluateParticipationExit(state: TokenState): ParticipationExitDecision {
  const cfg = getConfig();
  if (!state.buyAt || state.sold) {
    return { shouldExit: false, reason: null, grossPnl: 0 };
  }

  const ourWallet = getPublicKeyString();
  const gross = estimateGrossPnlFromCurve(state);
  const ageMs = Date.now() - state.buyAt;
  const entryV = state.entryVSol || state.initialVSol;
  const currentV = state.latestVSol || entryV;
  const lane = state.strategyPath;

  if (state.localHighVSol == null || currentV > state.localHighVSol) {
    state.localHighVSol = currentV;
  }

  const maxHold =
    lane === "follow_through" ? cfg.FT_MAX_HOLD_MS : lane === "create_snap" ? cfg.CREATE_SNAP_MAX_HOLD_MS : cfg.MAX_HOLD_MS;
  const tpFast = cfg.PUMP_SELL_FAST_PCT;
  const tpExtreme = cfg.PUMP_SELL_EXTREME_PCT;

  if (ageMs >= maxHold) {
    return { shouldExit: true, reason: "time_exit", grossPnl: gross };
  }
  if (state.emergencyExit) {
    return { shouldExit: true, reason: "emergency_sell", grossPnl: gross };
  }
  if (gross >= tpExtreme) {
    return { shouldExit: true, reason: "take_profit_extreme", grossPnl: gross };
  }
  if (gross >= tpFast) {
    return { shouldExit: true, reason: "take_profit_fast", grossPnl: gross };
  }

  const high = state.localHighVSol || entryV;
  if (high > entryV && (high - currentV) / high >= cfg.VSOL_DROP_FROM_HIGH_PCT) {
    return { shouldExit: true, reason: "trailing_drop", grossPnl: gross };
  }

  const postSells = getPostEntrySells(state, ourWallet);
  const postBuyers = new Set(getPostEntryBuys(state, ourWallet).map((b) => b.traderPublicKey).filter(Boolean)).size;
  if (postSells.length > 0 && postBuyers < 2) {
    return { shouldExit: true, reason: "sell_pressure", grossPnl: gross };
  }

  if (ageMs >= cfg.NO_PUMP_MS && gross < cfg.NO_PUMP_MIN_GROSS_PCT) {
    return { shouldExit: true, reason: "no_pump_exit", grossPnl: gross };
  }

  return { shouldExit: false, reason: null, grossPnl: gross };
}
