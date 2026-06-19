import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { flow1m, type Flow5m, type MatureDecision } from "./reward_momentum_shared.js";
export interface CandidateAnalysis {
    mint: string;
    symbol: string;
    ageMinutes: number;
    marketCap: number;
    cashbackEnabled: boolean;
    cashbackVerified: boolean;
    graduated: boolean;
    flow1m: ReturnType<typeof flow1m>;
    flow5m: Flow5m;
    grossMove: number;
    pullback: number;
    above5mVwap: boolean;
    slippageEstimate: number;
    estimatedFeePct: number;
    expectedCashbackPct: number;
    expectedPriceMovePct: number;
    edgeAfterFees: number;
    volume5mRising: boolean;
    stage: string;
    rejectReason?: string;
}
export declare function isMatureMomentumStrategy(cfg?: import("../config.js").StrategyConfig): boolean;
export declare function evaluateMatureMomentumCandidate(coin: PumpFunCoin): MatureDecision | null;
export declare function isCashbackGloballyVerified(): boolean;
export declare function setCashbackVerified(verified: boolean, delta?: number): void;
export declare function analyzeMatureCandidate(state: TokenState, coin: PumpFunCoin, prevMarketCap?: number): CandidateAnalysis;
export declare function logCandidateAnalysis(a: CandidateAnalysis): void;
export declare function evaluateMatureMomentumEntry(state: TokenState, coin: PumpFunCoin, analysis: CandidateAnalysis): {
    shouldEnter: boolean;
    reason: string;
    score: number;
    rejectReason?: string;
};
