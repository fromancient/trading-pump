export declare function getRiskBlockReason(): string | null;
export declare function riskBlocked(): boolean;
export declare function hasOpenPosition(openCount: number): boolean;
export declare function recordTradeEntry(): void;
export declare function recordTradeResult(pnlSol: number): void;
export declare function recordFailedTx(): void;
export declare function getRiskStatus(): {
    halted: boolean;
    haltReason: string | null;
    tradesThisHour: number;
    maxTradesPerHour: number;
    dailyPnlSol: number;
    maxDailyLossSol: number;
    consecutiveLosses: number;
    maxConsecutiveLosses: number;
    recentFailedTx: number;
};
export declare function resetRiskHalt(): void;
export declare function getMaxTradeSize(walletSol: number): number;
