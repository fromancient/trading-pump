import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import {
  getUniqueBuyers,
  getTotalBuyVolume,
  getTotalSellVolume,
  getLargestBuyerShare,
  creatorSoldEarly,
} from "./types.js";
import { scoreLaunch } from "./launch_scorer.js";
import { isBlacklisted } from "../risk/blacklist.js";

export interface EntryDecision {
  shouldEnter: boolean;
  score: number;
  reason: string;
}

export function evaluateEntry(state: TokenState): EntryDecision {
  const cfg = getConfig();

  if (state.entered || state.sold) {
    return { shouldEnter: false, score: 0, reason: "already_entered" };
  }

  const ageMs = Date.now() - state.createdAt;
  if (ageMs < cfg.ENTRY_DELAY_MIN_MS) {
    return { shouldEnter: false, score: 0, reason: "too_early" };
  }

  const uniqueBuyers = getUniqueBuyers(state);
  const buyCount = state.buys.length;
  const buyVol = getTotalBuyVolume(state);
  const sellVol = getTotalSellVolume(state);
  const buySellRatio = sellVol > 0 ? buyVol / sellVol : buyVol;
  const largestShare = getLargestBuyerShare(state);

  if (cfg.MIN_UNIQUE_BUYERS > 0 && uniqueBuyers.size < cfg.MIN_UNIQUE_BUYERS) {
    return { shouldEnter: false, score: 0, reason: "low_unique_buyers" };
  }
  if (cfg.MIN_BUY_COUNT > 0 && buyCount < cfg.MIN_BUY_COUNT) {
    return { shouldEnter: false, score: 0, reason: "low_buy_count" };
  }
  if (cfg.MIN_FIRST_SECOND_VOLUME_SOL > 0 && buyVol < cfg.MIN_FIRST_SECOND_VOLUME_SOL) {
    return { shouldEnter: false, score: 0, reason: "low_volume" };
  }
  if (buyVol > cfg.MAX_FIRST_SECOND_VOLUME_SOL) {
    return { shouldEnter: false, score: 0, reason: "volume_too_high_late_entry" };
  }
  if (buySellRatio < cfg.MIN_BUY_SELL_RATIO && sellVol > 0) {
    return { shouldEnter: false, score: 0, reason: "low_buy_sell_ratio" };
  }
  if (cfg.MAX_LARGEST_BUYER_SHARE < 1 && largestShare > cfg.MAX_LARGEST_BUYER_SHARE) {
    return { shouldEnter: false, score: 0, reason: "whale_dominated" };
  }
  if (creatorSoldEarly(state)) {
    return { shouldEnter: false, score: 0, reason: "creator_sold" };
  }
  if (isBlacklisted(state.creator)) {
    return { shouldEnter: false, score: 0, reason: "creator_blacklisted" };
  }

  const { score, passed } = scoreLaunch(state, isBlacklisted(state.creator));
  if (cfg.MIN_SCORE > 0 && !passed) {
    return { shouldEnter: false, score, reason: "low_score" };
  }

  return { shouldEnter: true, score, reason: "passed_filters" };
}
