import type { StrategyConfig } from "../config.js";
import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
export type TradeRoute = "jupiter" | "pumpportal_local" | "pumpportal_lightning" | "pump_bonding";
export interface RoundTripCost {
    route: TradeRoute;
    buyPriceImpact: number;
    sellPriceImpact: number;
    poolFeePct: number;
    routeFeePct: number;
    priorityFeePct: number;
    slippageBufferPct: number;
    totalPct: number;
}
export declare function resolveTradeRoute(cfg: StrategyConfig): TradeRoute;
export declare function routeFeePerSide(route: TradeRoute): number;
export declare function poolFeePerSide(route: TradeRoute): number;
export declare function estimateRoundTripCost(cfg: StrategyConfig, buyQuote?: JupiterQuoteResult | null, sellImpactPct?: number): RoundTripCost;
export declare function estimateQuoteConfirmedRoundTripCost(cfg: StrategyConfig, buyQuote?: JupiterQuoteResult | null): RoundTripCost;
/** Legacy bonding-curve fee drag — do NOT use for liquid Jupiter routes */
export declare function estimateBondingCurveFeeDragPct(cfg: StrategyConfig): number;
export declare function estimateFeeForStrategy(cfg: StrategyConfig, buyQuote?: JupiterQuoteResult | null): number;
