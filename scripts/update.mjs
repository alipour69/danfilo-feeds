#!/usr/bin/env node
/**
 * Danfilo IMDb feeds builder.
 *
 * Fetches IMDb data from IMDb's public GraphQL endpoint and writes JSON files:
 *   data/top-movies.json      250 movies chart   (id, rank, title, image, imdb_rate)
 *   data/top-series.json      250 TV shows chart (id, rank, title, image, imdb_rate)
 *   data/box-office.json      US weekend box office (id, rank, title, image, weekend)
 *   data/upcoming-movies.json upcoming movies    (id, title, full_title, date, type, image)
 *   data/upcoming-series.json upcoming TV shows  (id, title, full_title, date, type, image)
 *
 * Every file is { updated_at, data: [...] } (box-office also has weekend_start/weekend_end).
 * A file is written only when its fetch succeeds; a failed source keeps the previous file.
 * Exit code is 1 if any source failed (so the GitHub Actions run is marked as failed).
 *
 * No dependencies (Node 18+).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'data');
const ENDPOINT = process.env.IMDB_GRAPHQL_URL || 'https://api.graphql.imdb.com/';
const MAX_UPCOMING = 200;     // max items per upcoming file
const PAGE_SIZE = 100;        // comingSoon page size
const TOP_MIN = 200;          // fewer items than this = suspicious, keep old file

const HEADERS = {
  'content-type': 'application/json',
  'x-imdb-client-name': 'imdb-web-next',
  origin: 'https://www.imdb.com',
  referer: 'https://www.imdb.com/',
  'accept-language': 'en-US,en;q=0.9',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function gql(query, variables, tries = 3) {
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: HEADERS,
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(45000),
      });
      const text = await res.text();
      let json;
      try { json = JSON.parse(text); } catch { throw new Error(`HTTP ${res.status}: response is not JSON`); }
      if (!res.ok || json.errors) {
        const message = json.errors?.[0]?.message || text.slice(0, 200);
        const err = new Error(`HTTP ${res.status}: ${message}`);
        err.retryable = res.status >= 500 || res.status === 429;
        throw err;
      }
      return json.data;
    } catch (e) {
      lastError = e;
      if (attempt < tries && e.retryable !== false) await sleep(attempt * 4000);
      else if (attempt < tries && e.name === 'TypeError') await sleep(attempt * 4000);   // network error
      else if (attempt < tries && (e.name === 'TimeoutError' || e.name === 'AbortError')) await sleep(attempt * 4000);
      else break;
    }
  }
  throw lastError;
}

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

function poster(url) {
  const u = clean(url);
  return /^https?:\/\//i.test(u) ? u : '';
}

function rate(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 10 ? n.toFixed(1) : '';
}

function money(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '';
  const unit = (v, suffix) => `$${(Math.round(v * 10) / 10).toString().replace(/\.0$/, '')}${suffix}`;
  if (n >= 1e9) return unit(n / 1e9, 'B');
  if (n >= 1e6) return unit(n / 1e6, 'M');
  if (n >= 1e3) return unit(n / 1e3, 'K');
  return '$' + Math.round(n);
}

/* ------------------------------------------------------------ top 250 */

const CHART_QUERY = `query TopChart($chart: ChartTitleOptions!, $first: Int!) {
  chartTitles(chart: $chart, first: $first) {
    total
    edges {
      node {
        id
        titleText { text }
        primaryImage { url }
        ratingsSummary { aggregateRating }
        releaseYear { year }
        titleType { id }
      }
    }
  }
}`;

async function topChart(chartType) {
  const data = await gql(CHART_QUERY, { chart: { chartType }, first: 250 });
  const edges = data?.chartTitles?.edges || [];
  const seen = new Set();
  const rows = [];
  for (let i = 0; i < edges.length; i++) {
    const node = edges[i]?.node || {};
    const id = clean(node.id).toLowerCase();
    const title = clean(node.titleText?.text);
    if (!/^tt\d{6,10}$/.test(id) || !title || seen.has(id)) continue;
    seen.add(id);
    const row = { id, rank: rows.length + 1, title, image: poster(node.primaryImage?.url) };
    const r = rate(node.ratingsSummary?.aggregateRating);
    if (r) row.imdb_rate = r;
    rows.push(row);
    if (rows.length >= 250) break;
  }
  if (rows.length < TOP_MIN) throw new Error(`chart ${chartType}: only ${rows.length} items (expected 250)`);
  return rows;
}

/* ------------------------------------------------------------ box office */

const BOX_QUERY = `query BoxOffice($limit: Int!) {
  boxOfficeWeekendChart(limit: $limit) {
    weekendStartDate
    weekendEndDate
    entries {
      title {
        id
        titleText { text }
        primaryImage { url }
        releaseYear { year }
        lifetimeGross(boxOfficeArea: DOMESTIC) { total { amount currency } }
      }
      weekendGross { total { amount currency } }
    }
  }
}`;

async function boxOffice() {
  const data = await gql(BOX_QUERY, { limit: 10 });
  const chart = data?.boxOfficeWeekendChart || {};
  const entries = chart.entries || [];
  const seen = new Set();
  const rows = [];
  for (const entry of entries) {
    const t = entry?.title || {};
    const id = clean(t.id).toLowerCase();
    const title = clean(t.titleText?.text);
    if (!/^tt\d{6,10}$/.test(id) || !title || seen.has(id)) continue;
    seen.add(id);
    const total = entry?.weekendGross?.total || {};
    const row = { id, rank: rows.length + 1, title, image: poster(t.primaryImage?.url) };
    const cash = money(total.amount);
    if (cash) row.weekend = cash;
    const lifetime = money(t.lifetimeGross?.total?.amount);
    if (lifetime) row.gross = lifetime;
    rows.push(row);
  }
  if (rows.length < 5) throw new Error(`box office: only ${rows.length} items (expected 10)`);
  const iso = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(clean(d)) ? clean(d) : '');
  return { rows, weekend_start: iso(chart.weekendStartDate), weekend_end: iso(chart.weekendEndDate) };
}

/* ------------------------------------------------------------ coming soon */

const COMING_QUERY = `query ComingSoon($after: ID, $type: ComingSoonType!, $first: Int!, $from: Date!) {
  comingSoon(after: $after, comingSoonType: $type, first: $first, releasingOnOrAfter: $from) {
    edges {
      node {
        id
        titleText { text }
        primaryImage { url }
        releaseYear { year }
        releaseDate { day month year }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const pad = (n) => String(n).padStart(2, '0');
const todayUTC = () => new Date().toISOString().slice(0, 10);

async function comingSoon(comingSoonType, type) {
  const from = todayUTC();
  const seen = new Set();
  const rows = [];
  let after = null;
  for (let page = 0; page < 10 && rows.length < MAX_UPCOMING; page++) {
    const data = await gql(COMING_QUERY, { after, type: comingSoonType, first: PAGE_SIZE, from });
    const conn = data?.comingSoon || {};
    const edges = conn.edges || [];
    for (const edge of edges) {
      const node = edge?.node || {};
      const id = clean(node.id).toLowerCase();
      const title = clean(node.titleText?.text);
      const rd = node.releaseDate || {};
      const day = Number(rd.day), month = Number(rd.month), year = Number(rd.year);
      // Only items with a full release date (year-only entries cannot show a countdown)
      if (!/^tt\d{6,10}$/.test(id) || !title || seen.has(id)) continue;
      if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 2000)) continue;
      const date = `${year}-${pad(month)}-${pad(day)}`;
      if (date < from) continue;
      seen.add(id);
      rows.push({
        id,
        title,
        full_title: `${title} (${year})`,
        date,
        type,
        image: poster(node.primaryImage?.url),
      });
      if (rows.length >= MAX_UPCOMING) break;
    }
    if (!conn.pageInfo?.hasNextPage || !conn.pageInfo?.endCursor || !edges.length) break;
    after = conn.pageInfo.endCursor;
    await sleep(500);
  }
  if (rows.length < 10) throw new Error(`coming soon (${comingSoonType}): only ${rows.length} items`);
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return rows;
}

/* ------------------------------------------------------------ output */

const SOURCES = [
  {
    file: 'top-movies.json',
    run: () => topChart('TOP_RATED_MOVIES'),
    pack: (rows, updatedAt) => ({ updated_at: updatedAt, data: rows }),
  },
  {
    file: 'top-series.json',
    run: () => topChart('TOP_RATED_TV_SHOWS'),
    pack: (rows, updatedAt) => ({ updated_at: updatedAt, data: rows }),
  },
  {
    file: 'box-office.json',
    run: boxOffice,
    pack: ({ rows, weekend_start, weekend_end }, updatedAt) => ({
      updated_at: updatedAt, weekend_start, weekend_end, data: rows,
    }),
  },
  {
    file: 'upcoming-movies.json',
    run: () => comingSoon('MOVIE', 'movie'),
    pack: (rows, updatedAt) => ({ updated_at: updatedAt, data: rows }),
  },
  {
    file: 'upcoming-series.json',
    run: () => comingSoon('TV', 'series'),
    pack: (rows, updatedAt) => ({ updated_at: updatedAt, data: rows }),
  },
];

async function main() {
  await mkdir(DATA_DIR, { recursive: true });
  const updatedAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  let failed = 0;
  for (const source of SOURCES) {
    try {
      const result = await source.run();
      const payload = source.pack(result, updatedAt);
      await writeFile(join(DATA_DIR, source.file), JSON.stringify(payload, null, 1) + '\n', 'utf8');
      const count = Array.isArray(payload.data) ? payload.data.length : 0;
      console.log(`OK   ${source.file.padEnd(22)} ${String(count).padStart(3)} items`);
    } catch (e) {
      failed++;
      console.error(`FAIL ${source.file.padEnd(22)} ${e?.message || e}`);
    }
  }
  console.log(`Done at ${updatedAt} — ${SOURCES.length - failed}/${SOURCES.length} sources updated.`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exitCode = 1;
});
