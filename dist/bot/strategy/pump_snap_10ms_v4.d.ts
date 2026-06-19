import { type StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";
export interface PumpSnapDecision {
    shouldEnter: boolean;
    reason: string;
    score: number;
    observeOnly: boolean;
    pending?: boolean;
    entryPath?: "event_pump";
}
export declare function isPumpSnapStrategy(cfg: StrategyConfig): boolean;
export declare function isOneShotSession(cfg: StrategyConfig): boolean;
export declare function isCycleOnePosition(cfg: StrategyConfig): boolean;
export declare function evaluatePumpSnapEntry(state: TokenState, opts: {
    wsStable: boolean;
    symbolOnCooldown: boolean;
    creatorOnCooldown: boolean;
    walletUnknown?: boolean;
}): PumpSnapDecision;
export type PumpSnapExitReason = "pump_sell_fast" | "pump_sell_extreme" | "dump_sell_fast" | "sell_pressure" | "no_pump_exit" | "vsol_rise_fast" | "vsol_rise_extreme" | "vsol_drop_from_high" | "sell_buy_ratio" | "whale_dump" | "time_exit" | "emergency_sell";
export interface PumpSnapExitDecision {
    shouldExit: boolean;
    reason: PumpSnapExitReason | null;
    grossPnl: number;
}
export declare function evaluatePumpSnapExit(state: TokenState): PumpSnapExitDecision;
