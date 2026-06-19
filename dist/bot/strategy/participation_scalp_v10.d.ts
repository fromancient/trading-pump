import { type StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";
export type ParticipationLane = "create_snap" | "fast_flow" | "follow_through";
export interface ParticipationDecision {
    shouldEnter: boolean;
    reason: string;
    score: number;
    observeOnly: boolean;
    pending?: boolean;
    queueFollowThrough?: boolean;
    hardSkip?: boolean;
    entryPath?: ParticipationLane;
    lane?: ParticipationLane;
}
export interface TokenFlowMetrics {
    buyCount: number;
    uniqueBuyers: number;
    sellCount: number;
    grossMove: number;
    ageMs: number;
}
/** Reasons that should queue follow-through instead of final skip. */
export declare const SOFT_QUEUE_FT: Set<string>;
export declare function isParticipationStrategy(cfg: StrategyConfig): boolean;
export declare function isParticipationV9(cfg: StrategyConfig): boolean;
export declare function isFollowThroughOnly(cfg: StrategyConfig): boolean;
export declare function isCycleOnePosition(cfg: StrategyConfig): boolean;
export declare function shouldQueueFollowThrough(reason: string): boolean;
export declare function grossMoveSinceLaunch(state: TokenState): number;
export declare function getTokenFlowMetrics(state: TokenState, laneChecked?: string): TokenFlowMetrics;
export declare function passesFollowThroughFlow(state: TokenState, cfg?: StrategyConfig): {
    pass: boolean;
    mode?: "strong" | "aggressive";
};
/** v7 compat: fast_pump maps to fast_flow */
export declare function normalizeLane(lane: string): ParticipationLane;
export declare function evaluateParticipationEntry(state: TokenState, lane: ParticipationLane | "fast_pump", opts: {
    wsStable: boolean;
    symbolOnCooldown: boolean;
    creatorOnCooldown: boolean;
    walletUnknown?: boolean;
}): ParticipationDecision;
export type ParticipationExitReason = "take_profit_fast" | "take_profit_extreme" | "trailing_drop" | "no_pump_exit" | "sell_pressure" | "flat_exit" | "time_exit" | "max_hold_force" | "emergency_sell";
export interface ParticipationExitDecision {
    shouldExit: boolean;
    reason: ParticipationExitReason | null;
    grossPnl: number;
}
export declare function evaluateParticipationExit(state: TokenState): ParticipationExitDecision;
