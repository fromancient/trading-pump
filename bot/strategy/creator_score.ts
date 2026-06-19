import { getDb } from "../storage/db.js";
import type { TokenState } from "./types.js";
import type { ShadowResult } from "./shadow_pass.js";
import { getConfig } from "../config.js";
import { pushLog } from "../storage/logger.js";

const creatorLaunchTimes = new Map<string, number[]>();

export type CreatorStatus =
  | "unknown"
  | "candidate"
  | "tradable"
  | "spam"
  | "dead"
  | "danger";

export function ensureCreatorScoreTable(): void {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS creator_scores (
      wallet TEXT PRIMARY KEY,
      score INTEGER DEFAULT 0,
      tokens_launched INTEGER DEFAULT 0,
      status TEXT DEFAULT 'unknown',
      positive_shadows INTEGER DEFAULT 0,
      negative_shadows INTEGER DEFAULT 0,
      live_stop_losses INTEGER DEFAULT 0,
      cooldown_until INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS creator_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      creator_wallet TEXT NOT NULL,
      mint TEXT NOT NULL,
      symbol TEXT,
      dev_buy_sol REAL,
      skip_reason TEXT,
      entry_vsol REAL,
      exit_vsol REAL,
      gross_pct REAL,
      net_pct REAL,
      trade_events INTEGER,
      external_buys INTEGER,
      unique_buyers INTEGER,
      observed_at TEXT DEFAULT (datetime('now'))
    );
  `);

  const cols = getDb()
    .prepare(`PRAGMA table_info(creator_scores)`)
    .all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has("status")) {
    getDb().exec(`ALTER TABLE creator_scores ADD COLUMN status TEXT DEFAULT 'unknown'`);
  }
  if (!names.has("positive_shadows")) {
    getDb().exec(`ALTER TABLE creator_scores ADD COLUMN positive_shadows INTEGER DEFAULT 0`);
  }
  if (!names.has("negative_shadows")) {
    getDb().exec(`ALTER TABLE creator_scores ADD COLUMN negative_shadows INTEGER DEFAULT 0`);
  }
  if (!names.has("live_stop_losses")) {
    getDb().exec(`ALTER TABLE creator_scores ADD COLUMN live_stop_losses INTEGER DEFAULT 0`);
  }
  if (!names.has("cooldown_until")) {
    getDb().exec(`ALTER TABLE creator_scores ADD COLUMN cooldown_until INTEGER DEFAULT 0`);
  }
}

export function recordCreatorLaunch(creator: string): void {
  if (!creator) return;
  ensureCreatorScoreTable();
  const cfg = getConfig();
  const now = Date.now();
  const times = creatorLaunchTimes.get(creator) || [];
  times.push(now);
  creatorLaunchTimes.set(
    creator,
    times.filter((t) => now - t < cfg.CREATOR_SPAM_WINDOW_MS)
  );

  getDb()
    .prepare(
      `INSERT INTO creator_scores (wallet, score, tokens_launched, status)
       VALUES (?, 0, 1, 'unknown')
       ON CONFLICT(wallet) DO UPDATE SET
         tokens_launched = tokens_launched + 1,
         updated_at = datetime('now')`
    )
    .run(creator);
}

export function getCreatorLaunchesInWindow(creator: string): number {
  if (!creator) return 0;
  const cfg = getConfig();
  const now = Date.now();
  const times = creatorLaunchTimes.get(creator) || [];
  return times.filter((t) => now - t < cfg.CREATOR_SPAM_WINDOW_MS).length;
}

/** @deprecated use getCreatorLaunchesInWindow */
export function getCreatorLaunchesLast10Min(creator: string): number {
  return getCreatorLaunchesInWindow(creator);
}

export function getCreatorStatus(creator: string): CreatorStatus {
  if (!creator) return "unknown";
  try {
    ensureCreatorScoreTable();
    const row = getDb()
      .prepare(`SELECT status FROM creator_scores WHERE wallet = ?`)
      .get(creator) as { status: string } | undefined;
    return (row?.status as CreatorStatus) || "unknown";
  } catch {
    return "unknown";
  }
}

/** Creator reputation 0–100. Unknown = 0 (observe-only). */
export function getCreatorScore(creator: string): number {
  if (!creator) return 0;
  try {
    ensureCreatorScoreTable();
    const row = getDb()
      .prepare(`SELECT score FROM creator_scores WHERE wallet = ?`)
      .get(creator) as { score: number } | undefined;
    return row?.score ?? 0;
  } catch {
    return 0;
  }
}

export function setCreatorScore(
  creator: string,
  score: number,
  status: CreatorStatus = "tradable"
): void {
  ensureCreatorScoreTable();
  getDb()
    .prepare(
      `INSERT INTO creator_scores (wallet, score, tokens_launched, status)
       VALUES (?, ?, 0, ?)
       ON CONFLICT(wallet) DO UPDATE SET
         score = ?,
         status = ?,
         updated_at = datetime('now')`
    )
    .run(creator, score, status, score, status);
}

export function recordCreatorObservation(
  state: TokenState,
  skipReason: string,
  result: ShadowResult
): void {
  if (!state.creator) return;
  ensureCreatorScoreTable();

  const externalBuys = state.externalBuysBefore(2500).length;

  getDb()
    .prepare(
      `INSERT INTO creator_observations (
        creator_wallet, mint, symbol, dev_buy_sol, skip_reason,
        entry_vsol, exit_vsol, gross_pct, net_pct,
        trade_events, external_buys, unique_buyers
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      state.creator,
      state.mint,
      state.symbol,
      state.initialDevBuySol,
      skipReason,
      result.entryV,
      result.exitV,
      result.gross * 100,
      result.net * 100,
      result.tradeEvents,
      externalBuys,
      result.uniqueBuyers
    );
}

export function promoteCreatorFromShadow(creator: string, netPct: number): void {
  if (!creator) return;
  const cfg = getConfig();
  ensureCreatorScoreTable();

  const positive = netPct > 0;
  getDb()
    .prepare(
      `UPDATE creator_scores SET
         positive_shadows = positive_shadows + ?,
         negative_shadows = negative_shadows + ?,
         updated_at = datetime('now')
       WHERE wallet = ?`
    )
    .run(positive ? 1 : 0, positive ? 0 : 1, creator);

  const row = getDb()
    .prepare(
      `SELECT score, status, positive_shadows, negative_shadows, tokens_launched
       FROM creator_scores WHERE wallet = ?`
    )
    .get(creator) as
    | {
        score: number;
        status: string;
        positive_shadows: number;
        negative_shadows: number;
        tokens_launched: number;
      }
    | undefined;

  if (!row) return;

  if (row.negative_shadows >= 3 && row.positive_shadows === 0) {
    setCreatorScore(creator, 0, "spam");
    return;
  }

  if (
    row.status === "unknown" &&
    row.positive_shadows >= cfg.CANDIDATE_POSITIVE_LAUNCHES
  ) {
    setCreatorScore(creator, cfg.CANDIDATE_CREATOR_SCORE, "candidate");
    return;
  }

  if (
    row.status === "candidate" &&
    row.positive_shadows >= cfg.CANDIDATE_POSITIVE_LAUNCHES + cfg.TRADABLE_POSITIVE_LAUNCHES
  ) {
    setCreatorScore(creator, cfg.CREATOR_SCORE_MIN, "tradable");
  }
}

export function isCreatorLossCooldown(creator: string): boolean {
  if (!creator) return false;
  ensureCreatorScoreTable();
  const row = getDb()
    .prepare(`SELECT cooldown_until FROM creator_scores WHERE wallet = ?`)
    .get(creator) as { cooldown_until: number } | undefined;
  return !!row?.cooldown_until && Date.now() < row.cooldown_until;
}

export function recordLiveTradeExit(
  creator: string,
  exitReason: string,
  pnlSol: number
): void {
  if (!creator) return;
  const cfg = getConfig();
  ensureCreatorScoreTable();

  if (exitReason === "stop_loss" || pnlSol < 0) {
    getDb()
      .prepare(
        `UPDATE creator_scores SET
           live_stop_losses = live_stop_losses + 1,
           cooldown_until = ?,
           updated_at = datetime('now')
         WHERE wallet = ?`
      )
      .run(Date.now() + cfg.CREATOR_COOLDOWN_AFTER_LOSS_MS, creator);

    const row = getDb()
      .prepare(`SELECT live_stop_losses, score, status FROM creator_scores WHERE wallet = ?`)
      .get(creator) as { live_stop_losses: number; score: number; status: string } | undefined;

    if (row && row.live_stop_losses >= cfg.DEMOTE_AFTER_STOP_LOSSES && row.score >= cfg.CREATOR_SCORE_MIN) {
      setCreatorScore(creator, cfg.CANDIDATE_CREATOR_SCORE, "candidate");
      pushLog("warn", `Creator demoted after ${row.live_stop_losses} stop-losses: ${creator.slice(0, 8)}…`);
    }
  } else if (pnlSol > 0) {
    getDb()
      .prepare(
        `UPDATE creator_scores SET live_stop_losses = 0, updated_at = datetime('now') WHERE wallet = ?`
      )
      .run(creator);
  }
}

export function getCreatorStats(creator: string) {
  ensureCreatorScoreTable();
  return getDb()
    .prepare(
      `SELECT wallet, score, status, tokens_launched, positive_shadows, negative_shadows
       FROM creator_scores WHERE wallet = ?`
    )
    .get(creator);
}

export function getTopCandidates(limit = 20) {
  ensureCreatorScoreTable();
  return getDb()
    .prepare(
      `SELECT wallet, score, status, tokens_launched, positive_shadows, negative_shadows
       FROM creator_scores
       WHERE status IN ('candidate', 'tradable')
       ORDER BY score DESC, positive_shadows DESC
       LIMIT ?`
    )
    .all(limit);
}
