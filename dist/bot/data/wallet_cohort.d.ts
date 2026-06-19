export declare function loadSmartWalletWatchlist(): void;
export declare function recordWalletBuy(mint: string, wallet: string): void;
export declare function countTrackedWalletBuys(mint: string, windowMs?: number): number;
export declare function countDistinctBuyers(mint: string, windowMs?: number): number;
export declare function pruneOldBuys(maxAgeMs?: number): void;
