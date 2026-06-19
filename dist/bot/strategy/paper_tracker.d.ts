export interface PaperTrade {
    mint: string;
    symbol: string;
    entryAt: number;
    entryPriceUsd: number;
    sizeSol: number;
    edgeAfterFees: number;
    roundTripCost: number;
    reason: string;
}
export interface PaperStats {
    total: number;
    wins: number;
    losses: number;
    flat: number;
    winRate: number;
    avgWin: number;
    avgLoss: number;
    netPnlSol: number;
    maxDrawdownSol: number;
    readyForLive: boolean;
}
export declare function recordPaperTradeResult(trade: PaperTrade, exitPriceUsd: number, exitReason: string): {
    pnlSol: number;
    pnlPct: number;
};
export declare function getPaperStats(cfg?: {
    PAPER_TRADES_REQUIRED?: number;
    PAPER_MIN_WIN_RATE?: number;
    PAPER_MIN_WIN_LOSS_RATIO?: number;
}): PaperStats;
export declare function isLiveTradingAllowed(cfg: {
    LIVE_TRADING_ENABLED?: boolean;
    PAPER_TRADING_REQUIRED?: boolean;
    PAPER_TRADES_REQUIRED?: number;
    PAPER_MIN_WIN_RATE?: number;
    PAPER_MIN_WIN_LOSS_RATIO?: number;
    STRATEGY_TYPE?: string;
}): boolean;
