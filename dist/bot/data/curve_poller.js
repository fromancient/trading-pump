import { fetchBondingCurveVSol } from "./bonding_curve_fetch.js";
import { recordPollTrade } from "../strategy/types.js";
import { getConfig } from "../config.js";
import { logger } from "../storage/logger.js";
const activePolls = new Map();
export function startCurvePoller(state, durationMs = 2800) {
    const cfg = getConfig();
    if (!cfg.RPC_FALLBACK_STATE_FETCH)
        return;
    if (activePolls.has(state.mint))
        return;
    let lastVSol = state.latestVSol;
    let polls = 0;
    const interval = setInterval(async () => {
        polls++;
        const age = Date.now() - state.createdAt;
        if (age > durationMs) {
            stopCurvePoller(state.mint);
            return;
        }
        try {
            const vSol = await fetchBondingCurveVSol(state.mint);
            if (vSol == null || vSol <= 0)
                return;
            if (Math.abs(vSol - lastVSol) >= 0.001) {
                recordPollTrade(state, vSol, lastVSol);
                lastVSol = vSol;
            }
        }
        catch (err) {
            logger.debug({ err, mint: state.mint.slice(0, 8) }, "Curve poll failed");
        }
        if (polls > 12)
            stopCurvePoller(state.mint);
    }, cfg.CURVE_POLL_INTERVAL_MS);
    activePolls.set(state.mint, interval);
}
export function stopCurvePoller(mint) {
    const t = activePolls.get(mint);
    if (t)
        clearInterval(t);
    activePolls.delete(mint);
}
export function stopAllPollers() {
    for (const mint of activePolls.keys())
        stopCurvePoller(mint);
}
