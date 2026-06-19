import type { EnrichedPair } from "../data/dexscreener_api.js";
import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
import type { MatureDecision } from "./reward_momentum_shared.js";
export interface MigrationEvent {
    mint: string;
    symbol: string;
    migratedAt: number;
    pool?: string;
}
export interface MigrationAnalysis {
    mint: string;
    symbol: string;
    migrationAgeMinutes: number;
    liquidityUsd: number;
    volume5mUsd: number;
    volume1mUsd: number;
    buyers1m: number;
    sellers1m: number;
    buyers5m: number;
    sellers5m: number;
    uniqueTraders5m: number;
    pullbackPct: number;
    vwapReclaim: boolean;
    quotePriceImpactPct: number | null;
    quoteOk: boolean;
    roundTripCostPct: number;
    expectedMovePct: number;
    edgeAfterFees: number | null;
    migrationScore: number;
    trackedWalletBuys: number;
    rejectReason?: string;
}
export declare function isMigrationWalletStrategy(cfg?: import("../config.js").StrategyConfig): boolean;
export declare function passesMigrationUniverse(pair: EnrichedPair, migrationAgeMin: number, cfg?: import("../config.js").StrategyConfig): string | null;
export declare function evaluateMigrationCandidate(pair: EnrichedPair, migrationAgeMin: number): MatureDecision | null;
export declare function computeMigrationScore(pair: EnrichedPair, migrationAgeMin: number, trackedWallets: number): number;
export declare function analyzeMigrationCandidate(pair: EnrichedPair, migrationAgeMin: number, buyQuote: JupiterQuoteResult | null): MigrationAnalysis;
export declare function logMigrationAnalysis(a: MigrationAnalysis): void;
export declare function evaluateMigrationEntry(analysis: MigrationAnalysis, buyQuote: JupiterQuoteResult | null): {
    shouldEnter: boolean;
    reason: string;
    score: number;
    rejectReason?: string;
};
