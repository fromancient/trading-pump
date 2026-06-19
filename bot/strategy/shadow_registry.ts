import type { TokenState } from "./types.js";

const pinned = new Map<string, TokenState>();
const pinExpiry = new Map<string, number>();

/** Keep token state alive for shadow windows even if evicted from main tracker. */
export function pinForShadow(mint: string, state: TokenState, untilMs: number): void {
  pinned.set(mint, state);
  const prev = pinExpiry.get(mint) || 0;
  pinExpiry.set(mint, Math.max(prev, untilMs));
}

export function getShadowState(mint: string): TokenState | undefined {
  return pinned.get(mint);
}

export function isShadowPinned(mint: string): boolean {
  const exp = pinExpiry.get(mint);
  if (!exp) return false;
  if (Date.now() > exp) {
    unpinShadow(mint);
    return false;
  }
  return pinned.has(mint);
}

export function unpinShadow(mint: string): void {
  pinned.delete(mint);
  pinExpiry.delete(mint);
}

export function shadowPinnedCount(): number {
  return pinned.size;
}
