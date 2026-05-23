# SHOP3 Agent: Dual-Path X402 Demo

SHOP3 is an autonomous AI research and shopping agent that utilizes the **X402 (Payment Required)** protocol to access paywalled web data and real-time market APIs.

## Features

- **Real X402 Flow**: Uses `@coinbase/x402` and `x402-fetch` to make live on-chain USDC payments to the CoinGecko Pro API for crypto price data.
- **Synthetic X402 Flow**: Routes general web search queries through a local middleware (simulating a Nimble search provider) to demonstrate the automated 402 retry logic.
- **Autonomous Payments**: Integrates with Circle Programmable Wallets for seamless, agent-led transactions.
- **Telemetry & Memory**: Full observability via Datadog and persistent storage of research in ClickHouse.

## Architecture

1.  **Routing**: The agent detects if a query is regarding crypto prices.
2.  **Execution**:
    - **Crypto**: Calls `getCryptoPriceWithX402` -> Signs on-chain -> Fetches CoinGecko.
    - **General**: Hits `/search` middleware -> Receives 402 -> Pays via Circle -> Retries with proof.
3.  **Synthesis**: Claude (Anthropic) processes the results and generates a grounded report.
4.  **Publishing**: Reports are published to Senso or saved locally as `cited.md`.

## Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment**:
   Create a `.env` file with the following keys:
   - `ANTHROPIC_API_KEY`: For the Claude brain.
   - `WALLET_PRIVATE_KEY`: A Base mainnet key (for Real X402).
   - `CIRCLE_API_KEY` & `CIRCLE_WALLET_ID`: For synthetic payments.
   - `DD_AGENT_HOST`: For Datadog telemetry.

## Usage

Run the agent with a natural language query:
```javascript
import { runAgent } from './agent.js';
await runAgent("What is the current price of Bitcoin?");
```