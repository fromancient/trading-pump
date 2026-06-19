export interface PumpFunCoin {
    mint: string;
    name: string;
    symbol: string;
    creator: string;
    created_timestamp: number;
    last_trade_timestamp?: number;
    market_cap?: number;
    usd_market_cap?: number;
    virtual_sol_reserves?: number;
    virtual_quote_reserves?: number;
    complete?: boolean;
    is_cashback_enabled?: boolean;
    raydium_pool?: string;
    pool_address?: string;
    protocol?: string;
    reply_count?: number;
    is_banned?: boolean;
    nsfw?: boolean;
}
export type CoinSort = "last_trade_timestamp" | "market_cap" | "created_timestamp";
export declare function fetchPumpCoins(opts: {
    limit?: number;
    offset?: number;
    sort?: CoinSort;
    order?: "ASC" | "DESC";
}): Promise<PumpFunCoin[]>;
export declare function fetchPumpCoin(mint: string): Promise<PumpFunCoin | null>;
export declare function coinAgeMinutes(coin: PumpFunCoin, now?: number): number;
export declare function coinVSol(coin: PumpFunCoin): number;
export declare function isGraduated(coin: PumpFunCoin): boolean;
