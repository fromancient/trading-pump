import { getEnvConfig, getConfig } from "../config.js";
export async function getDynamicPriorityFee(hotLaunch = false, mode = "buy") {
    const cfg = getConfig();
    const { heliusApiKey } = getEnvConfig();
    let estimated = cfg.BASE_PRIORITY_FEE_SOL;
    if (heliusApiKey) {
        try {
            const res = await fetch(`https://mainnet.helius-rpc.com/?api-key=${heliusApiKey}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "getPriorityFeeEstimate",
                    params: [
                        {
                            accountKeys: ["6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"],
                            options: { priorityLevel: "High" },
                        },
                    ],
                }),
            });
            const data = (await res.json());
            const microLamports = data.result?.priorityFeeEstimate ?? 50_000;
            estimated = (microLamports * 200_000) / 1e15;
        }
        catch {
            /* use base */
        }
    }
    const floor = mode === "emergency"
        ? (cfg.EMERGENCY_SELL_PRIORITY_FEE_SOL ?? cfg.MAX_PRIORITY_FEE_SOL)
        : mode === "sell"
            ? (cfg.SELL_PRIORITY_FEE_SOL ?? cfg.HOT_LAUNCH_PRIORITY_FEE_SOL)
            : hotLaunch
                ? cfg.HOT_LAUNCH_PRIORITY_FEE_SOL
                : (cfg.BUY_PRIORITY_FEE_SOL ?? cfg.BASE_PRIORITY_FEE_SOL);
    const cap = mode === "emergency"
        ? (cfg.EMERGENCY_SELL_PRIORITY_FEE_SOL ?? cfg.MAX_PRIORITY_FEE_SOL)
        : mode === "sell"
            ? Math.max(cfg.SELL_PRIORITY_FEE_SOL ?? cfg.MAX_PRIORITY_FEE_SOL, cfg.MAX_PRIORITY_FEE_SOL)
            : cfg.MAX_PRIORITY_FEE_SOL;
    return Math.min(Math.max(estimated, floor), cap);
}
