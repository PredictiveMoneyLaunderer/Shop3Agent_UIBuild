// agent.js — Claude Brain (Anthropic SDK)
import Anthropic from '@anthropic-ai/sdk';
import 'dotenv/config';
import { sendUSDC } from './payment.js';
import { insertPurchase, initializeSchema } from './memory.js';
import { publishReport } from './publish.js';
import { trackAgentResponseTime, trackError } from './telemetry.js';
import { v4 as uuidv4 } from 'uuid';
import { getCryptoPriceWithX402 } from './coingecko.js';

const MIDDLEWARE_URL = `http://localhost:${process.env.PORT || 3000}`;
const PAYMENT_AMOUNT = 0.001; // 0.001 USDC per search

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

/**
 * Simple helper to detect crypto price intent
 */
function isCryptoPriceQuery(query) {
  const keywords = ['price', 'value', 'worth', 'cost', 'rate', 'how much'];
  const symbols = ['btc', 'eth', 'sol', 'matic', 'link', 'bitcoin', 'ethereum', 'solana'];
  const lower = query.toLowerCase();
  return keywords.some(k => lower.includes(k)) && symbols.some(s => lower.includes(s));
}

/**
 * Extract symbol from natural language query
 */
function extractSymbol(query) {
  const symbolsMap = {
    'bitcoin': 'btc', 'btc': 'btc',
    'ethereum': 'eth', 'eth': 'eth',
    'solana': 'sol', 'sol': 'sol',
    'matic': 'matic', 'polygon': 'matic',
    'chainlink': 'link', 'link': 'link'
  };
  const lower = query.toLowerCase();
  for (const [name, sym] of Object.entries(symbolsMap)) {
    if (lower.includes(name)) return sym;
  }
  return 'eth'; // Default fallback
}

/**
 * Run the SHOP3 agent
 * @param {string} userQuery - The user's natural language query
 * @param {Function} onStep - Callback for live status updates
 * @returns {Promise<{answer: string, report: object, payment: object, memory: object}>}
 */
export async function runAgent(userQuery, onStep = () => {}) {
  const startTime = Date.now();
  const sessionId = uuidv4();

  onStep({ step: 'init', message: '🤖 Initializing SHOP3 Agent...', sessionId });
  
  // Initialize ClickHouse schema
  await initializeSchema().catch(() => {});

  let paymentResult = null;
  let searchData = null;
  let memoryResult = null;
  let reportResult = null;

  // ────────────────────────────────────────────────────────
  // STEP 0: Routing (Real X402 vs Synthetic X402)
  // ────────────────────────────────────────────────────────
  const isCrypto = isCryptoPriceQuery(userQuery);
  
  if (isCrypto) {
    const symbol = extractSymbol(userQuery);
    onStep({ step: 'crypto_routing', message: `📈 Detected price query. Routing to REAL X402 flow with CoinGecko for ${symbol.toUpperCase()}...` });
    
    try {
      const cryptoResult = await getCryptoPriceWithX402(symbol);
      
      searchData = {
        results: [{
          title: `Real-time Price of ${cryptoResult.symbol}`,
          url: 'https://www.coingecko.com',
          snippet: `Current market price: $${cryptoResult.price} USD. Data secured via real on-chain X402 payment to CoinGecko.`,
          source: 'CoinGecko'
        }],
        result_count: 1,
        powered_by: ['CoinGecko', 'X402', 'USDC']
      };

      paymentResult = {
        txHash: cryptoResult.txHash,
        demo: false,
        amount: 0.001
      };
    } catch (err) {
      onStep({ step: 'error', message: `⚠️ Real X402 failed: ${err.message}. Falling back to synthetic middleware...` });
    }
  }

  if (!searchData) {
  // ────────────────────────────────────────────────────────
  // STEP 1: Hit the paywalled middleware
  // ────────────────────────────────────────────────────────
  onStep({ step: 'search_start', message: '🔍 Querying synthetic X402 middleware...', query: userQuery });

  let middlewareResponse = await fetch(
    `${MIDDLEWARE_URL}/search?query=${encodeURIComponent(userQuery)}`
  );

  // ────────────────────────────────────────────────────────
  // STEP 2: Handle 402 Payment Required
  // ────────────────────────────────────────────────────────
  if (middlewareResponse.status === 402) {
    const paymentInfo = await middlewareResponse.json();
    
    onStep({
      step: 'payment_required',
      message: '⚠️  402 Payment Required — initiating autonomous payment...',
      payment_info: paymentInfo.payment,
    });

    onStep({
      step: 'paying',
      message: `💳 Sending ${PAYMENT_AMOUNT} USDC via Circle...`,
      amount: PAYMENT_AMOUNT,
      network: process.env.CIRCLE_NETWORK,
    });

    // Autonomously pay via Circle
    paymentResult = await sendUSDC({
      toAddress: paymentInfo.payment?.merchant_wallet || process.env.MERCHANT_WALLET_ADDRESS,
      amount: PAYMENT_AMOUNT,
      memo: `SHOP3 payment for: ${userQuery}`,
    });

    onStep({
      step: 'paid',
      message: `✅ Paid! TX: ${paymentResult.txHash}`,
      txHash: paymentResult.txHash,
      txId: paymentResult.txId,
      explorerUrl: paymentResult.explorerUrl,
      amount: PAYMENT_AMOUNT,
      demo: paymentResult.demo,
    });

    // Retry with payment proof header
    onStep({ step: 'retrying', message: '🔄 Retrying with payment proof...' });

    middlewareResponse = await fetch(
      `${MIDDLEWARE_URL}/search?query=${encodeURIComponent(userQuery)}`,
      {
        headers: {
          'x-payment-proof': paymentResult.txHash,
          'x-payment-tx-id': paymentResult.txId || '',
        },
      }
    );
  }

  if (!middlewareResponse.ok) {
    throw new Error(`Middleware returned ${middlewareResponse.status}`);
  }

  // ────────────────────────────────────────────────────────
  // STEP 3: Get search results
  // ────────────────────────────────────────────────────────
  searchData = await middlewareResponse.json();
  }

  onStep({
    step: 'results',
    message: `📊 Got ${searchData.result_count} results from ${searchData.powered_by[0]}`,
    resultCount: searchData.result_count,
    poweredBy: searchData.powered_by,
  });

  // ────────────────────────────────────────────────────────
  // STEP 4: Store in ClickHouse
  // ────────────────────────────────────────────────────────
  onStep({ step: 'storing', message: '📦 Storing in ClickHouse...' });

  memoryResult = await insertPurchase({
    query: userQuery,
    results: searchData.results,
    txHash: paymentResult?.txHash || 'no-payment',
    txId: paymentResult?.txId || '',
    price: PAYMENT_AMOUNT,
    network: process.env.CIRCLE_NETWORK,
    sessionId,
    demo: paymentResult?.demo || false,
  });

  onStep({
    step: 'stored',
    message: memoryResult.success
      ? '✅ Stored in ClickHouse!'
      : '⚠️  ClickHouse store failed (continuing)',
  });

  // ────────────────────────────────────────────────────────
  // STEP 5: Generate AI answer using Claude
  // ────────────────────────────────────────────────────────
  onStep({ step: 'thinking', message: '🧠 Claude is synthesizing the answer...' });

  const resultsText = searchData.results
    .map((r, i) => `[${i + 1}] ${r.title}\n    URL: ${r.url}\n    ${r.snippet}`)
    .join('\n\n');

  const systemPrompt = `You are SHOP3, an autonomous AI shopping and research agent. You've just paid 0.001 USDC via Circle blockchain to retrieve web search results. Now synthesize these results into a clear, comprehensive, cited answer.

Be concise but thorough. Format your response in markdown with:
- A direct answer paragraph first
- Key findings as bullet points  
- Price ranges or comparisons if relevant
- Source citations at the bottom

Transaction proof: ${paymentResult?.txHash || 'N/A'}`;

  const userMessage = `User query: "${userQuery}"

Web search results retrieved:
${resultsText}

Please provide a comprehensive answer based on these results.`;

  let answer;
  try {
    const message = await anthropic.messages.create({
      model: 'claude-3-5-sonnet-latest',
      max_tokens: 1024,
      messages: [{ role: 'user', content: userMessage }],
      system: systemPrompt,
    });
    answer = message.content[0].text;
  } catch (claudeErr) {
    console.warn('[Agent] ⚠️  Claude API error:', claudeErr.message.slice(0, 80));
    // Fallback: synthesize answer directly from search results
    answer = synthesizeFromResults(userQuery, searchData.results, paymentResult?.txHash);
    onStep({ step: 'thinking', message: '⚠️  Using local synthesis (Claude credits needed)' });
  }


  onStep({ step: 'answered', message: '✨ Claude has an answer!' });

  // ────────────────────────────────────────────────────────
  // STEP 6: Publish to Senso
  // ────────────────────────────────────────────────────────
  onStep({ step: 'publishing', message: '📝 Publishing report to Senso...' });

  reportResult = await publishReport({
    query: userQuery,
    content: answer,
    citations: searchData.results,
    txHash: paymentResult?.txHash || '',
  });

  onStep({
    step: 'published',
    message: reportResult.local
      ? '✅ Report saved to cited.md'
      : `✅ Published to Senso: ${reportResult.url}`,
    url: reportResult.url,
    local: reportResult.local,
  });

  // Track total response time
  const totalTime = Date.now() - startTime;
  trackAgentResponseTime(totalTime);

  onStep({
    step: 'complete',
    message: `🎉 Done! Completed in ${(totalTime / 1000).toFixed(1)}s`,
    totalTime,
  });

  return {
    answer,
    payment: paymentResult,
    results: searchData.results,
    memory: memoryResult,
    report: reportResult,
    sessionId,
    totalTime,
  };
}

/**
 * Fallback synthesizer — builds a clean markdown answer from raw search results
 * without needing Claude API credits. Used when Claude is unavailable.
 */
function synthesizeFromResults(query, results, txHash) {
  const timestamp = new Date().toLocaleString('en-US', { timeZone: 'America/New_York' });

  let md = `## SHOP3 Research Report\n\n`;
  md += `**Query:** ${query}\n\n`;
  md += `> *This report was autonomously generated by SHOP3. Payment of 0.001 USDC was made on ARC-TESTNET (TX: \`${txHash?.slice(0, 20) || 'N/A'}...\`) to retrieve the following search results.*\n\n`;
  md += `---\n\n`;
  md += `### Key Findings\n\n`;

  results.forEach((r, i) => {
    if (r.snippet) {
      md += `- **[${r.title}](${r.url})** — ${r.snippet}\n`;
    }
  });

  md += `\n### Summary\n\n`;
  md += `Based on ${results.length} web sources retrieved at ${timestamp}:\n\n`;

  // Extract price-like info
  const allText = results.map(r => r.snippet).join(' ');
  const priceMatches = allText.match(/\$[\d,]+(?:\.\d{2})?(?:\s*[-–]\s*\$[\d,]+(?:\.\d{2})?)?/g);
  if (priceMatches && priceMatches.length > 0) {
    const unique = [...new Set(priceMatches)].slice(0, 6);
    md += `**Price ranges found:** ${unique.join(', ')}\n\n`;
  }

  md += `### Sources\n\n`;
  results.forEach((r, i) => {
    md += `${i + 1}. [${r.title}](${r.url}) — *${r.source}*\n`;
  });

  md += `\n---\n*Powered by SHOP3 · Circle USDC · Nimble Web Search · ClickHouse · Datadog*`;

  return md;
}
