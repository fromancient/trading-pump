export declare function buildTradeTx(action: "buy" | "sell", mint: string, amount: number | string, opts?: {
    hotLaunch?: boolean;
    pool?: string;
    slippage?: number;
    feeMode?: "buy" | "sell" | "emergency";
}): Promise<{
    txBytes: ArrayBuffer;
    priorityFee: number;
    slippage: number;
    pool: string;
}>;
export declare function buildBuyTx(mint: string, solAmount: number, hotLaunch?: boolean): Promise<{
    txBytes: ArrayBuffer;
    priorityFee: number;
    slippage: number;
    pool: string;
}>;
