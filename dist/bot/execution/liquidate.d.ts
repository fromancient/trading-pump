export type { TokenHolding } from "./token_holdings.js";
export { getWalletTokenHoldings } from "./token_holdings.js";
/** Sell every non-zero pump token in the burner wallet (SPL + Token-2022). */
export declare function liquidateAllTokens(): Promise<{
    mint: string;
    ok: boolean;
    signature?: string;
    error?: string;
}[]>;
