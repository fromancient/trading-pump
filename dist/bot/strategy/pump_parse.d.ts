export type QuoteAsset = "SOL" | "USDC" | "UNKNOWN";
export declare function parseQuoteAsset(event: Record<string, unknown>): QuoteAsset;
export declare function parseVSol(event: Record<string, unknown>): number | null;
/** Estimate curve vSol from net buy flow when trade event lacks reserves. */
export declare function estimateVSolFromFlow(baseVSol: number, solAmount: number, txType: string): number;
export declare function parseDevBuySolFromCreate(event: Record<string, unknown>): number;
export declare function parseTradeSolAmount(event: Record<string, unknown>): number;
export declare function isSpamMint(mint: string): boolean;
