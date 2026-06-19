import { getConfig } from "../config.js";
import { fetchPumpCoins } from "../data/pump_fun_api.js";
import { fetchDexPairForMint, fetchLiquidSolanaPairs, } from "../data/dexscreener_api.js";
import { pushLog } from "../storage/logger.js";
import { createMatureTokenState } from "./reward_momentum_shared.js";
import { evaluateLiquidCandidate, isLiquidMomentumStrategy, } from "./pumpswap_liquidity_momentum_v2.js";
import { isQuoteDiagnosticStrategy } from "./quote_diagnostic_v1.js";
import { evaluateQuoteConfirmedLiquidCandidate, isQuoteConfirmedStrategy, } from "./quote_confirmed_momentum_v1.js";
let scannerTimer = null;
let liquidScannerInstanceId = "";
let scanInFlight = false;
const scannerStats = { scans: 0, candidates: 0, universePass: 0, subscribed: 0, lastScanAt: 0 };
export function getLiquidScannerStats() {
    return { ...scannerStats, instanceId: liquidScannerInstanceId };
}
export function startLiquidMomentumScanner(deps) {
    stopLiquidMomentumScanner();
    liquidScannerInstanceId = `liq-${Date.now()}-${process.pid}`;
    const cfg = getConfig();
    const interval = cfg.SCAN_INTERVAL_MS ?? 60_000;
    const run = () => void runLiquidScan(deps);
    run();
    scannerTimer = setInterval(run, interval);
    pushLog("info", `LIQUID_SCANNER started instance=${liquidScannerInstanceId} pid=${process.pid} interval=${interval}ms strategy=${cfg.STRATEGY_TYPE}`);
}
export function stopLiquidMomentumScanner() {
    if (scannerTimer) {
        clearInterval(scannerTimer);
        scannerTimer = null;
    }
}
async function runLiquidScan(deps) {
    if (scanInFlight)
        return;
    scanInFlight = true;
    try {
        const cfg = getConfig();
        if (!isLiquidMomentumStrategy(cfg) &&
            !isQuoteDiagnosticStrategy(cfg) &&
            !isQuoteConfirmedStrategy(cfg)) {
            return;
        }
        scannerStats.scans++;
        scannerStats.lastScanAt = Date.now();
        const [dexPairs, graduated] = await Promise.all([
            fetchLiquidSolanaPairs(50),
            fetchPumpCoins({ limit: 40, sort: "market_cap", order: "DESC" }),
        ]);
        const seen = new Set();
        const candidates = [];
        for (const pair of dexPairs) {
            if (!pair.mint || seen.has(pair.mint))
                continue;
            seen.add(pair.mint);
            const result = isQuoteConfirmedStrategy(cfg)
                ? evaluateQuoteConfirmedLiquidCandidate(pair)
                : evaluateLiquidCandidate(pair);
            if (result?.reason === "liquid_momentum_candidate") {
                scannerStats.universePass++;
                if (!isQuoteConfirmedStrategy(cfg)) {
                    pushLog("info", `LIQUID_CANDIDATE ${pair.symbol} mint=${pair.mint.slice(0, 8)} liq=$${pair.liquidityUsd.toFixed(0)} vol5m=$${pair.volume5mUsd.toFixed(0)} trades=${pair.trades5m}`);
                }
                candidates.push({ pair, reason: result.reason, score: result.score });
            }
        }
        for (const coin of graduated) {
            if (!coin.mint || !coin.complete || seen.has(coin.mint))
                continue;
            if ((coin.usd_market_cap || coin.market_cap || 0) < (cfg.LM_MIN_MARKET_CAP_USD ?? 50_000))
                continue;
            seen.add(coin.mint);
            const pair = await fetchDexPairForMint(coin.mint);
            if (!pair)
                continue;
            const result = isQuoteConfirmedStrategy(cfg)
                ? evaluateQuoteConfirmedLiquidCandidate(pair)
                : evaluateLiquidCandidate(pair);
            if (result?.reason === "liquid_momentum_candidate") {
                scannerStats.universePass++;
                if (!isQuoteConfirmedStrategy(cfg)) {
                    pushLog("info", `LIQUID_CANDIDATE ${pair.symbol} mint=${pair.mint.slice(0, 8)} graduated=true liq=$${pair.liquidityUsd.toFixed(0)}`);
                }
                candidates.push({ pair, reason: result.reason, score: result.score });
            }
        }
        const maxCandidates = cfg.MAX_MATURE_CANDIDATES ?? 15;
        let newSubs = 0;
        for (const { pair, reason, score } of candidates.slice(0, maxCandidates)) {
            scannerStats.candidates++;
            let state = deps.tokenStates.get(pair.mint);
            if (!state) {
                state = createMatureTokenState({
                    mint: pair.mint,
                    name: pair.symbol,
                    symbol: pair.symbol,
                    creator: "",
                    created_timestamp: Date.now() - pair.ageMinutes * 60_000,
                    market_cap: pair.marketCapUsd,
                    complete: true,
                });
                const ext = state;
                ext.dexPair = pair;
                ext.discoveredAt = Date.now();
                deps.tokenStates.set(pair.mint, state);
            }
            else {
                const ext = state;
                ext.dexPair = pair;
            }
            const prefilter = cfg.SUBSCRIBE_TOKEN_TRADE_ONLY_AFTER_PREFILTER !== false;
            if (!prefilter || pair.trades5m >= (cfg.LM_MIN_TRADES_5M ?? 80) / 2) {
                if (!deps.subscribedMints.has(pair.mint) && deps.subscribedMints.size < maxCandidates) {
                    deps.subscribe(pair.mint);
                    deps.subscribedMints.add(pair.mint);
                    newSubs++;
                    scannerStats.subscribed++;
                }
            }
            deps.onCandidate(pair, reason, score);
        }
        if (candidates.length > 0) {
            pushLog("info", `LIQUID_SCAN batch=${candidates.length} universe_pass=${scannerStats.universePass} new_subs=${newSubs} instance=${liquidScannerInstanceId}`);
        }
    }
    finally {
        scanInFlight = false;
    }
}
