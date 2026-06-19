import type { TokenState } from "./types.js";
export type EntryMode = "fast" | "second_wave";
export interface InstantDecision {
    shouldEnter: boolean;
    reason: string;
    score: number;
}
export declare function evaluateFastEntry(state: TokenState): InstantDecision;
export declare function evaluateSecondWaveEntry(state: TokenState): InstantDecision;
export declare function evaluateInstantEntry(state: TokenState, mode: EntryMode): InstantDecision;
export type InstantExitReason = "take_profit" | "stop_loss" | "post_entry_momentum" | "post_entry_sell" | "no_followup" | "time_exit";
export interface InstantExitDecision {
    shouldExit: boolean;
    reason: InstantExitReason | null;
    pnl: number;
}
export declare function evaluateInstantExit(state: TokenState): InstantExitDecision;
