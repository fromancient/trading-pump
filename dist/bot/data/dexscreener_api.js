import { logger } from "../storage/logger.js";
function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}
function pickBestPair(pairs) {
    const solana = pairs.filter((p) => p.chainId === "solana");
    if (!solana.length)
        return null;
    const pumpswap = solana.filter((p) => /pump|raydium|orca/i.test(p.dexId || ""));
    const pool = pumpswap.length ? pumpswap : solana;
    return pool.sort((a, b) => num(b.liquidity?.usd) - num(a.liquidity?.usd))[0] || null;
}
export function enrichDexPair(pair) {
    const mint = pair.baseToken?.address || "";
    const buys5m = pair.txns?.m5?.buys ?? 0;
    const sells5m = pair.txns?.m5?.sells ?? 0;
    const vol5m = num(pair.volume?.m5);
    const vol1h = num(pair.volume?.h1);
    const vol30mEst = vol1h > 0 ? vol1h / 2 : vol5m * 6;
    const ageMs = pair.pairCreatedAt ? Date.now() - pair.pairCreatedAt : 0;
    return {
        mint,
        symbol: pair.baseToken?.symbol || mint.slice(0, 6),
        pairAddress: pair.pairAddress,
        dexId: pair.dexId || "unknown",
        priceUsd: num(pair.priceUsd),
        liquidityUsd: num(pair.liquidity?.usd),
        volume5mUsd: vol5m,
        volume30mUsd: vol30mEst,
        volume1hUsd: vol1h,
        marketCapUsd: num(pair.marketCap ?? pair.fdv),
        ageMinutes: ageMs / 60_000,
        buys5m,
        sells5m,
        trades5m: buys5m + sells5m,
        uniqueTraders5m: Math.max(Math.round((buys5m + sells5m) * 0.55), Math.min(buys5m, sells5m)),
        priceChange5m: num(pair.priceChange?.m5),
        priceChange1h: num(pair.priceChange?.h1),
        priceChange6h: num(pair.priceChange?.h6),
        spreadPct: 0.005,
        graduated: /pump|raydium/i.test(pair.dexId || ""),
    };
}
export async function fetchDexPairForMint(mint) {
    if (!mint)
        return null;
    try {
        const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(6000),
        });
        if (!res.ok)
            return null;
        const data = (await res.json());
        const best = pickBestPair(data.pairs || []);
        if (!best)
            return null;
        return enrichDexPair(best);
    }
    catch (err) {
        logger.debug({ err, mint: mint.slice(0, 8) }, "DexScreener token fetch failed");
        return null;
    }
}
/** Fetch trending Solana pairs with meaningful liquidity */
export async function fetchLiquidSolanaPairs(limit = 40) {
    const urls = [
        "https://api.dexscreener.com/latest/dex/search?q=pumpswap",
        "https://api.dexscreener.com/latest/dex/search?q=pump.fun",
    ];
    const seen = new Set();
    const out = [];
    for (const url of urls) {
        try {
            const res = await fetch(url, {
                headers: { Accept: "application/json" },
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok)
                continue;
            const data = (await res.json());
            for (const pair of data.pairs || []) {
                if (pair.chainId !== "solana")
                    continue;
                const mint = pair.baseToken?.address;
                if (!mint || seen.has(mint))
                    continue;
                seen.add(mint);
                const liq = num(pair.liquidity?.usd);
                if (liq < 5000)
                    continue;
                out.push(enrichDexPair(pair));
                if (out.length >= limit)
                    return out;
            }
        }
        catch (err) {
            logger.debug({ err, url }, "DexScreener search failed");
        }
    }
    return out;
}
export function estimatePullbackPct(pair) {
    if (pair.priceChange1h > 0 && pair.priceChange5m < 0) {
        return Math.abs(pair.priceChange5m) / 100;
    }
    if (pair.priceChange6h > 0 && pair.priceChange5m < 0) {
        return Math.abs(pair.priceChange5m) / 100;
    }
    return 0;
}
export function trend15mUp(pair) {
    return pair.priceChange1h > 0 || pair.priceChange6h > 2;
}
export function volume5mRising(pair, cfgRatio = 1.5) {
    if (pair.volume30mUsd <= 0)
        return pair.volume5mUsd > 0;
    const avg5mFrom30m = pair.volume30mUsd / 6;
    return pair.volume5mUsd >= avg5mFrom30m * cfgRatio;
}
export function vwapReclaimProxy(pair, cfgRatio = 1.25) {
    return pair.buys5m > pair.sells5m * cfgRatio;
}
