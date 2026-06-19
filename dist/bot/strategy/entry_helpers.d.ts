import type { TokenState } from "./types.js";
export declare function isForeverSkip(reason: string): boolean;
export declare function canSecondWaveRetry(reason: string): boolean;
export declare function nonDevBuys(state: TokenState): import("./types.js").TradeEvent[];
export declare function nonDevVolume(state: TokenState): number;
export declare function largestNonDevBuyerShare(state: TokenState): number;
export declare function sellBuyRatio(state: TokenState): number;
export declare function largestEarlySellShare(state: TokenState): number;
