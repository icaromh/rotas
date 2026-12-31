#!/usr/bin/env node
/**
 * Rotas Backend Observability CLI & Local Dashboard
 *
 * Usage:
 *   pnpm run ops:report            # Print daily health digest to terminal
 *   pnpm run ops:report -- --json  # Output raw JSON for automations / alerts
 *   pnpm run ops:dashboard         # Launch local web dashboard on http://127.0.0.1:4311
 *
 * Optional env (in .env.local or shell) for full Worker invocations, CPU & error metrics:
 *   ROTAS_CF_OPS_TOKEN     (Read-only token: Account Analytics:Read + Workers Observability:Read)
 *                          (Preferred over CLOUDFLARE_API_TOKEN so Wrangler keeps using OAuth)
 *   CLOUDFLARE_ACCOUNT_ID  (Defaults to rotas account 199174bcdb2c2225ba700282b6897305)
 */

import { execFile } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEFAULT_ACCOUNT_ID = '199174bcdb2c2225ba700282b6897305';
const WORKER_NAME = 'rotas';
const D1_DB_NAME = 'rotas-db';
const HEALTH_URL = 'https://www.rotas.cc/api/health';

const FREE_TIER_LIMITS = {
  workerRequestsPerDay: 100_000,
  workerCpuMsPerReq: 10,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  d1StorageBytes: 5 * 1024 * 1024 * 1024, // 5 GB
};

function loadDotEnv() {
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.resolve(process.cwd(), filename);
    if (!existsSync(filePath)) continue;
    try {
      const content = readFileSync(filePath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env)) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore unreadable env files
    }
  }
}

async function runWranglerJson(args) {
  try {
    const wranglerEnv = { ...process.env };
    delete wranglerEnv.CLOUDFLARE_API_TOKEN;
    const { stdout } = await execFileAsync('npx', ['wrangler', ...args], {
      cwd: process.cwd(),
      env: wranglerEnv,
      timeout: 30_000,
      maxBuffer: 10 * 1024 * 1024,
    });
    const trimmed = stdout.trim();
    const jsonStart = trimmed.search(/[[{]/);
    if (jsonStart === -1) return null;
    return JSON.parse(trimmed.slice(jsonStart));
  } catch {
    return null;
  }
}

async function probeHealth() {
  const t0 = Date.now();
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(8000) });
    const latencyMs = Date.now() - t0;
    const body = await res.json().catch(() => ({}));
    return {
      ok: res.ok && body?.status === 'ok',
      status: res.status,
      latencyMs,
      runtime: body?.runtime || null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - t0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function fetchD1TableStats() {
  const sql = `
    SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM activities) AS activities,
      (SELECT COUNT(*) FROM activities WHERE created_at >= datetime('now', '-1 day')) AS activities_24h,
      (SELECT COUNT(*) FROM activities WHERE created_at >= datetime('now', '-7 day')) AS activities_7d,
      (SELECT COUNT(*) FROM user_division_progress) AS coverage_rows,
      (SELECT COUNT(*) FROM live_tracking_sessions) AS live_tracks,
      (SELECT COUNT(*) FROM strava_connections) AS strava_connections
  `;
  const data = await runWranglerJson([
    'd1',
    'execute',
    D1_DB_NAME,
    '--remote',
    '--json',
    '--command',
    sql,
  ]);
  const row = Array.isArray(data) ? data[0]?.results?.[0] : null;
  return row || null;
}

async function fetchCloudflareWorkerAnalytics(accountId, apiToken) {
  if (!apiToken) return null;
  const now = new Date();
  const since24h = new Date(now.getTime() - 24 * 3600_000).toISOString();

  const query = `
    query RotasWorkerMetrics($accountTag: String!, $scriptName: String!, $since: Time!, $until: Time!) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          workersInvocationsAdaptive(
            limit: 100
            filter: {
              scriptName: $scriptName
              datetime_geq: $since
              datetime_leq: $until
            }
          ) {
            sum {
              requests
              errors
              subrequests
            }
            quantiles {
              cpuTimeP50
              cpuTimeP99
            }
            dimensions {
              status
            }
          }
        }
      }
    }
  `;

  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        variables: {
          accountTag: accountId,
          scriptName: WORKER_NAME,
          since: since24h,
          until: now.toISOString(),
        },
      }),
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) {
      return { error: `Cloudflare GraphQL HTTP ${res.status}` };
    }
    const json = await res.json();
    if (json.errors?.length) {
      return { error: json.errors[0]?.message || 'Cloudflare GraphQL error' };
    }

    const groups = json?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive || [];
    let requests = 0;
    let errors = 0;
    let subrequests = 0;
    let cpuP50Us = 0;
    let cpuP99Us = 0;
    const byStatus = {};

    for (const g of groups) {
      const r = g.sum?.requests || 0;
      const e = g.sum?.errors || 0;
      requests += r;
      errors += e;
      subrequests += g.sum?.subrequests || 0;
      cpuP50Us = Math.max(cpuP50Us, g.quantiles?.cpuTimeP50 || 0);
      cpuP99Us = Math.max(cpuP99Us, g.quantiles?.cpuTimeP99 || 0);
      const st = g.dimensions?.status || 'unknown';
      byStatus[st] = (byStatus[st] || 0) + r;
    }

    return {
      requests24h: requests,
      errors24h: errors,
      errorRatePct: requests > 0 ? (errors / requests) * 100 : 0,
      subrequests24h: subrequests,
      cpuP50Ms: Number((cpuP50Us / 1000).toFixed(2)),
      cpuP99Ms: Number((cpuP99Us / 1000).toFixed(2)),
      byStatus,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchRecentWorkerErrors(accountId, apiToken) {
  if (!apiToken) return null;
  const now = Date.now();
  try {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          queryId: 'rotas-errors',
          view: 'events',
          limit: 20,
          timeframe: { from: now - 24 * 3600_000, to: now },
          parameters: {
            filters: [
              { key: '$metadata.service', operation: 'eq', value: WORKER_NAME, type: 'string' },
              { key: '$workers.outcome', operation: 'neq', value: 'ok', type: 'string' },
            ],
          },
        }),
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!res.ok) return null;
    const json = await res.json();
    const events = json?.result?.events?.events || [];
    return events.map((ev) => {
      const reqUrl = ev.$workers?.event?.request?.url || '';
      let pathFromUrl = '';
      if (reqUrl) {
        try {
          const parsed = new URL(reqUrl);
          pathFromUrl = `${parsed.pathname}${parsed.search}`;
        } catch {
          pathFromUrl = reqUrl;
        }
      }
      const method = ev.$workers?.event?.request?.method || '';
      const rawPath =
        ev.$workers?.event?.request?.path ||
        pathFromUrl ||
        ev.$workers?.event?.path ||
        ev.$metadata?.trigger ||
        'unknown';
      return {
        timestamp: ev.timestamp ? new Date(ev.timestamp).toISOString() : null,
        outcome: ev.$workers?.outcome || 'error',
        path: method ? `${method} ${rawPath}` : rawPath,
        status: ev.$workers?.event?.response?.status ?? null,
        cpuTimeMs: ev.$workers?.cpuTimeMs ?? null,
        wallTimeMs: ev.$workers?.wallTimeMs ?? null,
        message: ev.$metadata?.message || ev.source?.message || '',
      };
    });
  } catch {
    return null;
  }
}

function buildAlerts(snapshot) {
  const alerts = [];
  if (!snapshot.health.ok) {
    alerts.push({
      level: 'critical',
      message: `Production /api/health check failed (HTTP ${snapshot.health.status})`,
    });
  } else if (snapshot.health.latencyMs > 1200) {
    alerts.push({
      level: 'warning',
      message: `High /api/health latency: ${snapshot.health.latencyMs} ms`,
    });
  }

  if (snapshot.d1) {
    const readPct = (snapshot.d1.rows_read_24h / FREE_TIER_LIMITS.d1RowsReadPerDay) * 100;
    const writePct = (snapshot.d1.rows_written_24h / FREE_TIER_LIMITS.d1RowsWrittenPerDay) * 100;
    const storagePct = (snapshot.d1.database_size / FREE_TIER_LIMITS.d1StorageBytes) * 100;
    if (readPct >= 70) {
      alerts.push({
        level: readPct >= 90 ? 'critical' : 'warning',
        message: `D1 24h rows read at ${readPct.toFixed(1)}% of 5M Free Tier limit`,
      });
    }
    if (writePct >= 70) {
      alerts.push({
        level: writePct >= 90 ? 'critical' : 'warning',
        message: `D1 24h rows written at ${writePct.toFixed(1)}% of 100k Free Tier limit`,
      });
    }
    if (storagePct >= 70) {
      alerts.push({
        level: storagePct >= 90 ? 'critical' : 'warning',
        message: `D1 storage at ${storagePct.toFixed(1)}% of 5 GB Free Tier limit`,
      });
    }
  }

  if (snapshot.worker && !snapshot.worker.error) {
    const reqPct = (snapshot.worker.requests24h / FREE_TIER_LIMITS.workerRequestsPerDay) * 100;
    if (reqPct >= 70) {
      alerts.push({
        level: reqPct >= 90 ? 'critical' : 'warning',
        message: `Worker 24h requests at ${reqPct.toFixed(1)}% of 100k Free Tier limit`,
      });
    }
    if (snapshot.worker.errorRatePct >= 1) {
      alerts.push({
        level: snapshot.worker.errorRatePct >= 5 ? 'critical' : 'warning',
        message: `Worker error rate is ${snapshot.worker.errorRatePct.toFixed(2)}% (${snapshot.worker.errors24h} errors in 24h)`,
      });
    }
    if (snapshot.worker.cpuP99Ms >= 7) {
      alerts.push({
        level: snapshot.worker.cpuP99Ms >= 9.5 ? 'critical' : 'warning',
        message: `Worker CPU p99 is ${snapshot.worker.cpuP99Ms} ms (Free Tier cap: 10 ms)`,
      });
    }
  }

  return alerts;
}

async function collectSnapshot() {
  loadDotEnv();
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || DEFAULT_ACCOUNT_ID;
  const apiToken = process.env.ROTAS_CF_OPS_TOKEN || process.env.CLOUDFLARE_API_TOKEN || '';

  const [health, d1, tables, deployments, worker, recentErrors] = await Promise.all([
    probeHealth(),
    runWranglerJson(['d1', 'info', D1_DB_NAME, '--json']),
    fetchD1TableStats(),
    runWranglerJson(['deployments', 'list', '--json']),
    fetchCloudflareWorkerAnalytics(accountId, apiToken),
    fetchRecentWorkerErrors(accountId, apiToken),
  ]);

  const latestDeploy =
    Array.isArray(deployments) && deployments.length > 0
      ? deployments[deployments.length - 1]
      : null;

  const snapshot = {
    generatedAt: new Date().toISOString(),
    accountId,
    workerName: WORKER_NAME,
    hasApiToken: Boolean(apiToken),
    health,
    d1,
    tables,
    latestDeploy: latestDeploy
      ? {
          versionId: latestDeploy.versions?.[0]?.version_id || latestDeploy.id,
          createdOn: latestDeploy.created_on,
          author: latestDeploy.author_email,
        }
      : null,
    worker,
    recentErrors: recentErrors || [],
    limits: FREE_TIER_LIMITS,
    alerts: [],
  };
  snapshot.alerts = buildAlerts(snapshot);
  return snapshot;
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function fmtPct(val, limit) {
  if (!Number.isFinite(val) || !limit) return '0.0%';
  return `${((val / limit) * 100).toFixed(2)}%`;
}

function printCliReport(snap) {
  console.log('\n═══════════════════════════════════════════════════════════');
  console.log(`  ROTAS BACKEND HEALTH DIGEST · ${snap.generatedAt}`);
  console.log('═══════════════════════════════════════════════════════════\n');

  // Alerts
  if (snap.alerts.length === 0) {
    console.log('  STATUS: ✅ ALL HEALTHY — No alerts or quota warnings\n');
  } else {
    console.log('  ALERTS:');
    for (const a of snap.alerts) {
      const icon = a.level === 'critical' ? '🔴' : '🟡';
      console.log(`    ${icon} [${a.level.toUpperCase()}] ${a.message}`);
    }
    console.log('');
  }

  // Health & Deploy
  console.log(
    `  LIVE PROBE:  ${snap.health.ok ? '✅ OK' : '🔴 FAIL'} (HTTP ${snap.health.status}, ${snap.health.latencyMs} ms)`,
  );
  if (snap.latestDeploy) {
    console.log(
      `  LAST DEPLOY: ${snap.latestDeploy.versionId.slice(0, 8)} · ${snap.latestDeploy.createdOn}`,
    );
  }
  console.log('');

  // D1 Quotas
  if (snap.d1) {
    console.log('  D1 DATABASE (rotas-db — Cloudflare Free Tier):');
    console.log(
      `    Storage:      ${fmtBytes(snap.d1.database_size).padEnd(10)} / 5.00 GB   (${fmtPct(snap.d1.database_size, FREE_TIER_LIMITS.d1StorageBytes)})`,
    );
    console.log(
      `    Rows read:    ${String(snap.d1.rows_read_24h.toLocaleString()).padEnd(10)} / 5,000,000 (${fmtPct(snap.d1.rows_read_24h, FREE_TIER_LIMITS.d1RowsReadPerDay)}) [${snap.d1.read_queries_24h} queries]`,
    );
    console.log(
      `    Rows written: ${String(snap.d1.rows_written_24h.toLocaleString()).padEnd(10)} / 100,000   (${fmtPct(snap.d1.rows_written_24h, FREE_TIER_LIMITS.d1RowsWrittenPerDay)}) [${snap.d1.write_queries_24h} queries]`,
    );
    console.log('');
  }

  // Table counts
  if (snap.tables) {
    console.log('  D1 TABLES:');
    console.log(
      `    Users: ${snap.tables.users} | Activities: ${snap.tables.activities} (+${snap.tables.activities_24h} in 24h, +${snap.tables.activities_7d} in 7d)`,
    );
    console.log(
      `    Coverage rows: ${snap.tables.coverage_rows} | Live tracks: ${snap.tables.live_tracks} | Strava links: ${snap.tables.strava_connections}`,
    );
    console.log('');
  }

  // Worker metrics
  console.log('  WORKER INVOCATIONS & ERRORS (24h):');
  if (!snap.hasApiToken) {
    console.log(
      '    ℹ️  Set CLOUDFLARE_API_TOKEN in .env.local (Account Analytics:Read + Workers Observability:Read)',
    );
    console.log('       to unlock 24h request counts, CPU p50/p99, error rates, and error logs.');
  } else if (snap.worker?.error) {
    console.log(`    ⚠️  Could not query Cloudflare API: ${snap.worker.error}`);
  } else if (snap.worker) {
    console.log(
      `    Requests:     ${snap.worker.requests24h.toLocaleString()} / 100,000 (${fmtPct(snap.worker.requests24h, FREE_TIER_LIMITS.workerRequestsPerDay)})`,
    );
    console.log(
      `    Errors:       ${snap.worker.errors24h} (${snap.worker.errorRatePct.toFixed(2)}%) | Subrequests: ${snap.worker.subrequests24h.toLocaleString()}`,
    );
    console.log(
      `    CPU Time:     p50 ${snap.worker.cpuP50Ms} ms | p99 ${snap.worker.cpuP99Ms} ms (limit: 10 ms)`,
    );
    if (snap.recentErrors.length > 0) {
      console.log('\n  RECENT WORKER ERRORS (24h):');
      for (const e of snap.recentErrors.slice(0, 8)) {
        console.log(
          `    • ${e.timestamp || '?'} [${e.outcome}] ${e.path} (HTTP ${e.status ?? '?'}, CPU ${e.cpuTimeMs ?? '?'}ms)`,
        );
      }
    }
  }
  console.log('\n═══════════════════════════════════════════════════════════\n');
}

function renderDashboardHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Rotas Backend Ops Dashboard</title>
  <style>
    :root { --bg:#0f172a; --card:#1e293b; --muted:#94a3b8; --text:#f8fafc; --ok:#22c55e; --warn:#f59e0b; --crit:#ef4444; --accent:#38bdf8; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin:0; background:var(--bg); color:var(--text); padding:24px; }
    .wrap { max-width:1080px; margin:0 auto; }
    header { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:20px; }
    h1 { margin:0; font-size:22px; }
    .sub { color:var(--muted); font-size:13px; margin-top:4px; }
    button { background:#334155; color:#fff; border:1px solid #475569; border-radius:10px; padding:8px 14px; font-weight:600; cursor:pointer; }
    button:hover { background:#475569; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(230px, 1fr)); gap:14px; margin-bottom:16px; }
    .card { background:var(--card); border:1px solid #334155; border-radius:14px; padding:16px; }
    .label { color:var(--muted); font-size:12px; font-weight:600; text-transform:uppercase; letter-spacing:0.04em; }
    .val { font-size:26px; font-weight:800; margin:6px 0 4px; font-variant-numeric:tabular-nums; }
    .meta { color:var(--muted); font-size:12px; }
    .bar { height:7px; border-radius:999px; background:#334155; overflow:hidden; margin-top:10px; }
    .bar > div { height:100%; border-radius:999px; background:var(--ok); transition:width .3s; }
    .alert { padding:12px 14px; border-radius:12px; margin-bottom:10px; font-size:13px; font-weight:600; }
    .alert.ok { background:rgba(34,197,94,.14); border:1px solid rgba(34,197,94,.4); color:#86efac; }
    .alert.warning { background:rgba(245,158,11,.14); border:1px solid rgba(245,158,11,.45); color:#fde68a; }
    .alert.critical { background:rgba(239,68,68,.16); border:1px solid rgba(239,68,68,.5); color:#fecaca; }
    table { width:100%; border-collapse:collapse; font-size:13px; margin-top:8px; }
    th, td { text-align:left; padding:8px 10px; border-bottom:1px solid #334155; }
    th { color:var(--muted); font-weight:600; }
    code { background:#0f172a; padding:2px 6px; border-radius:6px; font-size:12px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>Rotas Backend Ops Dashboard</h1>
        <div class="sub" id="updated">Loading live Cloudflare metrics...</div>
      </div>
      <div style="display:flex;gap:8px;">
        <button onclick="copyJson()">Copy JSON</button>
        <button onclick="loadData()">Refresh</button>
      </div>
    </header>
    <div id="alerts"></div>
    <div class="grid" id="kpis"></div>
    <div class="grid" id="tablesGrid"></div>
    <div class="card" id="errorsCard">
      <div class="label">Recent Worker Errors (24h)</div>
      <div id="errorsBody" class="meta" style="margin-top:8px;">Loading...</div>
    </div>
  </div>
  <script>
    let latest = null;
    function barColor(pct) { return pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#22c55e'; }
    function card(label, val, meta, pct) {
      const bar = typeof pct === 'number'
        ? '<div class="bar"><div style="width:' + Math.min(100, pct).toFixed(1) + '%;background:' + barColor(pct) + '"></div></div>'
        : '';
      return '<div class="card"><div class="label">' + label + '</div><div class="val">' + val + '</div><div class="meta">' + meta + '</div>' + bar + '</div>';
    }
    async function loadData() {
      document.getElementById('updated').textContent = 'Refreshing...';
      const res = await fetch('/api/metrics');
      const d = await res.json();
      latest = d;
      document.getElementById('updated').textContent =
        'Updated ' + new Date(d.generatedAt).toLocaleString() +
        (d.latestDeploy ? ' · Deploy ' + d.latestDeploy.versionId.slice(0, 8) : '');

      const alertsEl = document.getElementById('alerts');
      alertsEl.innerHTML = d.alerts.length === 0
        ? '<div class="alert ok">All systems healthy — no error spikes or quota warnings.</div>'
        : d.alerts.map(a => '<div class="alert ' + a.level + '">' + a.message + '</div>').join('');

      const kpis = [];
      kpis.push(card('Live /api/health', d.health.ok ? 'OK' : 'FAIL', 'HTTP ' + d.health.status + ' · ' + d.health.latencyMs + ' ms'));
      if (d.d1) {
        const mb = (d.d1.database_size / 1048576).toFixed(1);
        const sPct = (d.d1.database_size / d.limits.d1StorageBytes) * 100;
        const rPct = (d.d1.rows_read_24h / d.limits.d1RowsReadPerDay) * 100;
        const wPct = (d.d1.rows_written_24h / d.limits.d1RowsWrittenPerDay) * 100;
        kpis.push(card('D1 Storage', mb + ' MB', sPct.toFixed(2) + '% of 5 GB Free Tier', sPct));
        kpis.push(card('D1 Rows Read (24h)', d.d1.rows_read_24h.toLocaleString(), rPct.toFixed(2) + '% of 5M · ' + d.d1.read_queries_24h + ' queries', rPct));
        kpis.push(card('D1 Rows Written (24h)', d.d1.rows_written_24h.toLocaleString(), wPct.toFixed(2) + '% of 100k · ' + d.d1.write_queries_24h + ' queries', wPct));
      }
      if (d.worker && !d.worker.error) {
        const reqPct = (d.worker.requests24h / d.limits.workerRequestsPerDay) * 100;
        const cpuPct = (d.worker.cpuP99Ms / d.limits.workerCpuMsPerReq) * 100;
        kpis.push(card('Worker Requests (24h)', d.worker.requests24h.toLocaleString(), reqPct.toFixed(2) + '% of 100k Free Tier', reqPct));
        kpis.push(card('Worker Errors (24h)', String(d.worker.errors24h), d.worker.errorRatePct.toFixed(2) + '% error rate'));
        kpis.push(card('Worker CPU p99', d.worker.cpuP99Ms + ' ms', 'p50: ' + d.worker.cpuP50Ms + ' ms · Limit: 10 ms', cpuPct));
      } else {
        kpis.push(card('Worker Telemetry', 'Token Needed', 'Add CLOUDFLARE_API_TOKEN to .env.local for 24h requests, CPU & error logs'));
      }
      document.getElementById('kpis').innerHTML = kpis.join('');

      if (d.tables) {
        document.getElementById('tablesGrid').innerHTML = [
          card('Users', String(d.tables.users), 'Registered accounts'),
          card('Activities', Number(d.tables.activities).toLocaleString(), '+' + d.tables.activities_24h + ' (24h) · +' + d.tables.activities_7d + ' (7d)'),
          card('City Coverage Rows', String(d.tables.coverage_rows), 'Cached cloud city progress'),
          card('Live Tracks / Strava', d.tables.live_tracks + ' / ' + d.tables.strava_connections, 'Active shares / Strava links'),
        ].join('');
      }

      const errEl = document.getElementById('errorsBody');
      if (!d.hasApiToken) {
        errEl.innerHTML = 'Set <code>CLOUDFLARE_API_TOKEN</code> (Account Analytics:Read + Workers Observability:Read) in <code>.env.local</code> to stream recent Worker errors here.';
      } else if (d.recentErrors.length === 0) {
        errEl.innerHTML = 'No Worker errors in the last 24 hours.';
      } else {
        errEl.innerHTML = '<table><thead><tr><th>Time</th><th>Outcome</th><th>Path</th><th>HTTP</th><th>CPU</th></tr></thead><tbody>' +
          d.recentErrors.map(e => '<tr><td>' + (e.timestamp || '-') + '</td><td>' + e.outcome + '</td><td><code>' + e.path + '</code></td><td>' + (e.status ?? '-') + '</td><td>' + (e.cpuTimeMs ?? '-') + ' ms</td></tr>').join('') +
          '</tbody></table>';
      }
    }
    function copyJson() {
      if (!latest) return;
      navigator.clipboard?.writeText(JSON.stringify(latest, null, 2));
    }
    loadData();
  </script>
</body>
</html>`;
}

const args = new Set(process.argv.slice(2));

if (args.has('--dashboard')) {
  const port = Number(process.env.OPS_PORT || 4311);
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/metrics') {
      const snap = await collectSnapshot();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(snap));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderDashboardHtml());
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`\n  Rotas Backend Ops Dashboard running at http://127.0.0.1:${port}\n`);
  });
} else {
  const snap = await collectSnapshot();
  if (args.has('--json')) {
    console.log(JSON.stringify(snap, null, 2));
  } else {
    printCliReport(snap);
  }
}
