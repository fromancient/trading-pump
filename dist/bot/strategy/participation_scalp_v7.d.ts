import { type StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";
export type ParticipationLane = "fast_pump" | "follow_through";
export interface ParticipationDecision {
    shouldEnter: boolean;
    reason: string;
    score: number;
    observeOnly: boolean;
    pending?: boolean;
    entryPath?: ParticipationLane;
    lane?: ParticipationLane;
}
export declare function isParticipationStrategy(cfg: StrategyConfig): boolean;
export declare function isCycleOnePosition(cfg: StrategyConfig): boolean;
export declare function evaluateParticipationEntry(state: TokenState, lane: ParticipationLane, opts: {
    wsStable: boolean;
    symbolOnCooldown: boolean;
    creatorOnCooldown: boolean;
    walletUnknown?: boolean;
}): ParticipationDecision;
export declare function shouldShadowSkip(reason: string): boolean;
export type ParticipationExitReason = "take_profit_fast" | "take_profit_extreme" | "trailing_drop" | "no_pump_exit" | "sell_pressure" | "flat_exit" | "time_exit" | "emergency_sell";
export interface ParticipationExitDecision {
    shouldExit: boolean;
    reason: ParticipationExitReason | null;
    grossPnl: number;
}
export declare function evaluateParticipationExit(state: TokenState): ParticipationExitDecision;
