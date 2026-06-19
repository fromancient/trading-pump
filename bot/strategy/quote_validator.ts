import type { JupiterQuoteResult } from "../data/jupiter_quote.js";
import { pushLog } from "../storage/logger.js";

export interface QuoteValidation {
  ok: boolean;
  impactPct: number | null;
  impactFrac: number;
  reason?: string;
  routeBroken: boolean;
}

/** Normalize Jupiter priceImpactPct to percent (0.5 = 0.5%, 100 = 100%). */
export function normalizeImpactPct(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  if (raw > 0 && raw < 0.01) return raw * 100;
  return raw;
}

export function validateJupiterQuote(
  quote: JupiterQuoteResult | null,
  opts?: { maxImpactPct?: number; brokenThresholdPct?: number }
): QuoteValidation {
  const maxImpact = opts?.maxImpactPct ?? 2;
  const brokenAt = opts?.brokenThresholdPct ?? 50;

  if (!quote || !quote.ok) {
    return {
      ok: false,
      impactPct: null,
      impactFrac: 1,
      reason: quote?.error || "no_quote",
      routeBroken: false,
    };
  }

  const impactPct = normalizeImpactPct(quote.priceImpactPct);
  const impactFrac = impactPct / 100;

  if (impactPct >= 99 || impactPct >= brokenAt) {
    return {
      ok: false,
      impactPct,
      impactFrac,
      reason: "route_broken",
      routeBroken: true,
    };
  }

  if (impactPct >= 5) {
    return {
      ok: false,
      impactPct,
      impactFrac,
      reason: "quote_invalid",
      routeBroken: false,
    };
  }

  if (impactPct > maxImpact) {
    return {
      ok: false,
      impactPct,
      impactFrac,
      reason: "quote_impact_high",
      routeBroken: false,
    };
  }

  return { ok: true, impactPct, impactFrac, routeBroken: false };
}

export function computeRealisticEdge(
  expectedMovePct: number,
  roundTripCostPct: number,
  cashbackBonusPct = 0
): number {
  const move = Math.min(expectedMovePct, 0.12);
  return move + cashbackBonusPct - roundTripCostPct;
}

export function validateEdge(
  edge: number,
  symbol: string,
  maxEdgePct = 0.3
): { valid: boolean; reason?: string } {
  if (!Number.isFinite(edge)) {
    return { valid: false, reason: "edge_nan" };
  }
  if (edge > maxEdgePct) {
    pushLog(
      "info",
      `EDGE_INVALID ${symbol} edge=${(edge * 100).toFixed(2)}% max=${(maxEdgePct * 100).toFixed(0)}%`
    );
    return { valid: false, reason: "edge_invalid" };
  }
  return { valid: true };
}

export function logQuoteRejection(symbol: string, mint: string, validation: QuoteValidation) {
  if (validation.routeBroken) {
    pushLog(
      "info",
      `ROUTE_BROKEN ${symbol} mint=${mint.slice(0, 8)} impact=${validation.impactPct?.toFixed(2) ?? "?"}%`
    );
  } else if (validation.reason === "quote_invalid") {
    pushLog(
      "info",
      `REJECT quote_invalid ${symbol} mint=${mint.slice(0, 8)} impact=${validation.impactPct?.toFixed(2)}%`
    );
  }
}
