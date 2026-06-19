import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import { estimatePnl, detectLargeSell } from "./types.js";

export type GapExitReason =
  | "creator_buy_pump"
  | "follower_buy_pump"
  | "no_followup"
  | "time_exit"
  | "take_profit"
  | "stop_loss"
  | "large_sell";

export interface GapExitDecision {
  shouldExit: boolean;
  reason: GapExitReason | null;
  pnl: number;
}

/** Creator or follower bought after our entry — sell into the pump. */
export function detectPostEntryBuyPump(state: TokenState): GapExitReason | null {
  if (!state.buyAt || !getConfig().GAP_SELL_ON_CREATOR_BUY) return null;

  const postEntry = state.buys.filter((b) => (b.timestamp || 0) > state.buyAt!);

  for (const b of postEntry) {
    if (b.traderPublicKey === state.creator) {
      return "creator_buy_pump";
    }
  }

  // Follower = any non-creator buy after our entry (someone front-running the dev add)
  for (const b of postEntry) {
    if (b.traderPublicKey && b.traderPublicKey !== state.creator) {
      return "follower_buy_pump";
    }
  }

  return null;
}

export function evaluateGapExit(state: TokenState): GapExitDecision {
  const cfg = getConfig();
  if (!state.buyAt || state.sold) {
    return { shouldExit: false, reason: null, pnl: 0 };
  }

  const pnl = estimatePnl(state);
  const ageMs = Date.now() - state.buyAt;

  if (pnl >= cfg.GAP_TAKE_PROFIT_PCT) {
    return { shouldExit: true, reason: "take_profit", pnl };
  }
  if (pnl <= cfg.GAP_STOP_LOSS_PCT) {
    return { shouldExit: true, reason: "stop_loss", pnl };
  }

  const pumpReason = detectPostEntryBuyPump(state);
  if (pumpReason) {
    return { shouldExit: true, reason: pumpReason, pnl };
  }

  if (detectLargeSell(state, cfg.LARGE_SELL_THRESHOLD)) {
    return { shouldExit: true, reason: "large_sell", pnl };
  }

  // No creator/follower buy within follow-up window
  if (ageMs >= cfg.GAP_NO_FOLLOWUP_MS) {
    const postEntry = state.buys.filter((b) => (b.timestamp || 0) > state.buyAt!);
    if (postEntry.length === 0) {
      return { shouldExit: true, reason: "no_followup", pnl };
    }
  }

  if (ageMs >= cfg.GAP_MAX_HOLD_MS) {
    return { shouldExit: true, reason: "time_exit", pnl };
  }

  return { shouldExit: false, reason: null, pnl };
}
