import { Connection, VersionedTransaction, SendTransactionError, } from "@solana/web3.js";
import { getEnvConfig } from "../config.js";
import { getWallet } from "../wallet.js";
import { logger } from "../storage/logger.js";
import { recordFailedTx } from "../risk/limits.js";
let connection = null;
function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
export function getConnection() {
    if (!connection) {
        const { heliusRpcUrl } = getEnvConfig();
        connection = new Connection(heliusRpcUrl, {
            commitment: "confirmed",
            confirmTransactionInitialTimeout: 60_000,
        });
    }
    return connection;
}
/** Send signed tx and return signature immediately — no blocking confirm. */
export async function signAndSendTx(txBytes) {
    const wallet = getWallet();
    if (!wallet)
        throw new Error("Wallet not loaded");
    const conn = getConnection();
    const tx = VersionedTransaction.deserialize(new Uint8Array(txBytes));
    tx.sign([wallet]);
    const raw = tx.serialize();
    try {
        return await conn.sendRawTransaction(raw, {
            skipPreflight: true,
            maxRetries: 5,
            preflightCommitment: "processed",
        });
    }
    catch (err) {
        recordFailedTx();
        if (err instanceof SendTransactionError) {
            logger.error({ err: err.message, logs: err.logs }, "Send transaction failed");
        }
        throw err;
    }
}
/** Poll until tx is confirmed on-chain or timeout. */
export async function verifyTransactionSuccess(signature, timeoutMs = 25_000) {
    const conn = getConnection();
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const { value } = await conn.getSignatureStatuses([signature]);
        const status = value[0];
        if (status) {
            if (status.err)
                return false;
            if (status.confirmationStatus === "confirmed" ||
                status.confirmationStatus === "finalized") {
                return true;
            }
        }
        const tx = await conn.getTransaction(signature, {
            maxSupportedTransactionVersion: 0,
            commitment: "confirmed",
        });
        if (tx)
            return tx.meta?.err === null;
        await sleep(150);
    }
    return false;
}
export async function getWalletBalanceSol() {
    const wallet = getWallet();
    if (!wallet)
        return 0;
    const conn = getConnection();
    const lamports = await conn.getBalance(wallet.publicKey);
    return lamports / 1e9;
}
