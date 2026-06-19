import type { StrategyConfig } from "../config.js";
import type { TokenState } from "./types.js";

/** pump.fun ~1.25% per side + PumpPortal local ~0.5% per side */
const PUMP_FEE_PER_SIDE = 0.0125;
const PORTAL_FEE_PER_SIDE = 0.005;
const SOLANA_BASE_FEE = 0.000005;

/** Gross PnL from bonding-curve vSol since entry. */
export function estimateGrossPnlFromCurve(state: TokenState): number {
  if (!state.entryVSol || state.entryVSol <= 0) return 0;
  const exitV = state.latestVSol || state.entryVSol;
  return (exitV - state.entryVSol) / state.entryVSol;
}

/** Gross price move proxy from post-entry net buy flow on the curve. */
export function estimateGrossPnlPct(state: TokenState): number {
  if (!state.buyAt) return 0;

  const postEntryBuys = state.buys.filter((b) => (b.timestamp || 0) > state.buyAt!);
  const postEntrySells = state.sells.filter((s) => (s.timestamp || 0) > state.buyAt!);

  const buyFlow = postEntryBuys.reduce((s, b) => s + (b.solAmount || 0), 0);
  const sellFlow = postEntrySells.reduce((s, x) => s + (x.solAmount || 0), 0);
  const netFlow = buyFlow - sellFlow;

  const base = Math.max(
    state.buyAmountSol || 0.015,
    state.initialDevBuySol + 0.05,
    0.1
  );

  return netFlow / base;
}

/** Net executable PnL after fees, priority, and slippage estimate. */
export function estimateNetPnlPct(
  state: TokenState,
  cfg: StrategyConfig
): number {
  const position = state.buyAmountSol || cfg.TRADE_SIZE_SOL;
  if (position <= 0) return 0;

  const gross = estimateGrossPnlPct(state);
  const buyPriority = state.priorityFeeBuy ?? cfg.BASE_PRIORITY_FEE_SOL;
  const sellPriority = cfg.HOT_LAUNCH_PRIORITY_FEE_SOL;

  const protocolFees =
    position * (PUMP_FEE_PER_SIDE + PORTAL_FEE_PER_SIDE) * 2;
  const slippageCost =
    position * ((cfg.BUY_SLIPPAGE + cfg.SELL_SLIPPAGE) / 100) * 0.5;

  const totalCosts =
    buyPriority +
    sellPriority +
    protocolFees +
    slippageCost +
    SOLANA_BASE_FEE * 2;

  const grossSol = position * gross;
  const netSol = grossSol - totalCosts;
  return netSol / position;
}

/** Curve-based net PnL for exit decisions and trade records (no inflated slippage). */
export function computeExitPnl(state: TokenState, cfg: StrategyConfig): number {
  return estimateNetPnlFromCurve(state, cfg);
}

export function pnlSolFromPct(pnlPct: number, buyAmountSol: number): number {
  return pnlPct * buyAmountSol;
}

/** Curve-based net PnL using vSol movement since entry. */
export function estimateNetPnlFromCurve(
  state: TokenState,
  cfg: StrategyConfig
): number {
  if (!state.buyAt || !state.entryVSol) return 0;
  const position = state.buyAmountSol || cfg.TRADE_SIZE_SOL;
  const entryV = state.entryVSol;
  const exitV = state.latestVSol || entryV;
  if (entryV <= 0) return 0;

  const gross = (exitV - entryV) / entryV;
  const fees = estimateShadowFeeDragPct(cfg);
  return gross - fees;
}

export function getPostEntryBuys(state: TokenState, ourWallet: string) {
  if (!state.buyAt) return [];
  return state.buys.filter(
    (b) =>
      (b.timestamp || 0) > state.buyAt! + 80 &&
      b.traderPublicKey !== ourWallet &&
      b.traderPublicKey !== state.creator
  );
}

export function getPostEntrySells(state: TokenState, ourWallet: string) {
  if (!state.buyAt) return [];
  return state.sells.filter(
    (s) =>
      (s.timestamp || 0) > state.buyAt! + 80 &&
      s.traderPublicKey !== ourWallet
  );
}

export function postEntryBuySol(state: TokenState, ourWallet: string): number {
  return getPostEntryBuys(state, ourWallet).reduce(
    (s, b) => s + (b.solAmount || 0),
    0
  );
}

/** Fixed fee drag as fraction of position (for live PnL). */
export function estimateFeeDragPct(cfg: StrategyConfig): number {
  const position = cfg.TRADE_SIZE_SOL;
  const protocol = (PUMP_FEE_PER_SIDE + PORTAL_FEE_PER_SIDE) * 2;
  const priority =
    (cfg.BASE_PRIORITY_FEE_SOL + cfg.HOT_LAUNCH_PRIORITY_FEE_SOL + SOLANA_BASE_FEE * 2) /
    position;
  const slippage = ((cfg.BUY_SLIPPAGE + cfg.SELL_SLIPPAGE) / 100) * 0.5;
  return protocol + priority + slippage;
}

export interface FeeGateResult {
  skip: boolean;
  feePct: number;
  reason?: string;
}

/** v9 force-engage fee gate: strong setups trade when fee drag is within cap. */
export function shouldSkipForFees(
  cfg: StrategyConfig,
  lane: string,
  score: number,
  expectedGrossMove: number
): FeeGateResult {
  const feePct = estimateShadowFeeDragPct(cfg);
  const maxFee = cfg.MAX_FEE_PCT_ALLOWED ?? 0.12;
  if (feePct > maxFee) {
    return { skip: true, feePct, reason: "fee_pct_exceeds_max" };
  }

  const forceScore =
    lane === "create_snap"
      ? (cfg.CREATE_SNAP_FORCE_BUY_SCORE ?? 90)
      : lane === "fast_flow"
        ? (cfg.FAST_FLOW_FORCE_BUY_SCORE ?? 80)
        : lane === "follow_through"
          ? (cfg.FT_FORCE_BUY_SCORE ?? 75)
          : 100;

  if (score >= forceScore) {
    return { skip: false, feePct };
  }

  if (expectedGrossMove < feePct + 0.04) {
    return { skip: true, feePct, reason: "expected_gross_below_fee_buffer" };
  }

  return { skip: false, feePct };
}

/** Realistic fee drag for shadow research (no inflated slippage buffer). */
export function estimateShadowFeeDragPct(cfg: StrategyConfig): number {
  const position = cfg.TRADE_SIZE_SOL;
  const protocol = (PUMP_FEE_PER_SIDE + PORTAL_FEE_PER_SIDE) * 2;
  const priority =
    (cfg.BASE_PRIORITY_FEE_SOL + cfg.HOT_LAUNCH_PRIORITY_FEE_SOL + SOLANA_BASE_FEE * 2) /
    position;
  const slippage = cfg.SHADOW_SLIPPAGE_PCT / 100;
  return protocol + priority + slippage;
}
