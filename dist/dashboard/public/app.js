const CONFIG_FIELDS = [
  { key: "INITIAL_FUND_SOL", label: "Initial Fund (SOL)", step: 0.1 },
  { key: "TRADE_SIZE_SOL", label: "Trade Size (SOL)", step: 0.001 },
  { key: "ENTRY_DELAY_MS", label: "Entry Delay (ms)", step: 100 },
  { key: "EXIT_MAX_HOLD_MS", label: "Max Hold (ms)", step: 100 },
  { key: "MIN_UNIQUE_BUYERS", label: "Min Unique Buyers", step: 1 },
  { key: "MIN_BUY_COUNT", label: "Min Buy Count", step: 1 },
  { key: "MIN_FIRST_SECOND_VOLUME_SOL", label: "Min Volume (SOL)", step: 0.1 },
  { key: "MAX_LARGEST_BUYER_SHARE", label: "Max Whale Share", step: 0.05 },
  { key: "MIN_SCORE", label: "Min Score", step: 5 },
  { key: "TAKE_PROFIT_PCT", label: "Take Profit %", step: 0.01 },
  { key: "STOP_LOSS_PCT", label: "Stop Loss %", step: 0.01 },
  { key: "BUY_SLIPPAGE", label: "Buy Slippage %", step: 1 },
  { key: "SELL_SLIPPAGE", label: "Sell Slippage %", step: 1 },
  { key: "BASE_PRIORITY_FEE_SOL", label: "Base Priority Fee", step: 0.00001 },
  { key: "MAX_PRIORITY_FEE_SOL", label: "Max Priority Fee", step: 0.00001 },
  { key: "MAX_TRADES_PER_HOUR", label: "Max Trades/Hr", step: 1 },
  { key: "MAX_DAILY_LOSS_SOL", label: "Max Daily Loss", step: 0.01 },
  { key: "STOP_AFTER_CONSECUTIVE_LOSSES", label: "Stop After Losses", step: 1 },
  { key: "LARGE_SELL_THRESHOLD", label: "Large Sell Threshold", step: 0.05 },
];

let logSince = 0;

function buildConfigForm(config) {
  const form = document.getElementById("config-form");
  form.innerHTML = CONFIG_FIELDS.map((f) => `
    <label>${f.label}
      <input type="number" name="${f.key}" value="${config[f.key] ?? ""}" step="${f.step}" />
    </label>
  `).join("");
  document.getElementById("auto-strategy").checked = !!config.AUTO_STRATEGY_ENABLED;
}

async function api(path, opts = {}) {
  const r = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  return r.json();
}

function fmtPct(v) {
  if (v == null) return "—";
  return (v * 100).toFixed(1) + "%";
}

function fmtSol(v) {
  if (v == null) return "—";
  return v.toFixed(4) + " SOL";
}

async function refreshStatus() {
  const data = await api("/api/status");
  const bot = data.bot;
  const env = data.env;

  const statusEl = document.getElementById("bot-status");
  statusEl.textContent = bot.status;
  statusEl.className = "pill " + (bot.status === "running" ? "running" : "stopped");

  const wsEl = document.getElementById("ws-status");
  wsEl.textContent = "ws: " + (bot.ws?.connected ? "connected" : "offline");
  wsEl.className = "pill " + (bot.ws?.connected ? "connected" : "");

  document.getElementById("mode-pill").textContent = bot.mode;
  document.getElementById("wallet-pill").textContent =
    env.walletBalanceSol != null
      ? `wallet: ${env.walletBalanceSol.toFixed(4)} SOL`
      : env.hasWallet ? "wallet: loaded" : "wallet: none";

  const risk = data.risk;
  document.getElementById("stats-grid").innerHTML = `
    <div class="stat"><div class="val">${bot.launchesSeen}</div><div class="lbl">Launches Seen</div></div>
    <div class="stat"><div class="val">${bot.entriesAttempted}</div><div class="lbl">Entries</div></div>
    <div class="stat"><div class="val">${data.stats?.total_trades || 0}</div><div class="lbl">Trades</div></div>
    <div class="stat"><div class="val ${(data.stats?.net_pnl_sol || 0) >= 0 ? "pos" : "neg"}">${fmtSol(data.stats?.net_pnl_sol)}</div><div class="lbl">Net PnL</div></div>
    <div class="stat"><div class="val">${data.observe?.skipped || 0}</div><div class="lbl">Skipped</div></div>
    <div class="stat"><div class="val">${bot.openPositions}</div><div class="lbl">Open</div></div>
    <div class="stat"><div class="val">${risk?.tradesThisHour || 0}/${risk?.maxTradesPerHour || 20}</div><div class="lbl">Trades/Hr</div></div>
    <div class="stat"><div class="val ${risk?.halted ? "neg" : ""}">${risk?.halted ? "HALTED" : "OK"}</div><div class="lbl">Risk</div></div>
  `;

  buildConfigForm(data.config);
}

async function refreshTrades() {
  const { trades } = await api("/api/trades?limit=30");
  const tbody = document.querySelector("#trades-table tbody");
  tbody.innerHTML = trades.map((t) => `
    <tr>
      <td>${(t.created_at || "").slice(11, 19)}</td>
      <td>${t.symbol || "—"}</td>
      <td>${t.mode}</td>
      <td>${t.score?.toFixed(0) || "—"}</td>
      <td>${t.reason_for_entry || "—"}</td>
      <td>${t.reason_for_exit || "—"}</td>
      <td class="${(t.pnl_percent || 0) >= 0 ? "pos" : "neg"}">${fmtPct(t.pnl_percent)}</td>
      <td title="${t.mint}">${(t.mint || "").slice(0, 8)}…</td>
    </tr>
  `).join("");
}

async function refreshLogs() {
  const { logs, total } = await api(`/api/logs?since=${logSince}`);
  if (logs.length) {
    const panel = document.getElementById("log-panel");
    for (const l of logs) {
      panel.textContent += `[${l.ts.slice(11, 19)}] ${l.level.toUpperCase()} ${l.msg}\n`;
    }
    panel.scrollTop = panel.scrollHeight;
    logSince = total;
  }
}

async function refreshBlacklist() {
  const { blacklist } = await api("/api/blacklist");
  document.getElementById("bl-list").innerHTML = blacklist.map((w) => `
    <li>
      <span title="${w}">${w.slice(0, 12)}…${w.slice(-6)}</span>
      <button onclick="removeBl('${w}')">×</button>
    </li>
  `).join("") || "<li class='hint'>No blacklisted creators</li>";
}

async function loadCredentials() {
  const c = await api("/api/credentials");
  document.getElementById("cred-pubkey").value = c.walletPublicKey || "";
  document.getElementById("cred-rpc").value = c.heliusRpcUrl || "";
  document.getElementById("cred-mode").value = c.botMode || "observe";
  if (c.pumpPortalApiKey) document.getElementById("cred-pp-key").placeholder = c.pumpPortalApiKey;
  if (c.hasPrivateKey) document.getElementById("cred-privkey").placeholder = "•••• (saved)";
}

// Bot controls
document.getElementById("btn-start-observe").onclick = () => api("/api/bot/start", { method: "POST", body: JSON.stringify({ mode: "observe" }) });
document.getElementById("btn-start-paper").onclick = () => api("/api/bot/start", { method: "POST", body: JSON.stringify({ mode: "paper" }) });
document.getElementById("btn-start-live").onclick = () => {
  if (!confirm("Start LIVE trading with real SOL? Use burner wallet only.")) return;
  api("/api/bot/start", { method: "POST", body: JSON.stringify({ mode: "live" }) });
};
document.getElementById("btn-stop").onclick = () => api("/api/bot/stop", { method: "POST" });
document.getElementById("btn-reset-risk").onclick = () => api("/api/risk/reset", { method: "POST" });

document.getElementById("btn-save-config").onclick = async () => {
  const form = document.getElementById("config-form");
  const patch = {};
  for (const f of CONFIG_FIELDS) {
    const el = form.querySelector(`[name="${f.key}"]`);
    if (el) patch[f.key] = parseFloat(el.value);
  }
  patch.AUTO_STRATEGY_ENABLED = document.getElementById("auto-strategy").checked;
  await api("/api/config", { method: "PUT", body: JSON.stringify(patch) });
  alert("Config saved");
};

document.getElementById("btn-reset-config").onclick = async () => {
  if (!confirm("Reset all strategy params to defaults?")) return;
  await api("/api/config/reset", { method: "POST" });
  refreshStatus();
};

document.getElementById("cred-form").onsubmit = async (e) => {
  e.preventDefault();
  const body = {
    pumpPortalApiKey: document.getElementById("cred-pp-key").value,
    walletPublicKey: document.getElementById("cred-pubkey").value,
    walletPrivateKey: document.getElementById("cred-privkey").value,
    heliusRpcUrl: document.getElementById("cred-rpc").value,
    botMode: document.getElementById("cred-mode").value,
  };
  const res = await api("/api/credentials", { method: "PUT", body: JSON.stringify(body) });
  alert(res.message || "Saved");
  document.getElementById("cred-privkey").value = "";
};

document.getElementById("bl-form").onsubmit = async (e) => {
  e.preventDefault();
  const wallet = document.getElementById("bl-wallet").value.trim();
  if (!wallet) return;
  await api("/api/blacklist", { method: "POST", body: JSON.stringify({ wallet }) });
  document.getElementById("bl-wallet").value = "";
  refreshBlacklist();
};

window.removeBl = async (w) => {
  await fetch(`/api/blacklist/${w}`, { method: "DELETE" });
  refreshBlacklist();
};

// Init
loadCredentials();
refreshStatus();
refreshTrades();
refreshBlacklist();
setInterval(refreshStatus, 3000);
setInterval(refreshTrades, 5000);
setInterval(refreshLogs, 2000);
