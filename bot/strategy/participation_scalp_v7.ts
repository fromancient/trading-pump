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

export type ParticipationLane = "fast_pump" | "follow_through";

export interface ParticipationDecision {
  shouldEnter: boolean;
  reason: string;
  score: number;
  observeOnly: boolean;
  pending?: boolean;
  entryPath?: ParticipationLane;
  lane?: ParticipationLane;
}

const SPAM_NAME_RE = /^(test|awd|cooked|lola|bmc|hammer|claw|qyam)$/i;
const HARD_NO_SHADOW = new Set([
  "spam_mint",
  "spam_symbol",
  "dev_buy_too_small",
  "creator_blacklisted",
  "ws_unstable",
  "usdc_quote",
  "unknown_quote",
  "hard_vsol_too_high",
]);

export function isParticipationStrategy(cfg: StrategyConfig): boolean {
  return cfg.STRATEGY_TYPE === "participation_scalp_v7";
}

export function isCycleOnePosition(cfg: StrategyConfig): boolean {
  return (
    cfg.STRATEGY_TYPE === "pump_snap_10ms_v6_cycle_one_position" ||
    cfg.STRATEGY_TYPE === "participation_scalp_v7"
  );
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

function grossMoveSinceLaunch(state: TokenState): number {
  const v0 = state.initialVSol;
  const v = state.latestVSol || v0;
  if (v0 <= 0) return 0;
  return (v - v0) / v0;
}

function firstTradeDelayMs(state: TokenState): number | null {
  if (!state.firstExternalBuyAt) return null;
  return state.firstExternalBuyAt - state.createdAt;
}

function scoreFastLane(
  buyers: number,
  buyCount: number,
  tradeDelay: number | null,
  grossMove: number
): number {
  return Math.min(
    100,
    Math.round(
      40 +
        buyers * 10 +
        buyCount * 6 +
        Math.max(0, 40 - (tradeDelay ?? 80)) * 0.4 +
        grossMove * 100
    )
  );
}

function scoreFollowLane(buyers: number, buyCount: number, grossMove: number): number {
  return Math.min(100, Math.round(50 + buyers * 8 + buyCount * 5 + grossMove * 120));
}

function baseHardSkip(
  state: TokenState,
  opts: { wsStable: boolean; walletUnknown?: boolean }
): ParticipationDecision | null {
  const cfg = getConfig();
  if (!opts.wsStable) {
    return { shouldEnter: false, reason: "ws_unstable", score: 0, observeOnly: false };
  }
  if (opts.walletUnknown) {
    return { shouldEnter: false, reason: "wallet_unknown", score: 0, observeOnly: true };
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
  const entryV = state.latestVSol || state.initialVSol;
  if (entryV > cfg.HARD_VSOL_MAX) {
    return { shouldEnter: false, reason: "hard_vsol_too_high", score: 0, observeOnly: false };
  }
  return null;
}

function evaluateFastPumpLane(
  state: TokenState,
  opts: { symbolOnCooldown: boolean; creatorOnCooldown: boolean }
): ParticipationDecision {
  const cfg = getConfig();
  const ageMs = Date.now() - state.createdAt;

  if (!cfg.ENABLE_FAST_PUMP_LANE) {
    return { shouldEnter: false, reason: "fast_lane_disabled", score: 0, observeOnly: true };
  }
  if (ageMs < cfg.FAST_OBSERVE_MS) {
    return { shouldEnter: false, reason: "observing", score: 0, observeOnly: true, pending: true };
  }
  if (ageMs > cfg.FAST_MAX_PASS_AGE_MS) {
    return { shouldEnter: false, reason: "fast_lane_too_late", score: 0, observeOnly: true };
  }

  const entryV = state.latestVSol || state.initialVSol;
  if (entryV < cfg.ENTRY_VSOL_MIN || entryV > cfg.FAST_ENTRY_VSOL_MAX) {
    return { shouldEnter: false, reason: "entry_vsol_out_of_range", score: 0, observeOnly: true, pending: true };
  }

  if (getCreatorLaunchesInWindow(state.creator) > cfg.MAX_CREATOR_LAUNCHES_WINDOW) {
    return { shouldEnter: false, reason: "creator_spam_launching", score: 0, observeOnly: true };
  }
  if (opts.symbolOnCooldown || opts.creatorOnCooldown) {
    return { shouldEnter: false, reason: "cooldown", score: 0, observeOnly: true };
  }

  const windowMs = cfg.FAST_BUY_WINDOW_MS;
  const earlyBuys = externalBuysInWindow(state, windowMs);
  const earlySells = externalSellsInWindow(state, windowMs);

  if (earlySells.length > cfg.FAST_MAX_EARLY_SELLS) {
    return { shouldEnter: false, reason: "early_sell_before_entry", score: 0, observeOnly: true };
  }

  const tradeDelay = firstTradeDelayMs(state);
  if (tradeDelay == null || tradeDelay > cfg.FAST_MAX_FIRST_TRADE_DELAY_MS) {
    return { shouldEnter: false, reason: "no_fast_first_trade", score: 0, observeOnly: true, pending: true };
  }
  if (earlyBuys.length < cfg.FAST_MIN_BUY_COUNT) {
    return { shouldEnter: false, reason: "insufficient_buy_count", score: 0, observeOnly: true, pending: true };
  }
  const buyers = uniqueBuyers(earlyBuys);
  if (buyers < cfg.FAST_MIN_UNIQUE_BUYERS) {
    return {
      shouldEnter: false,
      reason: "insufficient_unique_buyers",
      score: 0,
      observeOnly: true,
      pending: true,
    };
  }

  const grossMove = grossMoveSinceLaunch(state);
  const score = scoreFastLane(buyers, earlyBuys.length, tradeDelay, grossMove);
  if (score < cfg.FAST_MIN_SCORE) {
    return { shouldEnter: false, reason: "score_below_min", score, observeOnly: true, pending: true };
  }
  if (grossMove < cfg.MIN_EXPECTED_GROSS_ENTRY) {
    return { shouldEnter: false, reason: "expected_gross_too_low", score, observeOnly: true, pending: true };
  }

  return {
    shouldEnter: true,
    reason: "fast_pump",
    score,
    observeOnly: false,
    entryPath: "fast_pump",
    lane: "fast_pump",
  };
}

function evaluateFollowThroughLane(
  state: TokenState,
  opts: { symbolOnCooldown: boolean; creatorOnCooldown: boolean }
): ParticipationDecision {
  const cfg = getConfig();
  const ageMs = Date.now() - state.createdAt;

  if (!cfg.ENABLE_FOLLOW_THROUGH_LANE) {
    return { shouldEnter: false, reason: "follow_lane_disabled", score: 0, observeOnly: true };
  }
  if (ageMs < cfg.FT_OBSERVE_MS) {
    return { shouldEnter: false, reason: "observing_ft", score: 0, observeOnly: true, pending: true };
  }
  if (ageMs > cfg.FT_MAX_ENTRY_AGE_MS) {
    return { shouldEnter: false, reason: "no_follow_through", score: 0, observeOnly: true };
  }

  const entryV = state.latestVSol || state.initialVSol;
  if (entryV < cfg.ENTRY_VSOL_MIN) {
    return { shouldEnter: false, reason: "entry_vsol_too_low", score: 0, observeOnly: true };
  }

  const creatorSpam = getCreatorLaunchesInWindow(state.creator) > cfg.MAX_CREATOR_LAUNCHES_WINDOW;
  const grossMove = grossMoveSinceLaunch(state);

  if (entryV > cfg.FT_ENTRY_VSOL_MAX) {
    return { shouldEnter: false, reason: "entry_vsol_out_of_range", score: 0, observeOnly: true };
  }
  if (entryV > cfg.FAST_ENTRY_VSOL_MAX && entryV <= cfg.FT_ENTRY_VSOL_MAX) {
    if (creatorSpam && grossMove < cfg.FT_MIN_GROSS_MOVE * 1.5) {
      return { shouldEnter: false, reason: "soft_vsol_penalty", score: 0, observeOnly: true, pending: true };
    }
  }

  if (creatorSpam && grossMove < cfg.FT_MIN_GROSS_MOVE * 2) {
    return { shouldEnter: false, reason: "creator_spam_soft_penalty", score: 0, observeOnly: true, pending: true };
  }

  const windowMs = cfg.FT_MAX_ENTRY_AGE_MS;
  const buys = externalBuysInWindow(state, windowMs);
  const sells = externalSellsInWindow(state, windowMs);

  if (sells.length > buys.length) {
    return { shouldEnter: false, reason: "sell_pressure_early", score: 0, observeOnly: true, pending: true };
  }

  if (buys.length < cfg.FT_MIN_BUY_COUNT) {
    return { shouldEnter: false, reason: "insufficient_buy_count", score: 0, observeOnly: true, pending: true };
  }
  const buyers = uniqueBuyers(buys);
  if (buyers < cfg.FT_MIN_UNIQUE_BUYERS) {
    return { shouldEnter: false, reason: "insufficient_unique_buyers", score: 0, observeOnly: true, pending: true };
  }
  if (grossMove < cfg.FT_MIN_GROSS_MOVE) {
    return { shouldEnter: false, reason: "insufficient_gross_move", score: 0, observeOnly: true, pending: true };
  }

  const score = scoreFollowLane(buyers, buys.length, grossMove);
  if (score < cfg.FT_MIN_SCORE) {
    return { shouldEnter: false, reason: "score_below_min", score, observeOnly: true, pending: true };
  }

  const minGross = cfg.FT_MIN_EXPECTED_GROSS_ENTRY ?? cfg.MIN_EXPECTED_GROSS_ENTRY * 0.8;
  if (grossMove < minGross) {
    return { shouldEnter: false, reason: "expected_gross_too_low", score, observeOnly: true, pending: true };
  }

  return {
    shouldEnter: true,
    reason: "follow_through",
    score,
    observeOnly: false,
    entryPath: "follow_through",
    lane: "follow_through",
  };
}

export function evaluateParticipationEntry(
  state: TokenState,
  lane: ParticipationLane,
  opts: { wsStable: boolean; symbolOnCooldown: boolean; creatorOnCooldown: boolean; walletUnknown?: boolean }
): ParticipationDecision {
  const hard = baseHardSkip(state, opts);
  if (hard) return hard;

  if (lane === "fast_pump") return evaluateFastPumpLane(state, opts);
  return evaluateFollowThroughLane(state, opts);
}

export function shouldShadowSkip(reason: string): boolean {
  return HARD_NO_SHADOW.has(reason);
}

export type ParticipationExitReason =
  | "take_profit_fast"
  | "take_profit_extreme"
  | "trailing_drop"
  | "no_pump_exit"
  | "sell_pressure"
  | "flat_exit"
  | "time_exit"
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

  const maxHold = lane === "follow_through" ? cfg.FT_MAX_HOLD_MS : cfg.MAX_HOLD_MS;
  const noPumpMs = lane === "follow_through" ? cfg.FT_NO_PUMP_MS : cfg.NO_PUMP_MS;
  const tpFast = lane === "follow_through" ? cfg.FT_TAKE_PROFIT_FAST_PCT : cfg.PUMP_SELL_FAST_PCT;
  const tpExtreme = lane === "follow_through" ? cfg.FT_TAKE_PROFIT_EXTREME_PCT : cfg.PUMP_SELL_EXTREME_PCT;

  if (ageMs >= maxHold) {
    return { shouldExit: true, reason: "time_exit", grossPnl: gross };
  }
  if (state.emergencyExit) {
    return { shouldExit: true, reason: "emergency_sell", grossPnl: gross };
  }
  if (gross >= tpExtreme) {
    return { shouldExit: true, reason: "take_profit_extreme", grossPnl: gross };
  }
  if (ageMs <= cfg.PUMP_SELL_FAST_MS && gross >= tpFast) {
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

  if (ageMs >= noPumpMs && gross < cfg.NO_PUMP_MIN_GROSS_PCT) {
    return { shouldExit: true, reason: "no_pump_exit", grossPnl: gross };
  }

  if (lane === "follow_through" && ageMs >= cfg.FT_FLAT_EXIT_MS && gross < cfg.FT_FLAT_MIN_GROSS_PCT) {
    return { shouldExit: true, reason: "flat_exit", grossPnl: gross };
  }

  return { shouldExit: false, reason: null, grossPnl: gross };
}
