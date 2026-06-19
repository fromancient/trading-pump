import { getConfig } from "../config.js";
import { pushLog } from "../storage/logger.js";

const unknownTradesThisHour: number[] = [];
const unknownLosses: number[] = [];
const creatorFailures = new Map<string, number>();
let unknownModeHalted = false;

function resetHour() {
  const now = Date.now();
  while (unknownTradesThisHour.length && now - unknownTradesThisHour[0] > 3600_000) {
    unknownTradesThisHour.shift();
  }
}

export function isUnknownModeHalted(): boolean {
  return unknownModeHalted;
}

export function unknownEntryBlocked(): boolean {
  const cfg = getConfig();
  resetHour();
  if (unknownModeHalted) return true;
  return unknownTradesThisHour.length >= cfg.MAX_UNKNOWN_TRADES_PER_HOUR;
}

export function recordUnknownTradeEntry(): void {
  resetHour();
  unknownTradesThisHour.push(Date.now());
}

export function recordUnknownTradeResult(pnlSol: number, creator: string): void {
  const cfg = getConfig();
  if (pnlSol < 0) {
    unknownLosses.push(Date.now());
    const fails = (creatorFailures.get(creator) || 0) + 1;
    creatorFailures.set(creator, fails);

    const recentLosses = unknownLosses.filter((t) => Date.now() - t < 3600_000);
    unknownLosses.length = 0;
    unknownLosses.push(...recentLosses);

    if (recentLosses.length >= cfg.STOP_UNKNOWN_AFTER_LOSSES) {
      unknownModeHalted = true;
      pushLog(
        "warn",
        `Unknown creator micro-mode halted after ${recentLosses.length} losses`
      );
    }
  }
}

export function shouldBlacklistCreator(creator: string): boolean {
  const cfg = getConfig();
  return (creatorFailures.get(creator) || 0) >= cfg.BLACKLIST_CREATOR_AFTER_FAILURES;
}

export function getUnknownRiskStatus() {
  const cfg = getConfig();
  resetHour();
  return {
    halted: unknownModeHalted,
    tradesThisHour: unknownTradesThisHour.length,
    maxPerHour: cfg.MAX_UNKNOWN_TRADES_PER_HOUR,
  };
}

export function resetUnknownHalt(): void {
  unknownModeHalted = false;
  unknownLosses.length = 0;
}
