import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
export interface QuoteValidation {
    ok: boolean;
    impactPct: number | null;
    impactFrac: number;
    reason?: string;
    routeBroken: boolean;
}
/** Normalize Jupiter priceImpactPct to percent (0.5 = 0.5%, 100 = 100%). */
export declare function normalizeImpactPct(raw: number): number;
export declare function validateJupiterQuote(quote: JupiterQuoteResult | null, opts?: {
    maxImpactPct?: number;
    brokenThresholdPct?: number;
}): QuoteValidation;
export declare function computeRealisticEdge(expectedMovePct: number, roundTripCostPct: number, cashbackBonusPct?: number): number;
export declare function validateEdge(edge: number, symbol: string, maxEdgePct?: number): {
    valid: boolean;
    reason?: string;
};
export declare function logQuoteRejection(symbol: string, mint: string, validation: QuoteValidation): void;
