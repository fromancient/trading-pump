import type { TokenState } from "./types.js";

const FOREVER_SKIP = new Set([
  "spam_mint",
  "usdc_quote",
  "unknown_quote",
  "dev_buy_too_small",
  "dev_buy_too_large",
  "creator_blacklisted",
]);

const SECOND_WAVE_RETRY = new Set([
  "low_early_buys",
  "low_early_volume",
  "low_unique_buyers",
  "whale_dominated",
  "early_sell_pressure",
  "stale_launch",
  "busy",
]);

export function isForeverSkip(reason: string): boolean {
  return FOREVER_SKIP.has(reason);
}

export function canSecondWaveRetry(reason: string): boolean {
  return SECOND_WAVE_RETRY.has(reason);
}

export function nonDevBuys(state: TokenState) {
  return state.buys.filter((b) => b.traderPublicKey !== state.creator);
}

export function nonDevVolume(state: TokenState): number {
  return nonDevBuys(state).reduce((s, b) => s + (b.solAmount || 0), 0);
}

export function largestNonDevBuyerShare(state: TokenState): number {
  const buys = nonDevBuys(state);
  const total = buys.reduce((s, b) => s + (b.solAmount || 0), 0);
  if (total <= 0) return 1;
  const byWallet = new Map<string, number>();
  for (const b of buys) {
    const w = b.traderPublicKey || "";
    byWallet.set(w, (byWallet.get(w) || 0) + (b.solAmount || 0));
  }
  let max = 0;
  for (const v of byWallet.values()) max = Math.max(max, v);
  return max / total;
}

export function sellBuyRatio(state: TokenState): number {
  const buyVol = state.buys.reduce((s, b) => s + (b.solAmount || 0), 0);
  const sellVol = state.sells.reduce((s, x) => s + (x.solAmount || 0), 0);
  if (buyVol <= 0) return sellVol > 0 ? 1 : 0;
  return sellVol / buyVol;
}

export function largestEarlySellShare(state: TokenState): number {
  const buyVol = state.buys.reduce((s, b) => s + (b.solAmount || 0), 0);
  if (buyVol <= 0) return 0;
  let maxSell = 0;
  for (const s of state.sells) {
    if (s.traderPublicKey === state.creator) continue;
    maxSell = Math.max(maxSell, s.solAmount || 0);
  }
  return maxSell / buyVol;
}
