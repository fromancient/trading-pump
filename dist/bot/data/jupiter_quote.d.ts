export interface JupiterQuote {
    inputMint: string;
    outputMint: string;
    inAmount: string;
    outAmount: string;
    priceImpactPct: number;
    slippageBps: number;
    routePlan: unknown[];
    otherAmountThreshold?: string;
    swapMode?: string;
}
export interface JupiterQuoteResult {
    ok: boolean;
    quote?: JupiterQuote;
    priceImpactPct: number;
    outAmountTokens: number;
    error?: string;
    errorCode?: string;
    errorMessage?: string;
    routeCount?: number;
    httpStatus?: number;
    endpoint?: string;
}
export interface QuoteTestDetail extends JupiterQuoteResult {
    symbol: string;
    mint: string;
    amountLamports: number;
    slippageBps: number;
}
export declare function getJupiterQuoteHealth(): {
    ok: boolean;
    at: number;
    error: string;
};
export declare function fetchJupiterQuote(outputMint: string, solAmount: number, slippageBps?: number): Promise<JupiterQuoteResult>;
export declare function fetchJupiterSellQuote(inputMint: string, tokenAmount: number, slippageBps?: number): Promise<JupiterQuoteResult>;
export declare function logQuoteTest(symbol: string, mint: string, solAmount: number, result: JupiterQuoteResult): void;
export declare function runQuoteTest(symbol: string, mint: string, solAmount?: number): Promise<QuoteTestDetail>;
