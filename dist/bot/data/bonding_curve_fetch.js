import { getConfig } from "../config.js";
import { logger } from "../storage/logger.js";
/** Fetch current virtual SOL reserves from pump.fun API (lamports → SOL). */
export async function fetchBondingCurveVSol(mint) {
    const cfg = getConfig();
    if (!cfg.RPC_FALLBACK_STATE_FETCH || !mint)
        return null;
    try {
        const url = `https://frontend-api-v3.pump.fun/coins/${mint}?sync=true`;
        const res = await fetch(url, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(4000),
        });
        if (!res.ok)
            return null;
        const data = (await res.json());
        const lamports = parseFloat(String(data.virtual_sol_reserves ?? data.virtualSolReserves ?? ""));
        if (!Number.isNaN(lamports) && lamports > 0) {
            return lamports / 1e9;
        }
        const vSol = parseFloat(String(data.vSolInBondingCurve ?? ""));
        if (!Number.isNaN(vSol) && vSol > 0)
            return vSol;
        return null;
    }
    catch (err) {
        logger.debug({ err, mint: mint.slice(0, 8) }, "Bonding curve fetch failed");
        return null;
    }
}
