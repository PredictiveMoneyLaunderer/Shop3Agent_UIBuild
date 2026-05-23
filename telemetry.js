// telemetry.js — Datadog APM + Custom Metrics
// Must be imported FIRST before any other module

import ddTrace from 'dd-trace';
import StatsD from 'hot-shots';
import 'dotenv/config';

// Initialize dd-trace
ddTrace.init({
  service: 'shop3-agent',
  env: 'hackathon',
  version: '1.0.0',
  logInjection: true,
  analytics: true,
  runtimeMetrics: true,
  hostname: process.env.DD_AGENT_HOST || 'localhost',
  port: parseInt(process.env.DD_AGENT_PORT || '8126'),
});

// StatsD client for custom metrics
export const statsd = new StatsD({
  host: process.env.DD_AGENT_HOST || 'localhost',
  port: parseInt(process.env.DD_AGENT_PORT || '8125'),
  prefix: 'shop3.',
  globalTags: ['env:hackathon', 'service:shop3-agent'],
  errorHandler: (err) => {
    // Silent — Datadog agent may not be running locally
    // console.warn('StatsD error:', err.message);
  },
});

export function trackPaymentMade(txHash, amount) {
  statsd.increment('payments_made', 1, ['currency:USDC', `network:${process.env.CIRCLE_NETWORK}`]);
  statsd.gauge('payment_amount_usdc', parseFloat(amount), ['currency:USDC']);
  console.log(`[Datadog] 📊 Tracked payment: ${txHash}`);
}

export function trackSearchCompleted(query, resultCount) {
  statsd.increment('searches_completed', 1, [`query_length:${query.length}`]);
  statsd.gauge('search_result_count', resultCount);
  console.log(`[Datadog] 📊 Tracked search: ${resultCount} results`);
}

export function trackAgentResponseTime(durationMs) {
  statsd.timing('agent_response_time', durationMs, ['model:claude']);
  console.log(`[Datadog] 📊 Tracked response time: ${durationMs}ms`);
}

export function trackError(errorType, context) {
  statsd.increment('errors', 1, [`type:${errorType}`, `context:${context}`]);
}

export const tracer = ddTrace;
export default ddTrace;
