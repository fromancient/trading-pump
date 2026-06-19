import { getConfig } from "../config.js";
import {
  fetchDexPairForMint,
  fetchLiquidSolanaPairs,
  type EnrichedPair,
} from "../data/dexscreener_api.js";
import { pushLog } from "../storage/logger.js";
import type { TokenState } from "./types.js";
import { createMatureTokenState } from "./reward_momentum_shared.js";
import {
  evaluateMigrationCandidate,
  isMigrationWalletStrategy,
  type MigrationEvent,
} from "./migration_wallet_momentum_v1.js";
import { isQuoteDiagnosticStrategy } from "./quote_diagnostic_v1.js";
import { isQuoteConfirmedStrategy } from "./quote_confirmed_momentum_v1.js";

export interface MigrationScannerDeps {
  tokenStates: Map<string, TokenState>;
  subscribedMints: Set<string>;
  migrations: Map<string, MigrationEvent>;
  onCandidate: (pair: EnrichedPair, migrationAgeMin: number, reason: string, score: number) => void;
  subscribe: (mint: string) => void;
}

let scannerTimer: ReturnType<typeof setInterval> | null = null;
const scannerStats = { scans: 0, migrations: 0, candidates: 0, subscribed: 0 };

export function getMigrationScannerStats() {
  return { ...scannerStats };
}

const migrationLogged = new Map<string, number>();
const MIGRATION_LOG_DEDUPE_MS = 600_000;

export function registerMigration(event: MigrationEvent, migrations: Map<string, MigrationEvent>): boolean {
  if (!event.mint || event.mint.length < 32) {
    pushLog("info", `REJECT migration_invalid_mint symbol=${event.symbol} len=${event.mint?.length || 0}`);
    return false;
  }
  const isNew = !migrations.has(event.mint);
  migrations.set(event.mint, event);
  if (isNew) {
    scannerStats.migrations++;
  }
  const lastLog = migrationLogged.get(event.mint) || 0;
  if (Date.now() - lastLog >= MIGRATION_LOG_DEDUPE_MS) {
    migrationLogged.set(event.mint, Date.now());
    pushLog(
      "info",
      `MIGRATION_CANDIDATE ${event.symbol} mint=${event.mint} pool=${event.pool || "unknown"}`
    );
  }
  return isNew;
}

export function startMigrationScanner(deps: MigrationScannerDeps): void {
  stopMigrationScanner();
  const cfg = getConfig();
  const interval = cfg.SCAN_INTERVAL_MS ?? 60_000;
  const instanceId = `mig-${Date.now()}-${process.pid}`;
  const run = () => void runMigrationScan(deps);
  run();
  scannerTimer = setInterval(run, interval);
  pushLog("info", `MIGRATION_SCANNER started instance=${instanceId} pid=${process.pid} interval=${interval}ms`);
}

export function stopMigrationScanner(): void {
  if (scannerTimer) {
    clearInterval(scannerTimer);
    scannerTimer = null;
  }
}

async function runMigrationScan(deps: MigrationScannerDeps): Promise<void> {
  const cfg = getConfig();
  if (
    !isMigrationWalletStrategy(cfg) &&
    !isQuoteDiagnosticStrategy(cfg) &&
    !isQuoteConfirmedStrategy(cfg)
  ) {
    return;
  }

  scannerStats.scans++;
  const now = Date.now();
  const candidates: { pair: EnrichedPair; ageMin: number; reason: string; score: number }[] = [];
  const seen = new Set<string>();

  for (const [mint, mig] of deps.migrations) {
    const ageMin = (now - mig.migratedAt) / 60_000;
    if (ageMin > (cfg.MIGRATION_AGE_MAX_MINUTES ?? 30)) {
      deps.migrations.delete(mint);
      continue;
    }
    const pair = await fetchDexPairForMint(mint);
    if (!pair) continue;
    const result = evaluateMigrationCandidate(pair, ageMin);
    if (result?.reason === "migration_candidate") {
      candidates.push({ pair, ageMin, reason: result.reason, score: result.score });
      seen.add(mint);
    }
  }

  const boosted = await fetchLiquidSolanaPairs(30);
  for (const pair of boosted) {
    if (!pair.mint || seen.has(pair.mint)) continue;
    if (!pair.graduated && !/pump/i.test(pair.dexId)) continue;
    const ageMin = pair.ageMinutes;
    if (ageMin < (cfg.MIGRATION_AGE_MIN_MINUTES ?? 1) || ageMin > (cfg.MIGRATION_AGE_MAX_MINUTES ?? 30)) continue;
    const result = evaluateMigrationCandidate(pair, ageMin);
    if (result?.reason === "migration_candidate") {
      seen.add(pair.mint);
      if (!deps.migrations.has(pair.mint)) {
        deps.migrations.set(pair.mint, {
          mint: pair.mint,
          symbol: pair.symbol,
          migratedAt: now - ageMin * 60_000,
        });
      }
      candidates.push({ pair, ageMin, reason: result.reason, score: result.score });
    }
  }

  const maxCandidates = cfg.MAX_MATURE_CANDIDATES ?? 12;
  for (const { pair, ageMin, reason, score } of candidates.slice(0, maxCandidates)) {
    scannerStats.candidates++;

    let state = deps.tokenStates.get(pair.mint);
    if (!state) {
      state = createMatureTokenState({
        mint: pair.mint,
        name: pair.symbol,
        symbol: pair.symbol,
        creator: "",
        created_timestamp: now - ageMin * 60_000,
        market_cap: pair.marketCapUsd,
        complete: true,
      });
      const ext = state as TokenState & { dexPair?: EnrichedPair; discoveredAt?: number; migrationAgeMin?: number };
      ext.dexPair = pair;
      ext.discoveredAt = now;
      ext.migrationAgeMin = ageMin;
      deps.tokenStates.set(pair.mint, state);
    } else {
      const ext = state as TokenState & { dexPair?: EnrichedPair; migrationAgeMin?: number };
      ext.dexPair = pair;
      ext.migrationAgeMin = ageMin;
    }

    if (!deps.subscribedMints.has(pair.mint) && deps.subscribedMints.size < maxCandidates) {
      deps.subscribe(pair.mint);
      deps.subscribedMints.add(pair.mint);
      scannerStats.subscribed++;
    }

    deps.onCandidate(pair, ageMin, reason, score);
  }
}
