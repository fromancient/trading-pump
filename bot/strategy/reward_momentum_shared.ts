import { getConfig, type StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";
import { estimateShadowFeeDragPct } from "./net_pnl.js";
import { estimateFeeForStrategy } from "./route_fees.js";
import { getPublicKeyString } from "../wallet.js";
import {
  estimateGrossPnlFromCurve,
  getPostEntryBuys,
  getPostEntrySells,
} from "./net_pnl.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { coinAgeMinutes, coinVSol, isGraduated } from "../data/pump_fun_api.js";
import { createTokenState } from "./types.js";

export type MatureStrategyType =
  | "cashback_reward_scalp_v1"
  | "pumpswap_momentum_v1"
  | "top_movers_pullback_v1";

export interface MatureDecision {
  shouldEnter: boolean;
  reason: string;
  score: number;
  observeOnly?: boolean;
  hardSkip?: boolean;
  entryPath?: string;
}

export interface Flow5m {
  buyCount: number;
  sellCount: number;
  uniqueBuyers: number;
  buySol: number;
  sellSol: number;
  sellRatio: number;
}

export function flow1m(state: TokenState): Flow5m {
  const cutoff = Date.now() - 60_000;
  const buys = state.buys.filter(
    (b) => (b.timestamp || 0) >= cutoff && b.traderPublicKey && b.traderPublicKey !== state.creator
  );
  const sells = state.sells.filter((s) => (s.timestamp || 0) >= cutoff);
  const uniqueBuyers = new Set(buys.map((b) => b.traderPublicKey).filter(Boolean)).size;
  const buySol = buys.reduce((s, b) => s + (b.solAmount || 0), 0);
  const sellSol = sells.reduce((s, x) => s + (x.solAmount || 0), 0);
  const total = buySol + sellSol;
  return {
    buyCount: buys.length,
    sellCount: sells.length,
    uniqueBuyers,
    buySol,
    sellSol,
    sellRatio: total > 0 ? sellSol / total : 0,
  };
}

export function estimateTotalFeePct(cfg = getConfig()): number {
  if (cfg.STRATEGY_TYPE === "pumpswap_liquidity_momentum_v2") {
    return estimateFeeForStrategy(cfg);
  }
  return estimateShadowFeeDragPct(cfg);
}

/** Rough VWAP proxy: avg vSol over last 5m vs current */
export function priceAbove5mVwap(state: TokenState): boolean {
  const cutoff = Date.now() - 5 * 60_000;
  const snaps = state.vSolHistory.filter((s) => s.at >= cutoff);
  if (snaps.length < 2) return state.latestVSol >= state.initialVSol;
  const avg = snaps.reduce((s, x) => s + x.vSol, 0) / snaps.length;
  return (state.latestVSol || state.initialVSol) >= avg * 0.998;
}

export function isMatureStrategy(cfg: StrategyConfig): boolean {
  return (
    cfg.STRATEGY_TYPE === "cashback_reward_scalp_v1" ||
    cfg.STRATEGY_TYPE === "pumpswap_momentum_v1" ||
    cfg.STRATEGY_TYPE === "top_movers_pullback_v1" ||
    cfg.STRATEGY_TYPE === "mature_momentum_cashback_v1" ||
    cfg.STRATEGY_TYPE === "pumpswap_liquidity_momentum_v2" ||
    cfg.STRATEGY_TYPE === "migration_wallet_momentum_v1"
  );
}

export function isCycleOnePositionMature(cfg: StrategyConfig): boolean {
  return isMatureStrategy(cfg);
}

export function flow5m(state: TokenState): Flow5m {
  const cutoff = Date.now() - 5 * 60_000;
  const buys = state.buys.filter(
    (b) => (b.timestamp || 0) >= cutoff && b.traderPublicKey && b.traderPublicKey !== state.creator
  );
  const sells = state.sells.filter((s) => (s.timestamp || 0) >= cutoff);
  const uniqueBuyers = new Set(buys.map((b) => b.traderPublicKey).filter(Boolean)).size;
  const buySol = buys.reduce((s, b) => s + (b.solAmount || 0), 0);
  const sellSol = sells.reduce((s, x) => s + (x.solAmount || 0), 0);
  const total = buySol + sellSol;
  return {
    buyCount: buys.length,
    sellCount: sells.length,
    uniqueBuyers,
    buySol,
    sellSol,
    sellRatio: total > 0 ? sellSol / total : 0,
  };
}

export function grossMoveSinceTracked(state: TokenState): number {
  const v0 = state.initialVSol;
  const v = state.latestVSol || v0;
  if (v0 <= 0) return 0;
  return (v - v0) / v0;
}

export function pullbackFromHigh(state: TokenState): number {
  const high = state.localHighVSol ?? state.latestVSol ?? state.initialVSol;
  const cur = state.latestVSol || high;
  if (high <= 0) return 0;
  return (high - cur) / high;
}

export function estimatedEdgeAfterFees(expectedGross: number, cfg = getConfig()): number {
  const fees = estimateShadowFeeDragPct(cfg);
  return expectedGross - fees;
}

export function passesFeeEdge(expectedGross: number, cfg = getConfig()): boolean {
  const fees = estimateShadowFeeDragPct(cfg);
  if (fees > (cfg.RM_MAX_FEE_PCT ?? 0.03)) return false;
  return estimatedEdgeAfterFees(expectedGross, cfg) >= (cfg.RM_MIN_EDGE_AFTER_FEES ?? 0.03);
}

export function createMatureTokenState(coin: PumpFunCoin): TokenState {
  const vSol = coinVSol(coin) || 30;
  const state = createTokenState({
    mint: coin.mint,
    name: coin.name,
    symbol: coin.symbol,
    creator: coin.creator,
    vSolInBondingCurve: vSol,
    txType: "create",
  });
  state.createdAt = coin.created_timestamp || state.createdAt;
  state.initialVSol = vSol;
  state.latestVSol = vSol;
  state.strategyPath = null;
  (state as TokenState & { discoveredAt?: number; marketCap?: number }).discoveredAt = Date.now();
  return state;
}

export interface MatureExitDecision {
  shouldExit: boolean;
  reason: string | null;
  grossPnl: number;
}

export function evaluateMatureExit(state: TokenState): MatureExitDecision {
  const cfg = getConfig();
  if (!state.buyAt || state.sold) {
    return { shouldExit: false, reason: null, grossPnl: 0 };
  }

  const gross = estimateGrossPnlFromCurve(state);
  const ageMs = Date.now() - state.buyAt;
  const entryV = state.entryVSol || state.initialVSol;
  const currentV = state.latestVSol || entryV;

  if (state.localHighVSol == null || currentV > state.localHighVSol) {
    state.localHighVSol = currentV;
  }

  const tp = cfg.RM_TAKE_PROFIT_PCT ?? 0.08;
  const tpMax = cfg.RM_TAKE_PROFIT_MAX_PCT ?? 0.1;
  const sl = -(cfg.RM_STOP_LOSS_PCT ?? 0.03);
  const trail = cfg.RM_TRAILING_STOP_PCT ?? 0.025;
  const maxHold = cfg.RM_MAX_HOLD_MS ?? 600_000;

  if (ageMs >= maxHold || state.emergencyExit) {
    return { shouldExit: true, reason: state.emergencyExit ? "max_hold_force" : "time_exit", grossPnl: gross };
  }
  if (gross >= tpMax) {
    return { shouldExit: true, reason: "take_profit_extreme", grossPnl: gross };
  }
  if (gross >= tp) {
    return { shouldExit: true, reason: "take_profit_fast", grossPnl: gross };
  }
  if (gross <= sl) {
    return { shouldExit: true, reason: "stop_loss", grossPnl: gross };
  }

  const high = state.localHighVSol || entryV;
  if (high > entryV && (high - currentV) / high >= trail) {
    return { shouldExit: true, reason: "trailing_drop", grossPnl: gross };
  }

  const flow = flow5m(state);
  if (flow.sellRatio > (cfg.RM_MAX_SELL_RATIO ?? 0.45) + 0.15) {
    return { shouldExit: true, reason: "sell_pressure", grossPnl: gross };
  }

  const ourWallet = getPublicKeyString();
  const postSells = getPostEntrySells(state, ourWallet);
  if (postSells.length > 0 && gross < 0.01) {
    return { shouldExit: true, reason: "sell_pressure", grossPnl: gross };
  }

  return { shouldExit: false, reason: null, grossPnl: gross };
}

export function baseMatureFilters(coin: PumpFunCoin, cfg = getConfig()): string | null {
  if (coin.is_banned || coin.nsfw) return "banned_or_nsfw";
  const ageMin = coinAgeMinutes(coin);
  if (ageMin < (cfg.MIN_TOKEN_AGE_MINUTES ?? 5)) return "too_young";
  if (!coin.mint?.endsWith("pump")) return "not_pump_mint";
  return null;
}

export { coinAgeMinutes, isGraduated };
