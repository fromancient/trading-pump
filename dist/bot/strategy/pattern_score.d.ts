import type { TokenState } from "./types.js";
export interface PatternScoreResult {
    score: number;
    breakdown: string[];
    passes: boolean;
}
/** Create-event pattern score for unknown creator micro-entry (0–100). */
export declare function scoreUnknownCreatorPattern(state: TokenState, opts: {
    symbolOnCooldown: boolean;
}): PatternScoreResult;
