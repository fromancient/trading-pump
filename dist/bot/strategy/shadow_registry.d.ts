import type { TokenState } from "./types.js";
/** Keep token state alive for shadow windows even if evicted from main tracker. */
export declare function pinForShadow(mint: string, state: TokenState, untilMs: number): void;
export declare function getShadowState(mint: string): TokenState | undefined;
export declare function isShadowPinned(mint: string): boolean;
export declare function unpinShadow(mint: string): void;
export declare function shadowPinnedCount(): number;
