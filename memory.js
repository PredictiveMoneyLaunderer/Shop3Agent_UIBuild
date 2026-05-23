// memory.js — ClickHouse Client
import { createClient } from '@clickhouse/client';
import 'dotenv/config';

let client = null;

function getClient() {
  if (client) return client;
  
  const host = process.env.CLICKHOUSE_HOST || 'http://localhost:8123';
  const url = host.startsWith('http') ? host : `https://${host}`;

  client = createClient({
    url,
    username: process.env.CLICKHOUSE_USER || 'default',
    password: process.env.CLICKHOUSE_PASSWORD || '',
    database: 'default',
    clickhouse_settings: {
      async_insert: 1,
      wait_for_async_insert: 0,
    },
  });
  
  return client;
}

export async function initializeSchema() {
  const ch = getClient();
  
  const ddl = `
    CREATE TABLE IF NOT EXISTS agent_purchases (
      timestamp     DateTime DEFAULT now(),
      query         String,
      results       String,
      tx_hash       String,
      tx_id         String,
      price         Float64,
      network       String,
      result_count  UInt32,
      demo_mode     UInt8 DEFAULT 0,
      session_id    String
    ) ENGINE = MergeTree()
    ORDER BY (timestamp, query)
    PARTITION BY toYYYYMM(timestamp)
  `;

  try {
    await ch.command({ query: ddl });
    console.log('[ClickHouse] ✅ Schema ready: agent_purchases');
  } catch (err) {
    console.warn('[ClickHouse] ⚠️  Schema init failed:', err.message);
    // Non-fatal — continue in demo mode
  }
}

export async function insertPurchase({
  query,
  results,
  txHash,
  txId,
  price,
  network,
  sessionId = 'default',
  demo = false,
}) {
  const ch = getClient();

  const row = {
    timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
    query: String(query),
    results: typeof results === 'string' ? results : JSON.stringify(results),
    tx_hash: String(txHash || ''),
    tx_id: String(txId || ''),
    price: parseFloat(price || 0),
    network: String(network || process.env.CIRCLE_NETWORK || 'UNKNOWN'),
    result_count: Array.isArray(results) ? results.length : 0,
    demo_mode: demo ? 1 : 0,
    session_id: String(sessionId),
  };

  try {
    await ch.insert({
      table: 'agent_purchases',
      values: [row],
      format: 'JSONEachRow',
    });
    console.log(`[ClickHouse] ✅ Stored purchase record for: "${query}"`);
    return { success: true, row };
  } catch (err) {
    console.warn('[ClickHouse] ⚠️  Insert failed:', err.message);
    return { success: false, error: err.message, row };
  }
}

export async function queryRecentPurchases(limit = 10) {
  const ch = getClient();
  
  try {
    const resultSet = await ch.query({
      query: `
        SELECT 
          formatDateTime(timestamp, '%Y-%m-%d %H:%i:%S') as time,
          query,
          tx_hash,
          price,
          network,
          result_count
        FROM agent_purchases
        ORDER BY timestamp DESC
        LIMIT {limit: UInt32}
      `,
      query_params: { limit },
      format: 'JSONEachRow',
    });
    
    const rows = await resultSet.json();
    return rows;
  } catch (err) {
    console.warn('[ClickHouse] ⚠️  Query failed:', err.message);
    return [];
  }
}

export async function closeClient() {
  if (client) {
    await client.close();
    client = null;
  }
}
