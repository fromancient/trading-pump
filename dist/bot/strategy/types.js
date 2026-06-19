import { parseDevBuySolFromCreate, parseTradeSolAmount, parseQuoteAsset, parseVSol, estimateVSolFromFlow, } from "./pump_parse.js";
function recordVSol(state, vSol, at = Date.now()) {
    state.latestVSol = vSol;
    state.vSolHistory.push({ at, vSol, ageMs: at - state.createdAt });
}
/** Infer buy/sell activity from bonding-curve polling when WS trades unavailable. */
export function recordPollTrade(state, newVSol, prevVSol) {
    recordVSol(state, newVSol);
    const delta = newVSol - prevVSol;
    if (Math.abs(delta) < 0.001)
        return;
    const txType = delta > 0 ? "buy" : "sell";
    const trade = {
        txType,
        mint: state.mint,
        solAmount: Math.abs(delta),
        timestamp: Date.now(),
        vSol: newVSol,
        source: "poll_inferred",
    };
    if (txType === "buy") {
        state.buys.push(trade);
        if (!state.firstExternalBuyAt)
            state.firstExternalBuyAt = trade.timestamp;
    }
    else {
        state.sells.push(trade);
        if (!state.firstExternalSellAt)
            state.firstExternalSellAt = trade.timestamp;
    }
}
export function createTokenState(event) {
    const creator = String(event.traderPublicKey || event.creator || event.user || "");
    const initialDev = parseDevBuySolFromCreate(event);
    const quoteAsset = parseQuoteAsset(event);
    const initialVSol = parseVSol(event) ?? 30 + Math.max(initialDev, 0);
    const createdAt = Date.now();
    const state = {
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
        vSolAt(ageFromLaunchMs) {
            const target = this.createdAt + ageFromLaunchMs;
            let best = null;
            for (const snap of this.vSolHistory) {
                if (snap.at <= target && (!best || snap.at > best.at))
                    best = snap;
            }
            if (best)
                return best.vSol;
            if (ageFromLaunchMs <= 50)
                return this.initialVSol;
            if (this.vSolHistory.length > 0) {
                const last = this.vSolHistory[this.vSolHistory.length - 1];
                if (last.at <= target)
                    return last.vSol;
            }
            return this.latestVSol > 0 ? this.latestVSol : null;
        },
        externalBuysBefore(ageMs) {
            const cutoff = this.createdAt + ageMs;
            return this.buys.filter((b) => (b.timestamp || 0) <= cutoff &&
                b.traderPublicKey &&
                b.traderPublicKey !== this.creator);
        },
        externalSellsBefore(ageMs) {
            const cutoff = this.createdAt + ageMs;
            return this.sells.filter((s) => (s.timestamp || 0) <= cutoff &&
                s.traderPublicKey &&
                s.traderPublicKey !== this.creator);
        },
    };
    recordVSol(state, initialVSol, createdAt);
    return state;
}
export function updateTokenState(state, event) {
    const txType = String(event.txType || "").toLowerCase();
    const vSol = parseVSol(event);
    const trade = {
        txType: txType,
        mint: state.mint,
        traderPublicKey: String(event.traderPublicKey || event.user || ""),
        solAmount: parseTradeSolAmount(event),
        tokenAmount: parseFloat(String(event.tokenAmount || event.tokens || 0)),
        timestamp: Date.now(),
        signature: String(event.signature || ""),
        vSol: vSol ?? undefined,
        source: "ws",
    };
    const effectiveVSol = vSol ?? estimateVSolFromFlow(state.latestVSol, trade.solAmount || 0, txType);
    if (effectiveVSol > 0)
        recordVSol(state, effectiveVSol);
    if (txType === "buy") {
        state.buys.push(trade);
        if (trade.traderPublicKey &&
            trade.traderPublicKey !== state.creator &&
            !state.firstExternalBuyAt) {
            state.firstExternalBuyAt = trade.timestamp;
        }
    }
    else if (txType === "sell") {
        state.sells.push(trade);
        if (trade.traderPublicKey &&
            trade.traderPublicKey !== state.creator &&
            !state.firstExternalSellAt) {
            state.firstExternalSellAt = trade.timestamp;
        }
    }
}
