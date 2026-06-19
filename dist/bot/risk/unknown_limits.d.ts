export declare function isUnknownModeHalted(): boolean;
export declare function unknownEntryBlocked(): boolean;
export declare function recordUnknownTradeEntry(): void;
export declare function recordUnknownTradeResult(pnlSol: number, creator: string): void;
export declare function shouldBlacklistCreator(creator: string): boolean;
export declare function getUnknownRiskStatus(): {
    halted: boolean;
    tradesThisHour: number;
    maxPerHour: number;
};
export declare function resetUnknownHalt(): void;
