/**
 * Auto-strategy tuner: adjusts thresholds based on recent trade performance.
 * Runs periodically when AUTO_STRATEGY_ENABLED is true.
 */
import { getConfig, setConfig } from "../config.js";
import { getTradeStats, getRecentTrades } from "../storage/db.js";
import { logger, pushLog } from "../storage/logger.js";
let autoTimer = null;
export function startAutoStrategy() {
    stopAutoStrategy();
    autoTimer = setInterval(() => void runAutoTune(), 300_000); // every 5 min
}
export function stopAutoStrategy() {
    if (autoTimer) {
        clearInterval(autoTimer);
        autoTimer = null;
    }
}
async function runAutoTune() {
    const cfg = getConfig();
    if (!cfg.AUTO_STRATEGY_ENABLED)
        return;
    const stats = getTradeStats();
    const trades = getRecentTrades(100);
    const liveTrades = trades.filter((t) => t.mode === "live" && t.pnl_sol != null);
    if (liveTrades.length < 20) {
        logger.debug("Auto-strategy: need 20+ live trades before tuning");
        return;
    }
    const winRate = stats.wins / Math.max(stats.total_trades, 1);
    const patch = {};
    // Tighten if losing
    if (stats.net_pnl_sol < 0 && winRate < 0.35) {
        patch.MIN_SCORE = Math.min(cfg.MIN_SCORE + 5, 85);
        patch.MIN_UNIQUE_BUYERS = Math.min(cfg.MIN_UNIQUE_BUYERS + 1, 8);
        pushLog("info", "Auto-strategy: tightened entry (losing)", patch);
    }
    // Loosen slightly if winning consistently
    if (stats.net_pnl_sol > 0.05 && winRate > 0.45 && liveTrades.length >= 50) {
        patch.MIN_SCORE = Math.max(cfg.MIN_SCORE - 2, 60);
        pushLog("info", "Auto-strategy: loosened entry (winning)", patch);
    }
    // Adjust exit timing based on avg hold outcomes
    const timeExits = liveTrades.filter((t) => t.reason_for_exit === "time_exit");
    const tpExits = liveTrades.filter((t) => t.reason_for_exit === "take_profit");
    if (timeExits.length > tpExits.length * 2) {
        patch.EXIT_MAX_HOLD_MS = Math.max(cfg.EXIT_MAX_HOLD_MS - 200, 2000);
        pushLog("info", "Auto-strategy: reduced hold time", patch);
    }
    if (Object.keys(patch).length) {
        setConfig(patch);
        logger.info({ patch }, "Auto-strategy applied config changes");
    }
}
export function getAutoStrategyStatus() {
    return {
        enabled: getConfig().AUTO_STRATEGY_ENABLED,
        running: autoTimer !== null,
    };
}
