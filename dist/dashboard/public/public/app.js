const STRATEGIES = [
  {
    id: "quote_confirmed_momentum_v1",
    label: "Quote Confirmed Paper",
    short: "Paper trade",
    hint: "Full pipeline: quote → signal → PAPER_BUY → monitor → PAPER_SELL. Live disabled until paper EV+.",
  },
  {
    id: "quote_diagnostic_v1",
    label: "Quote Diagnostic",
    short: "Diagnostics",
    hint: "Tests Jupiter quotes only — no trading. Use to verify QUOTE_OK before paper mode.",
  },
];

const STRATEGY_FIELDS = {
  quote_confirmed_momentum_v1: [
    { key: "TRADE_SIZE_SOL", label: "Paper size (SOL)", step: 0.001 },
    { key: "SCAN_INTERVAL_MS", label: "Scanner interval (ms)", step: 1000 },
    { key: "QCM_MIN_LIQUIDITY_USD", label: "Min liquidity (USD)", step: 1000 },
    { key: "QCM_MIN_VOLUME_5M_USD", label: "Min vol 5m (USD)", step: 1000 },
    { key: "QCM_MIN_TRADES_5M", label: "Min trades 5m", step: 1 },
    { key: "QCM_MAX_QUOTE_IMPACT_PCT", label: "Max quote impact %", step: 0.1, hint: "1.0 = 1%" },
    { key: "QCM_MIN_SIGNAL_SCORE", label: "Min signal score", step: 5 },
    { key: "QCM_MIN_SCAN_APPEARANCES", label: "Min scan appearances", step: 1, hint: "2 = seen twice before buy" },
    { key: "QCM_MIN_BUYER_RATIO", label: "Min buyer/seller ratio", step: 0.05 },
    { key: "QCM_TP1_PCT", label: "TP1", step: 0.01, hint: "0.05 = +5% (must clear fees)" },
    { key: "QCM_STOP_LOSS_PCT", label: "Stop loss", step: 0.005, hint: "0.025 = -2.5%" },
    { key: "QCM_MAX_HOLD_MS", label: "Max hold (ms)", step: 1000, hint: "420000 = 7 min" },
  ],
  quote_diagnostic_v1: [
    { key: "SCAN_INTERVAL_MS", label: "Scanner interval (ms)", step: 1000 },
    { key: "JUPITER_API_BASE", label: "Jupiter API base", step: 1 },
    { key: "MIGRATION_INDEX_DELAY_MS", label: "Migration quote delay (ms)", step: 1000 },
  ],
};

let logSince = 0;
let currentStrategy = "quote_confirmed_momentum_v1";
let logFilter = "all";

function fmtPct(p) {
  if (p == null || Number.isNaN(p)) return "—";
  const v = p * 100;
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function fmtSol(s) {
  if (s == null || Number.isNaN(s)) return "—";
  return `${s >= 0 ? "+" : ""}${Number(s).toFixed(4)}`;
}

function fmtStrategyName(id) {
  return STRATEGIES.find((s) => s.id === id)?.label || id.replace(/_/g, " ");
}

function tradeResult(t) {
  if (t.tx_failed) return "failed";
  if (!t.reason_for_exit) return "open";
  if (t.pnl_sol == null) return t.reason_for_exit;
  if (t.pnl_sol > 0) return "win";
  if (t.pnl_sol < 0) return "loss";
  return "flat";
}

function logCategory(msg) {
  if (/QUOTE_TEST|QUOTE_OK|QUOTE_CANDIDATE|MIGRATION_QUOTE|LIQUID_CANDIDATE/.test(msg)) return "candidate";
  if (/SIGNAL_SCORE|SIGNAL_PASS|SIGNAL_REJECT/.test(msg)) return "analysis";
  if (/PAPER_BUY|PAPER_SELL|PAPER_MARK|PAPER_EXIT/.test(msg)) return "trade";
  if (/MATURE_SCAN|SCAN_COST/.test(msg)) return "candidate";
  return "other";
}

function logClass(msg) {
  const cat = logCategory(msg);
  if (cat === "trade" && /BUY_SENT/.test(msg)) return "log-buy";
  if (cat === "trade" && /SELL_OK|take_profit/.test(msg)) return "log-sell-win";
  if (cat === "trade" && /stop_loss|failed/.test(msg)) return "log-sell-loss";
  if (cat === "reject") return "log-reject";
  if (cat === "edge" || /MATURE_MOMENTUM_PASS/.test(msg)) return "log-pass";
  if (cat === "analysis") return "log-analysis";
  if (cat === "candidate") return "log-candidate";
  return "";
}

function parseLogDetail(msg) {
  const parts = msg.split(" ").filter(Boolean);
  const kv = {};
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i > 0) kv[p.slice(0, i)] = p.slice(i + 1);
  }
  return kv;
}

function renderLogLine(l) {
  const msg = l.msg || "";
  const cat = logCategory(msg);
  if (logFilter !== "all" && logFilter !== cat && !(logFilter === "edge" && /EDGE_AFTER_FEES|MATURE_MOMENTUM_PASS/.test(msg))) {
    return "";
  }
  const cls = logClass(msg);
  const kv = parseLogDetail(msg);
  const detail =
    kv.edge || kv.buyers_5m || kv.unique_5m || kv.sell_ratio
      ? `<span class="log-kv">${[kv.edge && `edge ${kv.edge}`, kv.buyers_5m && `buyers ${kv.buyers_5m}`, kv.unique_5m && `uniq ${kv.unique_5m}`, kv.sell_ratio && `sell ${kv.sell_ratio}`].filter(Boolean).join(" · ")}</span>`
      : "";
  return `<div class="log-line ${cls}" data-cat="${cat}"><span class="log-ts">${(l.ts || "").slice(11, 19)}</span><span class="log-msg">${escapeHtml(msg)}</span>${detail}</div>`;
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  return r.json();
}

function buildStrategyButtons(active) {
  document.getElementById("strategy-buttons").innerHTML = STRATEGIES.map(
    (s) => `
    <button type="button" class="strategy-btn ${s.id === active ? "active" : ""}" data-strategy="${s.id}">
      <span class="sb-label">${s.label}</span>
      <span class="sb-tag">${s.short}</span>
    </button>`
  ).join("");
  document.querySelectorAll(".strategy-btn").forEach((btn) => {
    btn.onclick = () => selectStrategy(btn.dataset.strategy);
  });
}

function selectStrategy(id) {
  currentStrategy = id;
  document.querySelectorAll(".strategy-btn").forEach((b) => b.classList.toggle("active", b.dataset.strategy === id));
  const s = STRATEGIES.find((x) => x.id === id);
  document.getElementById("strategy-hint").textContent = s?.hint || "";
  document.getElementById("strategy-subtitle").textContent = s?.label || id;
  api("/api/config").then((d) => buildForm(d.config || {}));
}

function buildForm(cfg) {
  const fields = STRATEGY_FIELDS[currentStrategy] || STRATEGY_FIELDS.quote_confirmed_momentum_v1;
  document.getElementById("cfg-form").innerHTML = fields
    .map(
      (f) => `
    <label title="${f.hint || ""}">
      ${f.label}
      <input name="${f.key}" type="number" step="${f.step}" value="${cfg[f.key] ?? ""}" />
    </label>`
    )
    .join("");
}

async function refresh() {
  const d = await api("/api/status");
  const bot = d.bot;
  const cfg = d.config || {};
  const mature = bot.mature || {};
  const scanner = mature.scanner || {};
  currentStrategy = cfg.STRATEGY_TYPE || currentStrategy;
  buildStrategyButtons(currentStrategy);
  const s = STRATEGIES.find((x) => x.id === currentStrategy);
  document.getElementById("strategy-hint").textContent = s?.hint || "";
  document.getElementById("strategy-subtitle").textContent = s?.label || currentStrategy;

  document.getElementById("bot-status").textContent = `${bot.status} · ${bot.mode || "—"}`;
  document.getElementById("bot-status").className = "pill " + (bot.status === "running" ? "running" : "stopped");

  const ws = bot.ws || {};
  let wsLabel = "ws off";
  if (ws.connected) {
    if (ws.tradeStreamAvailable === false) wsLabel = "ws poll";
    else if (ws.tradingPaused) wsLabel = "ws pause";
    else wsLabel = `ws · ${ws.subscribedTokens || 0} subs`;
  }
  document.getElementById("ws-status").textContent = wsLabel;
  document.getElementById("ws-status").className = "pill " + (ws.connected ? "connected" : "");

  const paper = mature.paper || {};
  const qcm = mature.quoteConfirmed || {};
  const liveOk = mature.liveAllowed;

  document.getElementById("cashback-pill").textContent = liveOk ? "live gate ✓" : `paper ${paper.total || 0}/${cfg.PAPER_TRADES_REQUIRED || 200}`;
  document.getElementById("cashback-pill").className = "pill " + (liveOk ? "running" : "warn");

  const bal = d.env.walletBalanceSol;
  document.getElementById("wallet-pill").textContent =
    bal != null ? `${bal.toFixed(4)} SOL` : d.env.hasWallet ? "wallet ok" : "no wallet";

  const winRate =
    d.stats?.total_trades > 0 ? Math.round(((d.stats.wins || 0) / d.stats.total_trades) * 100) : null;
  const risk = d.risk || {};

  document.getElementById("hero-metrics").innerHTML = `
    <div class="metric main">
      <div class="metric-val ${(paper.netPnlSol || 0) >= 0 ? "pos" : "neg"}">${fmtSol(paper.netPnlSol)}</div>
      <div class="metric-lbl">Paper net PnL</div>
    </div>
    <div class="metric">
      <div class="metric-val">${paper.total || 0}/${cfg.PAPER_TRADES_REQUIRED || 200}</div>
      <div class="metric-lbl">Paper trades</div>
    </div>
    <div class="metric">
      <div class="metric-val">${paper.winRate != null ? Math.round(paper.winRate * 100) + "%" : "—"}</div>
      <div class="metric-lbl">Paper win rate</div>
    </div>
    <div class="metric">
      <div class="metric-val">${liveOk ? "YES" : "NO"}</div>
      <div class="metric-lbl">Live allowed</div>
    </div>
    <div class="metric">
      <div class="metric-val ${(d.stats?.net_pnl_sol || 0) >= 0 ? "pos" : "neg"}">${fmtSol(d.stats?.net_pnl_sol)}</div>
      <div class="metric-lbl">Live net PnL</div>
    </div>
    <div class="metric">
      <div class="metric-val">${scanner.candidates || 0}</div>
      <div class="metric-lbl">Candidates (scan)</div>
    </div>
    <div class="metric">
      <div class="metric-val">${qcm.paperBuys || 0}</div>
      <div class="metric-lbl">Paper buys (session)</div>
    </div>
    <div class="metric">
      <div class="metric-val">${qcm.signalPassCount || 0}</div>
      <div class="metric-lbl">Signal passes</div>
    </div>
    <div class="metric">
      <div class="metric-val">${qcm.quoteOkCount || 0}</div>
      <div class="metric-lbl">Quotes OK</div>
    </div>
    <div class="metric">
      <div class="metric-val">${bot.entriesAttempted || 0}</div>
      <div class="metric-lbl">Buy attempts</div>
    </div>
    <div class="metric">
      <div class="metric-val">${risk.tradesThisHour ?? "—"}/${cfg.MAX_TRADES_PER_HOUR ?? 2}</div>
      <div class="metric-lbl">Trades this hour</div>
    </div>
    <div class="metric">
      <div class="metric-val">${fmtSol(-(risk.dailyLossSol || 0))} / ${cfg.MAX_DAILY_LOSS_SOL ?? 0.03}</div>
      <div class="metric-lbl">Daily loss used</div>
    </div>
    <div class="metric">
      <div class="metric-val">${Math.round((cfg.SCAN_INTERVAL_MS || 60000) / 1000)}s</div>
      <div class="metric-lbl">Scan interval</div>
    </div>
  `;

  buildForm(cfg);
}

async function refreshTrades() {
  const { trades } = await api("/api/trades?limit=30");
  document.getElementById("trades").innerHTML = trades
    .map((t) => {
      const res = tradeResult(t);
      const cls = res === "win" ? "pos" : res === "loss" ? "neg" : "";
      return `
    <tr>
      <td>${(t.created_at || "").slice(11, 19)}</td>
      <td>${t.symbol || "—"}</td>
      <td title="${t.reason_for_entry || ""}">${(t.reason_for_entry || "—").replace(/_creator.*/, "")}</td>
      <td>${t.reason_for_exit || "—"}</td>
      <td class="${cls}">${fmtSol(t.pnl_sol)}</td>
      <td class="${cls}">${fmtPct(t.pnl_percent)}</td>
      <td class="${cls}">${res}</td>
    </tr>`;
    })
    .join("");
}

async function refreshLogs() {
  const { logs, total } = await api(`/api/logs?since=${logSince}`);
  if (!logs.length) return;
  const el = document.getElementById("logs");
  for (const l of logs) {
    const html = renderLogLine(l);
    if (html) el.insertAdjacentHTML("beforeend", html);
  }
  while (el.children.length > 500) el.removeChild(el.firstChild);
  el.scrollTop = el.scrollHeight;
  logSince = total;
}

document.getElementById("log-filters").onclick = (e) => {
  const btn = e.target.closest(".chip");
  if (!btn) return;
  logFilter = btn.dataset.filter;
  document.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === btn));
  document.getElementById("logs").innerHTML = "";
  logSince = 0;
  refreshLogs();
};

document.getElementById("btn-observe").onclick = () =>
  api("/api/bot/start", { method: "POST", body: JSON.stringify({ mode: "observe" }) });
document.getElementById("btn-paper").onclick = () =>
  api("/api/bot/start", { method: "POST", body: JSON.stringify({ mode: "paper" }) });
document.getElementById("btn-live").onclick = () => {
  if (confirm("Start LIVE trading? Paper net PnL must be positive and gate requirements met.")) {
    api("/api/bot/start", { method: "POST", body: JSON.stringify({ mode: "live" }) });
  }
};
document.getElementById("btn-stop").onclick = () => api("/api/bot/stop", { method: "POST" });
document.getElementById("btn-sell-all").onclick = async () => {
  if (!confirm("Sell ALL pump tokens in wallet?")) return;
  const r = await api("/api/wallet/sell-all", { method: "POST" });
  const sold = r.results?.filter((x) => x.ok).length || 0;
  const total = r.results?.length || 0;
  if (!r.ok) alert(r.error || "Sell failed");
  else if (total === 0) alert("No token holdings found.");
  else alert(`Liquidated ${sold}/${total} tokens`);
  refreshTrades();
};

document.getElementById("btn-save").onclick = async () => {
  const patch = {
    STRATEGY_TYPE: currentStrategy,
    TRADE_FRESH_LAUNCHES: false,
    SUBSCRIBE_NEW_TOKEN_FEED: false,
    ONLY_TEST_QUOTES: currentStrategy === "quote_diagnostic_v1",
    ENABLE_PAPER_EXECUTOR: currentStrategy === "quote_confirmed_momentum_v1",
    LIVE_TRADING_ENABLED: false,
  };
  for (const input of document.querySelectorAll("#cfg-form input")) {
    patch[input.name] = parseFloat(input.value);
  }
  await api("/api/config", { method: "PUT", body: JSON.stringify(patch) });
  alert("Saved — restart bot to apply");
};

document.getElementById("cred-form").onsubmit = async (e) => {
  e.preventDefault();
  await api("/api/credentials", {
    method: "PUT",
    body: JSON.stringify({
      pumpPortalApiKey: document.getElementById("cred-pp").value,
      walletPublicKey: document.getElementById("cred-pub").value,
      walletPrivateKey: document.getElementById("cred-priv").value,
      heliusRpcUrl: document.getElementById("cred-rpc").value,
    }),
  });
  alert("Keys saved");
};

buildStrategyButtons(currentStrategy);
refresh();
setInterval(refresh, 3000);
setInterval(refreshTrades, 5000);
setInterval(refreshLogs, 1500);
