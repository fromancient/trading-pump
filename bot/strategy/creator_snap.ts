import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import { isBlacklisted } from "../risk/blacklist.js";
import { isSpamMint } from "./pump_parse.js";
import { getCreatorScore, getCreatorLaunchesInWindow, getCreatorStatus, isCreatorLossCooldown } from "./creator_score.js";
import { scoreUnknownCreatorPattern } from "./pattern_score.js";
import { getPublicKeyString } from "../wallet.js";
import {
  estimateNetPnlFromCurve,
  computeExitPnl,
  getPostEntryBuys,
  getPostEntrySells,
} from "./net_pnl.js";
import { estimateShadowFeeDragPct } from "./net_pnl.js";

export interface SnapDecision {
  shouldEnter: boolean;
  reason: string;
  score: number;
  observeOnly: boolean;
  entryPath?: "known" | "candidate" | "unknown_micro";
}

const SPAM_NAME_RE = /^(test|awd|cooked|lola|bmc|hammer|claw|qyam)$/i;

function baseFilters(
  state: TokenState,
  opts: { wsStable: boolean; symbolOnCooldown: boolean; creatorOnCooldown: boolean }
): SnapDecision | null {
  const cfg = getConfig();
  const ageMs = Date.now() - state.createdAt;

  if (!opts.wsStable) {
    return { shouldEnter: false, reason: "ws_unstable", score: 0, observeOnly: false };
  }
  if (ageMs > cfg.MAX_DECISION_TIME_MS) {
    return { shouldEnter: false, reason: "decision_too_slow", score: 0, observeOnly: true };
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
  if (opts.creatorOnCooldown || isCreatorLossCooldown(state.creator)) {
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

  return null;
}

function checkVSolTier(state: TokenState, forLive: boolean): SnapDecision | null {
  const cfg = getConfig();
  const v = state.initialVSol;
  if (v > cfg.HARD_VSOL_MAX) {
    return { shouldEnter: false, reason: "dev_buy_too_large_hard", score: 0, observeOnly: false };
  }
  if (v > cfg.SOFT_VSOL_MAX) {
    return {
      shouldEnter: false,
      reason: "dev_buy_too_large_soft",
      score: 0,
      observeOnly: true,
    };
  }
  if (forLive && v > cfg.UNKNOWN_ENTRY_VSOL_MAX && state.initialDevBuySol > cfg.UNKNOWN_DEV_BUY_MAX) {
    return { shouldEnter: false, reason: "dev_buy_too_large", score: 0, observeOnly: true };
  }
  return null;
}

export function evaluateCreatorSnapEntry(
  state: TokenState,
  opts: { wsStable: boolean; symbolOnCooldown: boolean; creatorOnCooldown: boolean }
): SnapDecision {
  const cfg = getConfig();
  const blocked = baseFilters(state, opts);
  if (blocked) return blocked;

  const vSolBlock = checkVSolTier(state, true);
  if (vSolBlock) return vSolBlock;

  const creatorScore = getCreatorScore(state.creator);
  const creatorStatus = getCreatorStatus(state.creator);
  const isKnown = creatorScore >= cfg.CREATOR_SCORE_MIN;
  const isCandidate =
    cfg.CANDIDATE_CREATOR_LIVE &&
    creatorStatus === "candidate" &&
    creatorScore >= cfg.CANDIDATE_CREATOR_SCORE &&
    creatorScore < cfg.CREATOR_SCORE_MIN;

  if (isKnown) {
    if (state.initialDevBuySol > cfg.MAX_DEV_BUY_SOL) {
      return { shouldEnter: false, reason: "dev_buy_too_large", score: creatorScore, observeOnly: false };
    }
    return {
      shouldEnter: true,
      reason: "known_creator",
      score: creatorScore,
      observeOnly: false,
      entryPath: "known",
    };
  }

  if (isCandidate) {
    if (state.initialDevBuySol > cfg.MAX_DEV_BUY_SOL) {
      return { shouldEnter: false, reason: "dev_buy_too_large", score: creatorScore, observeOnly: true };
    }
    return {
      shouldEnter: true,
      reason: "candidate_creator",
      score: creatorScore,
      observeOnly: false,
      entryPath: "candidate",
    };
  }

  if (cfg.UNKNOWN_CREATOR_MODE === "micro_test") {
    if (state.initialDevBuySol > cfg.UNKNOWN_DEV_BUY_MAX) {
      return { shouldEnter: false, reason: "dev_buy_too_large", score: 0, observeOnly: true };
    }
    if (state.initialDevBuySol < cfg.UNKNOWN_DEV_BUY_MIN) {
      return { shouldEnter: false, reason: "dev_buy_too_small", score: 0, observeOnly: false };
    }

    const pattern = scoreUnknownCreatorPattern(state, {
      symbolOnCooldown: opts.symbolOnCooldown,
    });
    if (!pattern.passes) {
      return {
        shouldEnter: false,
        reason: "unknown_creator",
        score: pattern.score,
        observeOnly: true,
      };
    }

    return {
      shouldEnter: true,
      reason: "unknown_creator_micro",
      score: pattern.score,
      observeOnly: false,
      entryPath: "unknown_micro",
    };
  }

  if (state.initialDevBuySol > cfg.MAX_DEV_BUY_SOL) {
    return { shouldEnter: false, reason: "dev_buy_too_large", score: 0, observeOnly: false };
  }

  return {
    shouldEnter: false,
    reason: "unknown_creator",
    score: creatorScore,
    observeOnly: true,
  };
}

export type SnapExitReason =
  | "take_profit"
  | "stop_loss"
  | "post_entry_sell"
  | "stale_exit"
  | "curve_drop"
  | "time_exit";

export interface SnapExitDecision {
  shouldExit: boolean;
  reason: SnapExitReason | null;
  pnl: number;
}

export function evaluateCreatorSnapExit(state: TokenState): SnapExitDecision {
  const cfg = getConfig();
  if (!state.buyAt || state.sold) {
    return { shouldExit: false, reason: null, pnl: 0 };
  }

  const ourWallet = getPublicKeyString();
  const curvePnl = computeExitPnl(state, cfg);
  const ageMs = Date.now() - state.buyAt;
  const postSells = getPostEntrySells(state, ourWallet);

  if (ageMs >= cfg.HARD_MAX_HOLD_MS) {
    return { shouldExit: true, reason: "time_exit", pnl: curvePnl };
  }
  if (curvePnl >= cfg.TAKE_PROFIT_NET) {
    return { shouldExit: true, reason: "take_profit", pnl: curvePnl };
  }
  if (curvePnl <= cfg.STOP_LOSS_NET) {
    return { shouldExit: true, reason: "stop_loss", pnl: curvePnl };
  }
  if (curvePnl <= cfg.EMERGENCY_CURVE_DROP_NET) {
    return { shouldExit: true, reason: "curve_drop", pnl: curvePnl };
  }
  if (postSells.length > 0 && getPostEntryBuys(state, ourWallet).length === 0) {
    return { shouldExit: true, reason: "post_entry_sell", pnl: curvePnl };
  }
  if (ageMs >= cfg.STALE_EXIT_MS && curvePnl <= 0) {
    return { shouldExit: true, reason: "stale_exit", pnl: curvePnl };
  }
  if (ageMs >= cfg.MAX_HOLD_MS) {
    return { shouldExit: true, reason: "time_exit", pnl: curvePnl };
  }

  return { shouldExit: false, reason: null, pnl: curvePnl };
}

export function shadowNetPnl(state: TokenState, entryAgeMs: number, exitAgeMs: number): {
  gross: number;
  fees: number;
  net: number;
  entryV: number;
  exitV: number;
  events: number;
  wsEvents: number;
  pollEvents: number;
} {
  const entryV = state.vSolAt(entryAgeMs) ?? state.initialVSol ?? 30;
  const exitV = state.vSolAt(exitAgeMs) ?? state.latestVSol ?? entryV;
  const gross = entryV > 0 ? (exitV - entryV) / entryV : 0;
  const fees = estimateShadowFeeDragPct(getConfig());
  const all = [...state.buys, ...state.sells];
  const wsEvents = all.filter((t) => t.source === "ws").length;
  const pollEvents = all.filter((t) => t.source === "poll_inferred").length;
  return {
    gross,
    fees,
    net: gross - fees,
    entryV,
    exitV,
    events: all.length,
    wsEvents,
    pollEvents,
  };
}
