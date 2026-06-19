import type { TokenState } from "./types.js";
import type { ShadowResult } from "./shadow_pass.js";
export type CreatorStatus = "unknown" | "candidate" | "tradable" | "spam" | "dead" | "danger";
export declare function ensureCreatorScoreTable(): void;
export declare function recordCreatorLaunch(creator: string): void;
export declare function getCreatorLaunchesInWindow(creator: string): number;
/** @deprecated use getCreatorLaunchesInWindow */
export declare function getCreatorLaunchesLast10Min(creator: string): number;
export declare function getCreatorStatus(creator: string): CreatorStatus;
/** Creator reputation 0–100. Unknown = 0 (observe-only). */
export declare function getCreatorScore(creator: string): number;
export declare function setCreatorScore(creator: string, score: number, status?: CreatorStatus): void;
export declare function recordCreatorObservation(state: TokenState, skipReason: string, result: ShadowResult): void;
export declare function promoteCreatorFromShadow(creator: string, netPct: number): void;
export declare function isCreatorLossCooldown(creator: string): boolean;
export declare function recordLiveTradeExit(creator: string, exitReason: string, pnlSol: number): void;
export declare function getCreatorStats(creator: string): unknown;
export declare function getTopCandidates(limit?: number): unknown[];
