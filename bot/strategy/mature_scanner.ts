import { getConfig } from "../config.js";
import { fetchPumpCoins, type PumpFunCoin } from "../data/pump_fun_api.js";
import { pushLog } from "../storage/logger.js";
import type { TokenState } from "./types.js";
import {
  createMatureTokenState,
  isMatureStrategy,
} from "./reward_momentum_shared.js";
import { evaluateCashbackCandidate } from "./cashback_reward_scalp_v1.js";
import { evaluatePumpswapCandidate } from "./pumpswap_momentum_v1.js";
import { evaluateTopMoverCandidate } from "./top_movers_pullback_v1.js";
import { evaluateMatureMomentumCandidate } from "./mature_momentum_cashback_v1.js";

export interface MatureScannerDeps {
  tokenStates: Map<string, TokenState>;
  marketCapSnapshots: Map<string, number>;
  subscribedMints: Set<string>;
  onCandidate: (coin: PumpFunCoin, reason: string, score: number) => void;
  subscribe: (mint: string) => void;
}

let scannerTimer: ReturnType<typeof setInterval> | null = null;
let scansSinceHour = 0;
let scanHourStart = Date.now();

const scannerStats = {
  scans: 0,
  candidates: 0,
  subscribed: 0,
  lastScanAt: 0,
};

export function getMatureScannerStats() {
  return { ...scannerStats };
}

export function startMatureScanner(deps: MatureScannerDeps): void {
  stopMatureScanner();
  const cfg = getConfig();
  const interval = cfg.SCAN_INTERVAL_MS ?? 60_000;

  const run = () => void runMatureScan(deps);
  run();
  scannerTimer = setInterval(run, interval);
  pushLog("info", `MATURE_SCANNER started interval=${interval}ms strategy=${cfg.STRATEGY_TYPE}`);
}

export function stopMatureScanner(): void {
  if (scannerTimer) {
    clearInterval(scannerTimer);
    scannerTimer = null;
  }
}

async function runMatureScan(deps: MatureScannerDeps): Promise<void> {
  const cfg = getConfig();
  if (!isMatureStrategy(cfg)) return;

  scannerStats.scans++;
  scannerStats.lastScanAt = Date.now();
  scansSinceHour++;
  if (Date.now() - scanHourStart > 3600_000) {
    pushLog("info", `SCAN_COST_ESTIMATE scans_last_hour=${scansSinceHour} api_calls≈${scansSinceHour * 2}`);
    scansSinceHour = 0;
    scanHourStart = Date.now();
  }

  const [active, movers] = await Promise.all([
    fetchPumpCoins({ limit: 60, sort: "last_trade_timestamp", order: "DESC" }),
    fetchPumpCoins({ limit: 60, sort: "market_cap", order: "DESC" }),
  ]);

  const seen = new Set<string>();
  const candidates: { coin: PumpFunCoin; reason: string; score: number }[] = [];

  for (const coin of active) {
    if (!coin.mint || seen.has(coin.mint)) continue;
    seen.add(coin.mint);

    let result = null;
    if (cfg.STRATEGY_TYPE === "mature_momentum_cashback_v1") {
      result = evaluateMatureMomentumCandidate(coin);
      if (result?.reason === "mature_momentum_candidate") {
        pushLog(
          "info",
          `MATURE_CANDIDATE ${coin.symbol} mint=${coin.mint.slice(0, 8)} mc=${(coin.market_cap || 0).toFixed(1)} cashback=${!!coin.is_cashback_enabled} age=${((Date.now() - (coin.created_timestamp || 0)) / 60_000).toFixed(0)}m`
        );
      }
    } else if (cfg.STRATEGY_TYPE === "cashback_reward_scalp_v1") {
      result = evaluateCashbackCandidate(coin);
      if (result?.reason === "cashback_candidate") {
        pushLog(
          "info",
          `CASHBACK_CANDIDATE ${coin.symbol} mint=${coin.mint.slice(0, 8)} mc=${(coin.market_cap || 0).toFixed(1)}`
        );
      }
    } else if (cfg.STRATEGY_TYPE === "pumpswap_momentum_v1") {
      result = evaluatePumpswapCandidate(coin);
      if (result?.reason === "pumpswap_candidate") {
        pushLog(
          "info",
          `PUMPSWAP_MOMENTUM_CANDIDATE ${coin.symbol} mint=${coin.mint.slice(0, 8)} graduated=${!!coin.complete}`
        );
      }
    }

    if (result && result.observeOnly && result.reason.includes("candidate")) {
      candidates.push({ coin, reason: result.reason, score: result.score });
    }
  }

  if (cfg.STRATEGY_TYPE === "top_movers_pullback_v1") {
    movers.forEach((coin, idx) => {
      if (!coin.mint || seen.has(coin.mint)) return;
      seen.add(coin.mint);
      const result = evaluateTopMoverCandidate(coin, idx + 1);
      if (result?.reason === "top_mover_candidate") {
        pushLog(
          "info",
          `TOP_MOVER_CANDIDATE ${coin.symbol} mint=${coin.mint.slice(0, 8)} rank=${idx + 1}`
        );
        candidates.push({ coin, reason: result.reason, score: result.score });
      }
    });
  }

  const maxCandidates = cfg.MAX_MATURE_CANDIDATES ?? 20;
  let subscribedThisScan = 0;
  for (const { coin, reason, score } of candidates.slice(0, maxCandidates)) {
    scannerStats.candidates++;
    const prevMc = deps.marketCapSnapshots.get(coin.mint);
    deps.marketCapSnapshots.set(coin.mint, coin.market_cap || 0);

    let state = deps.tokenStates.get(coin.mint);
    if (!state) {
      state = createMatureTokenState(coin);
      const ext = state as TokenState & { marketCap?: number; prevMarketCap?: number; pumpCoin?: PumpFunCoin };
      ext.marketCap = coin.market_cap;
      ext.prevMarketCap = prevMc;
      ext.pumpCoin = coin;
      deps.tokenStates.set(coin.mint, state);
    } else {
      state.latestVSol = state.latestVSol || state.initialVSol;
      const ext = state as TokenState & { marketCap?: number; prevMarketCap?: number; pumpCoin?: PumpFunCoin };
      ext.prevMarketCap = prevMc;
      ext.marketCap = coin.market_cap;
      ext.pumpCoin = coin;
    }

    if (!deps.subscribedMints.has(coin.mint) && deps.subscribedMints.size < maxCandidates) {
      deps.subscribe(coin.mint);
      deps.subscribedMints.add(coin.mint);
      subscribedThisScan++;
      scannerStats.subscribed++;
    }

    deps.onCandidate(coin, reason, score);
  }

  if (candidates.length > 0) {
    pushLog(
      "info",
      `MATURE_SCAN batch candidates=${candidates.length} new_subs=${subscribedThisScan} tracking=${deps.tokenStates.size}`
    );
  }
}
