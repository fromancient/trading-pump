import { initWallet } from "../wallet.js";
import { executeSell } from "./sell_executor.js";
import { getWalletTokenHoldings } from "./token_holdings.js";
import { pushLog } from "../storage/logger.js";

export type { TokenHolding } from "./token_holdings.js";
export { getWalletTokenHoldings } from "./token_holdings.js";

/** Sell every non-zero pump token in the burner wallet (SPL + Token-2022). */
export async function liquidateAllTokens(): Promise<
  { mint: string; ok: boolean; signature?: string; error?: string }[]
> {
  initWallet();
  const holdings = await getWalletTokenHoldings();
  const results: { mint: string; ok: boolean; signature?: string; error?: string }[] = [];

  if (!holdings.length) {
    pushLog("info", "Liquidate: no token holdings found in wallet");
    return results;
  }

  pushLog("info", `Liquidating ${holdings.length} stuck token(s)…`);

  for (const h of holdings) {
    try {
      pushLog("info", `Liquidating ${h.mint.slice(0, 8)}… (${h.uiAmount.toLocaleString()} tokens)`);
      const result = await executeSell(h.mint, h.mint.slice(0, 8));
      results.push({ mint: h.mint, ok: true, signature: result.signature });
      pushLog("info", `Liquidated ${h.mint.slice(0, 8)}`, { sig: result.signature });
    } catch (err) {
      const error = String(err);
      results.push({ mint: h.mint, ok: false, error });
      pushLog("error", `Liquidate failed ${h.mint.slice(0, 8)}`, { error });
    }
  }
  return results;
}
