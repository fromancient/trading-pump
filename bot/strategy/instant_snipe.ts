import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import { isBlacklisted } from "../risk/blacklist.js";
import { isSpamMint } from "./pump_parse.js";
import { getCreatorScore } from "./creator_score.js";
import { getPublicKeyString } from "../wallet.js";
import {
  estimateNetPnlPct,
  postEntryBuySol,
  getPostEntryBuys,
  getPostEntrySells,
} from "./net_pnl.js";
import {
  nonDevBuys,
  nonDevVolume,
  largestNonDevBuyerShare,
  sellBuyRatio,
  largestEarlySellShare,
} from "./entry_helpers.js";

export type EntryMode = "fast" | "second_wave";

export interface InstantDecision {
  shouldEnter: boolean;
  reason: string;
  score: number;
}

function baseReject(state: TokenState): InstantDecision | null {
  const cfg = getConfig();

  if (isBlacklisted(state.creator)) {
    return { shouldEnter: false, reason: "creator_blacklisted", score: 0 };
  }
  if (isSpamMint(state.mint)) {
    return { shouldEnter: false, reason: "spam_mint", score: 0 };
  }
  if (cfg.SKIP_USDC_QUOTES && state.quoteAsset !== "SOL") {
    return {
      shouldEnter: false,
      reason: state.quoteAsset === "USDC" ? "usdc_quote" : "unknown_quote",
      score: 0,
    };
  }
  if (state.initialDevBuySol < 0) {
    return { shouldEnter: false, reason: "usdc_quote", score: 0 };
  }
  if (state.initialDevBuySol < cfg.MIN_DEV_BUY_SOL) {
    return { shouldEnter: false, reason: "dev_buy_too_small", score: 0 };
  }
  if (state.initialDevBuySol > cfg.MAX_DEV_BUY_SOL) {
    return { shouldEnter: false, reason: "dev_buy_too_large", score: 0 };
  }
  return null;
}

export function evaluateFastEntry(state: TokenState): InstantDecision {
  const cfg = getConfig();
  const base = baseReject(state);
  if (base) return base;

  const ageMs = Date.now() - state.createdAt;
  if (ageMs > cfg.MAX_ENTRY_AGE_MS) {
    return { shouldEnter: false, reason: "stale_launch", score: 0 };
  }

  if (largestEarlySellShare(state) > cfg.MAX_EARLY_SELL_SHARE) {
    return { shouldEnter: false, reason: "early_sell_pressure", score: 0 };
  }

  const early = nonDevBuys(state);
  const earlyVolume = nonDevVolume(state);
  const uniqueBuyers = new Set(early.map((b) => b.traderPublicKey).filter(Boolean));
  const creatorScore = getCreatorScore(state.creator);
  const minBuys = creatorScore >= 80 ? Math.max(1, cfg.MIN_EARLY_BUYS - 1) : cfg.MIN_EARLY_BUYS;
  const minVol =
    creatorScore >= 80 ? cfg.MIN_EARLY_VOLUME_SOL * 0.75 : cfg.MIN_EARLY_VOLUME_SOL;

  if (early.length < minBuys) {
    return { shouldEnter: false, reason: "low_early_buys", score: 0 };
  }
  if (earlyVolume < minVol) {
    return { shouldEnter: false, reason: "low_early_volume", score: 0 };
  }
  if (uniqueBuyers.size < cfg.MIN_UNIQUE_BUYERS) {
    return { shouldEnter: false, reason: "low_unique_buyers", score: 0 };
  }
  if (largestNonDevBuyerShare(state) > cfg.MAX_SINGLE_BUYER_SHARE) {
    return { shouldEnter: false, reason: "whale_dominated", score: 0 };
  }

  const score = Math.min(
    100,
    Math.round(
      (early.length / minBuys) * 20 +
        (earlyVolume / minVol) * 30 +
        (uniqueBuyers.size / cfg.MIN_UNIQUE_BUYERS) * 30 +
        (1 - largestNonDevBuyerShare(state)) * 20
    )
  );
  return { shouldEnter: true, reason: "fast_momentum", score };
}

export function evaluateSecondWaveEntry(state: TokenState): InstantDecision {
  const cfg = getConfig();
  const base = baseReject(state);
  if (base) return base;

  const ageMs = Date.now() - state.createdAt;
  if (ageMs < cfg.SECOND_WAVE_RECHECK_MS) {
    return { shouldEnter: false, reason: "second_wave_too_early", score: 0 };
  }
  if (ageMs > cfg.SECOND_WAVE_MAX_ENTRY_AGE_MS) {
    return { shouldEnter: false, reason: "stale_launch", score: 0 };
  }

  const early = nonDevBuys(state);
  const volume = nonDevVolume(state);
  const uniqueBuyers = new Set(early.map((b) => b.traderPublicKey).filter(Boolean));
  const ratio = sellBuyRatio(state);

  if (early.length < cfg.SECOND_WAVE_MIN_BUYS) {
    return { shouldEnter: false, reason: "low_second_wave_buys", score: 0 };
  }
  if (uniqueBuyers.size < cfg.SECOND_WAVE_MIN_UNIQUE_BUYERS) {
    return { shouldEnter: false, reason: "low_unique_buyers", score: 0 };
  }
  if (volume < cfg.SECOND_WAVE_MIN_VOLUME_SOL) {
    return { shouldEnter: false, reason: "low_second_wave_volume", score: 0 };
  }
  if (ratio > cfg.SECOND_WAVE_MAX_SELL_BUY_RATIO) {
    return { shouldEnter: false, reason: "high_sell_pressure", score: 0 };
  }
  if (largestNonDevBuyerShare(state) > cfg.SECOND_WAVE_MAX_SINGLE_BUYER_SHARE) {
    return { shouldEnter: false, reason: "whale_dominated", score: 0 };
  }

  const score = Math.min(
    100,
    Math.round(
      (early.length / cfg.SECOND_WAVE_MIN_BUYS) * 25 +
        (volume / cfg.SECOND_WAVE_MIN_VOLUME_SOL) * 35 +
        (uniqueBuyers.size / cfg.SECOND_WAVE_MIN_UNIQUE_BUYERS) * 25 +
        (1 - ratio) * 15
    )
  );
  return { shouldEnter: true, reason: "second_wave", score };
}

export function evaluateInstantEntry(state: TokenState, mode: EntryMode): InstantDecision {
  return mode === "second_wave" ? evaluateSecondWaveEntry(state) : evaluateFastEntry(state);
}

export type InstantExitReason =
  | "take_profit"
  | "stop_loss"
  | "post_entry_momentum"
  | "post_entry_sell"
  | "no_followup"
  | "time_exit";

export interface InstantExitDecision {
  shouldExit: boolean;
  reason: InstantExitReason | null;
  pnl: number;
}

export function evaluateInstantExit(state: TokenState): InstantExitDecision {
  const cfg = getConfig();
  if (!state.buyAt || state.sold) {
    return { shouldExit: false, reason: null, pnl: 0 };
  }

  const isSecondWave = state.entryReason === "second_wave";
  const takeProfit = isSecondWave ? cfg.SECOND_WAVE_TAKE_PROFIT_NET : cfg.TAKE_PROFIT_NET;
  const noFollowup = isSecondWave ? cfg.SECOND_WAVE_NO_FOLLOWUP_MS : cfg.INSTANT_NO_FOLLOWUP_MS;
  const maxHold = isSecondWave ? cfg.SECOND_WAVE_MAX_HOLD_MS : cfg.INSTANT_MAX_HOLD_MS;

  const ourWallet = getPublicKeyString();
  const netPnl = estimateNetPnlPct(state, cfg);
  const ageMs = Date.now() - state.buyAt;
  const postBuys = getPostEntryBuys(state, ourWallet);
  const postSells = getPostEntrySells(state, ourWallet);
  const postBuySol = postEntryBuySol(state, ourWallet);

  if (netPnl >= takeProfit) {
    return { shouldExit: true, reason: "take_profit", pnl: netPnl };
  }
  if (netPnl <= cfg.STOP_LOSS_NET) {
    return { shouldExit: true, reason: "stop_loss", pnl: netPnl };
  }
  if (postSells.length > 0 && postBuys.length === 0) {
    return { shouldExit: true, reason: "post_entry_sell", pnl: netPnl };
  }
  if (postBuySol >= cfg.POST_ENTRY_MIN_BUY_SOL && netPnl >= cfg.POST_ENTRY_EXIT_MIN_PNL) {
    return { shouldExit: true, reason: "post_entry_momentum", pnl: netPnl };
  }
  if (postBuys.length >= 2 && netPnl >= cfg.POST_ENTRY_EXIT_MIN_PNL * 0.5) {
    return { shouldExit: true, reason: "post_entry_momentum", pnl: netPnl };
  }
  if (ageMs >= noFollowup) {
    return { shouldExit: true, reason: "no_followup", pnl: netPnl };
  }
  if (ageMs >= maxHold) {
    return { shouldExit: true, reason: "time_exit", pnl: netPnl };
  }

  return { shouldExit: false, reason: null, pnl: netPnl };
}
