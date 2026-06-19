import { logger } from "../storage/logger.js";

export interface PumpFunCoin {
  mint: string;
  name: string;
  symbol: string;
  creator: string;
  created_timestamp: number;
  last_trade_timestamp?: number;
  market_cap?: number;
  usd_market_cap?: number;
  virtual_sol_reserves?: number;
  virtual_quote_reserves?: number;
  complete?: boolean;
  is_cashback_enabled?: boolean;
  raydium_pool?: string;
  pool_address?: string;
  protocol?: string;
  reply_count?: number;
  is_banned?: boolean;
  nsfw?: boolean;
}

export type CoinSort = "last_trade_timestamp" | "market_cap" | "created_timestamp";

export async function fetchPumpCoins(opts: {
  limit?: number;
  offset?: number;
  sort?: CoinSort;
  order?: "ASC" | "DESC";
}): Promise<PumpFunCoin[]> {
  const limit = opts.limit ?? 50;
  const offset = opts.offset ?? 0;
  const sort = opts.sort ?? "last_trade_timestamp";
  const order = opts.order ?? "DESC";

  const url =
    `https://frontend-api-v3.pump.fun/coins?offset=${offset}&limit=${limit}` +
    `&sort=${sort}&order=${order}&includeNsfw=false`;

  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as PumpFunCoin[];
    return Array.isArray(data) ? data : [];
  } catch (err) {
    logger.debug({ err }, "fetchPumpCoins failed");
    return [];
  }
}

export async function fetchPumpCoin(mint: string): Promise<PumpFunCoin | null> {
  if (!mint) return null;
  try {
    const res = await fetch(`https://frontend-api-v3.pump.fun/coins/${mint}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    return (await res.json()) as PumpFunCoin;
  } catch {
    return null;
  }
}

export function coinAgeMinutes(coin: PumpFunCoin, now = Date.now()): number {
  const ts = coin.created_timestamp || 0;
  if (!ts) return 0;
  return (now - ts) / 60_000;
}

export function coinVSol(coin: PumpFunCoin): number {
  const lamports = coin.virtual_sol_reserves ?? coin.virtual_quote_reserves ?? 0;
  if (lamports > 1_000_000) return lamports / 1e9;
  return lamports;
}

export function isGraduated(coin: PumpFunCoin): boolean {
  return !!(coin.complete || coin.raydium_pool || coin.pool_address);
}
