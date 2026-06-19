import { getDynamicPriorityFee } from "./priority_fee.js";
import { getConfig } from "../config.js";
import { getPublicKeyString } from "../wallet.js";

const TRADE_LOCAL_URL = "https://pumpportal.fun/api/trade-local";

export async function buildTradeTx(
  action: "buy" | "sell",
  mint: string,
  amount: number | string,
  opts?: { hotLaunch?: boolean; pool?: string; slippage?: number; feeMode?: "buy" | "sell" | "emergency" }
): Promise<{ txBytes: ArrayBuffer; priorityFee: number; slippage: number; pool: string }> {
  const cfg = getConfig();
  const publicKey = getPublicKeyString();
  if (!publicKey) throw new Error("No wallet public key configured");

  const slippage =
    opts?.slippage ?? (action === "buy" ? cfg.BUY_SLIPPAGE : cfg.SELL_SLIPPAGE);
  const feeMode = opts?.feeMode ?? (action === "buy" ? "buy" : "sell");
  const priorityFee = await getDynamicPriorityFee(opts?.hotLaunch ?? false, feeMode);
  const pool = opts?.pool ?? "pump";

  const res = await fetch(TRADE_LOCAL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      publicKey,
      action,
      mint,
      amount,
      denominatedInSol: action === "buy" ? "true" : "false",
      slippage,
      priorityFee,
      pool,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PumpPortal trade-local error ${res.status}: ${text}`);
  }

  const txBytes = await res.arrayBuffer();
  return { txBytes, priorityFee, slippage, pool };
}

export async function buildBuyTx(mint: string, solAmount: number, hotLaunch = false) {
  return buildTradeTx("buy", mint, solAmount, { hotLaunch });
}
