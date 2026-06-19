import type { TokenState } from "./types.js";
export interface ShadowWindow {
    entry: number;
    exit: number;
    label: string;
    dynamic?: "first_external_buy" | "first_external_sell";
}
export interface ShadowResult {
    gross: number;
    fees: number;
    net: number;
    entryV: number;
    exitV: number;
    entrySource: "create_snapshot" | "trade_event" | "flow_estimate";
    exitSource: "trade_event" | "flow_estimate" | "rpc_fetch" | "latest_snapshot";
    tradeEvents: number;
    buyEvents: number;
    sellEvents: number;
    wsEvents: number;
    pollEvents: number;
    uniqueBuyers: number;
    firstTradeDelayMs: number | null;
    lastTradeDelayMs: number | null;
}
export declare function computeShadowResult(state: TokenState, entryAgeMs: number, exitAgeMs: number, exitRpcVSol?: number | null): ShadowResult;
export declare function scheduleShadowPass(state: TokenState, skipReason: string, score?: number): void;
