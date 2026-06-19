import type { EnrichedPair } from "../data/dexscreener_api.js";
export interface PaperPosition {
    mint: string;
    symbol: string;
    entryPriceUsd: number;
    entryAt: number;
    sizeSol: number;
    score: number;
    quoteImpact: number;
    roundTripCost: number;
    highPriceUsd: number;
    source: string;
    dexPair?: EnrichedPair;
    monitorTimer?: ReturnType<typeof setInterval>;
    tp1Taken: boolean;
    lastMarkAt: number;
    closing: boolean;
}
export declare function setPaperBuyCallback(cb: (mint: string) => void): void;
declare const stats: {
    paperCandidates: number;
    quoteOkCount: number;
    signalPassCount: number;
    signalRejectCount: number;
    paperBuys: number;
    paperSells: number;
    paperWins: number;
    paperLosses: number;
    paperNetPnlSol: number;
};
export type PaperStatKey = keyof typeof stats;
export declare function incrementPaperStat(key: PaperStatKey, delta?: number): void;
export declare function getPaperExecutorStats(): {
    paperCandidates: number;
    quoteOkCount: number;
    signalPassCount: number;
    signalRejectCount: number;
    paperBuys: number;
    paperSells: number;
    paperWins: number;
    paperLosses: number;
    paperNetPnlSol: number;
};
export declare function resetSessionPaperStats(): void;
export declare function hydratePaperExecutorFromDb(): void;
export declare function hasOpenPaperPosition(): boolean;
export declare function openPaperPosition(opts: {
    mint: string;
    symbol: string;
    entryPriceUsd: number;
    sizeSol: number;
    score: number;
    quoteImpact: number;
    roundTripCost: number;
    source: string;
    dexPair?: EnrichedPair;
}): boolean;
export declare function stopAllPaperMonitors(): void;
export {};
