import type { TokenState } from "./types.js";
export type GapExitReason = "creator_buy_pump" | "follower_buy_pump" | "no_followup" | "time_exit" | "take_profit" | "stop_loss" | "large_sell";
export interface GapExitDecision {
    shouldExit: boolean;
    reason: GapExitReason | null;
    pnl: number;
}
/** Creator or follower bought after our entry — sell into the pump. */
export declare function detectPostEntryBuyPump(state: TokenState): GapExitReason | null;
export declare function evaluateGapExit(state: TokenState): GapExitDecision;
