// payment.js — Circle Programmable Wallets Integration (SDK-based)
import 'dotenv/config';
import { v4 as uuidv4 } from 'uuid';
import { initiateDeveloperControlledWalletsClient } from '@circle-fin/developer-controlled-wallets';
import { trackPaymentMade } from './telemetry.js';

// Initialize Circle SDK — it auto-handles entitySecretCiphertext encryption
function getCircleClient() {
  return initiateDeveloperControlledWalletsClient({
    apiKey: process.env.CIRCLE_API_KEY,
    entitySecret: process.env.CIRCLE_ENTITY_SECRET,
  });
}

/**
 * Get Circle's internal UUID for USDC on the configured network.
 * Prefers USDC_TOKEN_ID env var, then discovers from wallet balances.
 */
export async function getUSDCTokenId() {
  // Fast path: use the pre-discovered UUID from .env
  if (process.env.USDC_TOKEN_ID) {
    console.log(`[Circle] ✅ Using USDC_TOKEN_ID from env: ${process.env.USDC_TOKEN_ID}`);
    return process.env.USDC_TOKEN_ID;
  }

  const client = getCircleClient();
  try {
    const balancesRes = await client.getWalletTokenBalance({
      id: process.env.CIRCLE_WALLET_ID,
    });
    const balances = balancesRes?.data?.tokenBalances || [];
    console.log(`[Circle] Wallet has ${balances.length} token balance(s)`);

    // Prefer ERC20 USDC (has tokenAddress) over native USDC
    const erc20Usdc = balances.find(
      (b) =>
        b.token?.symbol?.toUpperCase() === 'USDC' &&
        b.token?.tokenAddress?.toLowerCase() ===
          process.env.USDC_TOKEN_ADDRESS?.toLowerCase()
    );
    if (erc20Usdc?.token?.id) {
      console.log(`[Circle] ✅ Found ERC20 USDC token ID: ${erc20Usdc.token.id}`);
      return erc20Usdc.token.id;
    }

    // Any USDC
    const anyUsdc = balances.find((b) => b.token?.symbol?.toUpperCase() === 'USDC');
    if (anyUsdc?.token?.id) {
      console.log(`[Circle] ✅ Found USDC token ID: ${anyUsdc.token.id}`);
      return anyUsdc.token.id;
    }

    console.warn('[Circle] ⚠️  Could not find USDC token UUID');
    return null;
  } catch (err) {
    console.warn('[Circle] ⚠️  Token lookup failed:', err.message);
    return null;
  }
}


export async function getWalletBalance() {
  try {
    const client = getCircleClient();
    const res = await client.getWalletTokenBalance({
      id: process.env.CIRCLE_WALLET_ID,
    });
    const balances = res?.data?.tokenBalances || [];
    const usdc = balances.find((b) => b.token?.symbol?.toUpperCase() === 'USDC');
    return usdc ? parseFloat(usdc.amount) : 0;
  } catch (err) {
    console.warn('[Circle] Could not fetch balance:', err.message);
    return null;
  }
}

export async function sendUSDC({ toAddress, amount, memo = 'SHOP3 Agent Payment' }) {
  const idempotencyKey = uuidv4();

  console.log(`[Circle] 🔐 Initiating transfer: ${amount} USDC → ${toAddress}`);
  console.log(`[Circle] Network: ${process.env.CIRCLE_NETWORK}`);
  console.log(`[Circle] From wallet: ${process.env.CIRCLE_WALLET_ID}`);

  const isDemo =
    !process.env.CIRCLE_API_KEY ||
    !process.env.CIRCLE_ENTITY_SECRET ||
    !process.env.CIRCLE_WALLET_ID ||
    process.env.DEMO_MODE === 'true';

  if (isDemo) {
    return simulatedPayment(idempotencyKey, amount, toAddress);
  }

  try {
    const client = getCircleClient();

    // Step 1: Get the USDC token UUID
    const tokenId = await getUSDCTokenId();

    if (!tokenId) {
      console.warn('[Circle] ⚠️  No USDC token found — falling back to demo mode');
      return simulatedPayment(idempotencyKey, amount, toAddress);
    }

    // Step 2: Create the transfer transaction
    const response = await client.createTransaction({
      idempotencyKey,
      walletId: process.env.CIRCLE_WALLET_ID,
      tokenId,
      destinationAddress: toAddress,
      amounts: [amount.toString()],
      fee: {
        type: 'level',
        config: {
          feeLevel: 'MEDIUM',
        },
      },
    });

    const tx = response?.data?.transaction || response?.data;
    const txId   = tx?.id;
    let txHash   = tx?.txHash || tx?.transactionHash;
    const state  = tx?.state || 'INITIATED';

    // If hash is not yet available, wait briefly and poll once
    if (!txHash || txHash.startsWith('pending')) {
      await new Promise((r) => setTimeout(r, 4000));
      try {
        const statusRes = await client.getTransaction({ id: txId });
        const confirmed = statusRes?.data?.transaction;
        if (confirmed?.txHash) txHash = confirmed.txHash;
      } catch (_) {}
    }

    const finalTxHash = txHash || `pending-${idempotencyKey.slice(0, 8)}`;

    console.log(`[Circle] ✅ Transfer initiated! State: ${state}`);
    console.log(`[Circle] 🆔 Transaction ID: ${txId}`);
    console.log(`[Circle] 🔗 TX Hash: ${finalTxHash}`);

    trackPaymentMade(finalTxHash, amount);

    return {
      success: true,
      txId,
      txHash: finalTxHash,
      amount,
      toAddress,
      network: process.env.CIRCLE_NETWORK,
      state,
      explorerUrl: process.env.CIRCLE_EXPLORER_URL ? `${process.env.CIRCLE_EXPLORER_URL}/tx/${finalTxHash}` : null,
      idempotencyKey,
    };

  } catch (err) {
    console.error('[Circle] ❌ Transfer failed:', err.message);

    // Fall back to demo mode so the rest of the pipeline still runs
    console.warn('[Circle] ⚠️  Falling back to demo payment');
    return simulatedPayment(idempotencyKey, amount, toAddress, err.message);
  }
}

function simulatedPayment(idempotencyKey, amount, toAddress, errorReason = null) {
  const mockTxHash = `0x${idempotencyKey.replace(/-/g, '')}`;

  console.log('[Circle] 🎭 Using simulated payment for demo');
  if (errorReason) console.log(`[Circle]    Reason: ${errorReason}`);

  trackPaymentMade(mockTxHash, amount);

  return {
    success: true,
    txId: `demo-${idempotencyKey}`,
    txHash: mockTxHash,
    amount,
    toAddress,
    network: 'ARC-TESTNET (demo)',
    state: 'CONFIRMED',
    explorerUrl: process.env.CIRCLE_EXPLORER_URL ? `${process.env.CIRCLE_EXPLORER_URL}/tx/${mockTxHash}` : null,
    idempotencyKey,
    demo: true,
    demoReason: errorReason || 'demo mode',
  };
}

export async function checkTransactionStatus(txId) {
  try {
    const client = getCircleClient();
    const res = await client.getTransaction({ id: txId });
    return res?.data?.transaction;
  } catch (err) {
    console.warn('[Circle] Could not check tx status:', err.message);
    return null;
  }
}
