import type { TokenState } from "./types.js";
import { getConfig } from "../config.js";
import { getCreatorLaunchesInWindow } from "./creator_score.js";

const SPAM_NAME_RE = /^(test|awd|cooked|lola|bmc|hammer|claw|qyam)$/i;

export interface PatternScoreResult {
  score: number;
  breakdown: string[];
  passes: boolean;
}

/** Create-event pattern score for unknown creator micro-entry (0–100). */
export function scoreUnknownCreatorPattern(
  state: TokenState,
  opts: { symbolOnCooldown: boolean }
): PatternScoreResult {
  const cfg = getConfig();
  const breakdown: string[] = [];
  let score = 0;

  const dev = state.initialDevBuySol;
  if (dev >= cfg.UNKNOWN_DEV_BUY_MIN && dev <= cfg.UNKNOWN_DEV_BUY_MAX) {
    score += 25;
    breakdown.push("dev_buy+25");
  }

  const sym = state.symbol.trim();
  if (sym.length > 2 && !SPAM_NAME_RE.test(sym) && state.name?.trim()) {
    score += 20;
    breakdown.push("symbol+20");
  }

  if (getCreatorLaunchesInWindow(state.creator) <= cfg.MAX_CREATOR_LAUNCHES_WINDOW) {
    score += 15;
    breakdown.push("no_spam_launch+15");
  }

  if (state.quoteAsset === "SOL") {
    score += 15;
    breakdown.push("sol_quote+15");
  }

  const vSol = state.initialVSol;
  if (vSol >= cfg.UNKNOWN_ENTRY_VSOL_MIN && vSol <= cfg.UNKNOWN_ENTRY_VSOL_MAX) {
    score += 10;
    breakdown.push("vsol_range+10");
  }

  if (!opts.symbolOnCooldown) {
    score += 10;
    breakdown.push("symbol_fresh+10");
  }

  if (state.name?.trim()) {
    score += 5;
    breakdown.push("metadata+5");
  }

  return {
    score,
    breakdown,
    passes: score >= cfg.UNKNOWN_PATTERN_SCORE_MIN,
  };
}
