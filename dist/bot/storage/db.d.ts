import Database from "better-sqlite3";
export interface TradeRecord {
    id?: number;
    mint: string;
    creator_wallet: string;
    token_name: string;
    symbol: string;
    created_time: number;
    entry_time_ms_after_launch: number;
    buy_signature: string | null;
    sell_signature: string | null;
    buy_amount_sol: number;
    sell_amount_sol: number | null;
    priority_fee_buy: number;
    priority_fee_sell: number | null;
    slippage_buy: number;
    slippage_sell: number | null;
    first_second_buy_count: number;
    first_second_sell_count: number;
    unique_buyers: number;
    largest_buyer_share: number;
    score: number;
    pnl_sol: number | null;
    pnl_percent: number | null;
    reason_for_entry: string;
    reason_for_exit: string | null;
    tx_failed: number;
    mode: string;
    created_at?: string;
}
export declare function getDb(): Database.Database;
export declare function insertTrade(trade: TradeRecord): number;
export declare function updateTradeSell(id: number, fields: Partial<TradeRecord>): void;
export declare function insertSkipped(mint: string, reason: string, score: number): void;
export declare function getRecentTrades(limit?: number): TradeRecord[];
export declare function getTradeStats(): Record<string, number>;
export declare function getObserveStats(): {
    skipped: number;
};
