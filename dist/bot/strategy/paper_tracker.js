import { getDb } from "../storage/db.js";
let peakEquity = 0;
let equity = 0;
function loadEquity() {
    const row = getDb()
        .prepare("SELECT value FROM bot_stats WHERE key = 'paper_equity'")
        .get();
    equity = row ? Number(row.value) || 0 : 0;
    peakEquity = equity;
}
export function recordPaperTradeResult(trade, exitPriceUsd, exitReason) {
    if (equity === 0 && peakEquity === 0)
        loadEquity();
    const pnlPct = trade.entryPriceUsd > 0 ? (exitPriceUsd - trade.entryPriceUsd) / trade.entryPriceUsd : 0;
    const grossSol = trade.sizeSol * pnlPct;
    const netSol = grossSol - trade.sizeSol * trade.roundTripCost;
    equity += netSol;
    if (equity > peakEquity)
        peakEquity = equity;
    const drawdown = peakEquity - equity;
    getDb()
        .prepare(`INSERT INTO trades (
        mint, creator_wallet, token_name, symbol, created_time, entry_time_ms_after_launch,
        buy_signature, sell_signature, buy_amount_sol, sell_amount_sol,
        priority_fee_buy, priority_fee_sell, slippage_buy, slippage_sell,
        first_second_buy_count, first_second_sell_count, unique_buyers, largest_buyer_share,
        score, pnl_sol, pnl_percent, reason_for_entry, reason_for_exit, tx_failed, mode
      ) VALUES (
        @mint, '', @symbol, @symbol, @entryAt, 0,
        'paper', 'paper', @sizeSol, @sizeSol,
        0, 0, 0, 0, 0, 0, 0, 0,
        @edge, @netSol, @pnlPct, @reason, @exitReason, 0, 'paper'
      )`)
        .run({
        mint: trade.mint,
        symbol: trade.symbol,
        entryAt: trade.entryAt,
        sizeSol: trade.sizeSol,
        edge: trade.edgeAfterFees,
        netSol,
        pnlPct,
        reason: trade.reason,
        exitReason,
    });
    getDb()
        .prepare(`INSERT INTO bot_stats (key, value) VALUES ('paper_equity', @v)
       ON CONFLICT(key) DO UPDATE SET value = @v`)
        .run({ v: String(equity) });
    getDb()
        .prepare(`INSERT INTO bot_stats (key, value) VALUES ('paper_max_drawdown', @v)
       ON CONFLICT(key) DO UPDATE SET value = CASE WHEN CAST(@v AS REAL) > CAST(value AS REAL) THEN @v ELSE value END`)
        .run({ v: String(drawdown) });
    return { pnlSol: netSol, pnlPct };
}
export function getPaperStats(cfg) {
    const row = getDb()
        .prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN pnl_sol > 0 THEN 1 ELSE 0 END) as wins,
      SUM(CASE WHEN pnl_sol < 0 THEN 1 ELSE 0 END) as losses,
      SUM(CASE WHEN pnl_sol = 0 OR pnl_sol IS NULL THEN 1 ELSE 0 END) as flat,
      COALESCE(SUM(pnl_sol), 0) as net_pnl_sol,
      COALESCE(AVG(CASE WHEN pnl_sol > 0 THEN pnl_sol END), 0) as avg_win,
      COALESCE(AVG(CASE WHEN pnl_sol < 0 THEN pnl_sol END), 0) as avg_loss
    FROM trades WHERE mode = 'paper'
  `)
        .get();
    const ddRow = getDb()
        .prepare("SELECT value FROM bot_stats WHERE key = 'paper_max_drawdown'")
        .get();
    const total = row.total || 0;
    const wins = row.wins || 0;
    const losses = row.losses || 0;
    const winRate = total > 0 ? wins / total : 0;
    const avgWin = row.avg_win || 0;
    const avgLoss = Math.abs(row.avg_loss || 0);
    const winLossRatio = avgLoss > 0 ? avgWin / avgLoss : wins > 0 ? 99 : 0;
    const required = cfg?.PAPER_TRADES_REQUIRED ?? 200;
    const minWinRate = cfg?.PAPER_MIN_WIN_RATE ?? 0.55;
    const minRatio = cfg?.PAPER_MIN_WIN_LOSS_RATIO ?? 1.4;
    const readyForLive = total >= required &&
        winRate >= minWinRate &&
        winLossRatio >= minRatio &&
        (row.net_pnl_sol || 0) > 0;
    return {
        total,
        wins,
        losses,
        flat: row.flat || 0,
        winRate,
        avgWin,
        avgLoss: row.avg_loss || 0,
        netPnlSol: row.net_pnl_sol || 0,
        maxDrawdownSol: ddRow ? Number(ddRow.value) || 0 : 0,
        readyForLive,
    };
}
export function isLiveTradingAllowed(cfg) {
    if (cfg.LIVE_TRADING_ENABLED === false)
        return false;
    const paper = getPaperStats(cfg);
    if ((paper.netPnlSol || 0) <= 0)
        return false;
    if (!cfg.PAPER_TRADING_REQUIRED)
        return paper.total >= 10;
    return paper.readyForLive;
}
