import { verifyTransactionSuccess } from "./send_tx.js";
export { verifyTransactionSuccess };
/** Sell 100% with retries, pool fallback (pump → auto), on-chain verification. */
export declare function executeSell(mint: string, symbol?: string, exitReason?: string): Promise<{
    signature: string;
    priorityFee: number;
    slippage: number;
    pool: string;
}>;
