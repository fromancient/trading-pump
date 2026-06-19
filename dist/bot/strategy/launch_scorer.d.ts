import type { TokenState } from "./types.js";
export interface ScoreResult {
    score: number;
    breakdown: Record<string, number>;
    passed: boolean;
    reasons: string[];
}
export declare function registerLaunchName(name: string, symbol: string): void;
export declare function isDuplicateSpam(name: string, symbol: string): boolean;
export declare function scoreLaunch(state: TokenState, creatorBlacklisted: boolean): ScoreResult;
