export type WsMessageHandler = (data: Record<string, unknown>) => void;
export type WsReconnectHandler = () => void;
export declare function isWsTradingStable(): boolean;
export declare function isTradeStreamAvailable(): boolean;
export declare function getTradingPausedUntil(): number;
export declare class PumpPortalWs {
    private ws;
    private subscribedMints;
    private pendingMints;
    private reconnectTimer;
    private running;
    private onMessage;
    private onReconnect;
    private hadConnectedBefore;
    constructor(onMessage: WsMessageHandler, onReconnect?: WsReconnectHandler);
    start(): void;
    stop(): void;
    clearSubscriptions(): void;
    private connect;
    private handleServerMessage;
    subscribeTokenTrade(mint: string): void;
    unsubscribeTokenTrade(mint: string): void;
    private sendTradeSub;
    private flushSubscriptions;
    private send;
    getStatus(): {
        connected: boolean;
        subscribedTokens: number;
        tradingPaused: boolean;
        tradeStreamAvailable: boolean;
    };
}
