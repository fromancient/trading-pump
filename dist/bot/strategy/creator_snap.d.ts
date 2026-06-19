import type { TokenState } from "./types.js";
export interface SnapDecision {
    shouldEnter: boolean;
    reason: string;
    score: number;
    observeOnly: boolean;
    entryPath?: "known" | "candidate" | "unknown_micro";
}
export declare function evaluateCreatorSnapEntry(state: TokenState, opts: {
    wsStable: boolean;
    symbolOnCooldown: boolean;
    creatorOnCooldown: boolean;
}): SnapDecision;
export type SnapExitReason = "take_profit" | "stop_loss" | "post_entry_sell" | "stale_exit" | "curve_drop" | "time_exit";
export interface SnapExitDecision {
    shouldExit: boolean;
    reason: SnapExitReason | null;
    pnl: number;
}
export declare function evaluateCreatorSnapExit(state: TokenState): SnapExitDecision;
export declare function shadowNetPnl(state: TokenState, entryAgeMs: number, exitAgeMs: number): {
    gross: number;
    fees: number;
    net: number;
    entryV: number;
    exitV: number;
    events: number;
    wsEvents: number;
    pollEvents: number;
};
