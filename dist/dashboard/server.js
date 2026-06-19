import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
dotenv.config();
import { getConfig, setConfig, DEFAULT_CONFIG, getEnvConfig, } from "../bot/config.js";
import { startBot, stopBot, pauseBot, resumeBot, getFullStatus, } from "../bot/index.js";
import { getRecentTrades, getTradeStats, getObserveStats, } from "../bot/storage/db.js";
import { getRecentLogs, logger } from "../bot/storage/logger.js";
import { getBlacklist, addToBlacklist, removeFromBlacklist, } from "../bot/risk/blacklist.js";
import { getWhitelist, addToWhitelist, removeFromWhitelist, } from "../bot/risk/whitelist.js";
import { resetRiskHalt, getRiskStatus } from "../bot/risk/limits.js";
import { getWalletBalanceSol } from "../bot/execution/send_tx.js";
import { initWallet, getPublicKeyString } from "../bot/wallet.js";
import { getWalletTokenHoldings, liquidateAllTokens, } from "../bot/execution/liquidate.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..", "..");
const publicDir = path.join(projectRoot, "dashboard", "public");
const app = express();
app.use(express.json());
app.use(express.static(publicDir));
app.get("/", (_req, res) => {
    res.sendFile(path.join(publicDir, "index.html"));
});
const envPath = path.resolve(process.cwd(), ".env");
// ── Status ──────────────────────────────────────────────────────────
app.get("/api/status", async (_req, res) => {
    let walletBalance = null;
    try {
        initWallet();
        walletBalance = await getWalletBalanceSol();
    }
    catch {
        /* no wallet */
    }
    res.json({
        bot: getFullStatus(),
        config: getConfig(),
        env: {
            hasPumpPortalKey: !!getEnvConfig().pumpPortalApiKey,
            hasWallet: !!getEnvConfig().walletPrivateKey,
            publicKey: getPublicKeyString() || null,
            botMode: getEnvConfig().botMode,
            walletBalanceSol: walletBalance,
        },
        stats: getTradeStats(),
        observe: getObserveStats(),
        risk: getRiskStatus(),
    });
});
// ── Config ──────────────────────────────────────────────────────────
app.get("/api/config", (_req, res) => {
    res.json({ config: getConfig(), defaults: DEFAULT_CONFIG });
});
app.put("/api/config", (req, res) => {
    const patch = req.body;
    const updated = setConfig(patch);
    res.json({ ok: true, config: updated });
});
app.post("/api/config/reset", (_req, res) => {
    const updated = setConfig(DEFAULT_CONFIG);
    res.json({ ok: true, config: updated });
});
// ── Bot control ─────────────────────────────────────────────────────
app.post("/api/bot/start", async (req, res) => {
    try {
        const mode = (req.body?.mode || getEnvConfig().botMode);
        await startBot(mode);
        res.json({ ok: true, status: getFullStatus() });
    }
    catch (err) {
        res.status(400).json({ ok: false, error: String(err) });
    }
});
app.post("/api/bot/stop", async (_req, res) => {
    await stopBot();
    res.json({ ok: true });
});
app.post("/api/bot/pause", (_req, res) => {
    pauseBot();
    res.json({ ok: true });
});
app.post("/api/bot/resume", (_req, res) => {
    resumeBot();
    res.json({ ok: true });
});
app.post("/api/risk/reset", (_req, res) => {
    resetRiskHalt();
    res.json({ ok: true, risk: getRiskStatus() });
});
// ── Trades & logs ───────────────────────────────────────────────────
app.get("/api/trades", (req, res) => {
    const limit = parseInt(String(req.query.limit || "50"), 10);
    res.json({ trades: getRecentTrades(limit) });
});
app.get("/api/logs", (req, res) => {
    const since = parseInt(String(req.query.since || "0"), 10);
    res.json(getRecentLogs(since));
});
// ── Blacklist ───────────────────────────────────────────────────────
app.get("/api/blacklist", (_req, res) => {
    res.json({ blacklist: getBlacklist() });
});
app.post("/api/blacklist", (req, res) => {
    const { wallet } = req.body;
    if (!wallet)
        return res.status(400).json({ error: "wallet required" });
    addToBlacklist(wallet);
    res.json({ ok: true, blacklist: getBlacklist() });
});
app.delete("/api/blacklist/:wallet", (req, res) => {
    removeFromBlacklist(req.params.wallet);
    res.json({ ok: true, blacklist: getBlacklist() });
});
// ── Whitelist (known good creators) ───────────────────────────────
app.get("/api/whitelist", (_req, res) => {
    res.json({ whitelist: getWhitelist() });
});
app.post("/api/whitelist", (req, res) => {
    const { wallet } = req.body;
    if (!wallet)
        return res.status(400).json({ error: "wallet required" });
    addToWhitelist(wallet);
    res.json({ ok: true, whitelist: getWhitelist() });
});
app.delete("/api/whitelist/:wallet", (req, res) => {
    removeFromWhitelist(req.params.wallet);
    res.json({ ok: true, whitelist: getWhitelist() });
});
// ── Wallet liquidation (stuck tokens) ─────────────────────────────
app.get("/api/wallet/tokens", async (_req, res) => {
    try {
        initWallet();
        const tokens = await getWalletTokenHoldings();
        res.json({ tokens });
    }
    catch (err) {
        res.status(400).json({ error: String(err) });
    }
});
app.post("/api/wallet/sell-all", async (_req, res) => {
    try {
        initWallet();
        const results = await liquidateAllTokens();
        res.json({ ok: true, results });
    }
    catch (err) {
        res.status(400).json({ ok: false, error: String(err) });
    }
});
// ── Credentials (.env) ──────────────────────────────────────────────
app.get("/api/credentials", (_req, res) => {
    const env = getEnvConfig();
    res.json({
        pumpPortalApiKey: env.pumpPortalApiKey ? "••••" + env.pumpPortalApiKey.slice(-4) : "",
        walletPublicKey: env.walletPublicKey,
        heliusRpcUrl: env.heliusRpcUrl.replace(/api-key=[^&]+/, "api-key=••••"),
        hasPrivateKey: !!env.walletPrivateKey,
        botMode: env.botMode,
    });
});
app.put("/api/credentials", (req, res) => {
    const { pumpPortalApiKey, walletPrivateKey, walletPublicKey, heliusRpcUrl, heliusApiKey, botMode, } = req.body;
    let envContent = "";
    if (fs.existsSync(envPath))
        envContent = fs.readFileSync(envPath, "utf8");
    const setEnv = (key, value) => {
        const regex = new RegExp(`^${key}=.*$`, "m");
        if (regex.test(envContent)) {
            envContent = envContent.replace(regex, `${key}=${value}`);
        }
        else {
            envContent += `\n${key}=${value}`;
        }
    };
    if (pumpPortalApiKey && !pumpPortalApiKey.startsWith("••")) {
        setEnv("PUMPPORTAL_API_KEY", pumpPortalApiKey);
    }
    if (walletPrivateKey && !walletPrivateKey.startsWith("••")) {
        setEnv("WALLET_PRIVATE_KEY", walletPrivateKey);
    }
    if (walletPublicKey)
        setEnv("WALLET_PUBLIC_KEY", walletPublicKey);
    if (heliusRpcUrl)
        setEnv("HELIUS_RPC_URL", heliusRpcUrl);
    if (heliusApiKey)
        setEnv("HELIUS_API_KEY", heliusApiKey);
    if (botMode)
        setEnv("BOT_MODE", botMode);
    fs.writeFileSync(envPath, envContent.trim() + "\n");
    dotenv.config({ override: true });
    res.json({ ok: true, message: "Credentials saved — restart bot to apply wallet changes" });
});
// ── Start server ────────────────────────────────────────────────────
process.on("uncaughtException", (err) => {
    logger.error({ err }, "uncaughtException");
});
process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "unhandledRejection");
});
const port = getEnvConfig().dashboardPort;
app.listen(port, "0.0.0.0", () => {
    console.log(`Pump Snipe Bot dashboard: http://0.0.0.0:${port}`);
});
