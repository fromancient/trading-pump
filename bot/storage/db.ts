import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";

const DB_PATH = path.resolve(process.cwd(), "data", "trades.db");

let db: Database.Database | null = null;

export interface TradeRecord {
  id?: number;
  mint: string;
  creator_wallet: string;
  token_name: string;
  symbol: string;
  created_time: number;
  entry_time_ms_after_launch: number;
  buy_signature: string | null;
  sell_signature: string | null;
  buy_amount_sol: number;
  sell_amount_sol: number | null;
  priority_fee_buy: number;
  priority_fee_sell: number | null;
  slippage_buy: number;
  slippage_sell: number | null;
  first_second_buy_count: number;
  first_second_sell_count: number;
  unique_buyers: number;
  largest_buyer_share: number;
  score: number;
  pnl_sol: number | null;
  pnl_percent: number | null;
  reason_for_entry: string;
  reason_for_exit: string | null;
  tx_failed: number;
  mode: string;
  created_at?: string;
}

export function getDb(): Database.Database {
  if (!db) {
    const dir = path.dirname(DB_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    initSchema(db);
  }
  return db;
}

function initSchema(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS trades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mint TEXT NOT NULL,
      creator_wallet TEXT,
      token_name TEXT,
      symbol TEXT,
      created_time INTEGER,
      entry_time_ms_after_launch INTEGER,
      buy_signature TEXT,
      sell_signature TEXT,
      buy_amount_sol REAL,
      sell_amount_sol REAL,
      priority_fee_buy REAL,
      priority_fee_sell REAL,
      slippage_buy REAL,
      slippage_sell REAL,
      first_second_buy_count INTEGER,
      first_second_sell_count INTEGER,
      unique_buyers INTEGER,
      largest_buyer_share REAL,
      score REAL,
      pnl_sol REAL,
      pnl_percent REAL,
      reason_for_entry TEXT,
      reason_for_exit TEXT,
      tx_failed INTEGER DEFAULT 0,
      mode TEXT DEFAULT 'observe',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS skipped_launches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mint TEXT NOT NULL,
      reason TEXT,
      score REAL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bot_stats (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);
}

export function insertTrade(trade: TradeRecord): number {
  const d = getDb();
  const stmt = d.prepare(`
    INSERT INTO trades (
      mint, creator_wallet, token_name, symbol, created_time,
      entry_time_ms_after_launch, buy_signature, sell_signature,
      buy_amount_sol, sell_amount_sol, priority_fee_buy, priority_fee_sell,
      slippage_buy, slippage_sell, first_second_buy_count, first_second_sell_count,
      unique_buyers, largest_buyer_share, score, pnl_sol, pnl_percent,
      reason_for_entry, reason_for_exit, tx_failed, mode
    ) VALUES (
      @mint, @creator_wallet, @token_name, @symbol, @created_time,
      @entry_time_ms_after_launch, @buy_signature, @sell_signature,
      @buy_amount_sol, @sell_amount_sol, @priority_fee_buy, @priority_fee_sell,
      @slippage_buy, @slippage_sell, @first_second_buy_count, @first_second_sell_count,
      @unique_buyers, @largest_buyer_share, @score, @pnl_sol, @pnl_percent,
      @reason_for_entry, @reason_for_exit, @tx_failed, @mode
    )
  `);
  const result = stmt.run(trade);
  return Number(result.lastInsertRowid);
}

export function updateTradeSell(
  id: number,
  fields: Partial<TradeRecord>
): void {
  const d = getDb();
  const sets: string[] = [];
  const params: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && k !== "id") {
      sets.push(`${k} = @${k}`);
      params[k] = v;
    }
  }
  if (!sets.length) return;
  d.prepare(`UPDATE trades SET ${sets.join(", ")} WHERE id = @id`).run(params);
}

export function insertSkipped(mint: string, reason: string, score: number) {
  getDb()
    .prepare("INSERT INTO skipped_launches (mint, reason, score) VALUES (?, ?, ?)")
    .run(mint, reason, score);
}

export function getRecentTrades(limit = 50): TradeRecord[] {
  return getDb()
    .prepare("SELECT * FROM trades ORDER BY id DESC LIMIT ?")
    .all(limit) as TradeRecord[];
}

export function getTradeStats() {
  const d = getDb();
  const row = d
    .prepare(
      `
    SELECT
      COUNT(*) as total_trades,
      SUM(CASE WHEN pnl_sol > 0 THEN 1 ELSE 0 END) as wins,
      SUM(CASE WHEN pnl_sol <= 0 AND pnl_sol IS NOT NULL THEN 1 ELSE 0 END) as losses,
      COALESCE(SUM(pnl_sol), 0) as net_pnl_sol,
      COALESCE(AVG(CASE WHEN pnl_sol > 0 THEN pnl_sol END), 0) as avg_win,
      COALESCE(AVG(CASE WHEN pnl_sol < 0 THEN pnl_sol END), 0) as avg_loss,
      SUM(tx_failed) as failed_tx
    FROM trades
    WHERE mode != 'observe'
  `
    )
    .get() as Record<string, number>;
  return row;
}

export function getObserveStats() {
  const d = getDb();
  const simulated = d
    .prepare(
      `
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN pnl_percent > 0 THEN 1 ELSE 0 END) as wins,
      COALESCE(AVG(pnl_percent), 0) as avg_pnl_pct
    FROM trades WHERE mode = 'observe' OR mode = 'paper'
  `
    )
    .get() as Record<string, number>;
  const skipped = d
    .prepare("SELECT COUNT(*) as c FROM skipped_launches")
    .get() as { c: number };
  return { ...simulated, skipped: skipped.c };
}
