import { Connection } from "@solana/web3.js";
export declare function getConnection(): Connection;
/** Send signed tx and return signature immediately — no blocking confirm. */
export declare function signAndSendTx(txBytes: ArrayBuffer): Promise<string>;
/** Poll until tx is confirmed on-chain or timeout. */
export declare function verifyTransactionSuccess(signature: string, timeoutMs?: number): Promise<boolean>;
export declare function getWalletBalanceSol(): Promise<number>;
