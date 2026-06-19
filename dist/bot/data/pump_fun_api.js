import { logger } from "../storage/logger.js";
export async function fetchPumpCoins(opts) {
    const limit = opts.limit ?? 50;
    const offset = opts.offset ?? 0;
    const sort = opts.sort ?? "last_trade_timestamp";
    const order = opts.order ?? "DESC";
    const url = `https://frontend-api-v3.pump.fun/coins?offset=${offset}&limit=${limit}` +
        `&sort=${sort}&order=${order}&includeNsfw=false`;
    try {
        const res = await fetch(url, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok)
            return [];
        const data = (await res.json());
        return Array.isArray(data) ? data : [];
    }
    catch (err) {
        logger.debug({ err }, "fetchPumpCoins failed");
        return [];
    }
}
export async function fetchPumpCoin(mint) {
    if (!mint)
        return null;
    try {
        const res = await fetch(`https://frontend-api-v3.pump.fun/coins/${mint}`, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok)
            return null;
        return (await res.json());
    }
    catch {
        return null;
    }
}
export function coinAgeMinutes(coin, now = Date.now()) {
    const ts = coin.created_timestamp || 0;
    if (!ts)
        return 0;
    return (now - ts) / 60_000;
}
export function coinVSol(coin) {
    const lamports = coin.virtual_sol_reserves ?? coin.virtual_quote_reserves ?? 0;
    if (lamports > 1_000_000)
        return lamports / 1e9;
    return lamports;
}
export function isGraduated(coin) {
    return !!(coin.complete || coin.raydium_pool || coin.pool_address);
}
