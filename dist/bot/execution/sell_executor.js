import { getConfig } from "../config.js";
import { buildTradeTx } from "./build_buy.js";
import { signAndSendTx, verifyTransactionSuccess } from "./send_tx.js";
import { logger, pushLog } from "../storage/logger.js";
function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
export { verifyTransactionSuccess };
/** Sell 100% with retries, pool fallback (pump → auto), on-chain verification. */
export async function executeSell(mint, symbol, exitReason) {
    const cfg = getConfig();
    const pools = ["auto", "pump"];
    let lastError;
    const urgent = exitReason === "stop_loss" ||
        exitReason === "curve_drop" ||
        exitReason === "time_exit" ||
        exitReason === "max_hold_force" ||
        exitReason === "stale_exit" ||
        exitReason === "no_pump_exit" ||
        exitReason === "sell_pressure" ||
        exitReason === "trailing_drop" ||
        exitReason === "emergency_sell" ||
        exitReason === "take_profit_fast" ||
        exitReason === "take_profit_extreme";
    const delay = urgent ? 0 : cfg.SELL_DELAY_AFTER_BUY_MS;
    const retrySleep = urgent ? Math.min(cfg.FAST_SELL_RETRY_MS, 80) : 400;
    const feeMode = exitReason === "emergency_sell" || exitReason === "max_hold_force" ? "emergency" : "sell";
    if (delay > 0)
        await sleep(delay);
    for (const pool of pools) {
        for (let attempt = 0; attempt < cfg.SELL_MAX_RETRIES; attempt++) {
            const slippage = Math.min(cfg.SELL_SLIPPAGE + attempt * 15, 80);
            try {
                const { txBytes, priorityFee, slippage: slip } = await buildTradeTx("sell", mint, "100%", { hotLaunch: true, pool, slippage, feeMode });
                const sig = await signAndSendTx(txBytes);
                const ok = await verifyTransactionSuccess(sig, urgent ? 8000 : 25_000);
                if (ok) {
                    logger.info({ mint, sig, pool }, "Sell confirmed on-chain");
                    pushLog("info", `SELL OK ${symbol || mint.slice(0, 8)}`, { sig, pool });
                    return { signature: sig, priorityFee, slippage: slip, pool };
                }
                lastError = new Error(`on-chain sell failed: ${sig}`);
                pushLog("warn", `Sell failed on-chain, retrying…`, { sig, pool });
            }
            catch (err) {
                lastError = err;
                logger.warn({ mint, pool, attempt, err }, "Sell attempt failed");
            }
            await sleep(retrySleep);
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
