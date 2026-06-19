import type { EnrichedPair } from "../data/dexscreener_api.js";
import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
import type { MatureDecision } from "./reward_momentum_shared.js";
export declare function evaluateQuoteConfirmedLiquidCandidate(pair: EnrichedPair): MatureDecision | null;
export interface QuoteConfirmedContext {
    isMigration?: boolean;
    migrationQuoteOk?: boolean;
}
export declare function isQuoteConfirmedStrategy(cfg?: import("../config.js").StrategyConfig): boolean;
export declare function getQuoteConfirmedRuntimeStats(): {
    paperCandidates: number;
    quoteOkCount: number;
    signalPassCount: number;
    signalRejectCount: number;
    paperBuys: number;
    paperSells: number;
    paperWins: number;
    paperLosses: number;
    paperNetPnlSol: number;
};
export declare function computeSignalScore(pair: EnrichedPair, quote: JupiterQuoteResult, ctx?: QuoteConfirmedContext): number;
export declare function processQuoteConfirmedCandidate(pair: EnrichedPair, ctx?: QuoteConfirmedContext): Promise<void>;
export declare function processQuoteConfirmedMigration(mint: string, symbol: string, pool?: string): Promise<void>;
export declare function clearQuoteConfirmedState(): void;
