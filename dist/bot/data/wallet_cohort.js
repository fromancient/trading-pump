import fs from "node:fs";
import path from "node:path";
const WATCHLIST_PATH = path.resolve(process.cwd(), "data", "smart_wallets.json");
let watchlist = new Set();
const recentBuys = new Map();
export function loadSmartWalletWatchlist() {
    try {
        if (fs.existsSync(WATCHLIST_PATH)) {
            const raw = JSON.parse(fs.readFileSync(WATCHLIST_PATH, "utf8"));
            watchlist = new Set(raw.filter(Boolean));
        }
    }
    catch {
        watchlist = new Set();
    }
}
export function recordWalletBuy(mint, wallet) {
    if (!wallet || !mint)
        return;
    let m = recentBuys.get(mint);
    if (!m) {
        m = new Map();
        recentBuys.set(mint, m);
    }
    m.set(wallet, Date.now());
}
export function countTrackedWalletBuys(mint, windowMs = 180_000) {
    const m = recentBuys.get(mint);
    if (!m)
        return 0;
    const cutoff = Date.now() - windowMs;
    let count = 0;
    for (const [wallet, at] of m) {
        if (at >= cutoff && watchlist.has(wallet))
            count++;
    }
    return count;
}
export function countDistinctBuyers(mint, windowMs = 180_000) {
    const m = recentBuys.get(mint);
    if (!m)
        return 0;
    const cutoff = Date.now() - windowMs;
    let n = 0;
    for (const at of m.values()) {
        if (at >= cutoff)
            n++;
    }
    return n;
}
export function pruneOldBuys(maxAgeMs = 600_000) {
    const cutoff = Date.now() - maxAgeMs;
    for (const [mint, m] of recentBuys) {
        for (const [w, at] of m) {
            if (at < cutoff)
                m.delete(w);
        }
        if (!m.size)
            recentBuys.delete(mint);
    }
}
