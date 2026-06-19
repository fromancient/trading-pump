import type { TokenState } from "./types.js";
export interface EntryDecision {
    shouldEnter: boolean;
    score: number;
    reason: string;
}
export declare function evaluateEntry(state: TokenState): EntryDecision;
