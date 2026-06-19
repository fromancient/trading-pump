import type { TokenState } from "./types.js";
export type ExitReason = "take_profit" | "stop_loss" | "time_exit" | "large_sell" | "no_followup" | "flat_price";
export interface ExitDecision {
    shouldExit: boolean;
    reason: ExitReason | null;
    pnl: number;
}
export declare function evaluateExit(state: TokenState): ExitDecision;
