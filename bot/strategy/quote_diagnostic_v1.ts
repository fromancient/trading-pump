import { getConfig } from "../config.js";
import { fetchDexPairForMint, type EnrichedPair } from "../data/dexscreener_api.js";
import { runQuoteTest } from "../data/jupiter_quote.js";
import { pushLog } from "../storage/logger.js";
import { shouldAnalyzeMint } from "./analysis_dedupe.js";

const quotedMints = new Set<string>();

export function isQuoteDiagnosticStrategy(cfg = getConfig()): boolean {
  if (cfg.STRATEGY_TYPE === "quote_confirmed_momentum_v1") return false;
  return cfg.STRATEGY_TYPE === "quote_diagnostic_v1" || cfg.ONLY_TEST_QUOTES === true;
}

export async function diagnoseLiquidCandidate(pair: EnrichedPair): Promise<void> {
  const cfg = getConfig();
  if (!shouldAnalyzeMint(pair.mint, cfg.STRATEGY_TYPE, 60_000)) return;

  const key = `quote:${pair.mint}`;
  if (quotedMints.has(key)) return;
  quotedMints.add(key);

  pushLog(
    "info",
    `QUOTE_CANDIDATE ${pair.symbol} mint=${pair.mint} liq=$${pair.liquidityUsd.toFixed(0)} vol5m=$${pair.volume5mUsd.toFixed(0)} trades=${pair.trades5m}`
  );

  const result = await runQuoteTest(pair.symbol, pair.mint);
  if (result.ok) {
    pushLog("info", `QUOTE_OK ${pair.symbol} mint=${pair.mint} impact=${result.priceImpactPct.toFixed(3)}% routes=${result.routeCount}`);
  } else {
    pushLog(
      "info",
      `REJECT quote_failed ${pair.symbol} mint=${pair.mint} code=${result.errorCode} msg=${result.errorMessage}`
    );
  }
}

export async function diagnoseMigrationCandidate(
  mint: string,
  symbol: string,
  pool?: string
): Promise<void> {
  const cfg = getConfig();
  if (!shouldAnalyzeMint(mint, "migration_quote", 60_000)) return;

  const fullMint = mint.trim();
  if (fullMint.length < 32) {
    pushLog("info", `REJECT invalid_mint ${symbol} mint=${mint} len=${fullMint.length}`);
    return;
  }

  pushLog(
    "info",
    `MIGRATION_QUOTE_TEST ${symbol} mint=${fullMint} pool=${pool || "unknown"} delay_elapsed=true`
  );

  const pair = await fetchDexPairForMint(fullMint);
  if (pair) {
    pushLog(
      "info",
      `DEX_DATA_HEALTH ok ${symbol} liq=$${pair.liquidityUsd.toFixed(0)} vol5m=$${pair.volume5mUsd.toFixed(0)}`
    );
  } else {
    pushLog("info", `DEX_DATA_HEALTH fail ${symbol} mint=${fullMint}`);
  }

  const result = await runQuoteTest(symbol, fullMint);
  if (result.ok) {
    pushLog("info", `MIGRATION_QUOTE_OK ${symbol} mint=${fullMint} impact=${result.priceImpactPct.toFixed(3)}%`);
  }
}

export function clearQuoteDiagnosticCache(): void {
  quotedMints.clear();
}
