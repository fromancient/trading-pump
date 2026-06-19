import { type QuoteAsset } from "./pump_parse.js";
export interface TradeEvent {
    txType: "buy" | "sell" | "create";
    mint: string;
    traderPublicKey?: string;
    solAmount?: number;
    tokenAmount?: number;
    timestamp?: number;
    signature?: string;
    vSol?: number;
    source?: "ws" | "poll_inferred";
}
export interface VSolSnapshot {
    at: number;
    vSol: number;
    ageMs: number;
}
export interface TokenState {
    mint: string;
    createdAt: number;
    creator: string;
    name: string;
    symbol: string;
    buys: TradeEvent[];
    sells: TradeEvent[];
    entered: boolean;
    sold: boolean;
    buySig?: string;
    buyAt?: number;
    buyAmountSol: number;
    tradeId?: number;
    entryScore?: number;
    entryReason?: string;
    entryVSol?: number;
    passAt?: number;
    buySentAt?: number;
    priorityFeeBuy?: number;
    subscribed: boolean;
    strategyPath: "snap" | "unknown_micro" | "candidate" | "event_pump" | "fast_pump" | "fast_flow" | "create_snap" | "follow_through" | "cashback" | "pumpswap" | "top_mover" | "liquid_momentum" | "migration_momentum" | null;
    followThroughQueued?: boolean;
    ftChecksScheduled?: boolean;
    maxHoldTimer?: ReturnType<typeof setTimeout>;
    entryFinalized?: boolean;
    localHighVSol?: number;
    emergencyExit?: boolean;
    initialDevBuySol: number;
    quoteAsset: QuoteAsset;
    initialVSol: number;
    latestVSol: number;
    vSolHistory: VSolSnapshot[];
    selling: boolean;
    exitInterval?: ReturnType<typeof setInterval>;
    firstExternalBuyAt?: number;
    firstExternalSellAt?: number;
    vSolAt(ageFromLaunchMs: number): number | null;
    externalBuysBefore(ageMs: number): TradeEvent[];
    externalSellsBefore(ageMs: number): TradeEvent[];
}
/** Infer buy/sell activity from bonding-curve polling when WS trades unavailable. */
export declare function recordPollTrade(state: TokenState, newVSol: number, prevVSol: number): void;
export declare function createTokenState(event: Record<string, unknown>): TokenState;
export declare function updateTokenState(state: TokenState, event: Record<string, unknown>): void;
