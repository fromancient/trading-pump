/**
 * Helius WebSocket stub for MVP.
 * Production: logsSubscribe / transactionSubscribe for faster confirmation.
 */
import { logger } from "../storage/logger.js";
export class HeliusWs {
    start() {
        logger.debug("Helius WS stub — using RPC polling for MVP");
    }
    stop() { }
    getStatus() {
        return { connected: false, stub: true };
    }
}
