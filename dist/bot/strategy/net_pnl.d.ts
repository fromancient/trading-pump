import type { StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";
/** Gross PnL from bonding-curve vSol since entry. */
export declare function estimateGrossPnlFromCurve(state: TokenState): number;
/** Gross price move proxy from post-entry net buy flow on the curve. */
export declare function estimateGrossPnlPct(state: TokenState): number;
/** Net executable PnL after fees, priority, and slippage estimate. */
export declare function estimateNetPnlPct(state: TokenState, cfg: StrategyConfig): number;
/** Curve-based net PnL for exit decisions and trade records (no inflated slippage). */
export declare function computeExitPnl(state: TokenState, cfg: StrategyConfig): number;
export declare function pnlSolFromPct(pnlPct: number, buyAmountSol: number): number;
/** Curve-based net PnL using vSol movement since entry. */
export declare function estimateNetPnlFromCurve(state: TokenState, cfg: StrategyConfig): number;
export declare function getPostEntryBuys(state: TokenState, ourWallet: string): import("./types.js").TradeEvent[];
export declare function getPostEntrySells(state: TokenState, ourWallet: string): import("./types.js").TradeEvent[];
export declare function postEntryBuySol(state: TokenState, ourWallet: string): number;
/** Fixed fee drag as fraction of position (for live PnL). */
export declare function estimateFeeDragPct(cfg: StrategyConfig): number;
export interface FeeGateResult {
    skip: boolean;
    feePct: number;
    reason?: string;
}
/** v9 force-engage fee gate: strong setups trade when fee drag is within cap. */
export declare function shouldSkipForFees(cfg: StrategyConfig, lane: string, score: number, expectedGrossMove: number): FeeGateResult;
/** Realistic fee drag for shadow research (no inflated slippage buffer). */
export declare function estimateShadowFeeDragPct(cfg: StrategyConfig): number;
