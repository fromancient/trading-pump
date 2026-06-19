import WebSocket from "ws";
import { getEnvConfig, getConfig } from "../config.js";
import { logger, pushLog } from "../storage/logger.js";
let tradingPausedUntil = 0;
let tradeStreamAvailable = true;
let tradeFundingWarned = false;
export function isWsTradingStable() {
    return Date.now() >= tradingPausedUntil;
}
export function isTradeStreamAvailable() {
    return tradeStreamAvailable;
}
export function getTradingPausedUntil() {
    return tradingPausedUntil;
}
export class PumpPortalWs {
    ws = null;
    subscribedMints = new Set();
    pendingMints = [];
    reconnectTimer = null;
    running = false;
    onMessage;
    onReconnect = null;
    hadConnectedBefore = false;
    constructor(onMessage, onReconnect) {
        this.onMessage = onMessage;
        this.onReconnect = onReconnect ?? null;
    }
    start() {
        this.running = true;
        this.connect();
    }
    stop() {
        this.running = false;
        if (this.reconnectTimer)
            clearTimeout(this.reconnectTimer);
        this.ws?.close();
        this.ws = null;
    }
    clearSubscriptions() {
        this.subscribedMints.clear();
        this.pendingMints = [];
    }
    connect() {
        const { pumpPortalApiKey } = getEnvConfig();
        const url = pumpPortalApiKey
            ? `wss://pumpportal.fun/api/data?api-key=${pumpPortalApiKey}`
            : "wss://pumpportal.fun/api/data";
        logger.info("Connecting to PumpPortal WebSocket");
        this.ws = new WebSocket(url);
        this.ws.on("open", () => {
            logger.info("PumpPortal WebSocket connected");
            pushLog("info", "PumpPortal WS connected");
            if (this.hadConnectedBefore) {
                const pauseMs = getConfig().WS_PAUSE_AFTER_RECONNECT_MS;
                tradingPausedUntil = Date.now() + pauseMs;
                pushLog("warn", `WS reconnected — trading paused ${pauseMs}ms`);
                this.onReconnect?.();
            }
            this.hadConnectedBefore = true;
            const cfg = getConfig();
            const subscribeFresh = cfg.SUBSCRIBE_NEW_TOKEN_FEED !== false && cfg.TRADE_FRESH_LAUNCHES !== false;
            if (subscribeFresh) {
                this.send({ method: "subscribeNewToken" });
            }
            else {
                pushLog("info", "WS fresh-launch feed disabled (mature mode)");
            }
            if (cfg.USE_PUMPPORTAL_MIGRATION_FEED !== false &&
                (cfg.STRATEGY_TYPE === "migration_wallet_momentum_v1" ||
                    cfg.STRATEGY_TYPE === "quote_diagnostic_v1" ||
                    cfg.STRATEGY_TYPE === "quote_confirmed_momentum_v1")) {
                this.send({ method: "subscribeMigration" });
                pushLog("info", "WS migration feed subscribed");
            }
            this.flushSubscriptions();
        });
        this.ws.on("message", (raw) => {
            try {
                const data = JSON.parse(raw.toString());
                this.handleServerMessage(data);
                if (!data.txType && !data.message) {
                    this.onMessage(data);
                    return;
                }
                if (data.txType)
                    this.onMessage(data);
            }
            catch (err) {
                logger.warn({ err }, "Failed to parse WS message");
            }
        });
        this.ws.on("close", () => {
            logger.warn("PumpPortal WebSocket closed");
            pushLog("warn", "PumpPortal WS disconnected");
            if (this.running) {
                this.reconnectTimer = setTimeout(() => this.connect(), 3000);
            }
        });
        this.ws.on("error", (err) => {
            logger.error({ err }, "PumpPortal WebSocket error");
        });
    }
    handleServerMessage(data) {
        const msg = String(data.message || "");
        if (!msg)
            return;
        if (msg.includes("subscribeTokenTrade") && msg.includes("0.02 SOL")) {
            tradeStreamAvailable = false;
            if (!tradeFundingWarned) {
                tradeFundingWarned = true;
                pushLog("warn", "PumpPortal trade stream unavailable — fund API key with ≥0.02 SOL for real trade events; using curve polling fallback");
            }
        }
        if (msg.includes("Successfully subscribed")) {
            logger.debug({ msg }, "PumpPortal ack");
        }
    }
    subscribeTokenTrade(mint) {
        if (this.subscribedMints.has(mint))
            return;
        this.subscribedMints.add(mint);
        this.pendingMints.push(mint);
        this.flushSubscriptions();
        setTimeout(() => this.sendTradeSub([mint]), 150);
        setTimeout(() => this.sendTradeSub([mint]), 600);
    }
    unsubscribeTokenTrade(mint) {
        if (!this.subscribedMints.has(mint))
            return;
        this.subscribedMints.delete(mint);
        this.send({ method: "unsubscribeTokenTrade", keys: [mint] });
    }
    sendTradeSub(mints) {
        if (!tradeStreamAvailable)
            return;
        this.send({ method: "subscribeTokenTrade", keys: mints });
    }
    flushSubscriptions() {
        if (!this.subscribedMints.size)
            return;
        const batch = [...this.subscribedMints].slice(-40);
        this.sendTradeSub(batch);
        this.pendingMints = [];
    }
    send(payload) {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(payload));
        }
    }
    getStatus() {
        return {
            connected: this.ws?.readyState === WebSocket.OPEN,
            subscribedTokens: this.subscribedMints.size,
            tradingPaused: !isWsTradingStable(),
            tradeStreamAvailable,
        };
    }
}
