const pinned = new Map();
const pinExpiry = new Map();
/** Keep token state alive for shadow windows even if evicted from main tracker. */
export function pinForShadow(mint, state, untilMs) {
    pinned.set(mint, state);
    const prev = pinExpiry.get(mint) || 0;
    pinExpiry.set(mint, Math.max(prev, untilMs));
}
export function getShadowState(mint) {
    return pinned.get(mint);
}
export function isShadowPinned(mint) {
    const exp = pinExpiry.get(mint);
    if (!exp)
        return false;
    if (Date.now() > exp) {
        unpinShadow(mint);
        return false;
    }
    return pinned.has(mint);
}
export function unpinShadow(mint) {
    pinned.delete(mint);
    pinExpiry.delete(mint);
}
export function shadowPinnedCount() {
    return pinned.size;
}
