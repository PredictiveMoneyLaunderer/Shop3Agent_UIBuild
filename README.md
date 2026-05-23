# SHOP3 Agent UI Build

**A dual-path X402 demo with a live web UI, autonomous crypto payments, and SSE-streamed agent output.**

The agent routes every query down one of two X402 payment paths, stores results in ClickHouse, synthesizes an answer with Claude, and streams the entire process to a browser in real time.

---

## Features

### 🤖 Agent Intelligence
- **Dual-Path Routing**: The agent automatically detects crypto price queries and routes them down the Real X402 path (CoinGecko). All other queries go through the Synthetic X402 path (Nimble web search). No manual mode-switching needed.
- **Claude Synthesis**: `claude-3-5-sonnet-latest` reads the retrieved data and writes a grounded, cited markdown answer. Falls back to a local `synthesizeFromResults` formatter if Claude credits are unavailable.
- **SSE-Streamed Output**: Every agent step — routing decision, payment, search, storage, synthesis, publishing — is pushed to the browser in real time over Server-Sent Events.

### 💸 Payments & X402
- **Real X402 (CoinGecko)**: Uses `x402-fetch` + `viem` on **Base mainnet**. The on-chain payment IS the authentication — no CoinGecko API key required. Requires `WALLET_PRIVATE_KEY` (ETH on Base).
- **Synthetic X402 (Nimble search)**: The agent hits its own `/search` middleware, receives a `402 Payment Required` response, pays **0.001 USDC** via Circle on ARC-TESTNET, and retries with an `x-payment-proof: <txHash>` header.
- **Circle Developer-Controlled Wallets**: USDC transfers are signed server-side via the Circle SDK — no private key management required for the search path. Auto-discovers the USDC token UUID from wallet balances; uses `USDC_TOKEN_ID` env fast-path if set.
- **Demo Mode**: Set `DEMO_MODE=true` (or omit Circle credentials) to simulate payments without touching any chain. All other logic — routing, synthesis, ClickHouse writes — runs normally.

### 🌐 Web UI
- **Single-File SPA** (`ui/index.html`) with a dark theme (Inter + JetBrains Mono). Sends queries to `POST /agent` and renders live step events as they arrive.

### 📊 Observability & Persistence
- **ClickHouse Audit Log**: Every run writes a row to `agent_purchases` (auto-created on first start). Browse records via `GET /data`.
- **Datadog APM**: `dd-trace` + `hot-shots` StatsD instrument payment, search, and agent response spans automatically.
- **Senso Publishing**: Reports publish to Senso as public citeables. Falls back to writing `cited.md` locally if `SENSO_API_KEY` is absent.

---

## Quick Start

### Prerequisites

- Node.js 18+
- A funded Circle wallet on ARC-TESTNET (Synthetic X402)
- An Ethereum private key with ETH on Base mainnet (Real X402 / CoinGecko)
- ClickHouse Cloud instance

### Install

```bash
git clone https://github.com/PredictiveMoneyLaunderer/Shop3Agent_UIBuild.git
cd Shop3Agent_UIBuild
npm install
```

### Configure

```bash
cp .env.example .env
```

| Variable | Required | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | Claude API key |
| `NIMBLE_API_KEY` | Yes | Nimble web search API key |
| `CLICKHOUSE_HOST` | Yes | ClickHouse Cloud host (e.g. `https://…:8443`) |
| `CLICKHOUSE_USER` | Yes | ClickHouse username |
| `CLICKHOUSE_PASSWORD` | Yes | ClickHouse password |
| `CIRCLE_API_KEY` | Yes* | Circle Developer-Controlled Wallets API key |
| `CIRCLE_ENTITY_SECRET` | Yes* | Circle entity secret |
| `CIRCLE_WALLET_ADDRESS` | Yes* | Your Circle wallet address |
| `CIRCLE_WALLET_ID` | Yes* | Your Circle wallet ID |
| `MERCHANT_WALLET_ADDRESS` | Yes* | Destination wallet that receives USDC payments |
| `WALLET_PRIVATE_KEY` | Yes** | Ethereum private key on Base mainnet |
| `CIRCLE_NETWORK` | No | Default: `ARC-TESTNET` |
| `USDC_TOKEN_ADDRESS` | No | Default: `0x3600000000000000000000000000000000000000` |
| `USDC_TOKEN_ID` | No | Circle token UUID fast-path; auto-discovered if omitted |
| `SENSO_API_KEY` | No | Publish to Senso; writes `cited.md` locally if absent |
| `CMC_API_KEY` | No | CoinMarketCap key for `/crypto` endpoint; uses demo prices if absent |
| `DD_API_KEY` | No | Datadog API key |
| `DD_AGENT_HOST` | No | Default: `localhost` |
| `DD_AGENT_PORT` | No | Default: `8125` |
| `PORT` | No | Default: `3000` |
| `DEMO_MODE` | No | Set `true` to bypass Circle and use simulated payments |

\* Required for live Synthetic X402 payments.  
\*\* Required for the Real X402 / CoinGecko crypto-price path.

### Run

```bash
# Start server + serve web UI at http://localhost:3000
npm start

# Watch mode (restarts on file changes)
npm run dev

# Terminal / CLI mode (no server)
npm run cli
```

---

## Agent Flow

```
User query
    │
    ▼
Keyword match? (price/value/worth + btc/eth/sol/matic…)
    │
    ├─ YES ──► Real X402 path
    │           x402-fetch + viem, Base mainnet
    │           Payment IS the auth — no API key needed
    │           getCryptoPriceWithX402(symbol) → CoinGecko Pro
    │
    └─ NO  ──► Synthetic X402 path
                GET /search?query=X
                ← 402 Payment Required (0.001 USDC)
                sendUSDC() via Circle, ARC-TESTNET
                Retry with x-payment-proof: <txHash>
    │
    ▼
insertPurchase → ClickHouse (agent_purchases)
    │
    ▼
Claude claude-3-5-sonnet-latest  (max 1024 tokens)
  └─ fallback: synthesizeFromResults (no API credits needed)
    │
    ▼
publishReport → Senso  or  cited.md (local)
```

---

## Infrastructure

### Runtime

Node.js (ESM, `"type": "module"`), single-process. The web UI, payment, search, logging, and publishing all run in the same Express process — no queue, no workers.

### Agentic Pipeline

**Anthropic Claude API** (`@anthropic-ai/sdk`)
- Model: `claude-3-5-sonnet-latest`
- Called once per run with system prompt + retrieved search results
- Not a tool-calling loop — Claude synthesizes answers from pre-fetched data

### Search

**Nimble API** (Synthetic X402 path)
- Routed through the local `/search` middleware
- Returns titles, URLs, descriptions for a query
- Auth: proof-of-payment header (`x-payment-proof: <txHash>`)

**CoinGecko Pro** (Real X402 path)
- `https://pro-api.coingecko.com/api/v3/simple/price`
- Auth: `x402-fetch` on-chain payment via Base mainnet
- No API key required

### Payment

**Circle Developer-Controlled Wallets** (`@circle-fin/developer-controlled-wallets`)
- Wallet on ARC-TESTNET, funded with USDC
- `createTransaction` submits the transfer; polls once after 4 s if txHash not immediately available
- Falls back to simulated payment if credentials missing or `DEMO_MODE=true`

**x402-fetch + viem**
- Real X402 for CoinGecko: signs payment intent with `privateKeyToAccount` on Base mainnet
- `WALLET_PRIVATE_KEY` must hold ETH on Base for gas

### Database

**ClickHouse Cloud** (`@clickhouse/client`)
- Table `agent_purchases` auto-created on first run
- Async inserts enabled (`async_insert = 1`)
- Schema: `timestamp, query, results, tx_hash, tx_id, price, network, result_count, demo_mode, session_id`

### External Services

| Service | Purpose | Auth |
|---|---|---|
| Anthropic API | Claude LLM | `ANTHROPIC_API_KEY` |
| Nimble API | Web search (Synthetic X402) | `NIMBLE_API_KEY` |
| CoinGecko Pro | Crypto prices (Real X402) | On-chain payment via `WALLET_PRIVATE_KEY` |
| CoinMarketCap | `/crypto` endpoint price feed | `CMC_API_KEY` (demo fallback if absent) |
| Circle Programmable Wallets | USDC payments on ARC-TESTNET | `CIRCLE_API_KEY` + `CIRCLE_ENTITY_SECRET` |
| ClickHouse Cloud | Purchase audit log | `CLICKHOUSE_*` |
| Senso | Report publishing | `SENSO_API_KEY` |
| Datadog | APM + StatsD metrics | `DD_API_KEY` |

---

## API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Web UI (`ui/index.html`) |
| `POST` | `/agent` | SSE stream — runs the agent; events: `status`, `result`, `error` |
| `GET` | `/search?query=X` | 402-gated Nimble web search (0.001 USDC) |
| `GET` | `/crypto?symbol=X` | 402-gated crypto price (0.001 USDC); demo prices if `CMC_API_KEY` unset |
| `GET` | `/data` | ClickHouse rows + `cited.md` as JSON |
| `GET` | `/health` | `{ "status": "ok" }` |

### SSE Event Schema (`POST /agent`)

```jsonc
// status — emitted at each pipeline step
{ "step": "paying", "message": "Sending 0.001 USDC via Circle…", "amount": 0.001 }

// result — emitted when the agent finishes
{ "success": true, "answer": "…", "report": {}, "results": [] }

// error — emitted if the agent throws
{ "message": "Circle transfer failed: …" }
```

---

## Database Schema

```sql
CREATE TABLE IF NOT EXISTS agent_purchases (
  timestamp    DateTime DEFAULT now(),
  query        String,
  results      String,         -- JSON array of search results
  tx_hash      String,
  tx_id        String,
  price        Float64,
  network      String,
  result_count UInt32,
  demo_mode    UInt8 DEFAULT 0,
  session_id   String
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (timestamp, query);
```

---

## Observability

`telemetry.js` initialises `dd-trace` and a `hot-shots` StatsD client at startup.

| Function | When emitted |
|---|---|
| `trackPaymentMade(txHash, amount)` | After every USDC payment |
| `trackAgentResponseTime(ms)` | End of each agent run |
| `trackSearchCompleted(query, count)` | After a successful search |
| `trackError(err)` | On any caught error |

Metrics are silently dropped if `DD_AGENT_HOST` is unreachable.

---

## Key Dependencies

| Package | Version | Role |
|---|---|---|
| `express` | ^5.2.1 | HTTP server + SSE |
| `@anthropic-ai/sdk` | ^0.98.0 | Claude LLM |
| `@circle-fin/developer-controlled-wallets` | ^10.3.1 | USDC payments (Synthetic X402) |
| `@clickhouse/client` | ^1.18.5 | Purchase log |
| `x402-fetch` | — | Real X402 HTTP client |
| `viem` | — | Ethereum account + Base mainnet signing |
| `dd-trace` | ^5.104.0 | Datadog APM |
| `hot-shots` | ^14.3.1 | StatsD client |
| `uuid` | ^14.0.0 | Session IDs + idempotency keys |

---

## License

MIT
