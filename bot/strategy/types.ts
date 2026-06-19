import {
  parseDevBuySolFromCreate,
  parseTradeSolAmount,
  parseQuoteAsset,
  parseVSol,
  estimateVSolFromFlow,
  type QuoteAsset,
} from "./pump_parse.js";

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

function recordVSol(state: TokenState, vSol: number, at = Date.now()) {
  state.latestVSol = vSol;
  state.vSolHistory.push({ at, vSol, ageMs: at - state.createdAt });
}

/** Infer buy/sell activity from bonding-curve polling when WS trades unavailable. */
export function recordPollTrade(state: TokenState, newVSol: number, prevVSol: number): void {
  recordVSol(state, newVSol);
  const delta = newVSol - prevVSol;
  if (Math.abs(delta) < 0.001) return;

  const txType = delta > 0 ? "buy" : "sell";
  const trade: TradeEvent = {
    txType,
    mint: state.mint,
    solAmount: Math.abs(delta),
    timestamp: Date.now(),
    vSol: newVSol,
    source: "poll_inferred",
  };

  if (txType === "buy") {
    state.buys.push(trade);
    if (!state.firstExternalBuyAt) state.firstExternalBuyAt = trade.timestamp;
  } else {
    state.sells.push(trade);
    if (!state.firstExternalSellAt) state.firstExternalSellAt = trade.timestamp;
  }
}

export function createTokenState(event: Record<string, unknown>): TokenState {
  const creator = String(
    event.traderPublicKey || event.creator || event.user || ""
  );
  const initialDev = parseDevBuySolFromCreate(event);
  const quoteAsset = parseQuoteAsset(event);
  const initialVSol = parseVSol(event) ?? 30 + Math.max(initialDev, 0);
  const createdAt = Date.now();

  const state: TokenState = {
    mint: String(event.mint || ""),
    createdAt,
    creator,
    name: String(event.name || event.tokenName || ""),
    symbol: String(event.symbol || event.ticker || ""),
    buys: [],
    sells: [],
    entered: false,
    sold: false,
    subscribed: false,
    strategyPath: null,
    initialDevBuySol: initialDev,
    quoteAsset,
    buyAmountSol: 0,
    initialVSol,
    latestVSol: initialVSol,
    vSolHistory: [],
    selling: false,
    vSolAt(ageFromLaunchMs: number) {
      const target = this.createdAt + ageFromLaunchMs;
      let best: VSolSnapshot | null = null;
      for (const snap of this.vSolHistory) {
        if (snap.at <= target && (!best || snap.at > best.at)) best = snap;
      }
      if (best) return best.vSol;
      if (ageFromLaunchMs <= 50) return this.initialVSol;
      if (this.vSolHistory.length > 0) {
        const last = this.vSolHistory[this.vSolHistory.length - 1];
        if (last.at <= target) return last.vSol;
      }
      return this.latestVSol > 0 ? this.latestVSol : null;
    },
    externalBuysBefore(ageMs: number) {
      const cutoff = this.createdAt + ageMs;
      return this.buys.filter(
        (b) =>
          (b.timestamp || 0) <= cutoff &&
          b.traderPublicKey &&
          b.traderPublicKey !== this.creator
      );
    },
    externalSellsBefore(ageMs: number) {
      const cutoff = this.createdAt + ageMs;
      return this.sells.filter(
        (s) =>
          (s.timestamp || 0) <= cutoff &&
          s.traderPublicKey &&
          s.traderPublicKey !== this.creator
      );
    },
  };

  recordVSol(state, initialVSol, createdAt);
  return state;
}

export function updateTokenState(
  state: TokenState,
  event: Record<string, unknown>
): void {
  const txType = String(event.txType || "").toLowerCase();
  const vSol = parseVSol(event);
  const trade: TradeEvent = {
    txType: txType as TradeEvent["txType"],
    mint: state.mint,
    traderPublicKey: String(event.traderPublicKey || event.user || ""),
    solAmount: parseTradeSolAmount(event),
    tokenAmount: parseFloat(String(event.tokenAmount || event.tokens || 0)),
    timestamp: Date.now(),
    signature: String(event.signature || ""),
    vSol: vSol ?? undefined,
    source: "ws",
  };

  const effectiveVSol =
    vSol ?? estimateVSolFromFlow(state.latestVSol, trade.solAmount || 0, txType);
  if (effectiveVSol > 0) recordVSol(state, effectiveVSol);

  if (txType === "buy") {
    state.buys.push(trade);
    if (
      trade.traderPublicKey &&
      trade.traderPublicKey !== state.creator &&
      !state.firstExternalBuyAt
    ) {
      state.firstExternalBuyAt = trade.timestamp;
    }
  } else if (txType === "sell") {
    state.sells.push(trade);
    if (
      trade.traderPublicKey &&
      trade.traderPublicKey !== state.creator &&
      !state.firstExternalSellAt
    ) {
      state.firstExternalSellAt = trade.timestamp;
    }
  }
}
