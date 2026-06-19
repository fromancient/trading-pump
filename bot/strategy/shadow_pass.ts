import { getConfig } from "../config.js";
import type { TokenState } from "./types.js";
import { fetchBondingCurveVSol } from "../data/bonding_curve_fetch.js";
import { estimateShadowFeeDragPct } from "./net_pnl.js";
import { recordCreatorObservation, promoteCreatorFromShadow } from "./creator_score.js";
import { pinForShadow, unpinShadow } from "./shadow_registry.js";
import { pushLog } from "../storage/logger.js";

export interface ShadowWindow {
  entry: number;
  exit: number;
  label: string;
  dynamic?: "first_external_buy" | "first_external_sell";
}

const FIXED_WINDOWS: ShadowWindow[] = [
  { entry: 100, exit: 800, label: "100ms→800ms" },
  { entry: 100, exit: 1500, label: "100ms→1500ms" },
  { entry: 100, exit: 2500, label: "100ms→2500ms" },
];

const DYNAMIC_WINDOWS: ShadowWindow[] = [
  { entry: 100, exit: 0, label: "100ms→first_external_buy", dynamic: "first_external_buy" },
  { entry: 100, exit: 0, label: "100ms→first_external_sell", dynamic: "first_external_sell" },
];

const FOREVER_SKIP = new Set([
  "spam_mint",
  "usdc_quote",
  "unknown_quote",
  "creator_blacklisted",
  "ws_unstable",
]);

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

function resolveExitAge(state: TokenState, w: ShadowWindow): number {
  if (w.dynamic === "first_external_buy" && state.firstExternalBuyAt) {
    return state.firstExternalBuyAt - state.createdAt;
  }
  if (w.dynamic === "first_external_sell" && state.firstExternalSellAt) {
    return state.firstExternalSellAt - state.createdAt;
  }
  return w.exit;
}

function vSolSourceAt(
  state: TokenState,
  ageMs: number
): { vSol: number; source: ShadowResult["entrySource"] | ShadowResult["exitSource"] } {
  const target = state.createdAt + ageMs;
  let best: { at: number; vSol: number; fromTrade: boolean } | null = null;

  for (const snap of state.vSolHistory) {
    if (snap.at <= target && (!best || snap.at > best.at)) {
      const fromTrade = snap.ageMs > 5;
      best = { at: snap.at, vSol: snap.vSol, fromTrade };
    }
  }

  if (best) {
    return {
      vSol: best.vSol,
      source: best.fromTrade ? "trade_event" : ageMs <= 100 ? "create_snapshot" : "flow_estimate",
    };
  }

  if (ageMs <= 100) {
    return { vSol: state.initialVSol, source: "create_snapshot" };
  }

  return {
    vSol: state.latestVSol || state.initialVSol,
    source: "flow_estimate",
  };
}

export function computeShadowResult(
  state: TokenState,
  entryAgeMs: number,
  exitAgeMs: number,
  exitRpcVSol?: number | null
): ShadowResult {
  const cfg = getConfig();
  const entry = vSolSourceAt(state, entryAgeMs);
  let exitSource: ShadowResult["exitSource"] = entry.source as ShadowResult["exitSource"];
  let exitV = entry.vSol;

  if (exitRpcVSol != null && exitRpcVSol > 0) {
    exitV = exitRpcVSol;
    exitSource = "rpc_fetch";
  } else {
    const exit = vSolSourceAt(state, exitAgeMs);
    exitV = exit.vSol;
    exitSource = exit.source as ShadowResult["exitSource"];
    if (exitSource === "flow_estimate" && state.buys.length + state.sells.length === 0) {
      exitSource = "latest_snapshot";
    }
  }

  const gross = entry.vSol > 0 ? (exitV - entry.vSol) / entry.vSol : 0;
  const fees = estimateShadowFeeDragPct(cfg);
  const buys = state.buys;
  const sells = state.sells;
  const allTrades = [...buys, ...sells].sort(
    (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
  );
  const uniqueBuyers = new Set(
    buys
      .filter((b) => b.source === "ws")
      .map((b) => b.traderPublicKey)
      .filter((k) => k && k !== state.creator)
  ).size;
  const wsEvents = allTrades.filter((t) => t.source === "ws").length;
  const pollEvents = allTrades.filter((t) => t.source === "poll_inferred").length;

  const firstTrade = allTrades[0];
  const lastTrade = allTrades[allTrades.length - 1];

  return {
    gross,
    fees,
    net: gross - fees,
    entryV: entry.vSol,
    exitV,
    entrySource: entry.source as ShadowResult["entrySource"],
    exitSource,
    tradeEvents: buys.length + sells.length,
    buyEvents: buys.length,
    sellEvents: sells.length,
    wsEvents,
    pollEvents,
    uniqueBuyers,
    firstTradeDelayMs: firstTrade?.timestamp
      ? firstTrade.timestamp - state.createdAt
      : null,
    lastTradeDelayMs: lastTrade?.timestamp ? lastTrade.timestamp - state.createdAt : null,
  };
}

function logShadow(
  state: TokenState,
  skipReason: string,
  w: ShadowWindow,
  r: ShadowResult
): void {
  const cfg = getConfig();
  const parts = [
    `Shadow ${state.symbol}:`,
    `skip=${skipReason}`,
    `window=${w.label}`,
    `entry_vsol=${r.entryV.toFixed(3)}`,
    `exit_vsol=${r.exitV.toFixed(3)}`,
    `entry_source=${r.entrySource}`,
    `exit_source=${r.exitSource}`,
    `gross=${(r.gross * 100).toFixed(2)}%`,
    `fees=${(r.fees * 100).toFixed(2)}%`,
    `net=${(r.net * 100).toFixed(2)}%`,
    `events=${r.tradeEvents}`,
    `ws=${r.wsEvents}`,
    `poll=${r.pollEvents}`,
    `buys=${r.buyEvents}`,
    `sells=${r.sellEvents}`,
    `unique_buyers=${r.uniqueBuyers}`,
  ];
  if (r.firstTradeDelayMs != null) {
    parts.push(`first_trade=${r.firstTradeDelayMs}ms`);
  }
  if (r.lastTradeDelayMs != null) {
    parts.push(`last_trade=${r.lastTradeDelayMs}ms`);
  }
  pushLog("info", parts.join(" "));

  if (cfg.LOG_REAL_EVENTS && r.wsEvents === 0 && r.pollEvents === 0) {
    pushLog(
      "warn",
      `Shadow ${state.symbol}: no activity captured — fund PumpPortal API (≥0.02 SOL) for WS trades`
    );
  } else if (cfg.LOG_REAL_EVENTS && r.wsEvents === 0 && r.pollEvents > 0) {
    pushLog(
      "info",
      `Shadow ${state.symbol}: curve poll inferred ${r.pollEvents} moves (WS trades unavailable)`
    );
  }
}

export function scheduleShadowPass(state: TokenState, skipReason: string, score = 0): void {
  const cfg = getConfig();
  if (!cfg.SHADOW_PASS_ENABLED || cfg.SHADOW_MODE === "off") return;
  if (cfg.NO_SHADOW_FOR_HARD_SKIP && FOREVER_SKIP.has(skipReason)) {
    pushLog("info", `hard_skip_no_shadow ${state.symbol}`, { reason: skipReason });
    return;
  }
  if (cfg.NO_SHADOW_FOR_GENERIC_NO_LANE_PASS && skipReason === "no_lane_pass") {
    return;
  }
  if (FOREVER_SKIP.has(skipReason)) {
    pushLog("info", `hard_skip_no_shadow ${state.symbol}`, { reason: skipReason });
    return;
  }

  const hardNoShadow = new Set([
    "spam_mint",
    "spam_symbol",
    "dev_buy_too_small",
    "creator_spam_launching",
    "hard_vsol_too_high",
    "no_metadata",
  ]);
  if (hardNoShadow.has(skipReason)) {
    pushLog("info", `hard_skip_no_shadow ${state.symbol}`, { reason: skipReason });
    return;
  }

  if (cfg.SHADOW_MODE === "sampled") {
    const nearPass = score >= cfg.SHADOW_ONLY_IF_SCORE_ABOVE;
    if (!nearPass && Math.random() > cfg.SHADOW_SAMPLE_RATE) return;
    pushLog(
      "info",
      nearPass ? `near_pass_shadow ${state.symbol}` : `sampled_shadow ${state.symbol}`,
      { skipReason, score }
    );
  }

  const maxExit = 2800;
  pinForShadow(state.mint, state, state.createdAt + maxExit + 5000);

  const windows = [...FIXED_WINDOWS];

  const runWindow = (w: ShadowWindow, delayMs: number) => {
    setTimeout(async () => {
      const s = state;
      if (!s) return;

      let exitAge = resolveExitAge(s, w);
      if (w.dynamic && exitAge <= 0) return;

      if (!w.dynamic && Date.now() - s.createdAt < w.exit) return;

      let rpcVSol: number | null = null;
      if (cfg.RPC_FALLBACK_STATE_FETCH) {
        const r = computeShadowResult(s, w.entry, exitAge);
        if (r.tradeEvents === 0 || r.entryV === r.exitV) {
          rpcVSol = await fetchBondingCurveVSol(s.mint);
        }
      }

      const result = computeShadowResult(s, w.entry, exitAge, rpcVSol);
      logShadow(s, skipReason, w, result);

      if (w.label === "100ms→1500ms") {
        recordCreatorObservation(s, skipReason, result);
        promoteCreatorFromShadow(s.creator, result.net);
      }
    }, delayMs);
  };

  for (const w of windows) {
    runWindow(w, w.exit + 300);
  }

  for (const w of DYNAMIC_WINDOWS) {
    const poll = () => {
      const s = state;
      if (!s) return;
      const exitAge = resolveExitAge(s, w);
      if (exitAge > 0) {
        runWindow(w, 50);
        return;
      }
      if (Date.now() - s.createdAt > maxExit) return;
      setTimeout(poll, 200);
    };
    setTimeout(poll, 400);
  }

  setTimeout(() => unpinShadow(state.mint), maxExit + 6000);
}
