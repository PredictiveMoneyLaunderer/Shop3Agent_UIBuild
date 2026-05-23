// index.js — SHOP3 CLI Entry Point
// Datadog must be initialized first
import './telemetry.js';

import chalk from 'chalk';
import ora from 'ora';
import readline from 'readline';
import { runAgent } from './agent.js';
import 'dotenv/config';

// ── Banner ──────────────────────────────────────────────────────────────────
function printBanner() {
  console.clear();
  console.log(chalk.cyan.bold(`
  ╔═══════════════════════════════════════════════════════════════╗
  ║                                                               ║
  ║   ███████╗██╗  ██╗ ██████╗ ██████╗  ██████╗                  ║
  ║   ██╔════╝██║  ██║██╔═══██╗██╔══██╗╚════██╗                  ║
  ║   ███████╗███████║██║   ██║██████╔╝  █████╔╝                  ║
  ║   ╚════██║██╔══██║██║   ██║██╔═══╝  ╚═══██╗                  ║
  ║   ███████║██║  ██║╚██████╔╝██║     ██████╔╝                  ║
  ║   ╚══════╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═════╝                   ║
  ║                                                               ║
  ║      Autonomous AI Shopping Agent · Crypto Payments           ║
  ║      Powered by Claude · Circle · Nimble · ClickHouse         ║
  ╚═══════════════════════════════════════════════════════════════╝
`));

  console.log(chalk.dim('  Environment:'), chalk.yellow(process.env.NODE_ENV || 'hackathon'));
  console.log(chalk.dim('  Network:    '), chalk.yellow(process.env.CIRCLE_NETWORK || 'ARC-TESTNET'));
  console.log(chalk.dim('  Wallet:     '), chalk.yellow(process.env.CIRCLE_WALLET_ADDRESS ? `${process.env.CIRCLE_WALLET_ADDRESS.slice(0, 8)}...` : 'not configured'));
  console.log('');
}

// ── Step formatter ───────────────────────────────────────────────────────────
function formatStep(step) {
  const icons = {
    init: chalk.cyan('🤖'),
    search_start: chalk.blue('🔍'),
    payment_required: chalk.yellow('⚠️ '),
    paying: chalk.magenta('💳'),
    paid: chalk.green('✅'),
    retrying: chalk.blue('🔄'),
    results: chalk.blue('📊'),
    storing: chalk.cyan('📦'),
    stored: chalk.green('✅'),
    thinking: chalk.magenta('🧠'),
    answered: chalk.green('✨'),
    publishing: chalk.cyan('📝'),
    published: chalk.green('✅'),
    complete: chalk.green.bold('🎉'),
    error: chalk.red('❌'),
  };

  const icon = icons[step.step] || chalk.white('•');

  let line = `  ${icon}  ${step.message}`;

  if (step.txHash) {
    line += chalk.dim(`\n      TX Hash: `) + chalk.yellow(step.txHash);
  }
  if (step.explorerUrl) {
    line += chalk.dim(`\n      Explorer: `) + chalk.cyan.underline(step.explorerUrl);
  }
  if (step.url && !step.local) {
    line += chalk.dim(`\n      Report: `) + chalk.cyan.underline(step.url);
  }
  if (step.demo) {
    line += chalk.dim(` (demo mode)`);
  }

  return line;
}

// ── Main CLI loop ────────────────────────────────────────────────────────────
async function main() {
  printBanner();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const prompt = (question) =>
    new Promise((resolve) => rl.question(question, resolve));

  console.log(chalk.bold('  Ask SHOP3 anything. It will autonomously search and pay for answers.'));
  console.log(chalk.dim('  Type "exit" to quit, "history" to see recent purchases.\n'));

  while (true) {
    const query = await prompt(chalk.cyan.bold('  › ') + chalk.white('Your query: '));

    if (!query.trim()) continue;
    if (query.toLowerCase() === 'exit') break;

    if (query.toLowerCase() === 'history') {
      const { queryRecentPurchases } = await import('./memory.js');
      const rows = await queryRecentPurchases(5);
      if (rows.length === 0) {
        console.log(chalk.dim('\n  No purchases yet.\n'));
      } else {
        console.log(chalk.bold('\n  Recent Purchases:'));
        rows.forEach((r) => {
          console.log(`  ${chalk.dim(r.time)} — ${chalk.cyan(r.query)} — ${chalk.yellow(r.tx_hash?.slice(0, 12) + '...')} — ${chalk.green('$' + r.price)} USDC`);
        });
        console.log('');
      }
      continue;
    }

    console.log('');
    console.log(chalk.bold.white('  ┌─ SHOP3 Agent Running ─────────────────────────────────────────'));

    const stepHistory = [];

    try {
      const result = await runAgent(query, (step) => {
        stepHistory.push(step);
        console.log(formatStep(step));
      });

      console.log(chalk.bold.white('  └───────────────────────────────────────────────────────────────'));
      console.log('');

      // ── Display payment summary ──────────────────────────────────────────
      if (result.payment) {
        console.log(chalk.bold.magenta('  💰 Payment Summary'));
        console.log(`  ${chalk.dim('Amount:')}  ${chalk.yellow(result.payment.amount + ' USDC')}`);
        console.log(`  ${chalk.dim('Network:')} ${chalk.yellow(result.payment.network)}`);
        console.log(`  ${chalk.dim('TX Hash:')} ${chalk.green(result.payment.txHash)}`);
        if (!result.payment.demo) {
          console.log(`  ${chalk.dim('Explorer:')} ${chalk.cyan.underline(result.payment.explorerUrl)}`);
        }
        console.log('');
      }

      // ── Display answer ───────────────────────────────────────────────────
      console.log(chalk.bold.cyan('  📋 Answer'));
      console.log(chalk.dim('  ─────────────────────────────────────────────────────────────'));
      
      const answerLines = result.answer.split('\n');
      answerLines.forEach((line) => {
        if (line.startsWith('#')) {
          console.log(chalk.bold.white(`  ${line}`));
        } else if (line.startsWith('- ') || line.startsWith('* ')) {
          console.log(chalk.white(`  ${line}`));
        } else if (line.match(/^\d+\./)) {
          console.log(chalk.white(`  ${line}`));
        } else {
          console.log(chalk.white(`  ${line}`));
        }
      });

      console.log(chalk.dim('  ─────────────────────────────────────────────────────────────'));
      console.log('');

      // ── Report link ──────────────────────────────────────────────────────
      if (result.report?.url) {
        const label = result.report.local ? 'Local Report' : 'Senso Report';
        console.log(`  ${chalk.dim(label + ':')} ${chalk.cyan.underline(result.report.url)}`);
        console.log('');
      }

      // ── Timing ───────────────────────────────────────────────────────────
      console.log(chalk.dim(`  ⏱️  Completed in ${(result.totalTime / 1000).toFixed(1)}s`));
      console.log('');

    } catch (err) {
      console.log(chalk.red(`\n  ❌ Agent error: ${err.message}`));
      console.log(chalk.dim(`  ${err.stack?.split('\n')[1] || ''}`));
      console.log('');
    }
  }

  rl.close();
  console.log(chalk.cyan('\n  👋 SHOP3 shutting down. Goodbye!\n'));
  process.exit(0);
}

main().catch((err) => {
  console.error(chalk.red('Fatal error:'), err);
  process.exit(1);
});
