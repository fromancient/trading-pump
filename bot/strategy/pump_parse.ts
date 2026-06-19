/** pump.fun create events: initialBuy = TOKENS, vSolInBondingCurve ≈ 30 + dev SOL spent */
const PUMP_VIRTUAL_SOL_RESERVE = 30;
const USDC_MINT_PREFIX = "EPjFWdd5";
const WSOL_MINT_PREFIX = "So111111";

export type QuoteAsset = "SOL" | "USDC" | "UNKNOWN";

export function parseQuoteAsset(event: Record<string, unknown>): QuoteAsset {
  const quoteMint = String(event.quoteMint || event.quote || event.quoteAsset || "");
  const lower = quoteMint.toLowerCase();

  if (lower.includes("epjfwdd5") || lower === "usdc") return "USDC";
  if (lower.includes("so111111") || lower === "sol") return "SOL";

  if (event.vUsdcInBondingCurve != null || event.usdcAmount != null) return "USDC";

  const vSol = parseFloat(String(event.vSolInBondingCurve ?? ""));
  if (!Number.isNaN(vSol) && vSol >= 29 && vSol <= 120) return "SOL";

  if (String(event.mint || "").startsWith(USDC_MINT_PREFIX)) return "USDC";

  return "UNKNOWN";
}

export function parseVSol(event: Record<string, unknown>): number | null {
  const raw =
    event.vSolInBondingCurve ??
    event.vSol ??
    event.virtualSolReserves ??
    event.virtual_sol_reserves;
  if (raw == null) return null;

  let v = parseFloat(String(raw));
  if (Number.isNaN(v) || v <= 0) return null;

  // API returns lamports; WS events use SOL
  if (v > 1_000_000) v /= 1e9;
  return v;
}

/** Estimate curve vSol from net buy flow when trade event lacks reserves. */
export function estimateVSolFromFlow(
  baseVSol: number,
  solAmount: number,
  txType: string
): number {
  if (!solAmount || solAmount <= 0) return baseVSol;
  if (txType === "buy") return baseVSol + solAmount * 0.9875;
  if (txType === "sell") return Math.max(PUMP_VIRTUAL_SOL_RESERVE, baseVSol - solAmount);
  return baseVSol;
}

export function parseDevBuySolFromCreate(event: Record<string, unknown>): number {
  const quote = parseQuoteAsset(event);
  if (quote === "USDC") return -1;

  const vSol = parseVSol(event);
  if (vSol != null) {
    return Math.max(0, Math.min(vSol - PUMP_VIRTUAL_SOL_RESERVE, 50));
  }
  const sol = parseFloat(String(event.solAmount ?? event.sol ?? ""));
  if (!Number.isNaN(sol) && sol > 0 && sol <= 50) return sol;
  return 0;
}

export function parseTradeSolAmount(event: Record<string, unknown>): number {
  const sol = parseFloat(String(event.solAmount ?? event.sol ?? ""));
  if (Number.isNaN(sol) || sol <= 0 || sol > 50) return 0;
  return sol;
}

export function isSpamMint(mint: string): boolean {
  return mint.startsWith(USDC_MINT_PREFIX) || mint.startsWith(WSOL_MINT_PREFIX);
}
