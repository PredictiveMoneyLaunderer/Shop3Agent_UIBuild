// server.js — Express Middleware Server (Port 3000)
// MUST be first import for Datadog tracing
import './telemetry.js';

import express from 'express';
import { nimbleSearch } from './search.js';
import { queryRecentPurchases } from './memory.js';
import { trackSearchCompleted } from './telemetry.js';
import 'dotenv/config';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFile } from 'fs/promises';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json());

// CORS for the UI
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-payment-proof, x-payment-tx-id');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// Serve UI
app.use(express.static(join(__dirname, 'ui')));

// Logging middleware
app.use((req, res, next) => {
  const start = Date.now();
  console.log(`[Server] ${req.method} ${req.path} — ${new Date().toISOString()}`);
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(`[Server] → ${res.statusCode} (${duration}ms)`);
  });
  next();
});

// ─── Helper: payment gate ────────────────────────────────────────────────────
function requiresPayment(req, res, amount = '0.001') {
  const paymentProof = req.headers['x-payment-proof'];
  if (!paymentProof) {
    res.status(402).json({
      error: 'Payment Required',
      code: 402,
      message: 'This endpoint requires a USDC micro-payment to proceed.',
      payment: {
        amount,
        currency: 'USDC',
        network: process.env.CIRCLE_NETWORK || 'ARC-TESTNET',
        token_address: process.env.USDC_TOKEN_ADDRESS,
        merchant_wallet: process.env.MERCHANT_WALLET_ADDRESS || process.env.CIRCLE_WALLET_ADDRESS,
        instructions: 'Send USDC payment and include x-payment-proof header with tx hash',
      },
    });
    return false;
  }
  return paymentProof;
}

// ─── GET /search — Nimble web search (costs 0.001 USDC) ─────────────────────
app.get('/search', async (req, res) => {
  const query = req.query.query || req.query.q;
  if (!query) return res.status(400).json({ error: 'Missing ?query= parameter' });

  const paymentProof = requiresPayment(req, res, '0.001');
  if (!paymentProof) {
    console.log(`[Server] ⚠️  402 Payment Required for /search: "${query}"`);
    return;
  }

  console.log(`[Server] ✅ Payment proof: ${paymentProof.slice(0, 20)}...`);
  console.log(`[Server] 🔍 Fetching via Nimble: "${query}"`);

  try {
    const searchResult = await nimbleSearch(query);
    trackSearchCompleted(query, searchResult.results.length);
    res.json({
      success: true,
      query,
      payment_proof: paymentProof,
      results: searchResult.results,
      result_count: searchResult.results.length,
      fetched_at: searchResult.timestamp,
      powered_by: ['Nimble Web Search', 'Circle USDC', 'SHOP3'],
      source: 'nimble',
    });
  } catch (err) {
    console.error('[Server] ❌ Search error:', err.message);
    res.status(500).json({ error: 'Search failed', details: err.message });
  }
});

// ─── GET /crypto — CoinMarketCap prices (costs 0.001 USDC) ──────────────────
app.get('/crypto', async (req, res) => {
  const symbol = (req.query.symbol || req.query.s || 'BTC').toUpperCase();

  const paymentProof = requiresPayment(req, res, '0.001');
  if (!paymentProof) {
    console.log(`[Server] ⚠️  402 Payment Required for /crypto: ${symbol}`);
    return;
  }

  console.log(`[Server] ✅ Payment proof for /crypto: ${paymentProof.slice(0, 20)}...`);
  console.log(`[Server] 📈 Fetching CMC price for: ${symbol}`);

  try {
    const cmcResult = await fetchCMCPrice(symbol);
    res.json({
      success: true,
      symbol,
      payment_proof: paymentProof,
      price_usd: cmcResult.price,
      change_24h: cmcResult.change_24h,
      market_cap: cmcResult.market_cap,
      volume_24h: cmcResult.volume_24h,
      last_updated: cmcResult.last_updated,
      powered_by: ['CoinMarketCap', 'Circle USDC', 'SHOP3'],
      source: 'coinmarketcap',
    });
  } catch (err) {
    console.error('[Server] ❌ CMC error:', err.message);
    res.status(500).json({ error: 'CMC fetch failed', details: err.message });
  }
});

async function fetchCMCPrice(symbol) {
  const CMC_KEY = process.env.CMC_API_KEY;

  if (!CMC_KEY) {
    // Demo fallback with realistic data
    const prices = { BTC: 75416, ETH: 3241, SOL: 142, USDC: 1.00, MATIC: 0.82 };
    const price = prices[symbol] || Math.random() * 1000;
    return {
      price: price.toFixed(2),
      change_24h: (Math.random() * 10 - 5).toFixed(2),
      market_cap: (price * 19000000).toFixed(0),
      volume_24h: (price * 500000).toFixed(0),
      last_updated: new Date().toISOString(),
      demo: true,
    };
  }

  const url = `https://pro-api.coinmarketcap.com/v1/cryptocurrency/quotes/latest?symbol=${symbol}&convert=USD`;
  const response = await fetch(url, {
    headers: { 'X-CMC_PRO_API_KEY': CMC_KEY, Accept: 'application/json' },
  });

  if (!response.ok) throw new Error(`CMC API ${response.status}`);
  const data = await response.json();
  const quote = data?.data?.[symbol]?.quote?.USD;

  return {
    price: quote?.price?.toFixed(2),
    change_24h: quote?.percent_change_24h?.toFixed(2),
    market_cap: quote?.market_cap?.toFixed(0),
    volume_24h: quote?.volume_24h?.toFixed(0),
    last_updated: quote?.last_updated,
  };
}

// ─── GET /health ──────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'SHOP3 Middleware', version: '1.0.0', timestamp: new Date().toISOString() });
});

// ─── GET /data — Show stored ClickHouse records + cited.md ───────────────────
app.get('/data', async (req, res) => {
  const rows = await queryRecentPurchases(20).catch(() => []);
  let report = null;
  try {
    report = await readFile(join(__dirname, 'cited.md'), 'utf-8');
  } catch (_) {}

  res.json({
    clickhouse: {
      table: 'agent_purchases',
      host: process.env.CLICKHOUSE_HOST,
      row_count: rows.length,
      rows,
    },
    senso: {
      file: 'cited.md',
      content: report,
      exists: !!report,
    },
  });
});

// ─── POST /agent (SSE stream from UI) ─────────────────────────────────────
app.post('/agent', async (req, res) => {
  const { query } = req.body;
  if (!query) return res.status(400).json({ error: 'Missing query' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    send('status', { step: 'start', message: '🤖 SHOP3 Agent activated...', query });
    const { runAgent } = await import('./agent.js');
    const result = await runAgent(query, (step) => send('status', step));
    send('result', { success: true, answer: result.answer, report: result.report, results: result.results });
    res.end();
  } catch (err) {
    send('error', { message: err.message });
    res.end();
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('\n');
  console.log('╔══════════════════════════════════════════════════════╗');
  console.log('║          🛍️  SHOP3 MIDDLEWARE SERVER RUNNING          ║');
  console.log(`║                 http://localhost:${PORT}                 ║`);
  console.log('╚══════════════════════════════════════════════════════╝');
  console.log(`  GET  /search?query=X    → 402 gate → Nimble web search`);
  console.log(`  GET  /crypto?symbol=X  → 402 gate → CoinMarketCap prices`);
  console.log(`  POST /agent            → SSE stream of agent steps`);
  console.log(`  GET  /data             → ClickHouse records + cited.md`);
  console.log(`  GET  /health           → Server health check`);
  console.log(`  GET  /                 → Web UI`);
  console.log('');
});

export default app;
