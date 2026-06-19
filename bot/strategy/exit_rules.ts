import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import {
  estimatePnl,
  detectLargeSell,
  hasFollowupBuy,
  getTotalBuyVolume,
} from "./types.js";

export type ExitReason =
  | "take_profit"
  | "stop_loss"
  | "time_exit"
  | "large_sell"
  | "no_followup"
  | "flat_price";

export interface ExitDecision {
  shouldExit: boolean;
  reason: ExitReason | null;
  pnl: number;
}

export function evaluateExit(state: TokenState): ExitDecision {
  const cfg = getConfig();
  if (!state.buyAt || state.sold) {
    return { shouldExit: false, reason: null, pnl: 0 };
  }

  const pnl = estimatePnl(state);
  const ageMs = Date.now() - state.buyAt;

  if (pnl >= cfg.TAKE_PROFIT_PCT) {
    return { shouldExit: true, reason: "take_profit", pnl };
  }
  if (pnl <= cfg.STOP_LOSS_PCT) {
    return { shouldExit: true, reason: "stop_loss", pnl };
  }
  if (detectLargeSell(state, cfg.LARGE_SELL_THRESHOLD)) {
    return { shouldExit: true, reason: "large_sell", pnl };
  }
  if (!hasFollowupBuy(state, cfg.NO_FOLLOWUP_BUY_MS) && ageMs > cfg.NO_FOLLOWUP_BUY_MS) {
    return { shouldExit: true, reason: "no_followup", pnl };
  }
  if (ageMs >= cfg.EXIT_MAX_HOLD_MS) {
    return { shouldExit: true, reason: "time_exit", pnl };
  }

  // Flat price after entry
  if (ageMs > 1500 && Math.abs(pnl) < 0.02) {
    const volAfter = state.buys
      .filter((b) => (b.timestamp || 0) > state.buyAt!)
      .reduce((s, b) => s + (b.solAmount || 0), 0);
    if (volAfter < getTotalBuyVolume(state) * 0.05) {
      return { shouldExit: true, reason: "flat_price", pnl };
    }
  }

  return { shouldExit: false, reason: null, pnl };
}
