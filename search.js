// search.js — Nimble API Client
import 'dotenv/config';

const NIMBLE_RETRIEVER_URL = 'https://nimble-retriever.webit.live/search';

/**
 * Search the web via Nimble Retriever API
 * @param {string} query - The search query
 * @returns {Promise<{results: Array, raw: object}>}
 */
export async function nimbleSearch(query) {
  console.log(`[Nimble] 🔍 Searching: "${query}"`);

  const payload = { query };

  try {
    const response = await fetch(NIMBLE_RETRIEVER_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.NIMBLE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Nimble API ${response.status}: ${errText}`);
    }

    const data = await response.json();

    // Parse results from nimble-retriever format
    const rawResults = data?.results || [];

    const results = rawResults.slice(0, 8).map((r, i) => ({
      rank: i + 1,
      title: r.title || 'Untitled',
      url: r.url || '',
      snippet: r.description || r.content || '',
      source: extractDomain(r.url || ''),
    }));

    console.log(`[Nimble] ✅ Got ${results.length} results (request_id: ${data?.request_id})`);

    return {
      query,
      results,
      knowledgeGraph: null,
      raw: data,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    // Fallback: try the SERP endpoint with Bearer auth
    try {
      console.log(`[Nimble] ⚠️  Retriever failed, trying SERP endpoint...`);
      return await nimbleSerpFallback(query);
    } catch (serpErr) {
      if (process.env.DEMO_MODE === 'true') {
        console.warn('[Nimble] ⚠️  Running in DEMO MODE — returning mock results');
        return getMockResults(query);
      }
      throw err;
    }
  }
}

async function nimbleSerpFallback(query) {
  const response = await fetch('https://api.webit.live/api/v1/realtime/serp', {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${Buffer.from(`${process.env.NIMBLE_API_KEY}:`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      parse: true,
      country: 'US',
      locale: 'en',
      num_results: 10,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Nimble SERP ${response.status}: ${errText}`);
  }

  const data = await response.json();

  const rawResults = data?.parsing?.entities?.OrganicResult ||
                     data?.results?.organic ||
                     data?.results ||
                     [];

  const results = rawResults.slice(0, 8).map((r, i) => ({
    rank: i + 1,
    title: r.title || r.name || 'Untitled',
    url: r.url || r.link || '',
    snippet: r.description || r.snippet || r.text || '',
    source: extractDomain(r.url || r.link || ''),
  }));

  console.log(`[Nimble] ✅ SERP fallback got ${results.length} results`);

  return {
    query,
    results,
    knowledgeGraph: null,
    raw: data,
    timestamp: new Date().toISOString(),
  };
}

function extractDomain(url) {
  try {
    return new URL(url).hostname.replace('www.', '');
  } catch {
    return url;
  }
}

function getMockResults(query) {
  return {
    query,
    results: [
      { rank: 1, title: `${query} - Latest Results 2025`, url: 'https://example.com/result-1', snippet: `Comprehensive information about ${query}. Current data shows prices ranging from $12-$28.`, source: 'example.com' },
      { rank: 2, title: `${query} Guide & Price Comparison`, url: 'https://pricewatch.com/guide', snippet: `Average market price is $18.50, with premium options reaching $35.`, source: 'pricewatch.com' },
      { rank: 3, title: `Real-time ${query} Data`, url: 'https://realtime-data.io/query', snippet: `Live tracking of ${query}. Median price point: $15-22.`, source: 'realtime-data.io' },
      { rank: 4, title: `${query}: Expert Analysis`, url: 'https://expert-reviews.net/analysis', snippet: `Expert panel reviewed 30 options. Premium tier ($25-35), Mid-range ($15-25), Budget ($8-15).`, source: 'expert-reviews.net' },
      { rank: 5, title: `${query} in NYC — Local Pricing`, url: 'https://nyc-local.com/pricing', snippet: `NYC-specific pricing. Manhattan prices 20% higher than outer boroughs.`, source: 'nyc-local.com' },
    ],
    raw: { demo: true },
    timestamp: new Date().toISOString(),
    demo: true,
  };
}
