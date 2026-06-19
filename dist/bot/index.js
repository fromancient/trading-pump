import { getConfig, getEnvConfig, reloadConfig } from "./config.js";
import { initWallet } from "./wallet.js";
import { PumpPortalWs, isWsTradingStable } from "./data/pumpportal_ws.js";
import { startCurvePoller, stopAllPollers } from "./data/curve_poller.js";
import { HeliusWs } from "./data/helius_ws.js";
import { createTokenState, updateTokenState } from "./strategy/types.js";
import { evaluateCreatorSnapEntry, evaluateCreatorSnapExit } from "./strategy/creator_snap.js";
import { evaluateParticipationEntry, evaluateParticipationExit, getTokenFlowMetrics, grossMoveSinceLaunch, isCycleOnePosition, isFollowThroughOnly, isParticipationStrategy, normalizeLane, } from "./strategy/participation_scalp_v10.js";
import { evaluateMatureExit, isMatureStrategy, } from "./strategy/reward_momentum_shared.js";
import { evaluateCashbackEntry } from "./strategy/cashback_reward_scalp_v1.js";
import { evaluatePumpswapEntry } from "./strategy/pumpswap_momentum_v1.js";
import { evaluateTopMoverEntry } from "./strategy/top_movers_pullback_v1.js";
import { analyzeMatureCandidate, evaluateMatureMomentumEntry, isCashbackGloballyVerified, logCandidateAnalysis, } from "./strategy/mature_momentum_cashback_v1.js";
import { startMatureScanner, stopMatureScanner, getMatureScannerStats } from "./strategy/mature_scanner.js";
import { analyzeLiquidCandidate, evaluateLiquidEntry, isLiquidMomentumStrategy, logJupiterQuote, logLiquidAnalysis, } from "./strategy/pumpswap_liquidity_momentum_v2.js";
import { startLiquidMomentumScanner, stopLiquidMomentumScanner, getLiquidScannerStats, } from "./strategy/liquid_momentum_scanner.js";
import { analyzeMigrationCandidate, evaluateMigrationEntry, isMigrationWalletStrategy, logMigrationAnalysis, } from "./strategy/migration_wallet_momentum_v1.js";
import { startMigrationScanner, stopMigrationScanner, getMigrationScannerStats, registerMigration, } from "./strategy/migration_scanner.js";
import { shouldAnalyzeMint, clearAnalysisDedupe } from "./strategy/analysis_dedupe.js";
import { loadSmartWalletWatchlist, recordWalletBuy } from "./data/wallet_cohort.js";
import { diagnoseLiquidCandidate, diagnoseMigrationCandidate, isQuoteDiagnosticStrategy, clearQuoteDiagnosticCache, } from "./strategy/quote_diagnostic_v1.js";
import { isQuoteConfirmedStrategy, processQuoteConfirmedCandidate, processQuoteConfirmedMigration, getQuoteConfirmedRuntimeStats, clearQuoteConfirmedState, } from "./strategy/quote_confirmed_momentum_v1.js";
import { setPaperBuyCallback, stopAllPaperMonitors, resetSessionPaperStats, hydratePaperExecutorFromDb } from "./strategy/paper_executor.js";
import { fetchDexPairForMint } from "./data/dexscreener_api.js";
import { fetchJupiterQuote, getJupiterQuoteHealth, logQuoteTest } from "./data/jupiter_quote.js";
import { estimateRoundTripCost } from "./strategy/route_fees.js";
import { getPaperStats, isLiveTradingAllowed, recordPaperTradeResult } from "./strategy/paper_tracker.js";
import { fetchPumpCoin } from "./data/pump_fun_api.js";
import { evaluatePumpSnapEntry, evaluatePumpSnapExit, isOneShotSession, isPumpSnapStrategy, } from "./strategy/pump_snap_10ms_v4.js";
import { scheduleShadowPass } from "./strategy/shadow_pass.js";
import { isShadowPinned, getShadowState } from "./strategy/shadow_registry.js";
import { recordCreatorLaunch, recordLiveTradeExit } from "./strategy/creator_score.js";
import { computeExitPnl, pnlSolFromPct, shouldSkipForFees } from "./strategy/net_pnl.js";
import { getRiskBlockReason, recordTradeEntry, recordTradeResult, getRiskStatus, getMaxTradeSize, } from "./risk/limits.js";
import { addCreatorOnLoss, addToBlacklist } from "./risk/blacklist.js";
import { unknownEntryBlocked, recordUnknownTradeEntry, recordUnknownTradeResult, shouldBlacklistCreator, } from "./risk/unknown_limits.js";
import { buildBuyTx } from "./execution/build_buy.js";
import { executeSell } from "./execution/sell_executor.js";
import { signAndSendTx, getWalletBalanceSol, verifyTransactionSuccess } from "./execution/send_tx.js";
import { walletHoldsMint } from "./execution/token_holdings.js";
import { insertTrade, updateTradeSell, insertSkipped } from "./storage/db.js";
import { logger, pushLog } from "./storage/logger.js";
const tokenStates = new Map();
const recentSymbols = new Map();
const recentCreators = new Map();
const MAX_TRACKED = 80;
let botStatus = "stopped";
let botMode;
let pumpWs = null;
let launchesSeen = 0;
let entriesAttempted = 0;
let buyInProgress = false;
let cachedBalanceSol = null;
let balanceFetchedAt = 0;
let launchesSinceLog = 0;
let lastLaunchLogAt = 0;
let skipLogThrottle = new Map();
let statsInterval = null;
let skipsSinceStats = 0;
let passesSinceStats = 0;
let lifetimePassed = 0;
let lifetimeSkipped = 0;
let intervalLaunches = 0;
let ftChecksSinceStats = 0;
const uniqueLaunches = new Set();
const uniquePasses = new Set();
const uniqueBuySents = new Set();
const uniqueFinalSkips = new Set();
const ftTimers = new Map();
const ftFinalTimers = new Map();
const matureSubscribed = new Set();
const marketCapSnapshots = new Map();
const migrationEvents = new Map();
const migrationQuoteTimers = new Map();
const freshLaunchRejectLogged = new Set();
const matureEvalTimers = new Map();
const matureRejectThrottle = new Map();
let matureAnalyses = 0;
let matureEdgePasses = 0;
let matureRejects = 0;
function isCycleMode(cfg = getConfig()) {
    return isCycleOnePosition(cfg) || isMatureStrategy(cfg);
}
let walletReconcilePaused = false;
let walletReconcileReason = null;
let sessionDone = false;
let buyAttempted = false;
let scanningStopped = false;
let sessionState = "SCANNING";
let stopReason = null;
let liveBuyAttempts = 0;
let walletState = "READY";
let cooldownUntil = 0;
let cooldownTimer = null;
const lifetimeSkipReasons = new Map();
const intervalSkipReasons = new Map();
export function getBotRuntimeState() {
    let open = 0;
    for (const s of tokenStates.values())
        if (s.entered && !s.sold)
            open++;
    return {
        status: botStatus,
        mode: botMode,
        strategyType: getConfig().STRATEGY_TYPE,
        launchesSeen,
        entriesAttempted,
        openPositions: open,
        walletReconcilePaused,
        walletReconcileReason,
        sessionMode: isOneShotSession(getConfig())
            ? "one_shot"
            : isParticipationStrategy(getConfig())
                ? "participation_cycle"
                : isCycleOnePosition(getConfig())
                    ? "cycle_one_position"
                    : "continuous",
        walletState,
        cooldownUntil,
        sessionState,
        buyAttempted,
        sessionDone,
        stopReason,
        lastEventAt: null,
        walletBalanceSol: null,
        mature: {
            analyses: matureAnalyses,
            edgePasses: matureEdgePasses,
            rejects: matureRejects,
            subscribed: matureSubscribed.size,
            scanner: isQuoteConfirmedStrategy(getConfig())
                ? { ...getLiquidScannerStats(), ...getMigrationScannerStats() }
                : isQuoteDiagnosticStrategy(getConfig())
                    ? { ...getLiquidScannerStats(), ...getMigrationScannerStats() }
                    : isMigrationWalletStrategy(getConfig())
                        ? getMigrationScannerStats()
                        : isLiquidMomentumStrategy(getConfig())
                            ? getLiquidScannerStats()
                            : getMatureScannerStats(),
            cashbackVerified: isCashbackGloballyVerified(),
            paper: getPaperStats(getConfig()),
            quoteConfirmed: isQuoteConfirmedStrategy(getConfig())
                ? getQuoteConfirmedRuntimeStats()
                : null,
            liveAllowed: isLiveTradingAllowed(getConfig()),
            jupiter: getJupiterQuoteHealth(),
        },
    };
}
function isSymbolOnCooldown(symbol) {
    const key = symbol.trim().toUpperCase();
    if (!key)
        return false;
    const cfg = getConfig();
    const last = recentSymbols.get(key);
    if (last && Date.now() - last < cfg.SYMBOL_COOLDOWN_MS)
        return true;
    return false;
}
function isCreatorOnCooldown(creator) {
    if (!creator)
        return false;
    const last = recentCreators.get(creator);
    return !!last && Date.now() - last < getConfig().CREATOR_COOLDOWN_MS;
}
function markCreatorTraded(creator) {
    if (creator)
        recentCreators.set(creator, Date.now());
}
function markSymbolTraded(symbol) {
    const key = symbol.trim().toUpperCase();
    if (key)
        recentSymbols.set(key, Date.now());
}
function countOpen() {
    let n = 0;
    for (const s of tokenStates.values())
        if (s.entered && !s.sold)
            n++;
    return n;
}
function isBusy() {
    const cfg = getConfig();
    const open = countOpen();
    if (isCycleOnePosition(cfg)) {
        return (buyInProgress ||
            buyAttempted ||
            walletReconcilePaused ||
            walletState !== "READY" ||
            open >= cfg.MAX_ACTIVE_POSITIONS);
    }
    return buyInProgress || walletReconcilePaused || open >= 1;
}
function getSessionLogMeta() {
    return {
        session_mode: isOneShotSession(getConfig())
            ? "one_shot"
            : isCycleOnePosition(getConfig())
                ? "cycle_one_position"
                : "continuous",
        buy_attempted: buyAttempted,
        session_done: sessionDone,
        session_state: sessionState,
        stop_reason: stopReason,
        wallet_state: walletState,
        cooldown_ms: Math.max(0, cooldownUntil - Date.now()),
    };
}
function pauseScanning(reason) {
    if (scanningStopped)
        return;
    scanningStopped = true;
    sessionState = "SCANNING_PAUSED";
    pushLog("info", `SCANNING_PAUSED ${reason}`, getSessionLogMeta());
}
/** @deprecated use pauseScanning */
function stopScanning(reason) {
    pauseScanning(reason);
}
async function isWalletReady() {
    try {
        const { getWalletTokenHoldings } = await import("./execution/token_holdings.js");
        const holdings = await getWalletTokenHoldings();
        const activeMints = new Set([...tokenStates.values()].filter((s) => s.entered && !s.sold).map((s) => s.mint));
        const orphaned = holdings.filter((h) => !activeMints.has(h.mint));
        return orphaned.length === 0 && countOpen() === 0;
    }
    catch {
        return false;
    }
}
async function startCooldown(kind, ms) {
    if (cooldownTimer)
        clearTimeout(cooldownTimer);
    sessionState = "COOLDOWN";
    cooldownUntil = Date.now() + ms;
    buyInProgress = false;
    scanningStopped = false;
    pushLog("info", `COOLDOWN_STARTED ${kind} ${ms}ms`, getSessionLogMeta());
    const ready = await isWalletReady();
    if (!ready) {
        walletState = "UNKNOWN";
        walletReconcilePaused = true;
        pushLog("warn", "Wallet not clean — delaying resume", getSessionLogMeta());
        void sweepStuckWalletTokens("cooldown_reconcile");
    }
    else {
        walletState = "READY";
        walletReconcilePaused = false;
        walletReconcileReason = null;
        buyAttempted = false;
    }
    cooldownTimer = setTimeout(() => {
        void resumeScanning();
    }, ms);
}
async function resumeScanning() {
    const cfg = getConfig();
    if (botStatus !== "running")
        return;
    if (Date.now() < cooldownUntil)
        return;
    const ready = await isWalletReady();
    if (!ready) {
        walletState = "UNKNOWN";
        pushLog("warn", "Cannot resume — wallet not ready", getSessionLogMeta());
        await startCooldown("wallet_not_ready", cfg.COOLDOWN_AFTER_ORPHAN_MS);
        return;
    }
    walletState = "READY";
    walletReconcilePaused = false;
    walletReconcileReason = null;
    buyAttempted = false;
    buyInProgress = false;
    scanningStopped = false;
    sessionState = "SCANNING";
    cooldownUntil = 0;
    pushLog("info", "SCANNING_RESUMED", getSessionLogMeta());
}
async function completeTradeCycle(opts) {
    const cfg = getConfig();
    if (isOneShotSession(cfg)) {
        const reason = opts.kind === "orphan"
            ? "orphan_sold_session_done"
            : opts.kind === "buy_failed"
                ? "one_buy_attempt_failed"
                : "one_trade_complete";
        if ((opts.kind === "buy_failed" && cfg.STOP_AFTER_BUY_FAIL) ||
            (opts.kind === "orphan" && cfg.STOP_AFTER_ORPHAN_POSITION) ||
            (opts.kind !== "buy_failed" && opts.kind !== "orphan" && cfg.STOP_AFTER_NORMAL_SELL)) {
            await finishOneShotSession(reason, { sellOpen: false });
        }
        return;
    }
    if (!isCycleMode(cfg) || !cfg.AUTO_CYCLE_AFTER_SESSION) {
        void tryResumeAfterReconcile();
        return;
    }
    let ms = cfg.COOLDOWN_AFTER_WIN_MS;
    if (opts.kind === "orphan")
        ms = cfg.COOLDOWN_AFTER_ORPHAN_MS;
    else if (opts.kind === "buy_failed")
        ms = cfg.COOLDOWN_AFTER_BUY_FAIL_MS;
    else if (opts.kind === "loss" || (opts.pnlSol != null && opts.pnlSol < 0)) {
        if (opts.exitReason === "no_pump_exit") {
            ms = cfg.COOLDOWN_AFTER_NO_PUMP_LOSS_MS ?? 5000;
        }
        else if (opts.exitReason === "sell_pressure" ||
            opts.exitReason === "trailing_drop" ||
            opts.exitReason === "stop_loss") {
            ms = cfg.COOLDOWN_AFTER_CONFIRMED_STOP_LOSS_MS ?? 15000;
        }
        else {
            ms = cfg.COOLDOWN_AFTER_LOSS_MS;
        }
    }
    await startCooldown(opts.kind, ms);
}
function resetSessionState() {
    sessionDone = false;
    buyAttempted = false;
    scanningStopped = false;
    sessionState = "SCANNING";
    stopReason = null;
    liveBuyAttempts = 0;
    walletReconcilePaused = false;
    walletReconcileReason = null;
    walletState = "READY";
    cooldownUntil = 0;
    if (cooldownTimer) {
        clearTimeout(cooldownTimer);
        cooldownTimer = null;
    }
}
async function finishOneShotSession(reason, opts) {
    if (!isOneShotSession(getConfig()))
        return;
    if (sessionDone)
        return;
    sessionDone = true;
    stopReason = reason;
    sessionState = "SESSION_DONE";
    scanningStopped = true;
    buyInProgress = false;
    pushLog("info", `SESSION_STOP ${reason}`, getSessionLogMeta());
    if (opts?.sellOpen !== false && countOpen() > 0) {
        await emergencySellAll();
    }
    botStatus = "stopped";
    if (statsInterval) {
        clearInterval(statsInterval);
        statsInterval = null;
    }
    stopAllPollers();
    pumpWs?.stop();
    pumpWs = null;
    for (const s of tokenStates.values()) {
        if (s.exitInterval)
            clearInterval(s.exitInterval);
    }
}
function pauseTradingForReconcile(reason) {
    walletReconcilePaused = true;
    walletReconcileReason = reason;
    pushLog("warn", `Trading paused — wallet reconcile: ${reason}`);
}
async function tryResumeAfterReconcile() {
    const cfg = getConfig();
    if (isCycleOnePosition(cfg)) {
        if (walletReconcilePaused && countOpen() === 0) {
            const ready = await isWalletReady();
            if (ready) {
                walletReconcilePaused = false;
                walletReconcileReason = null;
                walletState = "READY";
                buyAttempted = false;
                if (sessionState !== "COOLDOWN") {
                    scanningStopped = false;
                    sessionState = "SCANNING";
                    pushLog("info", "Wallet reconciled — scanning resumed", getSessionLogMeta());
                }
            }
        }
        return;
    }
    if (isOneShotSession(cfg) || !cfg.TRADING_RESUME_AFTER_RECONCILE) {
        if (walletReconcilePaused && countOpen() === 0) {
            pushLog("info", "Wallet reconciled — session stopped", getSessionLogMeta());
            await finishOneShotSession(stopReason || "orphan_sold_session_done", { sellOpen: false });
        }
        return;
    }
    if (!walletReconcilePaused)
        return;
    try {
        const { getWalletTokenHoldings } = await import("./execution/token_holdings.js");
        const holdings = await getWalletTokenHoldings();
        const activeMints = new Set([...tokenStates.values()].filter((s) => s.entered && !s.sold).map((s) => s.mint));
        const orphaned = holdings.filter((h) => !activeMints.has(h.mint));
        if (orphaned.length === 0 && countOpen() === 0) {
            walletReconcilePaused = false;
            walletReconcileReason = null;
            pushLog("info", "Wallet reconciled — trading resumed");
        }
    }
    catch {
        /* keep paused */
    }
}
function evaluateEntry(state, opts, lane) {
    const cfg = getConfig();
    if (isParticipationStrategy(cfg)) {
        return evaluateParticipationEntry(state, lane || "fast_flow", {
            ...opts,
            walletUnknown: walletReconcilePaused,
        });
    }
    if (isPumpSnapStrategy(cfg)) {
        return evaluatePumpSnapEntry(state, {
            ...opts,
            walletUnknown: walletReconcilePaused,
        });
    }
    return evaluateCreatorSnapEntry(state, opts);
}
function shouldScanForEntries() {
    const cfg = getConfig();
    if (botStatus !== "running")
        return false;
    if (isOneShotSession(cfg)) {
        if (sessionDone || buyAttempted || scanningStopped)
            return false;
        if (liveBuyAttempts >= cfg.MAX_LIVE_BUY_ATTEMPTS_PER_SESSION)
            return false;
        return true;
    }
    if (isCycleMode(cfg)) {
        if (sessionState === "COOLDOWN" && Date.now() < cooldownUntil)
            return false;
        if (walletState !== "READY" || walletReconcilePaused)
            return false;
        if (buyAttempted || buyInProgress)
            return false;
        if (countOpen() >= cfg.MAX_ACTIVE_POSITIONS)
            return false;
        if (scanningStopped)
            return false;
        return true;
    }
    return true;
}
function recordSkipReason(reason, finalSkip = false) {
    if (!finalSkip)
        return;
    lifetimeSkipped++;
    skipsSinceStats++;
    lifetimeSkipReasons.set(reason, (lifetimeSkipReasons.get(reason) || 0) + 1);
    intervalSkipReasons.set(reason, (intervalSkipReasons.get(reason) || 0) + 1);
}
function logSkip(symbol, reason, detail, finalSkip = false) {
    recordSkipReason(reason, finalSkip);
    const key = `${symbol}:${reason}`;
    const now = Date.now();
    const last = skipLogThrottle.get(key);
    if (last && now - last < 8000)
        return;
    skipLogThrottle.set(key, now);
    pushLog("info", detail ? `Skip ${symbol || "?"}: ${reason} ${detail}` : `Skip ${symbol || "?"}: ${reason}`);
}
function maybeSubscribeTrades(state, score) {
    const cfg = getConfig();
    if (state.subscribed || !pumpWs)
        return;
    const minScore = cfg.SUBSCRIBE_TRADES_ONLY_IF_SCORE ?? 0;
    if (minScore <= 0 || score >= minScore || state.followThroughQueued) {
        pumpWs.subscribeTokenTrade(state.mint);
        state.subscribed = true;
    }
}
function cancelFollowThroughChecks(mint) {
    const timers = ftTimers.get(mint);
    if (timers) {
        for (const t of timers)
            clearTimeout(t);
        ftTimers.delete(mint);
    }
    const finalT = ftFinalTimers.get(mint);
    if (finalT) {
        clearTimeout(finalT);
        ftFinalTimers.delete(mint);
    }
}
function logNoLanePassDetails(state, laneChecked = "follow_through") {
    const m = getTokenFlowMetrics(state, laneChecked);
    const detail = `buy_count=${m.buyCount} unique=${m.uniqueBuyers} gross=${(m.grossMove * 100).toFixed(2)}% ` +
        `sell_count=${m.sellCount} age=${m.ageMs}ms lane_checked=${laneChecked}`;
    if (!uniqueFinalSkips.has(state.mint)) {
        uniqueFinalSkips.add(state.mint);
        insertSkipped(state.mint, "no_lane_pass", 0);
        logSkip(state.symbol, "no_lane_pass", detail, true);
    }
    state.entryFinalized = true;
}
function scheduleFollowThroughChecks(mint, reason = "on_launch") {
    const state = tokenStates.get(mint);
    if (!state)
        return;
    const cfg = getConfig();
    const delays = cfg.FT_CHECK_SCHEDULE_MS?.length
        ? cfg.FT_CHECK_SCHEDULE_MS
        : [500, 800, 1200];
    if (!state.followThroughQueued) {
        state.followThroughQueued = true;
        maybeSubscribeTrades(state, cfg.SUBSCRIBE_TRADES_ONLY_IF_SCORE ?? 40);
        pushLog("info", `QUEUED_FOLLOW_THROUGH token=${state.symbol} mint=${mint.slice(0, 8)} reason=${reason}`, {
            checks_ms: delays.join(","),
            ...getSessionLogMeta(),
        });
    }
    if (state.ftChecksScheduled)
        return;
    state.ftChecksScheduled = true;
    const handles = [];
    for (const ms of delays) {
        const handle = setTimeout(() => {
            const s = tokenStates.get(mint);
            if (!s || s.entered || s.sold || s.entryFinalized)
                return;
            ftChecksSinceStats++;
            const m = getTokenFlowMetrics(s, "follow_through");
            pushLog("info", `FOLLOW_THROUGH_CHECK token=${s.symbol} mint=${mint.slice(0, 8)} age=${ms}ms buy_count=${m.buyCount} unique=${m.uniqueBuyers} gross=${(m.grossMove * 100).toFixed(2)}%`, getSessionLogMeta());
            void trySnapBuy(mint, "follow_through");
        }, ms);
        handles.push(handle);
    }
    ftTimers.set(mint, handles);
    const finalHandle = setTimeout(() => {
        const s = tokenStates.get(mint);
        if (s && !s.entered && !s.sold && !s.entryFinalized) {
            logNoLanePassDetails(s, "follow_through");
        }
        ftFinalTimers.delete(mint);
    }, cfg.FT_MAX_ENTRY_AGE_MS + 50);
    ftFinalTimers.set(mint, finalHandle);
}
function logLaunchBatch() {
    const now = Date.now();
    if (launchesSinceLog === 0)
        return;
    if (launchesSinceLog < 3 && now - lastLaunchLogAt < 20_000)
        return;
    pushLog("info", `+${launchesSinceLog} launches (${launchesSeen} total) — snap@${getConfig().MAX_DECISION_TIME_MS}ms`);
    launchesSinceLog = 0;
    lastLaunchLogAt = now;
}
async function getCachedBalance() {
    if (cachedBalanceSol != null && Date.now() - balanceFetchedAt < 30_000) {
        return cachedBalanceSol;
    }
    cachedBalanceSol = await getWalletBalanceSol();
    balanceFetchedAt = Date.now();
    return cachedBalanceSol;
}
function scheduleMigrationQuoteTest(mint, symbol, pool) {
    const cfg = getConfig();
    if (migrationQuoteTimers.has(mint))
        return;
    const delay = cfg.MIGRATION_INDEX_DELAY_MS ?? 60_000;
    const handle = setTimeout(() => {
        migrationQuoteTimers.delete(mint);
        if (isQuoteDiagnosticStrategy(cfg)) {
            void diagnoseMigrationCandidate(mint, symbol, pool);
        }
        else if (isQuoteConfirmedStrategy(cfg)) {
            void processQuoteConfirmedMigration(mint, symbol, pool);
        }
        else {
            void tryMigrationBuy(mint, undefined, 1);
        }
    }, delay);
    migrationQuoteTimers.set(mint, handle);
    pushLog("info", `MIGRATION_INDEX_WAIT ${symbol} mint=${mint} delay_ms=${delay}`);
}
function handleWsMessage(event) {
    const txType = String(event.txType || "").toLowerCase();
    const mint = String(event.mint || "");
    if ((isMigrationWalletStrategy(getConfig()) ||
        isQuoteDiagnosticStrategy(getConfig()) ||
        isQuoteConfirmedStrategy(getConfig())) &&
        mint &&
        mint.length >= 32 &&
        (txType === "migrate" || txType === "complete" || event.pool || event.raydiumPool)) {
        const symbol = String(event.symbol || event.name || mint.slice(0, 6));
        const pool = String(event.pool || event.raydiumPool || "");
        const isNew = registerMigration({ mint, symbol, migratedAt: Date.now(), pool }, migrationEvents);
        if (isNew)
            scheduleMigrationQuoteTest(mint, symbol, pool);
        return;
    }
    if (txType === "create" || (mint && !tokenStates.has(mint) && event.name)) {
        const cfg = getConfig();
        if (isMatureStrategy(cfg) && !cfg.SUBSCRIBE_NEW_TOKEN_FEED)
            return;
        onNewLaunch(event);
        return;
    }
    if ((txType === "buy" || txType === "sell") && mint) {
        if (txType === "buy") {
            const wallet = String(event.traderPublicKey || event.user || "");
            if (wallet)
                recordWalletBuy(mint, wallet);
        }
        const state = tokenStates.get(mint) ?? getShadowState(mint);
        if (!state)
            return;
        updateTokenState(state, event);
        if (!state.entered && !state.sold && !state.entryFinalized && tokenStates.has(mint) && shouldScanForEntries()) {
            const cfg = getConfig();
            if (isMatureStrategy(cfg)) {
                if (isMigrationWalletStrategy(cfg)) {
                    void tryMigrationBuy(mint);
                }
                else if (isLiquidMomentumStrategy(cfg)) {
                    void tryLiquidBuy(mint);
                }
                else {
                    void tryMatureBuy(mint);
                }
            }
            else if (isParticipationStrategy(cfg)) {
                if (isFollowThroughOnly(cfg)) {
                    const age = Date.now() - state.createdAt;
                    if (state.followThroughQueued && age >= (cfg.FT_CHECK_MIN_MS ?? 500)) {
                        void trySnapBuy(mint, "follow_through");
                    }
                }
                else {
                    void trySnapBuy(mint, "fast_flow");
                    const age = Date.now() - state.createdAt;
                    if (state.followThroughQueued || age >= (cfg.FT_CHECK_MIN_MS ?? cfg.FT_OBSERVE_MS)) {
                        void trySnapBuy(mint, "follow_through");
                    }
                }
            }
            else {
                void trySnapBuy(mint);
            }
        }
        if (state.entered && !state.sold) {
            void checkExit(state);
        }
    }
}
function onNewLaunch(event) {
    const mint = String(event.mint || "");
    if (!mint || tokenStates.has(mint))
        return;
    reloadConfig();
    const cfg = getConfig();
    if (!cfg.TRADE_FRESH_LAUNCHES || isMatureStrategy(cfg)) {
        if (!freshLaunchRejectLogged.has(mint)) {
            freshLaunchRejectLogged.add(mint);
            pushLog("info", `REJECT fresh_launch_disabled mint=${mint.slice(0, 8)} strategy=${cfg.STRATEGY_TYPE}`);
        }
        return;
    }
    const state = createTokenState(event);
    tokenStates.set(mint, state);
    if (!uniqueLaunches.has(mint)) {
        uniqueLaunches.add(mint);
        launchesSeen++;
        launchesSinceLog++;
        intervalLaunches++;
    }
    recordCreatorLaunch(state.creator);
    logLaunchBatch();
    startCurvePoller(state);
    if (isParticipationStrategy(cfg)) {
        if ((cfg.SUBSCRIBE_TRADES_ONLY_IF_SCORE ?? 0) <= 0) {
            pumpWs?.subscribeTokenTrade(mint);
            state.subscribed = true;
        }
        if (isFollowThroughOnly(cfg)) {
            if (cfg.CREATE_SNAP_OBSERVE_ONLY) {
                void trySnapBuy(mint, "create_snap");
            }
            scheduleFollowThroughChecks(mint, "on_launch");
        }
        else {
            void trySnapBuy(mint, "create_snap");
            setTimeout(() => void trySnapBuy(mint, "fast_flow"), cfg.FAST_FLOW_OBSERVE_MS ?? cfg.FAST_OBSERVE_MS);
            scheduleFollowThroughChecks(mint, "on_launch");
        }
    }
    else {
        pumpWs?.subscribeTokenTrade(mint);
        state.subscribed = true;
    }
    if (!isParticipationStrategy(cfg) && shouldScanForEntries() && isPumpSnapStrategy(cfg)) {
        setTimeout(() => void trySnapBuy(mint), cfg.OBSERVE_MS);
        setTimeout(() => {
            const s = tokenStates.get(mint);
            if (s && !s.entered && !s.entryFinalized && shouldScanForEntries()) {
                s.entryFinalized = true;
                insertSkipped(mint, "no_early_pump", 0);
                logSkip(s.symbol, "no_early_pump");
            }
        }, cfg.EARLY_WINDOW_MS + 15);
    }
    else if (shouldScanForEntries()) {
        void trySnapBuy(mint);
    }
    if (tokenStates.size > MAX_TRACKED) {
        const candidates = [...tokenStates.entries()]
            .filter(([mint]) => !isShadowPinned(mint))
            .sort((a, b) => a[1].createdAt - b[1].createdAt);
        const oldest = candidates[0];
        if (oldest)
            tokenStates.delete(oldest[0]);
    }
}
function resolveTradeSize(decision, balance) {
    const cfg = getConfig();
    let cap = cfg.TRADE_SIZE_SOL;
    if (decision.entryPath === "create_snap") {
        cap = cfg.CREATE_SNAP_TRADE_SIZE_SOL || cfg.TRADE_SIZE_SOL;
    }
    else if (decision.entryPath === "candidate" || decision.reason === "candidate_creator") {
        cap = cfg.CANDIDATE_TRADE_SIZE_SOL;
    }
    else if (decision.entryPath === "unknown_micro" ||
        decision.reason === "unknown_creator_micro") {
        cap = cfg.UNKNOWN_TRADE_SIZE_SOL;
    }
    return Math.min(getMaxTradeSize(balance || cfg.INITIAL_FUND_SOL), cap);
}
function applyEntry(state, size) {
    state.entered = true;
    state.buyAt = Date.now();
    state.buyAmountSol = size;
    state.entryVSol = state.initialVSol;
}
function scheduleMatureReeval(mint, coin, delayMs) {
    if (delayMs <= 0)
        return;
    const existing = matureEvalTimers.get(mint);
    if (existing)
        return;
    const handle = setTimeout(() => {
        matureEvalTimers.delete(mint);
        void tryMatureBuy(mint, coin);
    }, delayMs);
    matureEvalTimers.set(mint, handle);
}
function scheduleLiquidReeval(mint, pair, delayMs) {
    if (delayMs <= 0)
        return;
    const existing = matureEvalTimers.get(mint);
    if (existing)
        return;
    const handle = setTimeout(() => {
        matureEvalTimers.delete(mint);
        void tryLiquidBuy(mint, pair);
    }, delayMs);
    matureEvalTimers.set(mint, handle);
}
async function tryLiquidBuy(mint, pairHint) {
    const state = tokenStates.get(mint);
    if (!state || state.entered || state.sold || state.entryFinalized || botStatus !== "running")
        return;
    if (!shouldScanForEntries())
        return;
    reloadConfig();
    const cfg = getConfig();
    if (!isLiquidMomentumStrategy(cfg))
        return;
    if (!shouldAnalyzeMint(mint, cfg.STRATEGY_TYPE, 60_000))
        return;
    const ext = state;
    const pair = pairHint || ext.dexPair || (await fetchDexPairForMint(mint));
    if (!pair) {
        pushLog("info", `REJECT no_dex_data ${state.symbol} mint=${mint.slice(0, 8)}`);
        return;
    }
    ext.dexPair = pair;
    const now = Date.now();
    const buyQuote = await fetchJupiterQuote(mint, cfg.TRADE_SIZE_SOL, Math.round((cfg.BUY_SLIPPAGE ?? 10) * 100));
    if (!buyQuote.ok) {
        logQuoteTest(pair.symbol, mint, cfg.TRADE_SIZE_SOL, buyQuote);
        const key = `quote_${mint}`;
        const last = matureRejectThrottle.get(key) || 0;
        if (now - last > 60_000) {
            matureRejectThrottle.set(key, now);
            pushLog("info", `REJECT quote_failed ${pair.symbol} mint=${mint} code=${buyQuote.errorCode} msg=${buyQuote.errorMessage}`);
            matureRejects++;
        }
        scheduleLiquidReeval(mint, pair, 45_000);
        return;
    }
    const costs = estimateRoundTripCost(cfg, buyQuote);
    logJupiterQuote(mint, pair.symbol, buyQuote, costs);
    const analysis = analyzeLiquidCandidate(pair, buyQuote, false, false);
    if (!ext.lastAnalysisAt || now - ext.lastAnalysisAt > 25_000) {
        logLiquidAnalysis(analysis);
        ext.lastAnalysisAt = now;
        matureAnalyses++;
    }
    const evalResult = evaluateLiquidEntry(analysis, buyQuote);
    if (!evalResult.shouldEnter) {
        const key = `liq_${mint}_${evalResult.rejectReason || evalResult.reason}`;
        const last = matureRejectThrottle.get(key) || 0;
        if (now - last > 30_000) {
            matureRejectThrottle.set(key, now);
            pushLog("info", `REJECT ${evalResult.rejectReason || evalResult.reason} ${pair.symbol} mint=${mint.slice(0, 8)}`);
            matureRejects++;
        }
        scheduleLiquidReeval(mint, pair, 30_000);
        return;
    }
    matureEdgePasses++;
    if (botMode === "live") {
        if (!isLiveTradingAllowed(cfg)) {
            const ps = getPaperStats(cfg);
            pushLog("info", `REJECT paper_gate_not_met paper=${ps.total}/${cfg.PAPER_TRADES_REQUIRED} win=${(ps.winRate * 100).toFixed(0)}% net=${ps.netPnlSol.toFixed(4)}`);
            return;
        }
        if (cfg.LIVE_TRADING_ENABLED === false) {
            pushLog("info", `REJECT live_trading_disabled ${pair.symbol}`);
            return;
        }
    }
    if (uniquePasses.has(mint))
        return;
    const riskReason = getRiskBlockReason();
    if (riskReason) {
        pushLog("info", `PASS_BLOCKED_BY_RISK token=${state.symbol} reason=${riskReason}`, getSessionLogMeta());
        return;
    }
    if (isBusy())
        return;
    uniquePasses.add(mint);
    lifetimePassed++;
    passesSinceStats++;
    state.passAt = Date.now();
    state.entryFinalized = true;
    state.entryReason = evalResult.reason;
    state.entryScore = evalResult.score;
    state.strategyPath = "liquid_momentum";
    pushLog("info", `PASS ${state.symbol} ${evalResult.reason} score=${evalResult.score} edge=${((analysis.edgeAfterFees ?? 0) * 100).toFixed(2)}%`, getSessionLogMeta());
    if (isCycleMode(cfg)) {
        sessionState = "PASS_FOUND";
        pauseScanning("pass_found");
    }
    buyInProgress = true;
    entriesAttempted++;
    const balance = botMode === "live" ? await getCachedBalance() : cfg.INITIAL_FUND_SOL;
    const size = Math.min(getMaxTradeSize(balance || cfg.INITIAL_FUND_SOL), cfg.TRADE_SIZE_SOL);
    ext.entryPriceUsd = pair.priceUsd;
    if (botMode === "observe" || botMode === "paper") {
        buyInProgress = false;
        if (isCycleMode(cfg)) {
            buyAttempted = true;
            sessionState = "BUY_SENT";
        }
        applyEntry(state, size);
        const edgePct = ((analysis.edgeAfterFees ?? 0) * 100).toFixed(2);
        pushLog("info", `PAPER_ENTRY ${state.symbol} price=$${pair.priceUsd.toFixed(6)} edge=${edgePct}% round_trip=${(analysis.roundTripCostPct * 100).toFixed(2)}%`, getSessionLogMeta());
        pushLog("info", `BUY_SENT ${state.symbol} pumpswap_liquidity_momentum paper`, getSessionLogMeta());
        startExitWatcher(state);
        return;
    }
    try {
        state.buySentAt = Date.now();
        if (isCycleMode(cfg)) {
            if (!uniqueBuySents.has(mint)) {
                uniqueBuySents.add(mint);
                buyAttempted = true;
                sessionState = "BUY_SENT";
                pauseScanning("buy_sent");
                pushLog("info", `BUY_SENT ${state.symbol} pumpswap_liquidity_momentum mint=${mint.slice(0, 8)}`, getSessionLogMeta());
            }
        }
        sessionState = "VERIFYING_BUY";
        const buyResult = await sendBuyOnce(state, size, cfg.MAX_PASS_TO_SEND_MS);
        if (!buyResult) {
            buyInProgress = false;
            return;
        }
        applyEntry(state, size);
        buyInProgress = false;
        startExitWatcher(state);
    }
    catch (err) {
        buyInProgress = false;
        pushLog("error", `BUY_FAIL ${state.symbol} ${String(err)}`, getSessionLogMeta());
    }
}
function scheduleMigrationReeval(mint, pair, ageMin, delayMs) {
    if (delayMs <= 0)
        return;
    const existing = matureEvalTimers.get(mint);
    if (existing)
        return;
    const handle = setTimeout(() => {
        matureEvalTimers.delete(mint);
        void tryMigrationBuy(mint, pair, ageMin);
    }, delayMs);
    matureEvalTimers.set(mint, handle);
}
async function tryMigrationBuy(mint, pairHint, ageHint) {
    const state = tokenStates.get(mint);
    if (!state || state.entered || state.sold || state.entryFinalized || botStatus !== "running")
        return;
    if (!shouldScanForEntries())
        return;
    reloadConfig();
    const cfg = getConfig();
    if (!isMigrationWalletStrategy(cfg))
        return;
    if (!shouldAnalyzeMint(mint, cfg.STRATEGY_TYPE, 60_000))
        return;
    const ext = state;
    const pair = pairHint || ext.dexPair || (await fetchDexPairForMint(mint));
    if (!pair)
        return;
    ext.dexPair = pair;
    const mig = migrationEvents.get(mint);
    const migrationAgeMin = ageHint ??
        ext.migrationAgeMin ??
        (mig ? (Date.now() - mig.migratedAt) / 60_000 : pair.ageMinutes);
    const buyQuote = await fetchJupiterQuote(mint, cfg.TRADE_SIZE_SOL, Math.round((cfg.BUY_SLIPPAGE ?? 10) * 100));
    const costs = estimateRoundTripCost(cfg, buyQuote.ok ? buyQuote : null);
    if (buyQuote.ok)
        logJupiterQuote(mint, pair.symbol, buyQuote, costs);
    const analysis = analyzeMigrationCandidate(pair, migrationAgeMin, buyQuote);
    const now = Date.now();
    if (!ext.lastAnalysisAt || now - ext.lastAnalysisAt > 60_000) {
        logMigrationAnalysis(analysis);
        ext.lastAnalysisAt = now;
        matureAnalyses++;
    }
    const evalResult = evaluateMigrationEntry(analysis, buyQuote);
    if (!evalResult.shouldEnter) {
        const key = `mig_${mint}_${evalResult.rejectReason || evalResult.reason}`;
        const last = matureRejectThrottle.get(key) || 0;
        if (now - last > 60_000) {
            matureRejectThrottle.set(key, now);
            pushLog("info", `REJECT ${evalResult.rejectReason || evalResult.reason} ${pair.symbol} mint=${mint.slice(0, 8)}`);
            matureRejects++;
        }
        scheduleMigrationReeval(mint, pair, migrationAgeMin, 45_000);
        return;
    }
    matureEdgePasses++;
    if (botMode === "live") {
        if (!isLiveTradingAllowed(cfg) || cfg.LIVE_TRADING_ENABLED === false) {
            pushLog("info", `REJECT live_blocked ${pair.symbol} paper_gate_or_disabled`);
            return;
        }
    }
    if (uniquePasses.has(mint))
        return;
    const riskReason = getRiskBlockReason();
    if (riskReason)
        return;
    if (isBusy())
        return;
    uniquePasses.add(mint);
    lifetimePassed++;
    passesSinceStats++;
    state.passAt = Date.now();
    state.entryFinalized = true;
    state.entryReason = evalResult.reason;
    state.entryScore = evalResult.score;
    state.strategyPath = "migration_momentum";
    pushLog("info", `PASS ${state.symbol} ${evalResult.reason} score=${evalResult.score}`, getSessionLogMeta());
    if (isCycleMode(cfg)) {
        sessionState = "PASS_FOUND";
        pauseScanning("pass_found");
    }
    buyInProgress = true;
    entriesAttempted++;
    const balance = botMode === "live" ? await getCachedBalance() : cfg.INITIAL_FUND_SOL;
    const size = Math.min(getMaxTradeSize(balance || cfg.INITIAL_FUND_SOL), cfg.TRADE_SIZE_SOL);
    ext.entryPriceUsd = pair.priceUsd;
    if (botMode === "observe" || botMode === "paper") {
        buyInProgress = false;
        if (isCycleMode(cfg)) {
            buyAttempted = true;
            sessionState = "BUY_SENT";
        }
        applyEntry(state, size);
        const edgePct = ((analysis.edgeAfterFees ?? 0) * 100).toFixed(2);
        pushLog("info", `PAPER_BUY ${state.symbol} price=$${pair.priceUsd.toFixed(6)} edge=${edgePct}%`, getSessionLogMeta());
        startExitWatcher(state);
        return;
    }
    try {
        state.buySentAt = Date.now();
        sessionState = "VERIFYING_BUY";
        const buyResult = await sendBuyOnce(state, size, cfg.MAX_PASS_TO_SEND_MS);
        if (!buyResult) {
            buyInProgress = false;
            return;
        }
        applyEntry(state, size);
        buyInProgress = false;
        pushLog("info", `BUY_SENT ${state.symbol} migration_wallet_momentum`, getSessionLogMeta());
        startExitWatcher(state);
    }
    catch (err) {
        buyInProgress = false;
        pushLog("error", `BUY_FAIL ${state.symbol} ${String(err)}`);
    }
}
async function tryMatureBuy(mint, coinHint) {
    const state = tokenStates.get(mint);
    if (!state || state.entered || state.sold || state.entryFinalized || botStatus !== "running")
        return;
    if (!shouldScanForEntries())
        return;
    reloadConfig();
    const cfg = getConfig();
    if (!isMatureStrategy(cfg) || isLiquidMomentumStrategy(cfg) || isMigrationWalletStrategy(cfg))
        return;
    const ext = state;
    const coin = coinHint ||
        ext.pumpCoin ||
        (await fetchPumpCoin(mint)) ||
        {
            mint,
            name: state.name,
            symbol: state.symbol,
            creator: state.creator,
            created_timestamp: state.createdAt,
            market_cap: ext.marketCap,
            is_cashback_enabled: false,
        };
    ext.pumpCoin = coin;
    const analysis = analyzeMatureCandidate(state, coin, ext.prevMarketCap);
    const now = Date.now();
    if (!ext.lastAnalysisAt || now - ext.lastAnalysisAt > 20_000) {
        logCandidateAnalysis(analysis);
        ext.lastAnalysisAt = now;
        matureAnalyses++;
    }
    const obsMs = cfg.MATURE_OBSERVE_MS ?? 30_000;
    const minTrades = cfg.RM_MIN_TRADES_FOR_ENTRY ?? 3;
    const sinceDiscover = now - (ext.discoveredAt || state.createdAt);
    const tradeCount = state.buys.length + state.sells.length;
    if (sinceDiscover < obsMs && tradeCount < minTrades) {
        const key = `await_${mint}`;
        const last = matureRejectThrottle.get(key) || 0;
        if (now - last > 25_000) {
            matureRejectThrottle.set(key, now);
            pushLog("info", `REJECT awaiting_flow ${state.symbol} trades=${tradeCount}/${minTrades} observe=${Math.round((obsMs - sinceDiscover) / 1000)}s_left`);
            matureRejects++;
        }
        scheduleMatureReeval(mint, coin, Math.min(15_000, obsMs - sinceDiscover + 500));
        return;
    }
    let decision;
    if (cfg.STRATEGY_TYPE === "mature_momentum_cashback_v1") {
        const evalResult = evaluateMatureMomentumEntry(state, coin, analysis);
        if (!evalResult.shouldEnter) {
            const key = `rej_${mint}_${evalResult.rejectReason || evalResult.reason}`;
            const last = matureRejectThrottle.get(key) || 0;
            if (now - last > 30_000) {
                matureRejectThrottle.set(key, now);
                pushLog("info", `REJECT ${evalResult.rejectReason || evalResult.reason} ${state.symbol} mint=${mint.slice(0, 8)}`);
                matureRejects++;
            }
            scheduleMatureReeval(mint, coin, 20_000);
            return;
        }
        matureEdgePasses++;
        decision = {
            shouldEnter: true,
            reason: evalResult.reason,
            score: evalResult.score,
            entryPath: "mature_momentum",
        };
    }
    else if (cfg.STRATEGY_TYPE === "cashback_reward_scalp_v1") {
        decision = evaluateCashbackEntry(state);
    }
    else if (cfg.STRATEGY_TYPE === "pumpswap_momentum_v1") {
        decision = evaluatePumpswapEntry(state, ext.prevMarketCap);
    }
    else {
        decision = evaluateTopMoverEntry(state);
    }
    if (!decision.shouldEnter) {
        const key = `rej_${mint}_${decision.reason}`;
        const last = matureRejectThrottle.get(key) || 0;
        if (now - last > 30_000) {
            matureRejectThrottle.set(key, now);
            pushLog("info", `REJECT ${decision.reason} ${state.symbol} mint=${mint.slice(0, 8)}`);
            matureRejects++;
        }
        return;
    }
    if (uniquePasses.has(mint))
        return;
    const riskReason = getRiskBlockReason();
    if (riskReason) {
        pushLog("info", `PASS_BLOCKED_BY_RISK token=${state.symbol} reason=${riskReason}`, getSessionLogMeta());
        return;
    }
    if (isBusy())
        return;
    uniquePasses.add(mint);
    lifetimePassed++;
    passesSinceStats++;
    state.passAt = Date.now();
    state.entryFinalized = true;
    state.entryReason = decision.reason;
    state.entryScore = decision.score;
    state.strategyPath = decision.entryPath || "candidate";
    pushLog("info", `PASS ${state.symbol} ${decision.reason} lane=${decision.entryPath} score=${decision.score}`, getSessionLogMeta());
    if (isCycleMode(cfg)) {
        sessionState = "PASS_FOUND";
        pauseScanning("pass_found");
    }
    buyInProgress = true;
    entriesAttempted++;
    const balance = botMode === "live" ? await getCachedBalance() : cfg.INITIAL_FUND_SOL;
    const size = Math.min(getMaxTradeSize(balance || cfg.INITIAL_FUND_SOL), cfg.TRADE_SIZE_SOL);
    if (botMode === "observe" || botMode === "paper") {
        buyInProgress = false;
        if (isCycleMode(cfg)) {
            buyAttempted = true;
            sessionState = "BUY_SENT";
        }
        applyEntry(state, size);
        pushLog("info", `BUY_SENT ${state.symbol} ${decision.reason || "mature_momentum_cashback"} observe`, getSessionLogMeta());
        startExitWatcher(state);
        return;
    }
    try {
        state.buySentAt = Date.now();
        if (isCycleMode(cfg)) {
            if (!uniqueBuySents.has(mint)) {
                uniqueBuySents.add(mint);
                buyAttempted = true;
                sessionState = "BUY_SENT";
                pauseScanning("buy_sent");
                pushLog("info", `BUY_SENT ${state.symbol} ${decision.reason || "mature_momentum_cashback"} mint=${mint.slice(0, 8)}`, getSessionLogMeta());
            }
        }
        sessionState = "VERIFYING_BUY";
        const buyResult = await sendBuyOnce(state, size, cfg.MAX_PASS_TO_SEND_MS);
        if (!buyResult) {
            pushLog("info", "BUY_FAILED_NO_POSITION", getSessionLogMeta());
            await completeTradeCycle({ kind: "buy_failed" });
            return;
        }
        applyEntry(state, size);
        state.buySig = buyResult.sig;
        state.priorityFeeBuy = buyResult.priorityFee;
        recordTradeEntry();
        markSymbolTraded(state.symbol);
        markCreatorTraded(state.creator);
        state.tradeId = insertTrade({
            mint: state.mint,
            creator_wallet: state.creator,
            token_name: state.name,
            symbol: state.symbol,
            created_time: state.createdAt,
            entry_time_ms_after_launch: Date.now() - state.createdAt,
            buy_signature: buyResult.sig,
            sell_signature: null,
            buy_amount_sol: size,
            sell_amount_sol: null,
            priority_fee_buy: buyResult.priorityFee,
            priority_fee_sell: null,
            slippage_buy: buyResult.slippage,
            slippage_sell: null,
            first_second_buy_count: state.buys.length,
            first_second_sell_count: state.sells.length,
            unique_buyers: 0,
            largest_buyer_share: 0,
            score: decision.score,
            pnl_sol: null,
            pnl_percent: null,
            reason_for_entry: decision.reason,
            reason_for_exit: null,
            tx_failed: 0,
            mode: `live:${decision.entryPath}`,
        });
        sessionState = "POSITION_OPEN";
        pushLog("info", `BUY_CONFIRMED ${state.symbol} reward_momentum`, {
            sig: buyResult.sig,
            size,
            ...getSessionLogMeta(),
        });
        startExitWatcher(state);
    }
    catch (err) {
        pushLog("error", `Buy failed ${state.symbol}`, { error: String(err), ...getSessionLogMeta() });
        await completeTradeCycle({ kind: "buy_failed" });
    }
    finally {
        buyInProgress = false;
    }
}
async function trySnapBuy(mint, lane) {
    const state = tokenStates.get(mint);
    if (!state || state.entered || state.sold || state.entryFinalized || botStatus !== "running")
        return;
    if (!shouldScanForEntries())
        return;
    reloadConfig();
    const cfg = getConfig();
    const symCooldown = isSymbolOnCooldown(state.symbol);
    const crCooldown = isCreatorOnCooldown(state.creator);
    const activeLane = normalizeLane(lane || "fast_flow");
    const participationDecision = isParticipationStrategy(cfg)
        ? evaluateParticipationEntry(state, activeLane, {
            wsStable: isWsTradingStable(),
            symbolOnCooldown: symCooldown,
            creatorOnCooldown: crCooldown,
            walletUnknown: walletReconcilePaused,
        })
        : null;
    const decision = participationDecision
        ?? evaluateEntry(state, { wsStable: isWsTradingStable(), symbolOnCooldown: symCooldown, creatorOnCooldown: crCooldown });
    if (!decision.shouldEnter) {
        if (participationDecision) {
            maybeSubscribeTrades(state, participationDecision.score);
            if (participationDecision.pending && !participationDecision.queueFollowThrough)
                return;
            if (participationDecision.queueFollowThrough) {
                scheduleFollowThroughChecks(mint, participationDecision.reason);
                return;
            }
            if (participationDecision.hardSkip || !participationDecision.observeOnly) {
                state.entryFinalized = true;
                if (!uniqueFinalSkips.has(mint)) {
                    uniqueFinalSkips.add(mint);
                    insertSkipped(mint, participationDecision.reason, participationDecision.score);
                    logSkip(state.symbol, participationDecision.reason, undefined, true);
                }
            }
            if (participationDecision.observeOnly && !participationDecision.hardSkip) {
                scheduleShadowPass(state, participationDecision.reason, participationDecision.score);
            }
            return;
        }
        if ("pending" in decision && decision.pending)
            return;
        state.entryFinalized = true;
        if (!uniqueFinalSkips.has(mint)) {
            uniqueFinalSkips.add(mint);
            insertSkipped(mint, decision.reason, decision.score);
            logSkip(state.symbol, decision.reason, undefined, true);
        }
        if ("observeOnly" in decision && decision.observeOnly) {
            scheduleShadowPass(state, decision.reason, decision.score);
        }
        return;
    }
    if (state.passAt || uniquePasses.has(mint))
        return;
    if (isBusy()) {
        logSkip(state.symbol, "busy");
        return;
    }
    const riskReason = getRiskBlockReason();
    if (riskReason) {
        pushLog("info", `PASS_BLOCKED_BY_RISK token=${state.symbol} mint=${mint.slice(0, 8)} reason=${riskReason}`, {
            score: decision.score,
            lane: activeLane,
            ...getSessionLogMeta(),
        });
        return;
    }
    if (decision.entryPath === "unknown_micro" && unknownEntryBlocked()) {
        insertSkipped(mint, "unknown_mode_halted", decision.score);
        logSkip(state.symbol, "unknown_mode_halted");
        scheduleShadowPass(state, decision.reason);
        return;
    }
    if (uniquePasses.has(mint))
        return;
    const passAge = Date.now() - state.createdAt;
    if (participationDecision &&
        participationDecision.lane === "fast_flow" &&
        passAge > (cfg.FAST_FLOW_MAX_AGE_MS ?? cfg.FAST_MAX_PASS_AGE_MS)) {
        insertSkipped(mint, "pass_too_slow", decision.score);
        logSkip(state.symbol, "pass_too_slow");
        return;
    }
    if (isPumpSnapStrategy(cfg) && passAge > cfg.MAX_PASS_AGE_MS) {
        insertSkipped(mint, "pass_too_slow", decision.score);
        logSkip(state.symbol, "pass_too_slow");
        return;
    }
    if ((isPumpSnapStrategy(cfg) || isParticipationStrategy(cfg)) &&
        (isOneShotSession(cfg) || isCycleOnePosition(cfg))) {
        sessionState = "PASS_FOUND";
        pauseScanning("pass_found");
    }
    const laneLabel = "lane" in decision && decision.lane ? decision.lane : decision.entryPath || decision.reason;
    const laneForFee = String(participationDecision?.lane || decision.entryPath || "fast_flow");
    const expectedGross = grossMoveSinceLaunch(state);
    if (isParticipationStrategy(cfg)) {
        const feeCheck = shouldSkipForFees(cfg, laneForFee, decision.score, expectedGross);
        if (feeCheck.skip) {
            insertSkipped(mint, "fee_too_high_skip", decision.score);
            pushLog("info", `SKIP fee_too_high ${state.symbol} fee_pct=${(feeCheck.feePct * 100).toFixed(2)}% lane=${laneForFee} score=${decision.score} reason=${feeCheck.reason || "fee_gate"}`, getSessionLogMeta());
            logSkip(state.symbol, "fee_too_high_skip", `fee_pct=${(feeCheck.feePct * 100).toFixed(2)}%`);
            return;
        }
        maybeSubscribeTrades(state, decision.score);
    }
    else {
        const maxFee = cfg.TRADE_SIZE_SOL * cfg.MAX_PRIORITY_FEE_PCT_OF_TRADE;
        if (cfg.BASE_PRIORITY_FEE_SOL > maxFee) {
            insertSkipped(mint, "fee_too_high_skip", decision.score);
            logSkip(state.symbol, "fee_too_high_skip");
            return;
        }
    }
    uniquePasses.add(mint);
    lifetimePassed++;
    passesSinceStats++;
    state.passAt = Date.now();
    state.entryFinalized = true;
    cancelFollowThroughChecks(mint);
    pushLog("info", `PASS ${state.symbol} ${decision.reason} lane=${laneLabel} score=${decision.score} pass_age=${passAge}ms`, getSessionLogMeta());
    buyInProgress = true;
    entriesAttempted++;
    state.entryReason = decision.reason;
    state.entryScore = decision.score;
    state.strategyPath =
        decision.entryPath === "follow_through"
            ? "follow_through"
            : decision.entryPath === "fast_flow"
                ? "fast_flow"
                : decision.entryPath === "create_snap"
                    ? "create_snap"
                    : decision.entryPath === "event_pump"
                        ? "event_pump"
                        : decision.entryPath === "unknown_micro"
                            ? "unknown_micro"
                            : decision.entryPath === "candidate"
                                ? "candidate"
                                : "snap";
    const cfg2 = getConfig();
    const balance = botMode === "live" ? await getCachedBalance() : cfg2.INITIAL_FUND_SOL;
    const size = resolveTradeSize(decision, balance);
    if (botMode === "observe" || botMode === "paper") {
        buyInProgress = false;
        if ((isPumpSnapStrategy(cfg2) || isParticipationStrategy(cfg2)) && (isOneShotSession(cfg2) || isCycleOnePosition(cfg2))) {
            buyAttempted = true;
            sessionState = "BUY_SENT";
        }
        applyEntry(state, size);
        if (decision.entryPath === "unknown_micro")
            recordUnknownTradeEntry();
        const delayMs = Date.now() - state.createdAt;
        state.tradeId = insertTrade({
            mint: state.mint,
            creator_wallet: state.creator,
            token_name: state.name,
            symbol: state.symbol,
            created_time: state.createdAt,
            entry_time_ms_after_launch: delayMs,
            buy_signature: null,
            sell_signature: null,
            buy_amount_sol: size,
            sell_amount_sol: null,
            priority_fee_buy: 0,
            priority_fee_sell: null,
            slippage_buy: cfg2.BUY_SLIPPAGE,
            slippage_sell: null,
            first_second_buy_count: state.buys.length,
            first_second_sell_count: state.sells.length,
            unique_buyers: 0,
            largest_buyer_share: 0,
            score: decision.score,
            pnl_sol: null,
            pnl_percent: null,
            reason_for_entry: decision.reason,
            reason_for_exit: null,
            tx_failed: 0,
            mode: botMode,
        });
        markSymbolTraded(state.symbol);
        pushLog("info", `[${botMode}] BUY ${state.symbol}`, {
            score: decision.score,
            delayMs,
            ...getSessionLogMeta(),
        });
        startExitWatcher(state);
        return;
    }
    let liveSize = 0;
    let cycleBuyStarted = false;
    try {
        const cfg3 = getConfig();
        const maxPassToSend = isPumpSnapStrategy(cfg3) || isParticipationStrategy(cfg3)
            ? cfg3.MAX_PASS_TO_SEND_MS
            : decision.entryPath === "unknown_micro"
                ? cfg3.MAX_PASS_TO_SEND_MS_UNKNOWN
                : cfg3.MAX_PASS_TO_SEND_MS_KNOWN;
        const passToSend = Date.now() - (state.passAt || Date.now());
        if (passToSend > maxPassToSend) {
            throw new Error(`stale_pass ${passToSend}ms > ${maxPassToSend}ms`);
        }
        liveSize = resolveTradeSize(decision, await getCachedBalance());
        state.buySentAt = Date.now();
        if ((isPumpSnapStrategy(cfg3) || isParticipationStrategy(cfg3)) && (isOneShotSession(cfg3) || isCycleOnePosition(cfg3))) {
            if (!uniqueBuySents.has(mint)) {
                uniqueBuySents.add(mint);
                buyAttempted = true;
                if (isOneShotSession(cfg3))
                    liveBuyAttempts++;
                sessionState = "BUY_SENT";
                pauseScanning("buy_sent");
                pushLog("info", `BUY_SENT ${state.symbol} mint=${mint.slice(0, 8)}`, {
                    sent_after: state.buySentAt - state.passAt,
                    lane: decision.entryPath || decision.reason,
                    ...getSessionLogMeta(),
                });
            }
        }
        cycleBuyStarted = isOneShotSession(cfg3) || isCycleOnePosition(cfg3);
        sessionState = "VERIFYING_BUY";
        const buyResult = await sendBuyOnce(state, liveSize, maxPassToSend - passToSend);
        if (!buyResult) {
            const outcome = await reconcileFailedBuy(state, decision, liveSize);
            if (outcome === "recovered")
                return;
            if (outcome === "unknown") {
                walletState = "UNKNOWN";
                if (isCycleOnePosition(cfg3)) {
                    await startCooldown("wallet_unknown", cfg3.COOLDOWN_AFTER_ORPHAN_MS);
                }
                else if (isOneShotSession(cfg3)) {
                    await finishOneShotSession("wallet_verify_failed");
                }
                return;
            }
            pushLog("info", "BUY_FAILED_NO_POSITION", getSessionLogMeta());
            if (isCycleOnePosition(cfg3)) {
                await completeTradeCycle({ kind: "buy_failed" });
                return;
            }
            if (isOneShotSession(cfg3) && cfg3.STOP_AFTER_BUY_FAIL) {
                await finishOneShotSession("one_buy_attempt_failed");
                return;
            }
            throw new Error("Buy not confirmed");
        }
        const { sig, priorityFee, slippage } = buyResult;
        const delayMs = Date.now() - state.createdAt;
        applyEntry(state, liveSize);
        state.buySig = sig;
        state.priorityFeeBuy = priorityFee;
        if (decision.entryPath === "unknown_micro")
            recordUnknownTradeEntry();
        recordTradeEntry();
        markSymbolTraded(state.symbol);
        markCreatorTraded(state.creator);
        state.tradeId = insertTrade({
            mint: state.mint,
            creator_wallet: state.creator,
            token_name: state.name,
            symbol: state.symbol,
            created_time: state.createdAt,
            entry_time_ms_after_launch: delayMs,
            buy_signature: sig,
            sell_signature: null,
            buy_amount_sol: liveSize,
            sell_amount_sol: null,
            priority_fee_buy: priorityFee,
            priority_fee_sell: null,
            slippage_buy: slippage,
            slippage_sell: null,
            first_second_buy_count: state.buys.length,
            first_second_sell_count: state.sells.length,
            unique_buyers: 0,
            largest_buyer_share: 0,
            score: decision.score,
            pnl_sol: null,
            pnl_percent: null,
            reason_for_entry: decision.reason,
            reason_for_exit: null,
            tx_failed: 0,
            mode: isParticipationStrategy(cfg3)
                ? `live:${decision.entryPath || "participation"}`
                : isPumpSnapStrategy(cfg3)
                    ? "live:event_pump"
                    : "live:snap",
        });
        sessionState = "POSITION_OPEN";
        const confirmMs = Date.now() - (state.buySentAt || Date.now());
        const launchAge = Date.now() - state.createdAt;
        pushLog("info", `BUY_CONFIRMED ${state.symbol}`, {
            sig,
            score: decision.score,
            launch_age_ms: launchAge,
            pass_to_send_ms: state.buySentAt - state.passAt,
            confirm_ms: confirmMs,
            size: liveSize,
            ...getSessionLogMeta(),
        });
        startExitWatcher(state);
    }
    catch (err) {
        const msg = String(err);
        if (liveSize > 0) {
            const outcome = await reconcileFailedBuy(state, decision, liveSize);
            if (outcome === "recovered")
                return;
            if (outcome === "unknown") {
                walletState = "UNKNOWN";
                if (isCycleOnePosition(getConfig())) {
                    await startCooldown("wallet_unknown", getConfig().COOLDOWN_AFTER_ORPHAN_MS);
                }
                else if (isOneShotSession(getConfig())) {
                    await finishOneShotSession("wallet_verify_failed");
                }
                return;
            }
            if (isCycleOnePosition(getConfig())) {
                pushLog("info", "BUY_FAILED_NO_POSITION", getSessionLogMeta());
                await completeTradeCycle({ kind: "buy_failed" });
                return;
            }
        }
        insertSkipped(mint, msg.includes("stale") ? "stale_pass" : "buy_failed", decision.score);
        logSkip(state.symbol, msg.includes("stale") ? "stale_pass" : "buy_failed");
        pushLog("error", `Buy failed ${state.symbol || mint.slice(0, 8)}`, {
            error: msg,
            ...getSessionLogMeta(),
        });
        if (cycleBuyStarted && isOneShotSession(getConfig()) && getConfig().STOP_AFTER_BUY_FAIL) {
            await finishOneShotSession(msg.includes("stale") ? "stale_pass_abort" : "one_buy_attempt_failed");
        }
        else if (cycleBuyStarted && isCycleOnePosition(getConfig())) {
            await completeTradeCycle({ kind: "buy_failed" });
        }
    }
    finally {
        buyInProgress = false;
    }
}
async function reconcileFailedBuy(state, decision, size) {
    const cfg = getConfig();
    const confirmMs = isPumpSnapStrategy(cfg) ? cfg.MAX_BUY_CONFIRM_MS : 700;
    pushLog("warn", `BUY_UNCONFIRMED ${state.symbol} — checking token balance…`, getSessionLogMeta());
    state.buySig = state.buySig ?? undefined;
    let holds = false;
    let checkError = false;
    const pollMs = isPumpSnapStrategy(cfg) ? 100 : 200;
    const polls = Math.max(1, Math.ceil(confirmMs / pollMs));
    for (let i = 0; i < polls; i++) {
        await new Promise((r) => setTimeout(r, pollMs));
        try {
            holds = await walletHoldsMint(state.mint);
            if (holds)
                break;
        }
        catch {
            checkError = true;
        }
    }
    if (holds) {
        pushLog("warn", `ORPHAN_POSITION ${state.symbol} found`, getSessionLogMeta());
        sessionState = "ORPHAN_POSITION";
        const ok = await tryRecoverOrphanBuy(state, decision, size, true);
        if (ok) {
            pauseTradingForReconcile(`orphan position ${state.symbol}`);
            return "recovered";
        }
    }
    if (checkError) {
        pauseTradingForReconcile(`cannot verify wallet after ${state.symbol} buy`);
        void sweepStuckWalletTokens("failed_buy_reconcile");
        return "unknown";
    }
    return "cleared";
}
async function tryRecoverOrphanBuy(state, decision, size, emergency = false) {
    if (!(await walletHoldsMint(state.mint)))
        return false;
    pushLog("warn", emergency
        ? `EMERGENCY_SELL — orphan position ${state.symbol}`
        : `Recovering orphan position ${state.symbol} — buy landed but was not tracked`, getSessionLogMeta());
    applyEntry(state, size);
    state.entryReason = decision.reason;
    state.entryScore = decision.score;
    state.emergencyExit = emergency;
    state.strategyPath =
        decision.entryPath === "event_pump"
            ? "event_pump"
            : decision.entryPath === "unknown_micro"
                ? "unknown_micro"
                : decision.entryPath === "candidate"
                    ? "candidate"
                    : "snap";
    if (decision.entryPath === "unknown_micro")
        recordUnknownTradeEntry();
    recordTradeEntry();
    markSymbolTraded(state.symbol);
    markCreatorTraded(state.creator);
    state.tradeId = insertTrade({
        mint: state.mint,
        creator_wallet: state.creator,
        token_name: state.name,
        symbol: state.symbol,
        created_time: state.createdAt,
        entry_time_ms_after_launch: Date.now() - state.createdAt,
        buy_signature: state.buySig ?? null,
        sell_signature: null,
        buy_amount_sol: size,
        sell_amount_sol: null,
        priority_fee_buy: state.priorityFeeBuy ?? 0,
        priority_fee_sell: null,
        slippage_buy: getConfig().BUY_SLIPPAGE,
        slippage_sell: null,
        first_second_buy_count: state.buys.length,
        first_second_sell_count: state.sells.length,
        unique_buyers: 0,
        largest_buyer_share: 0,
        score: decision.score,
        pnl_sol: null,
        pnl_percent: null,
        reason_for_entry: `${decision.reason}_recovered`,
        reason_for_exit: null,
        tx_failed: 0,
        mode: "live:recovered",
    });
    startExitWatcher(state);
    return true;
}
async function sendBuyOnce(state, size, remainingMs) {
    const cfg = getConfig();
    const passBudget = isPumpSnapStrategy(cfg)
        ? cfg.MAX_PASS_TO_SEND_MS
        : cfg.MAX_PASS_TO_SEND_MS_KNOWN;
    const maxSendAge = cfg.MAX_DECISION_TIME_MS + (remainingMs ?? passBudget);
    const confirmCap = isPumpSnapStrategy(cfg) ? cfg.MAX_BUY_CONFIRM_MS : cfg.BUY_CONFIRM_TIMEOUT_MS;
    const attemptSend = async () => {
        if (Date.now() - state.createdAt > maxSendAge + 200) {
            throw new Error("Launch too old to send buy");
        }
        const built = await buildBuyTx(state.mint, size, true);
        const sig = await signAndSendTx(built.txBytes);
        state.buySig = sig;
        return { built, sig };
    };
    let result;
    try {
        result = await attemptSend();
    }
    catch (err) {
        if (Date.now() - state.createdAt > maxSendAge + 200)
            throw err;
        pushLog("warn", `Buy transport retry ${state.symbol}`, { error: String(err) });
        result = await attemptSend();
    }
    const verifyMs = Math.min(confirmCap, remainingMs ?? confirmCap);
    let ok = await verifyTransactionSuccess(result.sig, isPumpSnapStrategy(cfg) ? verifyMs : Math.max(verifyMs, 800));
    if (!ok && !isPumpSnapStrategy(cfg)) {
        ok = await verifyTransactionSuccess(result.sig, 3500);
    }
    if (!ok) {
        await new Promise((r) => setTimeout(r, isPumpSnapStrategy(cfg) ? 200 : 400));
        try {
            ok = await walletHoldsMint(state.mint);
            if (ok) {
                pushLog("warn", `Buy landed in wallet (RPC slow) ${state.symbol} sig=${result.sig.slice(0, 16)}…`);
            }
        }
        catch {
            pushLog("warn", `Buy verify inconclusive ${state.symbol}`);
            return null;
        }
    }
    if (!ok) {
        pushLog("warn", `Buy unconfirmed ${state.symbol} sig=${result.sig.slice(0, 16)}…`);
        return null;
    }
    return {
        sig: result.sig,
        priorityFee: result.built.priorityFee,
        slippage: result.built.slippage,
    };
}
function startExitWatcher(state) {
    if (state.exitInterval)
        clearInterval(state.exitInterval);
    if (state.maxHoldTimer)
        clearTimeout(state.maxHoldTimer);
    const cfg = getConfig();
    const maxHold = state.strategyPath === "follow_through"
        ? cfg.MAX_HOLD_MS
        : state.strategyPath === "create_snap"
            ? cfg.CREATE_SNAP_MAX_HOLD_MS
            : cfg.MAX_HOLD_MS;
    state.exitInterval = setInterval(() => void checkExit(state), 120);
    state.maxHoldTimer = setTimeout(() => {
        if (!state.sold && state.entered && state.buyAt) {
            const holdMs = Date.now() - state.buyAt;
            pushLog("warn", `HOLD_TIME_MS token=${state.symbol} hold=${holdMs} action=force_sell`, {
                max_hold_ms: maxHold,
                ...getSessionLogMeta(),
            });
            state.emergencyExit = true;
            state.selling = false;
            void checkExit(state, "max_hold_force");
        }
    }, maxHold);
}
function evaluateExit(state) {
    const cfg = getConfig();
    if (isMatureStrategy(cfg)) {
        return evaluateMatureExit(state);
    }
    if (isParticipationStrategy(cfg)) {
        return evaluateParticipationExit(state);
    }
    if (isPumpSnapStrategy(cfg)) {
        return evaluatePumpSnapExit(state);
    }
    return evaluateCreatorSnapExit(state);
}
async function checkExit(state, forceReason) {
    if (state.sold || !state.buyAt)
        return;
    if (state.selling && !forceReason)
        return;
    reloadConfig();
    const cfg = getConfig();
    const evaluated = evaluateExit(state);
    const exit = forceReason
        ? {
            shouldExit: true,
            reason: forceReason,
            grossPnl: "grossPnl" in evaluated ? evaluated.grossPnl : 0,
        }
        : evaluated;
    if (!exit.shouldExit || !exit.reason)
        return;
    state.selling = true;
    if (state.exitInterval)
        clearInterval(state.exitInterval);
    const holdMs = Date.now() - state.buyAt;
    const grossPnl = (isPumpSnapStrategy(cfg) || isParticipationStrategy(cfg)) && "grossPnl" in exit
        ? exit.grossPnl
        : null;
    const endSessionAfterSell = async (pnlSol) => {
        if (isCycleMode(cfg)) {
            const kind = state.emergencyExit ? "orphan" : pnlSol >= 0 ? "win" : "loss";
            await completeTradeCycle({ kind, pnlSol, exitReason: exit.reason ?? undefined });
            return;
        }
        if (!isOneShotSession(cfg)) {
            void tryResumeAfterReconcile();
            return;
        }
        const sellReason = state.emergencyExit ? "orphan_sold_session_done" : "one_trade_complete";
        await finishOneShotSession(sellReason, { sellOpen: false });
    };
    if (botMode === "observe" || botMode === "paper") {
        state.sold = true;
        sessionState = "SELLING";
        const ext = state;
        if ((state.strategyPath === "liquid_momentum" || state.strategyPath === "migration_momentum") &&
            (isLiquidMomentumStrategy(cfg) || isMigrationWalletStrategy(cfg))) {
            const pair = ext.dexPair || (await fetchDexPairForMint(state.mint));
            const exitPrice = pair?.priceUsd || ext.entryPriceUsd || 0;
            const entryPrice = ext.entryPriceUsd || exitPrice;
            const roundTrip = estimateRoundTripCost(cfg).totalPct;
            const paper = recordPaperTradeResult({
                mint: state.mint,
                symbol: state.symbol,
                entryAt: state.buyAt,
                entryPriceUsd: entryPrice,
                sizeSol: state.buyAmountSol || cfg.TRADE_SIZE_SOL,
                edgeAfterFees: (state.entryScore ?? 0) / 100,
                roundTripCost: roundTrip,
                reason: state.entryReason || state.strategyPath || "migration",
            }, exitPrice, exit.reason);
            pushLog("info", `PAPER_PNL ${state.symbol} ${exit.reason} pnl=${(paper.pnlPct * 100).toFixed(2)}% sol=${paper.pnlSol.toFixed(5)}`, getSessionLogMeta());
            pushLog("info", `PAPER_SELL ${state.symbol} ${exit.reason}`, getSessionLogMeta());
            if (isCycleOnePosition(cfg)) {
                await endSessionAfterSell(paper.pnlSol);
            }
            return;
        }
        const pnlPct = computeExitPnl(state, getConfig());
        const pnlSol = pnlSolFromPct(pnlPct, state.buyAmountSol || getConfig().TRADE_SIZE_SOL);
        updateTradeSell(state.tradeId, {
            reason_for_exit: exit.reason,
            pnl_percent: pnlPct,
            pnl_sol: pnlSol,
        });
        recordLiveTradeExit(state.creator, exit.reason, pnlSol);
        if (state.strategyPath === "unknown_micro") {
            recordUnknownTradeResult(pnlSol, state.creator);
            if (shouldBlacklistCreator(state.creator))
                addToBlacklist(state.creator);
        }
        pushLog("info", `[${botMode}] SELL OK ${exit.reason}`, {
            holdMs,
            netPnl: pnlPct,
            ...(grossPnl != null ? { grossPnl } : {}),
            ...getSessionLogMeta(),
        });
        if (isOneShotSession(cfg) && cfg.STOP_AFTER_NORMAL_SELL) {
            await endSessionAfterSell(pnlSol);
        }
        else if (isCycleOnePosition(cfg)) {
            await endSessionAfterSell(pnlSol);
        }
        return;
    }
    try {
        sessionState = "SELLING";
        const result = await executeSell(state.mint, state.symbol, exit.reason);
        state.sold = true;
        const pnlPct = computeExitPnl(state, getConfig());
        const pnlSol = pnlSolFromPct(pnlPct, state.buyAmountSol || getConfig().TRADE_SIZE_SOL);
        updateTradeSell(state.tradeId, {
            sell_signature: result.signature,
            priority_fee_sell: result.priorityFee,
            slippage_sell: result.slippage,
            reason_for_exit: exit.reason,
            pnl_percent: pnlPct,
            pnl_sol: pnlSol,
        });
        recordTradeResult(pnlSol);
        recordLiveTradeExit(state.creator, exit.reason, pnlSol);
        if (state.strategyPath === "unknown_micro") {
            recordUnknownTradeResult(pnlSol, state.creator);
            if (shouldBlacklistCreator(state.creator))
                addToBlacklist(state.creator);
        }
        else if (pnlSol < 0) {
            addCreatorOnLoss(state.creator, pnlSol);
        }
        pushLog("info", `SELL OK ${exit.reason} reward_momentum`, {
            sig: result.signature,
            holdMs,
            netPnl: pnlPct,
            pool: result.pool,
            ...(grossPnl != null ? { grossPnl } : {}),
            ...getSessionLogMeta(),
        });
        if (isOneShotSession(cfg) && (cfg.STOP_AFTER_NORMAL_SELL || state.emergencyExit)) {
            await endSessionAfterSell(pnlSol);
        }
        else if (isCycleOnePosition(cfg)) {
            await endSessionAfterSell(pnlSol);
        }
        else {
            void tryResumeAfterReconcile();
        }
    }
    catch (err) {
        state.selling = false;
        pushLog("error", `SELL FAILED ${state.symbol}`, { error: String(err), reason: exit.reason });
        updateTradeSell(state.tradeId, { reason_for_exit: `${exit.reason}_sell_failed`, tx_failed: 1 });
        startExitWatcher(state);
    }
}
async function emergencySellAll() {
    for (const state of tokenStates.values()) {
        if (state.entered && !state.sold) {
            state.selling = true;
            try {
                const result = await executeSell(state.mint, state.symbol);
                state.sold = true;
                if (state.tradeId) {
                    updateTradeSell(state.tradeId, {
                        sell_signature: result.signature,
                        reason_for_exit: "emergency_stop",
                    });
                }
            }
            catch (err) {
                pushLog("error", `Emergency sell failed`, { mint: state.mint, error: String(err) });
            }
        }
    }
}
export async function startBot(mode) {
    if (botStatus === "running")
        return;
    reloadConfig();
    const env = getEnvConfig();
    botMode = mode || env.botMode;
    if (botMode === "live") {
        initWallet();
        if (!env.pumpPortalApiKey)
            throw new Error("PUMPPORTAL_API_KEY required");
        if (!env.walletPrivateKey)
            throw new Error("WALLET_PRIVATE_KEY required");
        cachedBalanceSol = await getWalletBalanceSol();
        balanceFetchedAt = Date.now();
    }
    if (pumpWs) {
        pumpWs.stop();
        pumpWs = null;
    }
    pumpWs = new PumpPortalWs(handleWsMessage, () => {
        tokenStates.clear();
        pumpWs?.clearSubscriptions();
    });
    pumpWs.start();
    new HeliusWs().start();
    botStatus = "running";
    resetSessionState();
    skipsSinceStats = 0;
    passesSinceStats = 0;
    statsInterval = setInterval(() => {
        if (botStatus !== "running")
            return;
        const top = [...intervalSkipReasons.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([k, v]) => `${k}:${v}`)
            .join(" ");
        pushLog("info", `Stats lifetime ${uniqueLaunches.size}L/${uniquePasses.size}P/${uniqueFinalSkips.size}S/${uniqueBuySents.size}B ft_checks=${ftChecksSinceStats} | interval +${intervalLaunches}L +${passesSinceStats}P +${skipsSinceStats}S | skips[${top || "—"}]`);
        const cfgNow = getConfig();
        if (isQuoteConfirmedStrategy(cfgNow)) {
            const ps = getQuoteConfirmedRuntimeStats();
            pushLog("info", `Paper stats candidates=${ps.paperCandidates} quote_ok=${ps.quoteOkCount} pass=${ps.signalPassCount} reject=${ps.signalRejectCount} buys=${ps.paperBuys} sells=${ps.paperSells} wins=${ps.paperWins} losses=${ps.paperLosses} net=${ps.paperNetPnlSol.toFixed(5)}SOL`);
        }
        intervalLaunches = 0;
        skipsSinceStats = 0;
        passesSinceStats = 0;
        ftChecksSinceStats = 0;
        intervalSkipReasons.clear();
    }, 30_000);
    const cfg = getConfig();
    if (isOneShotSession(cfg)) {
        pushLog("info", `Bot started — ${botMode} / pump_snap_10ms_v5_one_shot (observe=${cfg.OBSERVE_MS}ms, score≥${cfg.MIN_EVENT_PUMP_SCORE}, max_attempts=${cfg.MAX_LIVE_BUY_ATTEMPTS_PER_SESSION})`, getSessionLogMeta());
    }
    else if (isQuoteConfirmedStrategy(cfg)) {
        resetSessionPaperStats();
        hydratePaperExecutorFromDb();
        setPaperBuyCallback((mint) => {
            if (!uniqueBuySents.has(mint))
                uniqueBuySents.add(mint);
        });
        pushLog("info", `Bot started — ${botMode} / quote_confirmed_momentum_v1 pid=${process.pid} paper_executor=ON ONLY_TEST_QUOTES=false`, getSessionLogMeta());
        const probe = await fetchJupiterQuote("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", 0.01, 100);
        pushLog("info", `JUPITER_QUOTE_HEALTH ${probe.ok ? "ok" : "fail"} endpoint=${probe.endpoint || cfg.JUPITER_API_BASE} error=${probe.errorMessage || "none"}`);
        if (cfg.USE_LIQUID_SCANNER !== false) {
            startLiquidMomentumScanner({
                tokenStates,
                subscribedMints: matureSubscribed,
                subscribe: () => { },
                onCandidate: (pair) => {
                    void processQuoteConfirmedCandidate(pair);
                },
            });
        }
        startMigrationScanner({
            tokenStates,
            subscribedMints: matureSubscribed,
            migrations: migrationEvents,
            subscribe: () => { },
            onCandidate: () => { },
        });
    }
    else if (isQuoteDiagnosticStrategy(cfg)) {
        pushLog("info", `Bot started — ${botMode} / quote_diagnostic_v1 pid=${process.pid} ONLY_TEST_QUOTES=true`, getSessionLogMeta());
        const probe = await fetchJupiterQuote("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", 0.01, 100);
        pushLog("info", `JUPITER_QUOTE_HEALTH ${probe.ok ? "ok" : "fail"} endpoint=${probe.endpoint || cfg.JUPITER_API_BASE} error=${probe.errorMessage || "none"}`);
        pushLog("info", `PUMPPORTAL_WS_HEALTH pending`);
        if (cfg.USE_LIQUID_SCANNER !== false) {
            startLiquidMomentumScanner({
                tokenStates,
                subscribedMints: matureSubscribed,
                subscribe: () => { },
                onCandidate: (pair) => {
                    void diagnoseLiquidCandidate(pair);
                },
            });
        }
        startMigrationScanner({
            tokenStates,
            subscribedMints: matureSubscribed,
            migrations: migrationEvents,
            subscribe: () => { },
            onCandidate: (pair, ageMin) => {
                void diagnoseMigrationCandidate(pair.mint, pair.symbol, pair.pairAddress);
            },
        });
    }
    else if (isMatureStrategy(cfg)) {
        if (isMigrationWalletStrategy(cfg)) {
            loadSmartWalletWatchlist();
            pushLog("info", `Bot started — ${botMode} / migration_wallet_momentum_v1 (migration feed, dex+quote, paper_req=${cfg.PAPER_TRADES_REQUIRED})`, getSessionLogMeta());
            startMigrationScanner({
                tokenStates,
                subscribedMints: matureSubscribed,
                migrations: migrationEvents,
                subscribe: (mint) => {
                    pumpWs?.subscribeTokenTrade(mint);
                    const s = tokenStates.get(mint);
                    if (s)
                        s.subscribed = true;
                },
                onCandidate: (pair, ageMin) => {
                    void tryMigrationBuy(pair.mint, pair, ageMin);
                },
            });
        }
        else if (isLiquidMomentumStrategy(cfg)) {
            pushLog("info", `Bot started — ${botMode} / pumpswap_liquidity_momentum_v2 (scan=${cfg.SCAN_INTERVAL_MS}ms, liq≥$${cfg.LM_MIN_LIQUIDITY_USD}, edge≥${((cfg.LM_MIN_EDGE_AFTER_FEES ?? 0.03) * 100).toFixed(0)}%, paper_req=${cfg.PAPER_TRADES_REQUIRED})`, getSessionLogMeta());
            startLiquidMomentumScanner({
                tokenStates,
                subscribedMints: matureSubscribed,
                subscribe: (mint) => {
                    pumpWs?.subscribeTokenTrade(mint);
                    const s = tokenStates.get(mint);
                    if (s)
                        s.subscribed = true;
                },
                onCandidate: (pair) => {
                    void tryLiquidBuy(pair.mint, pair);
                },
            });
        }
        else {
            pushLog("info", `Bot started — ${botMode} / ${cfg.STRATEGY_TYPE} (scan=${cfg.SCAN_INTERVAL_MS}ms, min_age=${cfg.MIN_TOKEN_AGE_MINUTES}m, fresh_launches=${cfg.TRADE_FRESH_LAUNCHES}, size=${cfg.TRADE_SIZE_SOL})`, getSessionLogMeta());
            startMatureScanner({
                tokenStates,
                marketCapSnapshots,
                subscribedMints: matureSubscribed,
                subscribe: (mint) => {
                    pumpWs?.subscribeTokenTrade(mint);
                    const s = tokenStates.get(mint);
                    if (s)
                        s.subscribed = true;
                },
                onCandidate: (coin) => {
                    void tryMatureBuy(coin.mint, coin);
                },
            });
        }
    }
    else if (isFollowThroughOnly(cfg)) {
        pushLog("info", `Bot started — ${botMode} / v10 follow-through only (checks=${cfg.FT_CHECK_SCHEDULE_MS?.join("/")}ms, flow 8-20%, size=${cfg.TRADE_SIZE_SOL})`, getSessionLogMeta());
    }
    else if (isParticipationStrategy(cfg)) {
        pushLog("info", `Bot started — ${botMode} / ${cfg.STRATEGY_TYPE} (create_snap≥${cfg.CREATE_SNAP_FORCE_BUY_SCORE} fast_flow≥${cfg.FAST_FLOW_FORCE_BUY_SCORE} ft≥${cfg.FT_FORCE_BUY_SCORE}, fee≤${(cfg.MAX_FEE_PCT_ALLOWED * 100).toFixed(0)}%, size=${cfg.TRADE_SIZE_SOL})`, getSessionLogMeta());
    }
    else if (cfg.STRATEGY_TYPE === "pump_snap_10ms_v6_cycle_one_position") {
        pushLog("info", `Bot started — ${botMode} / pump_snap_10ms_v6_cycle_one_position (1 position, cooldown win=${cfg.COOLDOWN_AFTER_WIN_MS}ms loss=${cfg.COOLDOWN_AFTER_LOSS_MS}ms, score≥${cfg.MIN_EVENT_PUMP_SCORE})`, getSessionLogMeta());
    }
    else if (isPumpSnapStrategy(cfg)) {
        pushLog("info", `Bot started — ${botMode} / pump_snap_10ms_v4 (observe=${cfg.OBSERVE_MS}ms, pass→send≤${cfg.MAX_PASS_TO_SEND_MS}ms, hold=${cfg.MAX_HOLD_MS}ms, event_pump=${cfg.ENABLE_EVENT_PUMP_MODE})`);
    }
    else {
        pushLog("info", `Bot started — ${botMode} / creator_snap_100ms_v3 (≤${cfg.MAX_DECISION_TIME_MS}ms, known≥${cfg.CREATOR_SCORE_MIN}, unknown=${cfg.UNKNOWN_CREATOR_MODE}, candidate_live=${cfg.CANDIDATE_CREATOR_LIVE})`);
    }
    void sweepStuckWalletTokens("startup");
    logger.info({ mode: botMode }, "Bot started");
}
/** Sell any pump tokens sitting in wallet that the bot is not actively managing. */
async function sweepStuckWalletTokens(reason) {
    try {
        const { getWalletTokenHoldings } = await import("./execution/token_holdings.js");
        const holdings = await getWalletTokenHoldings();
        if (!holdings.length)
            return;
        const activeMints = new Set([...tokenStates.values()].filter((s) => s.entered && !s.sold).map((s) => s.mint));
        const orphaned = holdings.filter((h) => !activeMints.has(h.mint));
        if (!orphaned.length)
            return;
        pushLog("warn", `Found ${orphaned.length} orphaned wallet token(s) (${reason}) — selling…`);
        const { executeSell } = await import("./execution/sell_executor.js");
        for (const h of orphaned) {
            try {
                const result = await executeSell(h.mint, h.mint.slice(0, 8));
                pushLog("info", `Orphan sell OK ${h.mint.slice(0, 8)}`, { sig: result.signature });
            }
            catch (err) {
                pushLog("error", `Orphan sell failed ${h.mint.slice(0, 8)}`, { error: String(err) });
            }
        }
    }
    catch (err) {
        pushLog("error", `Stuck token sweep failed`, { error: String(err) });
    }
}
export async function stopBot() {
    if (botStatus === "stopped")
        return;
    botStatus = "stopped";
    buyInProgress = false;
    stopMatureScanner();
    stopLiquidMomentumScanner();
    stopMigrationScanner();
    stopAllPaperMonitors();
    clearAnalysisDedupe();
    clearQuoteDiagnosticCache();
    clearQuoteConfirmedState();
    for (const t of migrationQuoteTimers.values())
        clearTimeout(t);
    migrationQuoteTimers.clear();
    for (const t of matureEvalTimers.values())
        clearTimeout(t);
    matureEvalTimers.clear();
    if (statsInterval)
        clearInterval(statsInterval);
    statsInterval = null;
    await emergencySellAll();
    stopAllPollers();
    pumpWs?.stop();
    pumpWs = null;
    for (const s of tokenStates.values()) {
        if (s.exitInterval)
            clearInterval(s.exitInterval);
    }
    tokenStates.clear();
    pushLog("info", "Bot stopped");
}
export function pauseBot() {
    if (botStatus === "running")
        botStatus = "paused";
}
export function resumeBot() {
    if (botStatus === "paused")
        botStatus = "running";
}
export function getFullStatus() {
    return {
        ...getBotRuntimeState(),
        risk: getRiskStatus(),
        ws: pumpWs?.getStatus() ?? { connected: false },
        trackedTokens: tokenStates.size,
    };
}
const isMain = process.argv[1]?.includes("bot/index");
if (isMain) {
    startBot().catch((e) => {
        logger.fatal(e);
        process.exit(1);
    });
    process.on("SIGINT", () => stopBot().finally(() => process.exit(0)));
}
