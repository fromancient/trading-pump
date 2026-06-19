import { logger, pushLog } from "../storage/logger.js";
import { getConfig } from "../config.js";

const SOL_MINT = "So11111111111111111111111111111111111111112";

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  priceImpactPct: number;
  slippageBps: number;
  routePlan: unknown[];
  otherAmountThreshold?: string;
  swapMode?: string;
}

export interface JupiterQuoteResult {
  ok: boolean;
  quote?: JupiterQuote;
  priceImpactPct: number;
  outAmountTokens: number;
  error?: string;
  errorCode?: string;
  errorMessage?: string;
  routeCount?: number;
  httpStatus?: number;
  endpoint?: string;
}

export interface QuoteTestDetail extends JupiterQuoteResult {
  symbol: string;
  mint: string;
  amountLamports: number;
  slippageBps: number;
}

let lastHealthOk = false;
let lastHealthAt = 0;
let lastHealthError = "";

export function getJupiterQuoteHealth() {
  return { ok: lastHealthOk, at: lastHealthAt, error: lastHealthError };
}

function jupiterBaseUrl(): string {
  const cfg = getConfig() as ReturnType<typeof getConfig> & { JUPITER_API_BASE?: string };
  return cfg.JUPITER_API_BASE || "https://lite-api.jup.ag/swap/v1";
}

function parseImpact(raw: unknown): number {
  const n = typeof raw === "string" ? parseFloat(raw) : Number(raw);
  return Number.isFinite(n) ? Math.abs(n) : 999;
}

function extractFetchError(err: unknown): { code: string; message: string } {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: Error }).cause;
    const msg = err.message || "unknown";
    if (msg.includes("ENOTFOUND") || msg.includes("Could not resolve")) {
      return { code: "dns_failed", message: msg };
    }
    if (msg.includes("timeout") || err.name === "TimeoutError") {
      return { code: "timeout", message: msg };
    }
    if (cause?.message) return { code: "fetch_error", message: `${msg}: ${cause.message}` };
    return { code: "fetch_error", message: msg };
  }
  return { code: "fetch_error", message: String(err) };
}

function failResult(
  partial: Partial<JupiterQuoteResult> & { error: string; errorCode: string }
): JupiterQuoteResult {
  return {
    ok: false,
    priceImpactPct: 0,
    outAmountTokens: 0,
    routeCount: 0,
    errorMessage: partial.errorMessage || partial.error,
    ...partial,
  };
}

export async function fetchJupiterQuote(
  outputMint: string,
  solAmount: number,
  slippageBps = 100
): Promise<JupiterQuoteResult> {
  const mint = (outputMint || "").trim();
  if (!mint || mint.length < 32) {
    return failResult({
      error: "invalid_mint",
      errorCode: "invalid_mint",
      errorMessage: `mint too short len=${mint.length}`,
    });
  }
  if (mint === SOL_MINT) {
    return failResult({ error: "invalid_mint", errorCode: "invalid_mint", errorMessage: "sol_to_sol" });
  }

  const lamports = Math.max(1, Math.floor(solAmount * 1e9));
  const base = jupiterBaseUrl();
  const url =
    `${base}/quote?inputMint=${SOL_MINT}` +
    `&outputMint=${mint}&amount=${lamports}&slippageBps=${slippageBps}`;

  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    const bodyText = await res.text();
    let data: (JupiterQuote & { error?: string; errorCode?: string; errorMessage?: string }) | null =
      null;
    try {
      data = JSON.parse(bodyText) as JupiterQuote & { error?: string };
    } catch {
      lastHealthOk = false;
      lastHealthError = "invalid_json";
      return failResult({
        error: "invalid_json",
        errorCode: "invalid_json",
        errorMessage: bodyText.slice(0, 200),
        httpStatus: res.status,
        endpoint: base,
      });
    }

    if (!res.ok) {
      lastHealthOk = false;
      lastHealthError = data?.error || `http_${res.status}`;
      return failResult({
        error: data?.error || `http_${res.status}`,
        errorCode: data?.errorCode || `http_${res.status}`,
        errorMessage: data?.errorMessage || bodyText.slice(0, 200),
        httpStatus: res.status,
        endpoint: base,
      });
    }

    if (data?.error) {
      lastHealthOk = false;
      lastHealthError = data.error;
      return failResult({
        error: data.error,
        errorCode: data.errorCode || "api_error",
        errorMessage: data.errorMessage || data.error,
        httpStatus: res.status,
        endpoint: base,
      });
    }

    const impact = parseImpact(data.priceImpactPct);
    const out = Number(data.outAmount || 0);
    const routeCount = Array.isArray(data.routePlan) ? data.routePlan.length : 0;

    if (!out || out <= 0) {
      return failResult({
        error: "zero_output",
        errorCode: "zero_output",
        errorMessage: "Jupiter returned zero outAmount",
        routeCount,
        endpoint: base,
      });
    }

    if (impact >= 99) {
      return failResult({
        error: "route_broken",
        errorCode: "route_broken",
        errorMessage: `priceImpactPct=${impact}`,
        priceImpactPct: impact,
        routeCount,
        endpoint: base,
      });
    }

    lastHealthOk = true;
    lastHealthAt = Date.now();
    lastHealthError = "";

    return {
      ok: true,
      quote: { ...data, priceImpactPct: impact },
      priceImpactPct: impact,
      outAmountTokens: out,
      routeCount,
      endpoint: base,
    };
  } catch (err) {
    const { code, message } = extractFetchError(err);
    lastHealthOk = false;
    lastHealthError = message;
    logger.debug({ err, mint: mint.slice(0, 8) }, "Jupiter quote failed");
    return failResult({
      error: code,
      errorCode: code,
      errorMessage: message,
      endpoint: base,
    });
  }
}

export async function fetchJupiterSellQuote(
  inputMint: string,
  tokenAmount: number,
  slippageBps = 100
): Promise<JupiterQuoteResult> {
  const mint = (inputMint || "").trim();
  if (!mint || tokenAmount <= 0) {
    return failResult({ error: "invalid_input", errorCode: "invalid_input" });
  }
  const amount = Math.max(1, Math.floor(tokenAmount));
  const base = jupiterBaseUrl();
  const url =
    `${base}/quote?inputMint=${mint}` +
    `&outputMint=${SOL_MINT}&amount=${amount}&slippageBps=${slippageBps}`;

  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const t = await res.text();
      return failResult({
        error: `http_${res.status}`,
        errorCode: `http_${res.status}`,
        errorMessage: t.slice(0, 200),
        httpStatus: res.status,
        endpoint: base,
      });
    }
    const data = (await res.json()) as JupiterQuote & { error?: string };
    if (data.error) {
      return failResult({
        error: data.error,
        errorCode: "api_error",
        errorMessage: data.error,
        endpoint: base,
      });
    }
    const impact = parseImpact(data.priceImpactPct);
    return {
      ok: true,
      quote: data,
      priceImpactPct: impact,
      outAmountTokens: Number(data.outAmount || 0) / 1e9,
      routeCount: Array.isArray(data.routePlan) ? data.routePlan.length : 0,
      endpoint: base,
    };
  } catch (err) {
    const { code, message } = extractFetchError(err);
    return failResult({ error: code, errorCode: code, errorMessage: message, endpoint: base });
  }
}

export function logQuoteTest(symbol: string, mint: string, solAmount: number, result: JupiterQuoteResult) {
  const lamports = Math.max(1, Math.floor(solAmount * 1e9));
  const status = result.ok ? "success" : "fail";
  pushLog(
    "info",
    [
      "QUOTE_TEST",
      symbol,
      `mint=${mint}`,
      `inputMint=${SOL_MINT}`,
      `outputMint=${mint}`,
      `amountLamports=${lamports}`,
      `slippageBps=100`,
      `status=${status}`,
      `route_count=${result.routeCount ?? 0}`,
      `price_impact=${result.ok ? result.priceImpactPct.toFixed(4) : "null"}%`,
      `out_amount=${result.ok ? result.outAmountTokens : "null"}`,
      `error_code=${result.errorCode || "none"}`,
      `error_message=${result.errorMessage || result.error || "none"}`,
      `endpoint=${result.endpoint || jupiterBaseUrl()}`,
    ].join(" ")
  );
  pushLog(
    "info",
    `JUPITER_QUOTE_HEALTH ${result.ok ? "ok" : "fail"} last_error=${lastHealthError || "none"}`
  );
}

export async function runQuoteTest(
  symbol: string,
  mint: string,
  solAmount?: number
): Promise<QuoteTestDetail> {
  const cfg = getConfig();
  const size = solAmount ?? cfg.TRADE_SIZE_SOL ?? 0.01;
  const lamports = Math.max(1, Math.floor(size * 1e9));
  const result = await fetchJupiterQuote(mint, size, 100);
  logQuoteTest(symbol, mint, size, result);
  return { symbol, mint, amountLamports: lamports, slippageBps: 100, ...result };
}
