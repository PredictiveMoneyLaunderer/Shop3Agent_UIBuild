// coingecko.js - Real X402 Price API
import 'dotenv/config';
import { wrapFetchWithPayment } from 'x402-fetch';
import { createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';

/**
 * Fetch crypto price using real X402 payment flow via CoinGecko.
 * No API keys needed — the payment IS the authentication.
 * Uses @coinbase/x402 protocol standards.
 */
export async function getCryptoPriceWithX402(symbol) {
  // Map common symbols to CoinGecko IDs
  const idMap = {
    'btc': 'bitcoin',
    'eth': 'ethereum',
    'sol': 'solana',
    'matic': 'matic-network',
    'link': 'chainlink',
    'usdc': 'usd-coin'
  };
  
  const coinId = idMap[symbol.toLowerCase()] || symbol.toLowerCase();
  
  // Requires WALLET_PRIVATE_KEY to be set in .env for signing the payment intent
  if (!process.env.WALLET_PRIVATE_KEY) {
    throw new Error('WALLET_PRIVATE_KEY missing from .env. Cannot sign real X402 payment.');
  }

  const account = privateKeyToAccount(process.env.WALLET_PRIVATE_KEY);
  const signer = createWalletClient({
    account,
    chain: base, // CoinGecko X402 is live on Base mainnet
    transport: http()
  });

  // CoinGecko X402 enabled endpoint
  const url = `https://pro-api.coingecko.com/api/v3/simple/price?ids=${coinId}&vs_currencies=usd`;

  console.log(`[X402] 💳 Initiating real on-chain payment flow for ${coinId}...`);

  const x402Fetch = wrapFetchWithPayment(fetch, signer);
  const response = await x402Fetch(url);

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`X402 Request failed (${response.status}): ${errText}`);
  }

  const data = await response.json();
  
  return {
    price: data[coinId]?.usd,
    symbol: symbol.toUpperCase(),
    timestamp: new Date().toISOString(),
    txHash: response.headers.get('x-payment-hash') || 'on-chain-authorized'
  };
}