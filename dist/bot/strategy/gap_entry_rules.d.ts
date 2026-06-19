import type { TokenState } from "./types.js";
export interface GapEntryDecision {
    shouldEnter: boolean;
    score: number;
    reason: string;
    initialDevBuySol: number;
}
/** Sum creator buys in the bundle observation window after create. */
export declare function getCreatorBuySol(state: TokenState): number;
/** Multiple instant buys in first ~500ms suggests bundled/sniped launch. */
export declare function detectBundle(state: TokenState): boolean;
export declare function evaluateGapEntry(state: TokenState): GapEntryDecision;
