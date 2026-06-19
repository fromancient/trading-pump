# Pump Scalp Bot

1-second **conditional** scalp bot for pump.fun — not a blind sniper.

Waits ~0.8–1.2s after launch, scores early buy pressure, enters only on strong signals, exits within 2–3 seconds (or on TP/SL/large sell).

## Quick Start

```bash
cd /root/pump-scalp-bot
cp .env.example .env
# Edit .env with your keys (burner wallet only!)
npm install
npm run build
./scripts/start_dashboard.sh
```

Dashboard: **http://localhost:8787**

## Modes

| Mode | Description |
|------|-------------|
| `observe` | Watch launches, score entries, simulate exits — no trades |
| `paper` | Same as observe but logs simulated PnL to SQLite |
| `live` | Real trades via PumpPortal Local API + your burner wallet |

**Recommended path:** observe 1000+ launches → paper 100+ simulated entries → live at 0.01–0.02 SOL.

## Architecture

```
bot/
  config.ts          Strategy params (persisted to data/strategy.json)
  wallet.ts          Burner keypair (bs58)
  data/
    pumpportal_ws.ts Launch + trade stream (single WS connection)
  strategy/
    launch_scorer.ts Entry scoring model (min score 70)
    entry_rules.ts   Filters: buyers, volume, ratio, whale share
    exit_rules.ts    TP +18%, SL -10%, time 2.5s, large sell
    auto_strategy.ts Auto-tune thresholds from trade history
  execution/
    build_buy.ts     PumpPortal trade-local API
    build_sell.ts
    send_tx.ts       Sign + send via Helius RPC
  risk/
    limits.ts        Daily loss, consecutive losses, tx failures
    blacklist.ts     Creator blacklist
  storage/
    trades.db        SQLite trade log
    logger.ts        Pino + ring buffer for dashboard
dashboard/
  server.ts          Express API + static UI
  public/            Web dashboard
```

## Credentials (share when ready)

Set in dashboard **Credentials** panel or `.env`:

- `PUMPPORTAL_API_KEY` — PumpPortal fun API key
- `WALLET_PRIVATE_KEY` — Burner wallet private key (base58)
- `WALLET_PUBLIC_KEY` — Matching public key
- `HELIUS_RPC_URL` — Fast Solana RPC (Helius recommended)

## Default Strategy Config

- Trade size: **0.015 SOL**
- Entry delay: **800–1200ms** after launch
- Min score: **70** (unique buyers, volume, no early sells)
- Take profit: **+18%** | Stop loss: **-10%** | Max hold: **2.5s**
- Max 1 open position, 20 trades/hour, stop after 3 consecutive losses

## Cost Reality

Round-trip fees (~2.5% pump.fun + 0.5% PumpPortal + slippage + priority) mean you need **~6–12%** moves to profit. Do not chase 2–3% scalps.

## Scripts

```bash
./scripts/start_dashboard.sh     # Dashboard on port 8787
./scripts/start_bot.sh observe   # Bot only (CLI)
./scripts/start_bot.sh live      # Live trading (CLI)
```
