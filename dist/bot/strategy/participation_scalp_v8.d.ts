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
/** Reasons that should queue follow-through instead of final skip. */
export declare const SOFT_QUEUE_FT: Set<string>;
export declare function isParticipationStrategy(cfg: StrategyConfig): boolean;
export declare function isParticipationV8(cfg: StrategyConfig): boolean;
export declare function isCycleOnePosition(cfg: StrategyConfig): boolean;
export declare function shouldQueueFollowThrough(reason: string): boolean;
/** v7 compat: fast_pump maps to fast_flow */
export declare function normalizeLane(lane: string): ParticipationLane;
export declare function evaluateParticipationEntry(state: TokenState, lane: ParticipationLane | "fast_pump", opts: {
    wsStable: boolean;
    symbolOnCooldown: boolean;
    creatorOnCooldown: boolean;
    walletUnknown?: boolean;
}): ParticipationDecision;
export type ParticipationExitReason = "take_profit_fast" | "take_profit_extreme" | "trailing_drop" | "no_pump_exit" | "sell_pressure" | "flat_exit" | "time_exit" | "emergency_sell";
export interface ParticipationExitDecision {
    shouldExit: boolean;
    reason: ParticipationExitReason | null;
    grossPnl: number;
}
export declare function evaluateParticipationExit(state: TokenState): ParticipationExitDecision;
