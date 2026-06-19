import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import {
  getUniqueBuyers,
  getTotalBuyVolume,
  getTotalSellVolume,
  getLargestBuyerShare,
  creatorSoldEarly,
} from "./types.js";

export interface ScoreResult {
  score: number;
  breakdown: Record<string, number>;
  passed: boolean;
  reasons: string[];
}

const seenNames = new Map<string, number>();
const seenSymbols = new Map<string, number>();

export function registerLaunchName(name: string, symbol: string) {
  const n = name.toLowerCase().trim();
  const s = symbol.toLowerCase().trim();
  if (n) seenNames.set(n, (seenNames.get(n) || 0) + 1);
  if (s) seenSymbols.set(s, (seenSymbols.get(s) || 0) + 1);
}

export function isDuplicateSpam(name: string, symbol: string): boolean {
  const n = name.toLowerCase().trim();
  const s = symbol.toLowerCase().trim();
  return Boolean((n && (seenNames.get(n) || 0) > 2) || (s && (seenSymbols.get(s) || 0) > 2));
}

export function scoreLaunch(state: TokenState, creatorBlacklisted: boolean): ScoreResult {
  const cfg = getConfig();
  const breakdown: Record<string, number> = {};
  const reasons: string[] = [];
  let score = 0;

  const uniqueBuyers = getUniqueBuyers(state);
  const buyCount = state.buys.length;
  const buyVol = getTotalBuyVolume(state);
  const sellVol = getTotalSellVolume(state);
  const largestShare = getLargestBuyerShare(state);

  if (uniqueBuyers.size >= 5) {
    breakdown.unique_buyers = 20;
    score += 20;
  } else if (uniqueBuyers.size >= cfg.MIN_UNIQUE_BUYERS) {
    breakdown.unique_buyers = 10;
    score += 10;
  }

  if (buyVol >= 1.0) {
    breakdown.volume = 15;
    score += 15;
  } else if (buyVol >= cfg.MIN_FIRST_SECOND_VOLUME_SOL) {
    breakdown.volume = 8;
    score += 8;
  }

  if (sellVol === 0 || state.sells.length === 0) {
    breakdown.no_early_sell = 15;
    score += 15;
  }

  if (largestShare < cfg.MAX_LARGEST_BUYER_SHARE) {
    breakdown.distributed = 10;
    score += 10;
  }

  if (!creatorBlacklisted) {
    breakdown.creator_ok = 15;
    score += 15;
  }

  if (!isDuplicateSpam(state.name, state.symbol)) {
    breakdown.not_spam = 10;
    score += 10;
  }

  if (state.name || state.symbol) {
    breakdown.metadata = 10;
    score += 10;
  }

  // Natural buy size distribution
  if (buyCount >= 3) {
    const sizes = state.buys.map((b) => b.solAmount || 0).filter((x) => x > 0);
    const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
    const variance =
      sizes.reduce((a, b) => a + (b - avg) ** 2, 0) / sizes.length;
    if (variance > 0 && avg > 0) {
      const cv = Math.sqrt(variance) / avg;
      if (cv > 0.2 && cv < 2.0) {
        breakdown.natural_sizes = 5;
        score += 5;
      }
    }
  }

  const passed = score >= cfg.MIN_SCORE;
  if (!passed) reasons.push(`score ${score} < ${cfg.MIN_SCORE}`);

  return { score, breakdown, passed, reasons };
}
