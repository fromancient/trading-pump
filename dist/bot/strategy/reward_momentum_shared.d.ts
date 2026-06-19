import { type StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { coinAgeMinutes, isGraduated } from "../data/pump_fun_api.js";
export type MatureStrategyType = "cashback_reward_scalp_v1" | "pumpswap_momentum_v1" | "top_movers_pullback_v1";
export interface MatureDecision {
    shouldEnter: boolean;
    reason: string;
    score: number;
    observeOnly?: boolean;
    hardSkip?: boolean;
    entryPath?: string;
}
export interface Flow5m {
    buyCount: number;
    sellCount: number;
    uniqueBuyers: number;
    buySol: number;
    sellSol: number;
    sellRatio: number;
}
export declare function flow1m(state: TokenState): Flow5m;
export declare function estimateTotalFeePct(cfg?: StrategyConfig): number;
/** Rough VWAP proxy: avg vSol over last 5m vs current */
export declare function priceAbove5mVwap(state: TokenState): boolean;
export declare function isMatureStrategy(cfg: StrategyConfig): boolean;
export declare function isCycleOnePositionMature(cfg: StrategyConfig): boolean;
export declare function flow5m(state: TokenState): Flow5m;
export declare function grossMoveSinceTracked(state: TokenState): number;
export declare function pullbackFromHigh(state: TokenState): number;
export declare function estimatedEdgeAfterFees(expectedGross: number, cfg?: StrategyConfig): number;
export declare function passesFeeEdge(expectedGross: number, cfg?: StrategyConfig): boolean;
export declare function createMatureTokenState(coin: PumpFunCoin): TokenState;
export interface MatureExitDecision {
    shouldExit: boolean;
    reason: string | null;
    grossPnl: number;
}
export declare function evaluateMatureExit(state: TokenState): MatureExitDecision;
export declare function baseMatureFilters(coin: PumpFunCoin, cfg?: StrategyConfig): string | null;
export { coinAgeMinutes, isGraduated };
