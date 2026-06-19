import type { StrategyConfig } from "../config.js";
import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
import { validateJupiterQuote } from "./quote_validator.js";

export type TradeRoute = "jupiter" | "pumpportal_local" | "pumpportal_lightning" | "pump_bonding";

const SOLANA_BASE_FEE = 0.000005;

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

export function resolveTradeRoute(cfg: StrategyConfig): TradeRoute {
  const r = (cfg as StrategyConfig & { TRADE_ROUTE?: string }).TRADE_ROUTE;
  if (r === "pumpportal_lightning") return "pumpportal_lightning";
  if (r === "pumpportal_local") return "pumpportal_local";
  if (r === "pump_bonding") return "pump_bonding";
  return "jupiter";
}

export function routeFeePerSide(route: TradeRoute): number {
  switch (route) {
    case "pumpportal_lightning":
      return 0.01;
    case "pumpportal_local":
      return 0.005;
    case "pump_bonding":
      return 0.0125;
    case "jupiter":
    default:
      return 0;
  }
}

export function poolFeePerSide(route: TradeRoute): number {
  if (route === "pump_bonding") return 0;
  return 0.003;
}

export function estimateRoundTripCost(
  cfg: StrategyConfig,
  buyQuote?: JupiterQuoteResult | null,
  sellImpactPct?: number
): RoundTripCost {
  const route = resolveTradeRoute(cfg);
  const position = cfg.TRADE_SIZE_SOL || 0.01;

  let buyPriceImpact = 0;
  let sellPriceImpact = 0;

  if (route === "jupiter" && buyQuote?.ok) {
    const val = validateJupiterQuote(buyQuote, { maxImpactPct: 100 });
    const impactFrac = val.ok ? val.impactFrac : 1;
    buyPriceImpact = impactFrac;
    sellPriceImpact = impactFrac * 0.85;
  } else if (route !== "jupiter") {
    buyPriceImpact = (cfg.BUY_SLIPPAGE ?? 25) / 100 / 10;
    sellPriceImpact = (cfg.SELL_SLIPPAGE ?? 35) / 100 / 10;
  }

  const poolFee = poolFeePerSide(route) * 2;
  const routeFee = routeFeePerSide(route) * 2;
  const priorityFeePct =
    ((cfg.BUY_PRIORITY_FEE_SOL ?? 0.00003) +
      (cfg.SELL_PRIORITY_FEE_SOL ?? 0.00006) +
      SOLANA_BASE_FEE * 2) /
    position;
  const slippageBufferPct = (cfg as StrategyConfig & { LM_SLIPPAGE_BUFFER_PCT?: number }).LM_SLIPPAGE_BUFFER_PCT ?? 0.005;

  const totalPct = buyPriceImpact + sellPriceImpact + poolFee + routeFee + priorityFeePct + slippageBufferPct;

  return {
    route,
    buyPriceImpact,
    sellPriceImpact,
    poolFeePct: poolFee,
    routeFeePct: routeFee,
    priorityFeePct,
    slippageBufferPct,
    totalPct,
  };
}

export function estimateQuoteConfirmedRoundTripCost(
  cfg: StrategyConfig,
  buyQuote?: JupiterQuoteResult | null
): RoundTripCost {
  const position = cfg.TRADE_SIZE_SOL || 0.01;
  let buyPriceImpact = 0;
  let sellPriceImpact = 0;

  if (buyQuote?.ok) {
    const val = validateJupiterQuote(buyQuote, { maxImpactPct: 100 });
    const impact = val.ok ? val.impactFrac : 0.005;
    buyPriceImpact = impact;
    sellPriceImpact = impact * 1.15;
  }

  const priorityFeePct =
    ((cfg.BUY_PRIORITY_FEE_SOL ?? 0.00003) +
      (cfg.SELL_PRIORITY_FEE_SOL ?? 0.00006) +
      SOLANA_BASE_FEE * 2) /
    position;
  const slippageBufferPct = 0.004;

  const totalPct = buyPriceImpact + sellPriceImpact + priorityFeePct + slippageBufferPct;

  return {
    route: "jupiter",
    buyPriceImpact,
    sellPriceImpact,
    poolFeePct: 0,
    routeFeePct: 0,
    priorityFeePct,
    slippageBufferPct,
    totalPct,
  };
}

/** Legacy bonding-curve fee drag — do NOT use for liquid Jupiter routes */
export function estimateBondingCurveFeeDragPct(cfg: StrategyConfig): number {
  const position = cfg.TRADE_SIZE_SOL;
  const protocol = (0.0125 + 0.005) * 2;
  const priority =
    ((cfg.BASE_PRIORITY_FEE_SOL ?? 0.00005) + (cfg.HOT_LAUNCH_PRIORITY_FEE_SOL ?? 0.00008) + SOLANA_BASE_FEE * 2) /
    position;
  const slippage = (cfg.SHADOW_SLIPPAGE_PCT ?? 3) / 100;
  return protocol + priority + slippage;
}

export function estimateFeeForStrategy(cfg: StrategyConfig, buyQuote?: JupiterQuoteResult | null): number {
  if (
    cfg.STRATEGY_TYPE === "pumpswap_liquidity_momentum_v2" ||
    cfg.STRATEGY_TYPE === "migration_wallet_momentum_v1"
  ) {
    return estimateRoundTripCost(cfg, buyQuote?.ok ? buyQuote : null).totalPct;
  }
  return estimateBondingCurveFeeDragPct(cfg);
}
