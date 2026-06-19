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
export function isForeverSkip(reason) {
    return FOREVER_SKIP.has(reason);
}
export function canSecondWaveRetry(reason) {
    return SECOND_WAVE_RETRY.has(reason);
}
export function nonDevBuys(state) {
    return state.buys.filter((b) => b.traderPublicKey !== state.creator);
}
export function nonDevVolume(state) {
    return nonDevBuys(state).reduce((s, b) => s + (b.solAmount || 0), 0);
}
export function largestNonDevBuyerShare(state) {
    const buys = nonDevBuys(state);
    const total = buys.reduce((s, b) => s + (b.solAmount || 0), 0);
    if (total <= 0)
        return 1;
    const byWallet = new Map();
    for (const b of buys) {
        const w = b.traderPublicKey || "";
        byWallet.set(w, (byWallet.get(w) || 0) + (b.solAmount || 0));
    }
    let max = 0;
    for (const v of byWallet.values())
        max = Math.max(max, v);
    return max / total;
}
export function sellBuyRatio(state) {
    const buyVol = state.buys.reduce((s, b) => s + (b.solAmount || 0), 0);
    const sellVol = state.sells.reduce((s, x) => s + (x.solAmount || 0), 0);
    if (buyVol <= 0)
        return sellVol > 0 ? 1 : 0;
    return sellVol / buyVol;
}
export function largestEarlySellShare(state) {
    const buyVol = state.buys.reduce((s, b) => s + (b.solAmount || 0), 0);
    if (buyVol <= 0)
        return 0;
    let maxSell = 0;
    for (const s of state.sells) {
        if (s.traderPublicKey === state.creator)
            continue;
        maxSell = Math.max(maxSell, s.solAmount || 0);
    }
    return maxSell / buyVol;
}
