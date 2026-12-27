#!/usr/bin/env bun
// Bun provides Node-compatible fs/promises; node types are intentionally not required at runtime.
/// <reference types="bun" />
import { readFile as outputReadFile, readdir as outputReadDir } from 'node:fs/promises';
import { createHash as outputCreateHash } from 'node:crypto';
import { join as outputJoin } from 'node:path';
import { fileURLToPath as outputFileURLToPath, pathToFileURL } from 'node:url';

// Console presentation; no changes to provider requests or persisted data.
/** Presentation only: no requests, writes, filtering, or changes to updater state. */

const outputClean = (value: unknown): string => String(value ?? 'null').replace(/[\r\n\t]+/g, ' ');
/** Presentation only: per-fund retry and fallback notices are printed when VERBOSE is enabled. */
const outputVerbose = (): boolean => /^(1|true|yes|on)$/i.test((globalThis as any).process?.env?.VERBOSE ?? '');
function outputNote(message: string): void { if (outputVerbose()) console.warn(message); }
/** Presentation only: run as the main script (not for --help), every console line starts with the repo column, the name padded
 *  to OUTPUT_REPO_WIDTH and one space, no brackets (owner 2026-12-15, one space between columns 2026-12-16), so a repo run alone prints the same columns as the
 *  workspace runs, where only the aggregator columns come in front (owner 2026-12-14).
 *  OUTPUT_REPO_WIDTH is the longest repo name of the hub updaters (Northern-Trust), etf-std blocks.test.ts keeps it so. */
const OUTPUT_REPO_WIDTH = 14;
/** Every line has the same columns after the repo column (owner 2026-12-14), printed without brackets (owner 2026-12-15): the
 *  progress `n/N` (n right-aligned to 4, N left-aligned to 4, so the slash keeps its column; blank when the line has none) and one
 *  space, TICKER (7), status (10), then the text. The updater itself keeps its 13-wide tags (`[   25/51   ]`, `[ done      ]`,
 *  check-log-tags.ts); only here the brackets go: a word tag is a status and moves into the status column, a line without a tag
 *  gets blank columns. The hub and workspace scripts do the same for the lines a repo did not put in columns (repo_column). */
function outputColumns(line: string): string {
  const tag = /^\[[^\]]*\]/.exec(line);
  if (tag && tag[0].length === 13) {
    const inner = tag[0].slice(1, -1).trim(), rest = line.slice(13).replace(/^ /, '');
    const count = /^(\d+)\/(\d+)$/.exec(inner);
    if (count) return `${count[1].padStart(4)}/${count[2].padEnd(4)} ${rest}`;
    return `${' '.repeat(10)}${inner ? `${' '.repeat(7)}${inner.padEnd(10)}` : ''}${rest}`;
  }
  return `${' '.repeat(27)}${line}`;
}
function outputPrefixConsole(repo: string): void {
  const column = `${repo.padEnd(OUTPUT_REPO_WIDTH)} `;
  const format: (...args: any[]) => string = require('node:util').format;
  (['log', 'info', 'warn', 'error'] as const).forEach((level) => {
    const write = console[level].bind(console);
    console[level] = (...args: any[]) => write(format(...args).split('\n').map((line) => (line ? column + outputColumns(line) : column.trimEnd())).join('\n'));
  });
}
if (typeof require !== 'undefined' && require.main === module && !process.argv.slice(2).some((arg) => ['-h', '--help', 'help'].includes(arg))) outputPrefixConsole(String(__dirname).split(/[\\/]/).slice(-2, -1)[0] ?? '');
// <cli-flags> shared block of .claude/tools/etfs/etf-std/cli-flags.block.ts, applied by apply-block.ts: never edit it in one repo
/** Flags of every updater (owner 2026-12-15): each flag is a short way to its env var and beats it */
export const CLI_FLAGS_HELP = [
  'Flags (each one sets its env var, a flag beats the env var):',
  '  -h, --help            this help',
  '  -l N, --limit N       for tests: at most N funds or stocks per run (MAX_FETCHES=N)',
  '  -p N, --parallel N    N funds or stocks at the same time (CONCURRENCY=N)',
].join('\n');
/** Pure: -l N, --limit N, --limit=N, -lN -> MAX_FETCHES; -p N, --parallel N, --parallel=N, -pN -> CONCURRENCY; -h, --help,
 *  help -> help. Every other argument is left to the updater. A missing or non-positive value is an error */
export function cliFlags(argv: readonly string[]): { env: Record<string, string>; help: boolean; error: string | null } {
  const env: Record<string, string> = {};
  const names: Record<string, [string, string]> = { l: ['-l', 'MAX_FETCHES'], limit: ['-l', 'MAX_FETCHES'], p: ['-p', 'CONCURRENCY'], parallel: ['-p', 'CONCURRENCY'] };
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help' || arg === 'help') { help = true; continue; }
    const m = /^(?:-(l|p)(.*)|--(limit|parallel)(?:=(.*))?)$/.exec(arg);
    if (!m) continue;
    const name = names[m[1] ?? m[3] ?? ''];
    const inline = m[1] ? m[2] : m[4];
    const value = inline !== undefined && inline !== '' ? inline : m[3] !== undefined && m[4] !== undefined ? '' : argv[++i] ?? '';
    if (!/^[1-9][0-9]*$/.test(value)) return { env, help, error: `${name[0]} needs a positive number, got '${value}'` };
    env[name[1]] = value;
  }
  return { env, help, error: null };
}
if (typeof require !== 'undefined' && require.main === module) {
  const cliFlagsRun = cliFlags(process.argv.slice(2));
  if (cliFlagsRun.error) { console.error(`update-data: ${cliFlagsRun.error}`); process.exit(2); }
  Object.assign(process.env, cliFlagsRun.env);
  if (cliFlagsRun.help) console.log(CLI_FLAGS_HELP);
}
// </cli-flags>
/** Names are the canonical environment knobs, not internal parser properties. */
function outputConfigEntries(config: Record<string, any>): [string, string][] {
  const values = new Map<string, string>();
  const aliases: Record<string, string> = {
    requestSleepSeconds: 'REQUEST_SLEEP', categories: 'CATEGORY',
    aumRange: 'AUM', terRange: 'TER', dividendYieldRange: 'DIVIDEND_YIELD', secYieldRange: 'SEC_YIELD',
    performanceRanges: 'PERFORMANCE', totalReturnRanges: 'TOTAL_RETURN',
    skipVanEck: 'SKIP_VANECK', skipProShares: 'SKIP_PROSHARES',
    skipWisdomTree: 'SKIP_WISDOMTREE', skipGoldmanSachs: 'SKIP_GOLDMANSACHS',
    skipGlobalX: 'SKIP_GLOBALX', skipNorthernTrust: 'SKIP_NORTHERNTRUST',
  };
  const range = (v: any): string => typeof v === 'string' ? v : v?.source ?? `${Number.isFinite(v?.min) ? v.min : ''}:${Number.isFinite(v?.max) ? v.max : ''}`;
  for (const [key, value] of Object.entries(config)) {
    if (['proxyGapMs', 'fetchTimeoutMs', 'retryDelayMs'].includes(key)) continue;
    const name = aliases[key] ?? (/^[A-Z0-9_]+$/.test(key) ? key : key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase());
    if (name === 'PERFORMANCE' || name === 'TOTAL_RETURN') {
      for (const period of ['YTD', '1Y', '3Y', '5Y', '10Y']) values.set(`${name}_${period}`, range(value?.[period]));
    } else if (['AUM', 'TER', 'DIVIDEND_YIELD', 'SEC_YIELD'].includes(name)) {
      values.set(name, range(value));
    } else {
      values.set(name, value instanceof Set ? Array.from(value).join(',') || 'all' : Array.isArray(value) ? value.join(',') || 'all' : outputClean(value));
    }
  }
  const first = ['MAX_FETCHES', 'REQUEST_SLEEP', 'CONCURRENCY'];
  return Array.from(values).sort(([a], [b]) => {
    const ai = first.indexOf(a), bi = first.indexOf(b);
    return (ai < 0 ? first.length : ai) - (bi < 0 ? first.length : bi) || a.localeCompare(b);
  });
}
function outputConfigValue(key: string, value: string): string {
  if (/TOKEN|PASSWORD|SECRET|COOKIE|SEC_UA/i.test(key)) return '<redacted>';
  if (key === 'TICKERS' && ['', 'null', 'undefined'].includes(value)) return 'all';
  return outputClean(value);
}
function outputPrintConfig(brand: string, config: Record<string, any>): void {
  const entries: [string, string][] = [...outputConfigEntries(config), ['VERBOSE', String(outputVerbose())]];
  console.log(`[ config    ] ${brand} updater:\n${entries.map(([key, value]) => `               ${key}=${outputConfigValue(key, value)}`).join('\n')}`);
}
function outputHasOutputFilters(config: Record<string, any>): boolean {
  return outputConfigEntries(config).some(([name, value]) =>
    /^(CATEGORY|AUM|TER|DIVIDEND_YIELD|SEC_YIELD|PERFORMANCE_|TOTAL_RETURN_)/.test(name) &&
    !['', ':', 'null', 'all'].includes(value));
}
function outputPrintFilter(selected: number, total: number, deferred = false): void {
  console.log(`[ filter    ] ${selected} of ${total} funds ${deferred ? 'selected for evaluation (data-dependent filters applied per fund)' : 'pass filters'}`);
}
function outputStable(value: any): any {
  if (Array.isArray(value)) return value.map(outputStable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().filter(key => !['generatedAt', 'catalogReadAt'].includes(key)).map(key => [key, outputStable(value[key])]));
  return value;
}
function outputContentKey(value: unknown): string { return JSON.stringify(outputStable(value)) ?? 'null'; }
/** One fund as published: the digest, the parsed meta.json and the content of every other json file by its path */
type OutputFund = { digest: string; meta?: any; files?: Record<string, string> };
async function outputInspectFund(root: URL | string, ticker: string): Promise<OutputFund> {
  const dir = outputJoin(root instanceof URL ? outputFileURLToPath(root) : root, 'funds', ticker);
  const hash = outputCreateHash('sha256');
  const files: Record<string, string> = {};
  async function visit(path: string): Promise<void> {
    const entries = await outputReadDir(path, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) await visit(outputJoin(path, entry.name));
      else if (entry.name.endsWith('.json')) {
        const text = await outputReadFile(outputJoin(path, entry.name), 'utf8').catch(() => '');
        const name = outputJoin(path.slice(dir.length), entry.name);
        let content = text;
        try { content = outputContentKey(JSON.parse(text)); } catch { /* not json: compared as text */ }
        hash.update(name);
        hash.update(content);
        if (name !== 'meta.json') files[name] = content;
      }
    }
  }
  await visit(dir);
  const meta = await outputReadFile(outputJoin(dir, 'meta.json'), 'utf8').then(JSON.parse).catch(() => ({}));
  return { digest: hash.digest('hex'), meta, files };
}
/** The groups of `changed=` in print order, and the group of every meta.json key, worksheet and data folder (not listed: other) */
const OUTPUT_GROUPS = ['price', 'nav', 'dividends', 'holdings', 'history', 'returns', 'other'];
const OUTPUT_GROUP_KEYS: Record<string, string> = Object.fromEntries(Object.entries({
  price: 'marketPrice closePrice closePriceValue closePriceAsOfDate pricing bidAskSpread bidAskSpreadValue midpoint',
  nav: 'nav navValue aum aumValue netAssets totalNetAssets netAssetsAsOf premiumDiscount premiumDiscountValue premiumDiscountAsOfDate premiumDiscountDerivedValue premiumDiscountHistory premium-discount sharesOutstanding shares',
  dividends: 'distributions Distributions distributionEvents distributionCount distributionFrequency yields dividendYield secYield secYieldText secYieldValue secYieldAsOf',
  holdings: 'holdings Holdings holdingsCount topHoldings',
  history: 'history Historical historyCount',
  returns: 'returns officialReturns officialMarketPriceReturns performance Performance metrics',
}).flatMap(([group, keys]) => keys.split(' ').map((key) => [key, group])));
/** The yield figures the dividend pass writes into meta.json after the fund line is printed (dividends block,
 *  dividendSetIndicated): until then the file holds the fund loop's own interim figure, so they are not compared. The plain
 *  dividendYield family only when the published one is the updater's indicated yield, an official yield counts */
const OUTPUT_DIVIDEND_FIGURE = /^indicated(Dividend)?Yield(Text)?$/;
const OUTPUT_DIVIDEND_FIGURE_ALL = /^(indicatedYield|indicatedDividendYield|dividendYield|effectiveYield)(Text|Basis|BasisText|Kind)?$|^(distributionRate|dividendYieldSource|effectiveYieldBasisCode|dividendYieldComputed|effectiveYieldComputed)$/;
/** Which field groups of one fund differ, as `price,holdings(3)`: the number counts the holdings or history rows that are new
 *  or changed (or gone, when more). Empty for a fund that was not published before. Clock stamps never count */
function outputChanged(before: OutputFund, after: OutputFund): string {
  if (!before.meta || !Object.keys(before.meta).length || !before.files) return '';
  const rows: Record<string, number> = {};
  const mark = (key: string): string => {
    const group = OUTPUT_GROUP_KEYS[key] ?? 'other';
    rows[group] = rows[group] ?? 0;
    return group;
  };
  const compare = (a: any, b: any, found: (key: string) => void): void => {
    Object.keys({ ...a, ...b }).forEach((key) => { if (outputContentKey(a?.[key]) !== outputContentKey(b?.[key])) found(key); });
  };
  const computed = [before.meta, before.meta.yields, before.meta.metrics].some((part) => part?.dividendYieldBasis === 'indicated');
  const skip = computed ? OUTPUT_DIVIDEND_FIGURE_ALL : OUTPUT_DIVIDEND_FIGURE;
  const clean = (meta: any): any => JSON.parse(JSON.stringify(meta ?? {}, (key, value) => (skip.test(key) ? undefined : value)));
  const published = clean(before.meta), fresh = clean(after.meta);
  compare(published, fresh, (key) => {
    if (key === 'worksheets') compare(published.worksheets, fresh.worksheets, mark);
    else if (key !== 'generatedAt' && key !== 'catalogReadAt') mark(key);
  });
  const old: Record<string, string[]> = {};
  const now: Record<string, string[]> = {};
  const collect = (into: Record<string, string[]>, group: string, content: string | undefined): void => {
    let page: any;
    try { page = JSON.parse(content ?? 'null'); } catch { return; }
    if (Array.isArray(page?.rows)) into[group] = (into[group] ?? []).concat(page.rows.map(outputContentKey));
  };
  const files = { ...before.files, ...after.files };
  Object.keys(files).forEach((name) => {
    const folder = name.split(/[\\/]/).filter(Boolean);
    const group = OUTPUT_GROUP_KEYS[folder.length > 1 ? folder[0] : ''] ?? 'other';
    collect(old, group, before.files?.[name]);
    collect(now, group, after.files?.[name]);
    if (before.files?.[name] !== after.files?.[name]) rows[group] = rows[group] ?? 0;
  });
  const missing = (from: string[], other: string[]): number => {
    const left: Record<string, number> = {};
    other.forEach((row) => { left[row] = (left[row] ?? 0) + 1; });
    return from.filter((row) => (left[row] ? (left[row]--, false) : true)).length;
  };
  ['holdings', 'history'].forEach((group) => {
    if (rows[group] === undefined) return;
    const a = old[group] ?? [], b = now[group] ?? [];
    rows[group] = Math.max(missing(b, a), missing(a, b));
  });
  return OUTPUT_GROUPS.filter((group) => rows[group] !== undefined).map((group) => (rows[group] ? `${group}(${rows[group]})` : group)).join(',');
}
const outputCount = (value: any): unknown => typeof value === 'number' ? value : Array.isArray(value) ? value.length : value?.totalRows ?? value?.rows?.length ?? null;
const outputScalar = (value: any): any => value && typeof value === 'object' ? value.display ?? value.value ?? null : value;
const outputUnits: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12, THOUSAND: 1e3, MILLION: 1e6, BILLION: 1e9, TRILLION: 1e12 };
function outputMoney(value: any): string {
  const raw = value && typeof value === 'object' && typeof value.value === 'number' && Number.isFinite(value.value) ? value.value : outputScalar(value);
  if (raw === null || raw === undefined || raw === '—' || raw === '--') return 'null';
  const text = String(raw).replace(/[$,\s]/g, '');
  const match = text.match(/^([+-]?[\d.]+)(K|M|B|T|Thousand|Million|Billion|Trillion)?$/i);
  if (!match) return outputClean(raw);
  const number = Number(match[1]) * (outputUnits[match[2]?.toUpperCase() ?? ''] ?? 1);
  if (!Number.isFinite(number)) return 'null';
  for (const [unit, scale] of [['T', 1e12], ['B', 1e9], ['M', 1e6], ['K', 1e3]] as const) {
    if (Math.abs(number) >= scale) return `$${(number / scale).toFixed(1)}${unit}`;
  }
  return `$${number.toFixed(2)}`;
}
/** Yields: rounded to 2 decimals without trailing zeros; placeholders are omitted like null. */
function outputPercent(value: any): unknown {
  const raw = outputScalar(value);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Number(raw.toFixed(2)) : null;
  const text = String(raw).trim().replace(/%$/, '').trim();
  if (['', '-', '—', '--', 'n/a'].includes(text.toLowerCase())) return null;
  const number = Number(text.replace(/,/g, ''));
  return Number.isFinite(number) ? Number(number.toFixed(2)) : outputClean(raw);
}
function outputFundLine(index: number, total: number, ticker: string, status: string, data: any = {}, reason?: unknown): string {
  const metrics = data.metrics ?? {};
  // Presentation only. Keep valid zero/false values; omit unavailable fields.
  // outputMoney returns the string 'null' for an unavailable monetary value.
  const field = (key: string, value: unknown): string =>
    value === null || value === undefined || value === 'null' ? '' : `${key}=${outputClean(value)}`;
  const sources = [
    field('official', data.officialHistoryCount),
    field('yahoo', data.yahooHistoryCount),
  ].filter(part => part !== '').join(' ');
  const detail = [
    field('port', data.portId ?? data.portfolioId),
    field('history', outputCount(data.history ?? data.historyCount)),
    sources ? `(${sources})` : '',
    field('holdings', outputCount(data.holdings ?? data.holdingsCount)),
    field('divs', outputCount(data.worksheets?.Distributions ?? data.distributions)),
    field('netAssets', outputMoney(data.netAssets ?? data.aum)),
    field('total', outputMoney(data.totalFundNetAssets ?? data.totalNetAssets)),
    field('div', outputPercent(data.trailingYield ?? data.yields?.effectiveYield ?? data.yields?.dividendYield ?? data.dividendYield ?? metrics.dividendYield)),
    field('sec', outputPercent(data.secYield ?? data.yields?.secYield ?? metrics.secYield)),
    field('wp', data.workplaceRaw),
    field('changed', data.changed || null),
  ].filter(part => part !== '').join(' ');
  return `[ ${String(index).padStart(4)}/${String(total).padEnd(4)} ] ${outputClean(ticker).padEnd(6)} ${status.padEnd(9)}${detail ? ` ${detail}` : ''}${reason ? ` reason=${outputClean(reason)}` : ''}`;
}
function outputCreateReporter(root: URL | string, total: number) {
  let completed = 0;
  const tally = new Map<string, number>();
  return {
    before: (ticker: string) => outputInspectFund(root, ticker),
    async result(ticker: string, before: OutputFund, status?: string, reason?: unknown, extra: any = {}) {
      const after = await outputInspectFund(root, ticker);
      const final = status ?? (before.digest === after.digest ? 'unchanged' : 'updated');
      tally.set(final, (tally.get(final) ?? 0) + 1);
      const changed = final === 'updated' ? outputChanged(before, after) : '';
      console.log(outputFundLine(++completed, total, ticker, final, { ...after.meta, ...extra, changed }, reason));
    },
    /** First [ done ] line: the statuses of every fund line this reporter printed. */
    summary(startedAt: number): string {
      const order = ['updated', 'unchanged', 'kept', 'skipped', 'failed'];
      const statuses = [...order, ...Array.from(tally.keys()).filter(status => !order.includes(status))];
      return `[ done      ] ${completed} fund${completed === 1 ? '' : 's'}: ${statuses.map(status => `${tally.get(status) ?? 0} ${status}`).join(', ')} in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
    },
  };
}
/** Second [ done ] line: published totals. */
function outputCounts(funds: number, holdings: number, history: number): string {
  return `[ done      ] counts: ${funds.toLocaleString('en-US')} funds / ${holdings.toLocaleString('en-US')} holdings rows / ${history.toLocaleString('en-US')} history rows`;
}


// Goldman Sachs U.S.-listed ETF static data updater.
//
// The browser application is deliberately static. This script builds the feed
// under api/goldmansachs/** from public issuer/SEC/market-data sources:
//
//   catalog       Goldman Sachs Asset Management fund finder filtered to ETFs
//                 https://am.gs.com/en-us/individual/funds (48 ETFs), pinned
//                 by the checked-in universe seed in the universe seed in this file
//   fund page     https://am.gs.com/en-us/individual/funds/detail/PV<id>/<CUSIP>/<slug>
//                 (Quick Stats, Key Facts, Fees & Expenses, Pricing Table,
//                 Cumulative/Annualized/Quarterly returns, Rate, Distributions,
//                 Allocations top-10)
//   holdings      the All Holdings list of the fund page, read from the fund
//                 data API (daily, every position); SEC EDGAR Form N-PORT-P
//                 for the exact series only when that list is missing
//                 (EDGAR_FALLBACK, never older than the published holdings);
//                 the previous run is the last resort
//   distributions the Distributions table on the official fund page (Yahoo
//                 dividend events as the fallback)
//   history       Yahoo Finance's public chart endpoint (daily close, adjusted
//                 close, volume, dividends, splits)
//
// Since the October 2026 redesign the finder and the fund pages are client-rendered:
// their HTML carries no figures and the browser reads them from the public fund
// data API https://am.gs.com/services/funds (GraphQL, POST). The direct path asks
// that API the questions the pages ask (finder: ETF filter; fund: PV id + CUSIP
// from the page URL); the proxy fallback reads the rendered public page.
//
// Issuer requests are made directly with a browser-like User-Agent first; when
// the issuer answers a non-browser client with an error or a bot-wall page,
// the same public URL is read through the read-only r.jina.ai rendering proxy
// (identical to daggerok/Schwab). No user data or credentials are sent to
// the proxy. SEC and Yahoo requests stay direct.
//
// Usage: bun ./scripts/update-data.ts [--help]

import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { AsyncLocalStorage } from 'node:async_hooks';

// ---------------------------------------------------------------------------
// Universe seed (inlined from the former the universe seed in this file)
// ---------------------------------------------------------------------------

/**
 * Goldman Sachs ETF universe seed.
 *
 * Same role as `scripts/vaneck-funds.ts` in daggerok/VanEck and
 * `scripts/fidelity-funds.ts` in daggerok/Fidelity: a checked-in, reviewable
 * list of the funds the updater walks, so a refresh never silently changes the
 * universe and so the provider's own category vocabulary is preserved verbatim.
 *
 * Source of the catalog rows: the official **Goldman Sachs Asset Management
 * Fund Finder** (individual audience, ETF filter)
 * <https://am.gs.com/en-us/individual/funds?locale=en-us&audience=individual&sf=funds&filters=funds%7CETF&limit=100>,
 * which renders one card per ETF with the fund name, symbol, asset class, NAV,
 * average annual returns, distribution frequency and inception date, plus the
 * canonical detail-page URL
 * (`/funds/detail/PV<productId>/<CUSIP>/<slug>`).
 *
 * Verified live on 2026-09-21 against that finder:
 *   - the finder lists 48 ETFs: 31 Equity, 16 Fixed Income, 1 Commodities.
 *   - NAV column as of Sep 17, 2026; returns column as of Aug 31, 2026.
 *   - every Goldman Sachs ETF ticker is 3 or 4 characters long, which is what
 *     the pinned Ticker column width is sized from.
 *
 * `inceptionDate` is the finder's own inception date and never changes; live
 * fields (NAV, returns, AUM, expense ratio, yields) are refreshed from the
 * detail pages on every run.
 */

/** Provider asset-class headings, in the finder's own order and vocabulary. */
export const GOLDMAN_SACHS_CATEGORIES = [
  'EQUITY',
  'FIXED INCOME',
  'COMMODITIES',
] as const;

export type GoldmanSachsSeedFund = {
  /** Exchange ticker, e.g. 'GSLC'. */
  ticker: string;
  /** Fund name as printed by the finder. */
  name: string;
  /** Asset class as printed by the finder (verbatim provider vocabulary). */
  category: string;
  /** CUSIP as printed by the finder (link text of the CUSIP cell). */
  cusip: string;
  /** Canonical detail-page URL (finder card link). */
  fundPage: string;
  /** Inception date as printed by the finder ('Mon D, YYYY'). */
  inceptionDate: string;
};

/**
 * The 48-ETF universe, in finder order (alphabetical by fund name).
 * Finder read: 2026-09-21 (NAV as of Sep 17, 2026; returns as of Aug 31, 2026).
 */
export const GOLDMAN_SACHS_FUNDS: GoldmanSachsSeedFund[] = [
  // Fixed Income (16)
  {
    ticker: 'GEMD',
    name: 'Goldman Sachs Access Emerging Markets USD Bond ETF',
    category: 'FIXED INCOME',
    cusip: '381430388',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102979/381430388/goldman-sachs-access-emerging-markets-usd-bond-etf',
    inceptionDate: 'Feb 15, 2022',
  },
  {
    ticker: 'GHYB',
    name: 'Goldman Sachs Access High Yield Corporate Bond ETF',
    category: 'FIXED INCOME',
    cusip: '381430453',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102746/381430453/goldman-sachs-access-high-yield-corporate-bond-etf',
    inceptionDate: 'Sep 5, 2017',
  },
  {
    ticker: 'GTIP',
    name: 'Goldman Sachs Access Inflation Protected USD Bond ETF',
    category: 'FIXED INCOME',
    cusip: '381430362',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102998/381430362/goldman-sachs-access-inflation-protected-usd-bond-etf',
    inceptionDate: 'Oct 2, 2018',
  },
  {
    ticker: 'GIGB',
    name: 'Goldman Sachs Access Investment Grade Corporate Bond ETF',
    category: 'FIXED INCOME',
    cusip: '381430479',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102748/381430479/goldman-sachs-access-investment-grade-corporate-bond-etf',
    inceptionDate: 'Jun 6, 2017',
  },
  {
    ticker: 'GBIL',
    name: 'Goldman Sachs Access Treasury 0-1 Year ETF',
    category: 'FIXED INCOME',
    cusip: '381430529',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf',
    inceptionDate: 'Sep 6, 2016',
  },
  {
    ticker: 'GCOR',
    name: 'Goldman Sachs Access U.S. Aggregate Bond ETF',
    category: 'FIXED INCOME',
    cusip: '38149W101',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103404/38149W101/goldman-sachs-access-u-s-aggregate-bond-etf',
    inceptionDate: 'Sep 8, 2020',
  },
  {
    ticker: 'GPRF',
    name: 'Goldman Sachs Access U.S. Preferred Stock and Hybrid Securities ETF',
    category: 'FIXED INCOME',
    cusip: '38149W127',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105611/38149W127/goldman-sachs-access-u-s-preferred-stock-and-hybrid-securities-etf',
    inceptionDate: 'Jul 30, 2024',
  },
  // Equity (31)
  {
    ticker: 'GEM',
    name: 'Goldman Sachs ActiveBeta Emerging Markets Equity ETF',
    category: 'EQUITY',
    cusip: '381430206',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102391/381430206/goldman-sachs-active-beta-emerging-markets-equity-etf',
    inceptionDate: 'Sep 25, 2015',
  },
  {
    ticker: 'GSEU',
    name: 'Goldman Sachs ActiveBeta Europe Equity ETF',
    category: 'EQUITY',
    cusip: '381430305',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102392/381430305/goldman-sachs-active-beta-europe-equity-etf',
    inceptionDate: 'Mar 2, 2016',
  },
  {
    ticker: 'GSIE',
    name: 'Goldman Sachs ActiveBeta International Equity ETF',
    category: 'EQUITY',
    cusip: '381430107',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102390/381430107/goldman-sachs-active-beta-international-equity-etf',
    inceptionDate: 'Nov 6, 2015',
  },
  {
    ticker: 'GSJY',
    name: 'Goldman Sachs ActiveBeta Japan Equity ETF',
    category: 'EQUITY',
    cusip: '381430404',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102393/381430404/goldman-sachs-active-beta-japan-equity-etf',
    inceptionDate: 'Mar 2, 2016',
  },
  {
    ticker: 'GSLC',
    name: 'Goldman Sachs ActiveBeta U.S. Large Cap Equity ETF',
    category: 'EQUITY',
    cusip: '381430503',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102394/381430503/goldman-sachs-active-beta-u-s-large-cap-equity-etf',
    inceptionDate: 'Sep 17, 2015',
  },
  {
    ticker: 'GSSC',
    name: 'Goldman Sachs ActiveBeta U.S. Small Cap Equity ETF',
    category: 'EQUITY',
    cusip: '381430602',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102395/381430602/goldman-sachs-active-beta-u-s-small-cap-equity-etf',
    inceptionDate: 'Jun 28, 2017',
  },
  {
    ticker: 'GSWO',
    name: 'Goldman Sachs ActiveBeta World Equity ETF',
    category: 'EQUITY',
    cusip: '38149W739',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV104218/38149W739/goldman-sachs-active-beta-world-equity-etf',
    inceptionDate: 'Mar 15, 2022',
  },
  {
    ticker: 'GBND',
    name: 'Goldman Sachs Core Bond ETF',
    category: 'FIXED INCOME',
    cusip: '38149W473',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV109040/38149W473/goldman-sachs-core-bond-etf',
    inceptionDate: 'Jun 24, 2025',
  },
  {
    ticker: 'GCPB',
    name: 'Goldman Sachs Core Plus Bond ETF',
    category: 'FIXED INCOME',
    cusip: '38151N809',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV110568/38151N809/goldman-sachs-core-plus-bond-etf',
    inceptionDate: 'Nov 30, 2006',
  },
  {
    ticker: 'GIGL',
    name: 'Goldman Sachs Corporate Bond ETF',
    category: 'FIXED INCOME',
    cusip: '38149W465',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV109041/38149W465/goldman-sachs-corporate-bond-etf',
    inceptionDate: 'Jun 24, 2025',
  },
  {
    ticker: 'GEMQ',
    name: 'Goldman Sachs Data Enhanced Emerging Markets Equity ETF',
    category: 'EQUITY',
    cusip: '38149W390',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV110439/38149W390/goldman-sachs-data-enhanced-emerging-markets-equity-etf',
    inceptionDate: 'Sep 9, 2026',
  },
  {
    ticker: 'GIEQ',
    name: 'Goldman Sachs Data Enhanced International Equity ETF',
    category: 'EQUITY',
    cusip: '38149W382',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV110311/38149W382/goldman-sachs-data-enhanced-international-equity-etf',
    inceptionDate: 'May 19, 2026',
  },
  {
    ticker: 'GCAL',
    name: 'Goldman Sachs Dynamic California Municipal Income ETF',
    category: 'FIXED INCOME',
    cusip: '38149W564',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105933/38149W564/goldman-sachs-dynamic-california-municipal-income-etf',
    inceptionDate: 'Jul 23, 2024',
  },
  {
    ticker: 'GMNY',
    name: 'Goldman Sachs Dynamic New York Municipal Income ETF',
    category: 'FIXED INCOME',
    cusip: '38149W556',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105932/38149W556/goldman-sachs-dynamic-new-york-municipal-income-etf',
    inceptionDate: 'Jul 23, 2024',
  },
  {
    ticker: 'GUSE',
    name: 'Goldman Sachs Enhanced U.S. Equity ETF',
    category: 'EQUITY',
    cusip: '38149W424',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV109508/38149W424/goldman-sachs-enhanced-u-s-equity-etf',
    inceptionDate: 'Jan 31, 2008',
  },
  {
    ticker: 'GSEW',
    name: 'Goldman Sachs Equal Weight U.S. Large Cap Equity ETF',
    category: 'EQUITY',
    cusip: '381430438',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102787/381430438/goldman-sachs-equal-weight-u-s-large-cap-equity-etf',
    inceptionDate: 'Sep 12, 2017',
  },
  {
    ticker: 'GDOC',
    name: 'Goldman Sachs Future Health Care Equity ETF',
    category: 'EQUITY',
    cusip: '38149W770',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103944/38149W770/goldman-sachs-future-health-care-equity-etf',
    inceptionDate: 'Nov 9, 2021',
  },
  {
    ticker: 'GTEK',
    name: 'Goldman Sachs Future Tech Leaders Equity ETF',
    category: 'EQUITY',
    cusip: '38149W812',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103849/38149W812/goldman-sachs-future-tech-leaders-equity-etf',
    inceptionDate: 'Sep 14, 2021',
  },
  {
    ticker: 'GSGO',
    name: 'Goldman Sachs Growth Opportunities ETF',
    category: 'EQUITY',
    cusip: '38149W440',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV109510/38149W440/goldman-sachs-growth-opportunities-etf',
    inceptionDate: 'May 24, 1999',
  },
  {
    ticker: 'GVIP',
    name: 'Goldman Sachs Hedge Industry VIP ETF',
    category: 'EQUITY',
    cusip: '381430545',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102634/381430545/goldman-sachs-hedge-industry-vip-etf',
    inceptionDate: 'Nov 1, 2016',
  },
  {
    ticker: 'GINC',
    name: 'Goldman Sachs Income ETF',
    category: 'FIXED INCOME',
    cusip: '38151N882',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV110567/38151N882/goldman-sachs-income-etf',
    inceptionDate: 'Dec 3, 2019',
  },
  {
    ticker: 'GIND',
    name: 'Goldman Sachs India Equity ETF',
    category: 'EQUITY',
    cusip: '38149W481',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV106306/38149W481/goldman-sachs-india-equity-etf',
    inceptionDate: 'Apr 1, 2025',
  },
  {
    ticker: 'GINN',
    name: 'Goldman Sachs Innovate Equity ETF',
    category: 'EQUITY',
    cusip: '38149W820',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103686/38149W820/goldman-sachs-innovate-equity-etf',
    inceptionDate: 'Nov 6, 2020',
  },
  {
    ticker: 'JUST',
    name: 'Goldman Sachs JUST U.S. Large Cap Equity ETF',
    category: 'EQUITY',
    cusip: '381430396',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV102957/381430396/goldman-sachs-just-u-s-large-cap-equity-etf',
    inceptionDate: 'Jun 7, 2018',
  },
  {
    ticker: 'GSEE',
    name: 'Goldman Sachs MarketBeta Emerging Markets Equity ETF',
    category: 'EQUITY',
    cusip: '381430164',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103363/381430164/goldman-sachs-market-beta-emerging-markets-equity-etf',
    inceptionDate: 'May 12, 2020',
  },
  {
    ticker: 'GSID',
    name: 'Goldman Sachs MarketBeta International Equity ETF',
    category: 'EQUITY',
    cusip: '381430180',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103362/381430180/goldman-sachs-market-beta-international-equity-etf',
    inceptionDate: 'May 12, 2020',
  },
  {
    ticker: 'GGUS',
    name: 'Goldman Sachs MarketBeta Russell 1000 Growth Equity ETF',
    category: 'EQUITY',
    cusip: '38149W598',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105434/38149W598/goldman-sachs-market-beta-russell-1000-growth-equity-etf',
    inceptionDate: 'Nov 28, 2023',
  },
  {
    ticker: 'GVUS',
    name: 'Goldman Sachs MarketBeta Russell 1000 Value Equity ETF',
    category: 'EQUITY',
    cusip: '38149W580',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105433/38149W580/goldman-sachs-market-beta-russell-1000-value-equity-etf',
    inceptionDate: 'Nov 28, 2023',
  },
  {
    ticker: 'GXUS',
    name: 'Goldman Sachs MarketBeta Total International Equity ETF',
    category: 'EQUITY',
    cusip: '38150W206',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV104572/38150W206/goldman-sachs-market-beta-total-international-equity-etf',
    inceptionDate: 'May 31, 2023',
  },
  {
    ticker: 'GSUS',
    name: 'Goldman Sachs MarketBeta U.S. Equity ETF',
    category: 'EQUITY',
    cusip: '381430123',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103365/381430123/goldman-sachs-market-beta-u-s-equity-etf',
    inceptionDate: 'May 12, 2020',
  },
  {
    ticker: 'GUSA',
    name: 'Goldman Sachs MarketBeta US 1000 Equity ETF',
    category: 'EQUITY',
    cusip: '38150W107',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV104276/38150W107/goldman-sachs-market-beta-us-1000-equity-etf',
    inceptionDate: 'Apr 5, 2022',
  },
  {
    ticker: 'GTPE',
    name: 'Goldman Sachs MSCI World Private Equity Return Tracker ETF',
    category: 'EQUITY',
    cusip: '38149W457',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV109407/38149W457/goldman-sachs-msci-world-private-equity-return-tracker-etf',
    inceptionDate: 'Oct 21, 2025',
  },
  {
    ticker: 'GMUB',
    name: 'Goldman Sachs Municipal Income ETF',
    category: 'FIXED INCOME',
    cusip: '38149W549',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105934/38149W549/goldman-sachs-municipal-income-etf',
    inceptionDate: 'Jul 23, 2024',
  },
  {
    ticker: 'GPIQ',
    name: 'Goldman Sachs Nasdaq-100 Premium Income ETF',
    category: 'EQUITY',
    cusip: '38149W630',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105259/38149W630/goldman-sachs-nasdaq-100-premium-income-etf',
    inceptionDate: 'Oct 24, 2023',
  },
  {
    ticker: 'AAAU',
    name: 'Goldman Sachs Physical Gold ETF',
    category: 'COMMODITIES',
    cusip: '38150K103',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103623/38150K103/goldman-sachs-physical-gold-etf',
    inceptionDate: 'Jul 26, 2018',
  },
  {
    ticker: 'GPIX',
    name: 'Goldman Sachs S&P 500 Premium Income ETF',
    category: 'EQUITY',
    cusip: '38149W622',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105258/38149W622/goldman-sachs-s-p-500-premium-income-etf',
    inceptionDate: 'Oct 24, 2023',
  },
  {
    ticker: 'GSC',
    name: 'Goldman Sachs Small Cap Equity ETF',
    category: 'EQUITY',
    cusip: '38149W614',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105332/38149W614/goldman-sachs-small-cap-equity-etf',
    inceptionDate: 'Oct 3, 2023',
  },
  {
    ticker: 'GTOP',
    name: 'Goldman Sachs Technology Opportunities ETF',
    category: 'EQUITY',
    cusip: '38149W432',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV109507/38149W432/goldman-sachs-technology-opportunities-etf',
    inceptionDate: 'Oct 1, 1999',
  },
  {
    ticker: 'GSST',
    name: 'Goldman Sachs Ultra Short Bond ETF',
    category: 'FIXED INCOME',
    cusip: '381430230',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV103157/381430230/goldman-sachs-ultra-short-bond-etf',
    inceptionDate: 'Apr 15, 2019',
  },
  {
    ticker: 'GUMI',
    name: 'Goldman Sachs Ultra Short Municipal Income ETF',
    category: 'FIXED INCOME',
    cusip: '38149W572',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV105931/38149W572/goldman-sachs-ultra-short-municipal-income-etf',
    inceptionDate: 'Jul 23, 2024',
  },
  {
    ticker: 'GVLE',
    name: 'Goldman Sachs Value Opportunities ETF',
    category: 'EQUITY',
    cusip: '38149W416',
    fundPage:
      'https://am.gs.com/en-us/individual/funds/detail/PV109509/38149W416/goldman-sachs-value-opportunities-etf',
    inceptionDate: 'Jul 31, 2015',
  },
];

// --- TLS trust store (identical in every ETF repo) ---
const SYSTEM_CA_MARKER = 'ETF_UPDATER_SYSTEM_CA';
const CERT_ERROR = /UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT|CERT_HAS_EXPIRED|unable to get (?:local )?issuer certificate|self[- ]signed certificate|certificate has expired/i;

export function isCertError(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown; cause?: unknown } | null;
  return CERT_ERROR.test(`${String(e?.code ?? '')} ${String(e?.message ?? '')}`) || (e?.cause ? isCertError(e.cause) : false);
}

export function systemCaActive(env: Record<string, string | undefined> = process.env, execArgv: string[] = process.execArgv): boolean {
  return execArgv.includes('--use-system-ca') || env.NODE_USE_SYSTEM_CA === '1' || env[SYSTEM_CA_MARKER] === '1';
}

export function reexecWithSystemCa(): never {
  const child = Bun.spawnSync([process.execPath, '--use-system-ca', ...process.argv.slice(1)], {
    env: { ...process.env, [SYSTEM_CA_MARKER]: '1' },
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  process.exit(child.exitCode ?? 1);
}

/** mode: auto (restart once on an untrusted-certificate error), true (restart now), false (never). */
export function installSystemCa(mode: string, reexec: () => never = reexecWithSystemCa, active: boolean = systemCaActive()): void {
  if (mode === 'false' || active) return;
  if (mode === 'true') reexec();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    try { return await realFetch(...args); }
    catch (error) {
      if (!isCertError(error)) throw error;
      console.error('[ notice    ] TLS certificate not trusted; restarting once with --use-system-ca');
      return reexec();
    }
  }) as typeof fetch;
}

type JsonRecord = Record<string, any>;
type Range = { min?: number; max?: number };
type ReturnPeriod = 'YTD' | '1Y' | '3Y' | '5Y' | '10Y';
type RangeMap = Partial<Record<ReturnPeriod, Range>>;

const GS_SITE = 'https://am.gs.com';
const GS_CATALOG_URL = `${GS_SITE}/en-us/individual/funds?locale=en-us&audience=individual&sf=funds&filters=funds%7CETF&limit=100`;
/**
 * Fund data API behind the fund finder and the fund pages. Since the October 2026 redesign both pages are
 * client-rendered shells (a Next.js document whose HTML carries no fund figures); the browser reads every
 * value from this public GraphQL endpoint (POST, JSON). The direct path asks it the same questions the
 * pages ask; the r.jina.ai fallback still reads the rendered public page.
 */
const GS_FUNDS_API = `${GS_SITE}/services/funds`;
const GS_REQUEST_LOCALE = { country: 'us', language: 'en', audience: 'individual' } as const;
const GS_FINDER_QUERY = 'query getFundShareClasses($fundRequest: FundRequest) { fundShareClasses(fundRequest: $fundRequest) { funds { fundName fundType pvNumber shareClassId ticker marketingAssetClass distributionFrequency shareClassInceptionDate dailyPerformance { nav { asAtDate value } } monthlyPerformance { asAtDate annualisedReturns1yr annualisedReturns3yr annualisedReturns5yr annualisedReturns10yr annualisedReturnsSinceIncept } } } }';
const GS_DETAIL_QUERY = 'query getFundsDetail($fundDetailRequest: FundDetailRequest) { fundsDetail(fundDetailRequest: $fundDetailRequest) { fundName ticker cusip marketingAssetClass fundInceptionDate benchmark exchange navTicker intradayNavTicker quickStats { label asAtDate value currency suffix upDownValue upDownPctValue } feesAndExpenses { label asAtDate value suffix } pricingTable { label asAtDate value currency suffix } cumulativeReturnsAsAtDate cumulativeReturns annualizedReturnsAsAtDate annualizedReturns averageAnnualizedReturnsAsAtDate averageAnnualizedReturns quarterlyAnnualizedReturnsAsAtDate quarterlyAnnualizedReturns yield { label value asAtDate } distributions premiumsAndDiscount { asAtDate quarterInsights { id insights { label value } } } topHoldings { asAtDate data { series { name dataset { name y } } } } allHoldings { asAtDate holdings { coupon cusip holding isin marketValue maturityDate numberOfShares order portfolio sedol ticker } } } }';
const PROXY_PREFIX = 'https://r.jina.ai/';
const YAHOO_CHART_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';
const SEC_SITE = 'https://www.sec.gov';
const SEC_FUND_TICKERS_URL = `${SEC_SITE}/files/company_tickers_mf.json`;
const SEC_COMPANY_TICKERS_URL = `${SEC_SITE}/files/company_tickers.json`;
const SEC_UA_DEFAULT = '';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const PROXY_SLEEP_SECONDS = 3.2; // r.jina.ai anonymous tier is ~20 requests per minute

let API_ROOT = new URL('../api/goldmansachs/', pathToFileURL(__filename).href);
let INDEX_FILE = new URL('index.json', API_ROOT);
let STATE_FILE = new URL('update-state.json', API_ROOT);
/** Tests point the updater at a throwaway output directory. */
export function setApiRootForTests(root: URL): void {
  API_ROOT = root;
  INDEX_FILE = new URL('index.json', API_ROOT);
  STATE_FILE = new URL('update-state.json', API_ROOT);
}

const HOLDINGS_HEADERS = ['Name', 'Ticker', 'Identifier', 'Weight', 'Market Value', 'Shares Held', 'Asset Category'];
const BOND_HOLDINGS_HEADERS = [...HOLDINGS_HEADERS, 'Coupon', 'Maturity'];
/** Columns the fund data API adds to the sheet (a superset: the shared columns keep their positions). */
const GS_HOLDINGS_EXTRA_HEADERS = ['ISIN', 'SEDOL'];
/** Funds whose holdings legitimately fail a holdingsGuard check (geared, futures, look-through, top-N lists): ticker, or '*' for every fund -> relaxed checks. */
export const HOLDINGS_GUARD_RELAX: Record<string, string[]> = {};
/** Funds the issuer closed, each confirmed from an SEC filing or the issuer notice (`source`): never fetched or guarded, last published data kept, index row marked closed. */
export const CLOSED_FUNDS: ClosedFund[] = [];

/**
 * Funds listed first on TXSE ("TXSE" in the issuer data; listing exchange code F of the Nasdaq Trader file of 2026-12-24, TXSE at Yahoo): not one of the valid
 * exchanges, never published. The row's own exchange decides, this list only while no source names one. Delete a fund that moves to a valid exchange
 */
export const OFF_EXCHANGE_FUNDS: string[] = ['GGUS', 'GSUS', 'GVUS'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TRUTHY = new Set(['1', 'true', 'yes', 'y', 'on']);
const AUM_BOUNDS = { nano: [0, 10_000_000], micro: [10_000_000, 300_000_000], small: [300_000_000, 2_000_000_000], mid: [2_000_000_000, 10_000_000_000], large: [10_000_000_000, undefined] } as const;
const KNOWN_ASSET_CLASSES = ['Equity', 'Fixed Income', 'Commodities'];

export type CatalogReturns = {
  ytd: number | null;
  yr1: number | null;
  yr3: number | null;
  yr5: number | null;
  yr10: number | null;
  sinceInception: number | null;
};

export type CatalogFund = {
  ticker: string;
  name: string;
  category: string;
  categoryPath: string;
  inception: string | null;
  exchange: string;
  cusip: string;
  isin: string;
  benchmark: string;
  ter: number | null;
  grossTer: number | null;
  nav: number | null;
  close: number | null;
  premiumDiscount: number | null;
  netAssets: number | null;
  dividendYield: number | null;
  secYield: number | null;
  asOfDate: string | null;
  /** Distribution Frequency column of the fund finder ('Monthly' | 'Quarterly' | 'Annually' | 'None'). */
  frequency: string;
  /** As-of date of the finder Average Annual Returns column (null for funds too young to have one). */
  returnsAsOf: string | null;
  returns: CatalogReturns;
  fundPage: string;
  source: 'goldman' | 'previous index' | 'seed';
};

export type ChartDay = { date: string; close: number; adjClose: number; volume: number };
export type ParsedChart = {
  days: ChartDay[];
  dividends: Array<{ epoch: number; amount: number }>;
  exchangeName: string;
  regularMarketPrice: number | null;
  regularMarketTime: number | null;
  firstTradeDate: number | null;
};

export type PriceReturns = {
  asOfDate: string;
  mo1: number | null;
  qtd: number | null;
  ytd: number | null;
  yr1: number | null;
  cagr3y: number | null;
  cagr5y: number | null;
  cagr10y: number | null;
  siAnn: number | null;
};

/** One row of the official performance table (NAV or Market Price basis). */
export type OfficialReturnRow = {
  asOfDate: string;
  mo1: number | null;
  mo3: number | null;
  ytd: number | null;
  yr1: number | null;
  cagr3y: number | null;
  cagr5y: number | null;
  cagr10y: number | null;
  siAnn: number | null;
};

export type OfficialReturns = {
  monthEnd: { nav: OfficialReturnRow | null; marketPrice: OfficialReturnRow | null };
  quarterEnd: { nav: OfficialReturnRow | null; marketPrice: OfficialReturnRow | null };
};

/** Full holdings list of the fund data API, already in sheet shape. */
export type GsHoldings = { asOfDate: string | null; headers: string[]; rows: JsonRecord[] };

/** Official top-10 holdings block of the Allocations tab. */
export type GsTopHoldings = {
  asOfDate: string | null;
  /** '35.85% of Total Portfolio' headline. */
  top10Pct: number | null;
  rows: Array<{ name: string; weight: number | null }>;
};

export type ProductPageSummary = {
  name: string | null;
  cusip: string;
  exchange: string;
  assetClass: string;
  benchmark: string;
  inception: string | null;
  nav: number | null;
  navChange: number | null;
  navChangePct: number | null;
  navAsOfDate: string | null;
  /** Total Fund Assets (Daily), in USD. */
  aumDaily: number | null;
  aumDailyAsOfDate: string | null;
  /** Total Fund Assets (Monthly), in USD. */
  aumMonthly: number | null;
  aumMonthlyAsOfDate: string | null;
  totalHoldings: number | null;
  /** LBMA Gold Price line (AAAU only). */
  lbmaGoldPrice: number | null;
  lbmaGoldPriceAsOfDate: string | null;
  netExpenseRatio: number | null;
  grossExpenseRatio: number | null;
  marketPrice: number | null;
  marketPrice52wkRange: string;
  premiumDiscount: number | null;
  pricingAsOfDate: string | null;
  bidAsk: number | null;
  bidAskSpread30d: number | null;
  premiumDays: number | null;
  atNavDays: number | null;
  discountDays: number | null;
  /** 12 Month Trailing Distribution Rate (percent units). */
  distRate12M: number | null;
  /** Standardized 30-Day Subsidized Yield (percent units). */
  secYieldSubsidized: number | null;
  /** Standardized 30-Day Unsubsidized Yield (percent units). */
  secYieldUnsubsidized: number | null;
  yieldsAsOfDate: string | null;
  navTicker: string;
  iopvTicker: string;
  /** Distributions table, ascending by ex-date, deduplicated. */
  distributions: Distribution[];
  topHoldings: GsTopHoldings | null;
  /** Full daily holdings list of the fund data API (direct path only; null when the answer carries none). */
  allHoldings: GsHoldings | null;
  officialReturns: OfficialReturns;
  /** Which sections of the page are present at all (a heading or labelled value), whether or not their values parsed. */
  sections: PageSections;
  /** True only when the pricing table AND the performance (returns) tables are present: such a page has loaded fully. */
  loadedFully: boolean;
};

export type PageSections = { pricing: boolean; yields: boolean; returns: boolean; distributions: boolean; topHoldings: boolean };
const NO_SECTIONS: PageSections = { pricing: false, yields: false, returns: false, distributions: false, topHoldings: false };

export type Distribution = { epoch: number; amount: number };


type UpdaterConfig = {
  maxFetches: number;
  requestSleep: number;
  aum?: Range;
  ter?: Range;
  dividendYield?: Range;
  secYield?: Range;
  performance: RangeMap;
  totalReturn: RangeMap;
  concurrency: number;
  holdingsPageSize: number;
  historyPageSize: number;
  storeRawDownloads: boolean;
  maxRetries: number;
  tickers: Set<string> | null;
  historyRange: string;
  edgarFallback: boolean;
  skipGoldmanSachs: boolean;
  skipYahoo: boolean;
  secUa: string;
};

const EMPTY_RETURNS: CatalogReturns = { ytd: null, yr1: null, yr3: null, yr5: null, yr10: null, sinceInception: null };
const EMPTY_PRICE_RETURNS: PriceReturns = { asOfDate: '', mo1: null, qtd: null, ytd: null, yr1: null, cagr3y: null, cagr5y: null, cagr10y: null, siAnn: null };

/** One pacing lane per fund worker (see paceRequests); the r.jina.ai proxy shares one global gate. */
let requestLanes: Record<number, number> = {};
let proxyGateAt = 0;
const laneStore = new AsyncLocalStorage<number>();
let requestSleepSeconds = 1.5;
let secUserAgent = SEC_UA_DEFAULT;
/** One run's SEC state: the two SEC ticker tables (each loaded once) and the N-PORT reader cache (submissions and documents). */
let secState: { funds: Promise<Map<string, NportSeriesRef>> | null; names: Promise<Map<string, string>> | null; reader: Map<string, unknown> } = { funds: null, names: null, reader: new Map() };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function decodeEntities(value: string): string {
  return String(value ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&ndash;|&mdash;/gi, '-')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&reg;/gi, '®')
    .replace(/&trade;/gi, '™')
    .replace(/&copy;/gi, '©')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)));
}

function cleanText(value: unknown): string {
  return decodeEntities(String(value ?? ''))
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeTicker(value: unknown): string {
  return cleanText(value).replace(/[^A-Za-z0-9.-]/g, '').toUpperCase();
}

export function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const raw = cleanText(value);
  if (!raw || ['-', '--', '—', 'n/a', 'na', 'null', 'none'].includes(raw.toLowerCase())) return null;
  const negative = /^\(.*\)$/.test(raw);
  const normalized = raw.replace(/[($,%\s]/g, '').replace(/[)]/g, '').replace(/,/g, '');
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return negative ? -parsed : parsed;
}

/**
 * First number-looking token of a free-text cell, ignoring date tokens
 * ("09/18/2026 | $23.88" -> 23.88, "3.25% As of 09/17/2026" -> 3.25).
 */
export function firstNumber(value: unknown): number | null {
  const raw = cleanText(value).replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, ' ').replace(/\d{4}-\d{2}-\d{2}/g, ' ');
  const match = /(\(?[-+]?\$?\d[\d,]*(?:\.\d+)?%?\)?)/.exec(raw);
  return match ? numberOrNull(match[1]) : null;
}

/** First US or ISO date token of a free-text cell. */
export function firstDate(value: unknown): string | null {
  const raw = cleanText(value);
  const match = /(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})/.exec(raw);
  return match ? toIsoDate(match[1]) : null;
}

export function toIsoDate(value: unknown): string {
  const raw = cleanText(value);
  if (!raw) return '';
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(raw)) {
    const [y, m, d] = raw.split('-').map(Number);
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw);
  if (us) return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  const short = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2})$/.exec(raw);
  if (short) {
    const yy = Number(short[3]);
    return `${yy <= 69 ? 2000 + yy : 1900 + yy}-${short[1].padStart(2, '0')}-${short[2].padStart(2, '0')}`;
  }
  // Month-name and other calendar dates: pure text, the same day in every time zone (shared calendar-dates block)
  return calendarIso(raw) ?? (monthDateToIso(raw) || raw);
}

/**
 * Month-name dates as Goldman Sachs prints them ('Sep 17, 2026', 'August 31,
 * 2026') -> ISO. Used for label as-of dates and inception dates; the
 * Distributions table itself uses numeric MM/DD/YYYY (see firstDate).
 */
export function monthDateToIso(value: unknown): string {
  const raw = cleanText(value);
  const match = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})\b/i.exec(raw);
  if (!match) return '';
  const month = MONTHS.findIndex((name) => name.toLowerCase() === match[1].slice(0, 3).toLowerCase());
  if (month < 0) return '';
  return `${match[3]}-${String(month + 1).padStart(2, '0')}-${String(Number(match[2])).padStart(2, '0')}`;
}

function formatDate(value: string | null | undefined): string {
  const iso = toIsoDate(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso || '—';
  return `${MONTHS[Number(match[2]) - 1]} ${match[3].padStart(2, '0')} ${match[1]}`;
}

function formatUsDate(epoch: number): string {
  const date = new Date(epoch * 1000);
  return `${String(date.getUTCMonth() + 1).padStart(2, '0')}/${String(date.getUTCDate()).padStart(2, '0')}/${date.getUTCFullYear()}`;
}

function isoToEpoch(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 1000);
}

function formatAumDisplay(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1e12) return `$${(value / 1e12).toFixed(2)} T`;
  if (Math.abs(value) >= 1e9) return `$${(value / 1e9).toFixed(2)} B`;
  if (Math.abs(value) >= 1e6) return `$${(value / 1e6).toFixed(2)} M`;
  if (Math.abs(value) >= 1e3) return `$${(value / 1e3).toFixed(2)} K`;
  return `$${value.toFixed(2)}`;
}

function parseBoolean(value: string | undefined): boolean {
  return TRUTHY.has(String(value ?? '').trim().toLowerCase());
}

/** Strict: a blank value is the default, anything else must be a nonnegative integer (never a silent fallback). */
function parsePositiveInt(value: string | undefined, fallback: number, name = 'value'): number {
  if (value === undefined || value.trim() === '') return fallback;
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value))) throw new Error(`${name}: expected a nonnegative integer, got "${value}"`);
  return Number(value);
}

function parseDecimal(value: string | undefined, fallback: number, name = 'value'): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${name}: expected nonnegative seconds, got "${value}"`);
  return parsed;
}

/** HISTORY_RANGE: `max` (all history) or `Ny` (the last N whole years, N >= 1). */
export function parseHistoryRange(value: string | undefined): string {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return 'max';
  if (raw === 'max') return raw;
  const match = /^(\d+)y$/.exec(raw);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 100) throw new Error(`HISTORY_RANGE: expected max or Ny (for example 5y), got "${value}"`);
  return `${Number(match[1])}y`;
}

/**
 * Yahoo query for the history window. period1/period2 are explicit because
 * Yahoo ignores `range` whenever `period1` is present (period1=0 meant "all
 * history" for every HISTORY_RANGE).
 */
export function yahooChartQuery(historyRange: string, nowMs = Date.now(), from: number | null = null): URLSearchParams {
  const range = parseHistoryRange(historyRange);
  const now = new Date(nowMs);
  const years = range === 'max' ? 0 : Number(range.slice(0, -1));
  // `from` (epoch seconds) replaces period1: the one retry of joinWindowedChart from the last published day minus 10 days
  const period1 = from !== null ? Math.max(0, Math.floor(from)) : range === 'max' ? 0 : Math.floor(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()) / 1000);
  return new URLSearchParams({ period1: String(period1), period2: String(Math.floor(nowMs / 1000) + 86_400), interval: '1d', events: 'div|split', includeAdjustedClose: 'true' });
}

export function parseRange(value: string, name = 'range'): Range | undefined {
  const raw = String(value ?? '').trim();
  if (!raw || raw === ':') return undefined;
  if ((raw.match(/:/g) || []).length !== 1) throw new Error(`${name}: colon is required exactly once (use min:max)`);
  const [left, right] = raw.split(':').map((part) => part.trim().replace(/[$%]/g, ''));
  const min = left === '' ? undefined : Number(left);
  const max = right === '' ? undefined : Number(right);
  if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))) throw new Error(`${name}: bounds must be numbers`);
  if (min !== undefined && max !== undefined && min > max) throw new Error(`${name}: minimum must not exceed maximum`);
  return { min, max };
}

function parseAumBound(value: string): number | undefined {
  const raw = value.trim().toLowerCase();
  if (!raw) return undefined;
  if (raw in AUM_BOUNDS) return AUM_BOUNDS[raw as keyof typeof AUM_BOUNDS][0];
  const match = /^\$?([0-9]+(?:\.[0-9]+)?)([kmbt]?)$/i.exec(raw);
  if (!match) throw new Error(`AUM: invalid bound "${value}"`);
  const multiplier: Record<string, number> = { '': 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12 };
  return Number(match[1]) * multiplier[match[2].toLowerCase()];
}

export function parseAumRange(value: string): Range | undefined {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw || raw === ':') return undefined;
  if (!raw.includes(':') && raw in AUM_BOUNDS) {
    const [min, max] = AUM_BOUNDS[raw as keyof typeof AUM_BOUNDS];
    return { min, max };
  }
  if ((raw.match(/:/g) || []).length !== 1) throw new Error('AUM: colon is required exactly once (or use a size preset)');
  const [left, right] = raw.split(':');
  const min = left ? parseAumBound(left) : undefined;
  let max = right ? parseAumBound(right) : undefined;
  // Presets on the right are exclusive upper bounds; the UI contract uses the
  // same convention as iShares/SPDR/Fidelity.
  if (right && right in AUM_BOUNDS) max = AUM_BOUNDS[right as keyof typeof AUM_BOUNDS][1];
  if (min !== undefined && max !== undefined && min > max) throw new Error('AUM: minimum must not exceed maximum');
  return { min, max };
}

export function parseRanges(env: Record<string, string | undefined>, prefix: 'PERFORMANCE' | 'TOTAL_RETURN'): RangeMap {
  const result: RangeMap = {};
  for (const period of ['YTD', '1Y', '3Y', '5Y', '10Y'] as ReturnPeriod[]) {
    const value = env[`${prefix}_${period}`];
    if (value !== undefined && value.trim() !== '') {
      const parsed = parseRange(value, `${prefix}_${period}`);
      if (parsed && (parsed.min !== undefined || parsed.max !== undefined)) result[period] = parsed;
    }
  }
  return result;
}

function readTickerSet(value: string | undefined): Set<string> | null {
  const tokens = String(value ?? '').split(/[\s,;]+/).map((token) => token.trim()).filter(Boolean);
  const bad = tokens.filter((token) => !/^[A-Za-z0-9][A-Za-z0-9.-]{0,9}$/.test(token));
  if (bad.length) throw new Error(`TICKERS: not a ticker: ${bad.join(', ')}`);
  const tickers = tokens.map(sanitizeTicker);
  return tickers.length ? new Set(tickers) : null;
}

function requireMin(value: number, min: number, name: string): number {
  if (value < min) throw new Error(`${name}: expected integer >= ${min}`);
  return value;
}

export function readConfig(env: Record<string, string | undefined> = process.env): UpdaterConfig {
  return {
    maxFetches: parsePositiveInt(env.MAX_FETCHES, 0, 'MAX_FETCHES'),
    requestSleep: parseDecimal(env.REQUEST_SLEEP, 1.5, 'REQUEST_SLEEP'),
    aum: parseAumRange(env.AUM ?? ':'),
    ter: parseRange(env.TER ?? ':', 'TER'),
    dividendYield: parseRange(env.DIVIDEND_YIELD ?? ':', 'DIVIDEND_YIELD'),
    secYield: parseRange(env.SEC_YIELD ?? ':', 'SEC_YIELD'),
    performance: parseRanges(env, 'PERFORMANCE'),
    totalReturn: parseRanges(env, 'TOTAL_RETURN'),
    concurrency: requireMin(parsePositiveInt(env.CONCURRENCY, 3, 'CONCURRENCY'), 1, 'CONCURRENCY'),
    holdingsPageSize: requireMin(parsePositiveInt(env.HOLDINGS_PAGE_SIZE, 250, 'HOLDINGS_PAGE_SIZE'), 1, 'HOLDINGS_PAGE_SIZE'),
    historyPageSize: requireMin(parsePositiveInt(env.HISTORY_PAGE_SIZE, 1000, 'HISTORY_PAGE_SIZE'), 1, 'HISTORY_PAGE_SIZE'),
    storeRawDownloads: parseBoolean(env.STORE_RAW_DOWNLOADS),
    maxRetries: requireMin(parsePositiveInt(env.MAX_RETRIES, 2, 'MAX_RETRIES'), 1, 'MAX_RETRIES'),
    tickers: readTickerSet(env.TICKERS),
    historyRange: parseHistoryRange(env.HISTORY_RANGE),
    edgarFallback: !['0', 'false', 'off', 'no', 'n'].includes(String(env.EDGAR_FALLBACK ?? '1').toLowerCase()),
    skipGoldmanSachs: parseBoolean(env.SKIP_GOLDMANSACHS),
    skipYahoo: parseBoolean(env.SKIP_YAHOO),
    secUa: env.SEC_UA?.trim() || SEC_UA_DEFAULT,
  };
}

function rangeMatches(value: number | null | undefined, range?: Range): boolean {
  if (!range) return true;
  if (value === null || value === undefined || !Number.isFinite(value)) return false;
  return (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);
}

function annualizedToTotal(value: number | null | undefined, years: number): number | null {
  if (value === null || value === undefined || !Number.isFinite(value) || years <= 0) return null;
  return round(((1 + value / 100) ** years - 1) * 100, 2);
}

export { annualizedToTotal };

// ---------------------------------------------------------------------------
// Text normalization: HTML and r.jina.ai markdown -> the same line/cell model
// ---------------------------------------------------------------------------

function absoluteUrl(href: string, base = GS_SITE): string {
  const raw = cleanText(href);
  if (!raw || raw.startsWith('#') || raw.startsWith('javascript:')) return '';
  try {
    return new URL(raw, base).toString();
  } catch {
    return '';
  }
}

/**
 * Turns an HTML document into the same shape r.jina.ai produces: one text line
 * per block, table cells separated by pipes, anchors as `[label](url)`. Every
 * parser below works on this normalized text, so the direct HTML page and the
 * proxied markdown rendering are handled by one code path.
 */
export function htmlToText(html: string): string {
  let text = String(html ?? '');
  if (!/<[a-z][\s\S]*>/i.test(text)) return text;
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, ' ');
  text = text.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_match, attrs: string, inner: string) => {
    const href = /href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i.exec(attrs);
    const label = cleanText(inner.replace(/<[^>]+>/g, ' '));
    const url = href ? absoluteUrl(href[1] ?? href[2] ?? '') : '';
    return url && label ? ` [${label}](${url}) ` : ` ${label} `;
  });
  text = text.replace(/<title\b[^>]*>([\s\S]*?)<\/title>/i, (_match, inner: string) => `\nTitle: ${cleanText(inner)}\n`);
  text = text.replace(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi, (_match, _tag, inner: string) => `\n### ${cleanText(inner.replace(/<[^>]+>/g, ' '))}\n`);
  text = text.replace(/<tr\b[^>]*>/gi, '\n| ');
  text = text.replace(/<\/(td|th)>/gi, ' | ');
  text = text.replace(/<\/(tr|p|div|li|table|thead|tbody|section|article|ul|ol|dt|dd|header|footer|label|option|button|caption|figcaption)>/gi, '\n');
  text = text.replace(/<(p|div|li|table|section|article|ul|ol|dt|dd|header|footer|label|caption|figcaption)\b[^>]*>/gi, '\n');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Strips the r.jina.ai preamble ("Title:", "URL Source:", "Markdown Content:"). */
export function stripProxyPreamble(text: string): string {
  const source = String(text ?? '');
  const marker = /^Markdown Content:\s*\n/m.exec(source);
  return marker ? source.slice(marker.index + marker[0].length) : source;
}

export type TextLine = { text: string; cells: string[] };

function stripMarkdown(value: string): string {
  return cleanText(
    String(value ?? '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\*\*|__|`/g, '')
      .replace(/^\s*(?:#{1,6}\s+|[*+-]\s+|\d+\.\s+)+/, ''),
  );
}

/** Splits normalized text into lines with their pipe-separated, markdown-free cells. */
export function toTextLines(text: string): TextLine[] {
  const lines: TextLine[] = [];
  for (const raw of String(text ?? '').replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^\|?\s*(?:-{2,}\s*\|\s*)+-{0,}\s*\|?$/.test(line)) continue; // markdown table separator
    const split = line.split('|').map((cell) => stripMarkdown(cell));
    if (split.length > 1 && !split[0]) split.shift();
    if (split.length > 1 && !split[split.length - 1]) split.pop();
    // Placeholder cells ('-', '--') keep their position so tenor and
    // distribution columns never shift; only the pipe ends are trimmed.
    const cells = split.length > 1 ? split : split.filter(Boolean);
    lines.push({ text: stripMarkdown(line.replace(/\|/g, ' ')), cells });
  }
  return lines;
}

function normalizeLabel(value: string): string {
  return cleanText(value).replace(/[:：]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Finds a labelled value in the line model. Handles the three renderings seen
 * on am.gs.com: a table row (`| Label | | value |`), a heading followed by a
 * value line, and a `Label value` single line. Goldman Sachs glues the as-of
 * date to the label ('Net Asset Valueas of Sep 17, 2026'), so the matcher also
 * accepts the `as of` suffix without a separating space.
 */
export function lookupLabel(lines: TextLine[], label: string | RegExp, opts: { text?: boolean } = {}): { value: string; labelText: string } | null {
  const matcher = (cell: string): boolean => {
    const normalized = normalizeLabel(cell);
    if (label instanceof RegExp) return label.test(cell);
    const wanted = normalizeLabel(label);
    const glued = (base: string): boolean => normalized.startsWith(`${base} (as of`) || normalized.startsWith(`${base} as of`) || normalized.startsWith(`${base}as of`);
    return normalized === wanted || normalized === `${wanted}s` || glued(wanted) || glued(`${wanted}s`);
  };
  for (let index = 0; index < lines.length; index += 1) {
    const { cells } = lines[index];
    for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
      if (!matcher(cells[cellIndex])) continue;
      const rest = cells.slice(cellIndex + 1).filter((cell) => cell && !/^fund data$/i.test(cell));
      if (rest.length) return { value: rest.join(' | '), labelText: cells[cellIndex] };
      const next = lines[index + 1];
      if (next && next.cells.length && /^fund data\b/i.test(next.text)) {
        return { value: cleanText(next.text.replace(/^fund data\b/i, '')), labelText: cells[cellIndex] };
      }
      // Trailing currency/unit tokens ('99.98USD', '7,877.70MMUSD') are not
      // part of the letter-ending check: they mark values, not labels.
      const probe = next ? next.text.replace(/\s*(MMUSD|USD|MM|%)$/i, '') : '';
      if (next && next.cells.length === 1 && !/[a-z]{3,}\s*\(?[a-z]*\)?$/i.test(probe) && /\d/.test(probe)) {
        return { value: next.text, labelText: cells[cellIndex] };
      }
      // Text-valued labels (Exchange, Asset Class, benchmark, NAV tickers):
      // the value sits on the next line verbatim. A following as-of label is
      // never a value; other bare labels are trusted to always carry values.
      if (opts.text && next && next.cells.length === 1 && next.text && !/as of/i.test(next.text)) {
        return { value: next.text, labelText: cells[cellIndex] };
      }
      return { value: '', labelText: cells[cellIndex] };
    }
  }
  return null;
}

function labelAsOf(found: { value: string; labelText: string } | null): string | null {
  if (!found) return null;
  return firstDate(found.labelText) || firstDate(found.value) || monthDateToIso(found.labelText) || monthDateToIso(found.value) || null;
}

function labelNumber(found: { value: string; labelText: string } | null): number | null {
  return found ? firstNumber(found.value) : null;
}

function labelText(found: { value: string; labelText: string } | null): string {
  if (!found) return '';
  return cleanText(found.value.split('|')[0]);
}

function linkUrls(source: string, pattern: RegExp): string[] {
  const urls = new Set<string>();
  for (const match of Array.from(String(source ?? '').matchAll(/\]\((https?:\/\/[^)\s]+)\)/g))) if (pattern.test(match[1])) urls.add(decodeEntities(match[1]));
  for (const match of Array.from(String(source ?? '').matchAll(/href\s*=\s*"([^"]+)"/gi))) {
    const url = absoluteUrl(match[1]);
    if (url && pattern.test(url)) urls.add(url);
  }
  return Array.from(urls);
}

// ---------------------------------------------------------------------------
// Catalog: fund finder (ETFs)
// ---------------------------------------------------------------------------

function canonicalGsFundPage(raw: string, ticker: string): string {
  const absolute = absoluteUrl(raw);
  if (/\/funds\/detail\/PV\d+\//i.test(absolute)) return absolute;
  return GOLDMAN_SACHS_FUNDS.find((seed) => seed.ticker === ticker.toUpperCase())?.fundPage || absolute;
}

function normalizeCategory(value: string): string {
  const raw = cleanText(value).replace(/\s*\/\s*$/, '');
  const known = KNOWN_ASSET_CLASSES.find((item) => item.toLowerCase() === raw.toLowerCase());
  return known || raw || 'ETF';
}

const FINDER_CARD_LINK = /\[([^\]]+?)\]\((https?:\/\/[^)\s]*\/funds\/detail\/(PV\d+)\/([A-Za-z0-9]{9})\/([^)\s]*))\)?/g;

/**
 * Parses the fund finder (HTML or proxied markdown). Each fund appears as a
 * card: an H2 `[Fund Name](https://…/funds/detail/PV<id>/<CUSIP>/<slug>)`
 * link, a ticker line, an asset-class line and a one-row performance table
 * (`[CUSIP](…)` | Symbol | NAV | 1Yr | 3Yr | 5Yr | 10Yr | Inception+date |
 * Frequency | Documents). The finder prints no expense ratios or AUM, so
 * those stay null until the fund-page pass.
 */
/**
 * Normalizes markdown links for card parsing. The rendering proxy usually
 * emits absolute inline links, but some renders use site-relative URLs or
 * reference-style links (`[name][id]` + `[id]: url`); both hide cards from
 * the link pattern, so relatives are absolutized and references inlined.
 * Unknown references and protocol-relative URLs are left untouched.
 */
export function normalizeMarkdownLinks(text: string, base = 'https://am.gs.com'): string {
  const refs = new Map<string, string>();
  for (const match of Array.from(String(text ?? '').matchAll(/^\s*\[([^\]]+)\]:\s*(\S+)/gm))) refs.set(match[1], match[2]);
  let out = String(text ?? '');
  if (refs.size) out = out.replace(/\[([^\]]+)\]\[([^\]]+)\]/g, (full, label, id) => (refs.has(id) ? `[${label}](${refs.get(id)})` : full));
  return out.replace(/(\[[^\]]*\]\()\/(?!\/)([^)\s]*)\)/g, `$1${base}/$2)`);
}

/**
 * Fund data API finder answer (`fundShareClasses.funds`) -> catalog rows with the same fields the
 * finder cards print: NAV + date (dailyPerformance), the Average Annual Returns column + date
 * (monthlyPerformance), distribution frequency and inception date. The CUSIP is the share-class id.
 * The API carries no page URL: the seed URL is used for a known ticker, otherwise the URL is built
 * from the ids the fund page route needs (/detail/PV<id>/<CUSIP>/<slug>).
 */
export function parseCatalogFunds(rows: unknown): CatalogFund[] {
  const funds = new Map<string, CatalogFund>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object' || row.fundType !== 'ETF') continue;
    const ticker = sanitizeTicker(row.ticker);
    const pv = cleanText(row.pvNumber).toUpperCase();
    const cusip = cleanText(row.shareClassId).toUpperCase();
    const name = cleanText(row.fundName);
    if (!ticker || !/^PV\d+$/.test(pv) || !/^[A-Z0-9]{9}$/.test(cusip) || !name) continue;
    const seed = GOLDMAN_SACHS_FUNDS.find((item) => item.ticker === ticker && item.fundPage.includes(`/detail/${pv}/${cusip}/`));
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const nav = row.dailyPerformance?.nav;
    const monthly = row.monthlyPerformance || {};
    const returns: CatalogReturns = {
      ...EMPTY_RETURNS,
      yr1: numberOrNull(monthly.annualisedReturns1yr),
      yr3: numberOrNull(monthly.annualisedReturns3yr),
      yr5: numberOrNull(monthly.annualisedReturns5yr),
      yr10: numberOrNull(monthly.annualisedReturns10yr),
      sinceInception: numberOrNull(monthly.annualisedReturnsSinceIncept),
    };
    const hasReturns = Object.values(returns).some((value) => value !== null);
    const category = row.marketingAssetClass ? normalizeCategory(cleanText(row.marketingAssetClass)) : 'ETF';
    funds.set(ticker, {
      ticker,
      name,
      category,
      categoryPath: category === 'ETF' ? '' : category,
      inception: apiDate(row.shareClassInceptionDate),
      exchange: '',
      cusip,
      isin: '',
      benchmark: '',
      ter: null,
      grossTer: null,
      nav: numberOrNull(nav?.value),
      close: null,
      premiumDiscount: null,
      netAssets: null,
      dividendYield: null,
      secYield: null,
      asOfDate: apiDate(nav?.asAtDate),
      frequency: cleanText(row.distributionFrequency),
      // The finder prints '--' as the returns date of a fund too young to have returns.
      returnsAsOf: hasReturns ? apiDate(monthly.asAtDate) : null,
      returns,
      fundPage: seed?.fundPage || `${GS_SITE}/en-us/individual/funds/detail/${pv}/${cusip}/${slug}`,
      source: 'goldman',
    });
  }
  if (!funds.size) throw new Error('Goldman Sachs fund finder: no ETF rows found');
  return Array.from(funds.values()).sort((a, b) => a.ticker.localeCompare(b.ticker));
}

export function parseCatalogText(text: string): CatalogFund[] {
  // Direct path: the fund data API answer (JSON); fallback path: the rendered finder (HTML or proxy markdown).
  const api = gsApiData(text)?.fundShareClasses;
  if (api) return parseCatalogFunds(api.funds);
  const source =htmlToText(stripProxyPreamble(normalizeMarkdownLinks(text)));
  // Blank-line layout varies per render (the HTML pipeline strips blanks only
  // when tags are present, and some renders add a table separator row); drop
  // blanks so card offsets stay stable across render variants.
  const lines = source.split('\n').filter((line) => line.trim());
  const funds = new Map<string, CatalogFund>();
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    FINDER_CARD_LINK.lastIndex = 0;
    for (const match of Array.from(line.matchAll(FINDER_CARD_LINK))) {
      const label = cleanText(match[1].replace(/\*\*/g, ''));
      // The CUSIP cell of the performance table links to the same URL; only
      // the H2 fund-name link opens a card.
      if (/^[A-Za-z0-9]{9}$/.test(label)) continue;
      if (!/goldman sachs/i.test(label)) continue;
      const fundPage = match[2];
      const cusip = match[4].toUpperCase();
      const window = lines.slice(index, index + 12);
      const joined = window.join('\n');
      const rowLine = window.find((candidate) => /^\s*\|/.test(candidate) && /\|\s*[A-Z]{3,5}\s*\|/.test(candidate) && /USD/i.test(candidate));
      const cells = (rowLine || '').split('|').map((cell) => stripMarkdown(cell));
      if (cells.length > 1 && !cells[0]) cells.shift();
      if (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
      const ticker = sanitizeTicker(cells[1] || '');
      if (!ticker) continue;
      const categoryLine = window.find((candidate) => /^(EQUITY|FIXED INCOME|COMMODITIES)$/i.test(candidate.trim()));
      const navAsOf = monthDateToIso(/NAV\s*as of\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4})/i.exec(joined)?.[1] || '') || null;
      const returnsAsOfRaw = /Average Annual Returns\s*as of\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4}|--)/i.exec(joined)?.[1] || '';
      const returnsAsOf = returnsAsOfRaw === '--' ? null : monthDateToIso(returnsAsOfRaw) || null;
      const nav = cells[2] ? firstNumber(cells[2]) : null;
      const values = [cells[3], cells[4], cells[5], cells[6]].map((cell) => (cell === undefined ? null : numberOrNull(cell)));
      const inceptionCell = cells[7] || '';
      const sinceInception = firstNumber(inceptionCell.replace(/[A-Za-z]+\s+\d{1,2},?\s+\d{4}/, ' '));
      const inception = monthDateToIso(inceptionCell) || null;
      const frequency = cleanText(cells[8] || '');
      const existing = funds.get(ticker);
      const fund: CatalogFund = existing || {
        ticker,
        name: label,
        category: 'ETF',
        categoryPath: '',
        inception: null,
        exchange: '',
        cusip: '',
        isin: '',
        benchmark: '',
        ter: null,
        grossTer: null,
        nav: null,
        close: null,
        premiumDiscount: null,
        netAssets: null,
        dividendYield: null,
        secYield: null,
        asOfDate: null,
        frequency: '',
        returnsAsOf: null,
        returns: { ...EMPTY_RETURNS },
        fundPage: canonicalGsFundPage(fundPage, ticker),
        source: 'goldman',
      };
      if (label.length > fund.name.length) fund.name = label;
      if (categoryLine) { fund.category = normalizeCategory(categoryLine); fund.categoryPath = fund.category; }
      if (cusip) fund.cusip = cusip;
      if (nav !== null) fund.nav = nav;
      if (navAsOf) fund.asOfDate = navAsOf;
      if (frequency) fund.frequency = frequency;
      if (inception) fund.inception = inception;
      const [yr1, yr3, yr5, yr10] = values;
      if (yr1 !== null) fund.returns.yr1 = yr1;
      if (yr3 !== null) fund.returns.yr3 = yr3;
      if (yr5 !== null) fund.returns.yr5 = yr5;
      if (yr10 !== null) fund.returns.yr10 = yr10;
      if (sinceInception !== null) fund.returns.sinceInception = sinceInception;
      if (returnsAsOf) fund.returnsAsOf = returnsAsOf;
      funds.set(ticker, fund);
    }
  }
  if (!funds.size) throw new Error('Goldman Sachs fund finder: no ETF rows found');
  return Array.from(funds.values()).sort((a, b) => a.ticker.localeCompare(b.ticker));
}

/** Universe seed rows as catalog entries (finder backfill). */
export function seedCatalogFunds(): CatalogFund[] {
  return GOLDMAN_SACHS_FUNDS.map((seed) => ({
    ticker: seed.ticker,
    name: seed.name,
    category: normalizeCategory(seed.category),
    categoryPath: normalizeCategory(seed.category),
    inception: monthDateToIso(seed.inceptionDate) || null,
    exchange: '',
    cusip: seed.cusip.toUpperCase(),
    isin: '',
    benchmark: '',
    ter: null,
    grossTer: null,
    nav: null,
    close: null,
    premiumDiscount: null,
    netAssets: null,
    dividendYield: null,
    secYield: null,
    asOfDate: null,
    frequency: '',
    returnsAsOf: null,
    returns: { ...EMPTY_RETURNS },
    fundPage: seed.fundPage,
    source: 'seed' as const,
  }));
}

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

/**
 * Request pacing. Direct requests (Goldman Sachs, SEC, Yahoo) are paced per
 * worker lane: each of the CONCURRENCY fund workers spaces its own request
 * starts by REQUEST_SLEEP, so CONCURRENCY multiplies throughput. The lane is
 * taken from the worker (AsyncLocalStorage) and its slot is reserved
 * synchronously, before any await, so two requests can never claim one slot.
 * Only the rate-limited r.jina.ai proxy keeps one global gate (>= 3.2 s
 * between request starts).
 */
export function paceRequests(proxy = false): Promise<void> {
  const now = Date.now();
  let at: number;
  if (proxy) {
    at = Math.max(now, proxyGateAt);
    proxyGateAt = at + Math.max(requestSleepSeconds, PROXY_SLEEP_SECONDS) * 1000;
  } else {
    const lane = laneStore.getStore() ?? -1; // -1: requests made outside any worker (catalog, SEC tables)
    at = Math.max(now, requestLanes[lane] ?? 0);
    requestLanes[lane] = at + Math.max(0, requestSleepSeconds * 1000);
  }
  return at > now ? sleep(at - now) : Promise.resolve();
}

/** Runs `fn` with its requests paced on the given lane. */
export function runOnLane<T>(lane: number, fn: () => Promise<T>): Promise<T> {
  return laneStore.run(lane, fn);
}

/** Resets all pacing state (start of a run, and tests). */
export function resetPacing(sleepSeconds: number): void {
  requestSleepSeconds = sleepSeconds;
  requestLanes = {};
  proxyGateAt = 0;
}

/** One attempt (headers AND body) may take this long before it is aborted and retried. */
let REQUEST_TIMEOUT_MS = 45_000;
let RETRY_BASE_MS = 800;
export function setFetchTuningForTests(timeoutMs: number, retryBaseMs: number): void {
  REQUEST_TIMEOUT_MS = timeoutMs;
  RETRY_BASE_MS = retryBaseMs;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

function retryable(error: unknown): boolean {
  if (error instanceof HttpError) return error.status === 403 || error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500;
  return true;
}

function isProxyUrl(url: string): boolean {
  return url.startsWith(PROXY_PREFIX);
}

export function proxyUrl(url: string): string {
  return `${PROXY_PREFIX}${url}`;
}

export async function fetchText(url: string, label: string, config: UpdaterConfig, headers: Record<string, string> = {}, init: { method?: 'GET' | 'POST'; body?: string } = {}): Promise<string> {
  let lastError: unknown = new Error('no request attempted');
  const proxy = isProxyUrl(url);
  // The proxy is rate limited: at most one retry there, whatever MAX_RETRIES says.
  const retries = proxy ? Math.min(config.maxRetries, 1) : config.maxRetries;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await paceRequests(proxy);
      // The signal covers connecting, the headers AND reading the body (both reads below are inside the attempt).
      const response = await fetch(url, { method: init.method ?? 'GET', body: init.body, headers: { 'User-Agent': secUserAgent, Accept: '*/*', ...headers }, redirect: 'follow', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!response.ok) {
        const snippet = cleanText((await response.text().catch(() => '')).replace(/<[^>]+>/g, ' ')).slice(0, 160);
        throw new HttpError(response.status, `${response.status} ${response.statusText}${snippet ? ` - ${snippet}` : ''}`);
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt >= retries || !retryable(error)) break;
      const rateLimited = error instanceof HttpError && error.status === 429;
      await sleep(Math.min(60_000, (rateLimited ? 12_000 : RETRY_BASE_MS) * 2 ** attempt));
    }
  }
  const timedOut = lastError instanceof Error && /timed out|TimeoutError|aborted/i.test(`${lastError.name} ${lastError.message}`);
  throw new Error(`${label}: ${timedOut ? `no complete response within ${REQUEST_TIMEOUT_MS / 1000}s (${lastError instanceof Error ? lastError.message : String(lastError)})` : lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function fetchJson(url: string, label: string, config: UpdaterConfig, headers: Record<string, string> = {}): Promise<JsonRecord> {
  const text = await fetchText(url, label, config, { Accept: 'application/json', ...headers });
  try {
    return JSON.parse(text) as JsonRecord;
  } catch {
    throw new Error(`${label}: response was not JSON`);
  }
}

let issuerDirectDenials = 0;
let issuerDirectDisabled = false;
const ISSUER_DIRECT_DENIAL_LIMIT = 2;

/** Test hook: the direct-denial latch (workers run concurrently, so the state is one latch, not a reset-on-success counter). */
export function recordIssuerDirectResult(denied: boolean): boolean {
  if (denied) {
    issuerDirectDenials += 1;
    if (issuerDirectDenials >= ISSUER_DIRECT_DENIAL_LIMIT) issuerDirectDisabled = true;
  } else if (!issuerDirectDisabled) {
    issuerDirectDenials = 0;
  }
  return issuerDirectDisabled;
}
const ISSUER_PROXY_NOTICE = `[ ${'issuer'.padEnd(9)} ] direct requests are denied from this network; using the read-only rendering proxy for the rest of the run`;
export function resetIssuerDirectState(): void { issuerDirectDenials = 0; issuerDirectDisabled = false; }

/**
 * Issuer documents: one direct request with a browser-like User-Agent first,
 * then the same public URL through the read-only rendering proxy. The issuer
 * CDN answers datacenter clients with "Access Denied" (HTTP 403); after two
 * such denials in a run (one latch shared by all workers; a success from a
 * request that was already in flight never re-enables it) the direct attempt
 * is skipped to keep the run short.
 * The proxy itself sits behind Cloudflare and challenges browser User-Agents,
 * so proxy requests declare the plain feed User-Agent. `validate` rejects
 * bot-wall/HTML error pages so that the fallback is taken instead of parsing
 * garbage.
 */
/** Short text preview for fetch diagnostics (reveals rate-limit and bot-wall bodies). */
function responseSnippet(text: string): string {
  const snippet = cleanText(String(text ?? '').replace(/<[^>]+>/g, ' ')).slice(0, 200);
  return snippet ? `"${snippet}"` : '(empty body)';
}

async function fetchIssuerText(url: string, label: string, config: UpdaterConfig, validate: (text: string) => boolean, accept = 'text/html,application/xhtml+xml,text/csv,text/plain;q=0.9,*/*;q=0.8', options: { cache?: boolean; direct?: () => Promise<string> } = {}): Promise<{ text: string; via: 'direct' | 'proxy' }> {
  let lastError: unknown = new Error('direct request skipped (issuer CDN denies this network)');
  if (!issuerDirectDisabled) {
    try {
      // `direct` replaces the GET of the public page (the fund data API the page itself reads).
      const text = options.direct ? await options.direct() : await fetchText(url, label, { ...config, maxRetries: 0 }, { 'User-Agent': BROWSER_UA, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' });
      if (validate(text)) {
        recordIssuerDirectResult(false);
        return { text, via: 'direct' };
      }
      lastError = new Error(`direct response did not contain the expected content (${text.length} chars: ${responseSnippet(text)})`);
    } catch (error) {
      lastError = error;
      if (/\b403\b/.test(error instanceof Error ? error.message : String(error))) {
        const wasDisabled = issuerDirectDisabled;
        // Printed through outputNote so it never lands between fund lines; main reports the switch before the fund loop.
        if (recordIssuerDirectResult(true) && !wasDisabled) outputNote(ISSUER_PROXY_NOTICE);
      }
    }
  }
  // The proxy is rate limited: ONE attempt plus at most one retry in total, whether the first
  // attempt failed in transport or returned a truncated/throttled render. fetchText itself does
  // not retry here (maxRetries 0), so a fund page costs at most two proxy requests.
  let proxyError: unknown = new Error('proxy request skipped');
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const headers: Record<string, string> = { 'User-Agent': secUserAgent, Accept: 'text/plain,text/markdown;q=0.9,*/*;q=0.8' };
      if (options.cache === false) headers['X-No-Cache'] = 'true';
      const text = stripProxyPreamble(await fetchText(proxyUrl(url), `${label} (proxy)`, { ...config, maxRetries: 0 }, headers));
      if (validate(text)) return { text, via: 'proxy' };
      proxyError = new Error(`proxy response did not contain the expected content (${text.length} chars: ${responseSnippet(text)})`);
      if (attempt < 2) outputNote(`${label} (proxy): unexpected content, retrying once after a short backoff`);
    } catch (error) {
      proxyError = error;
      if (error instanceof Error && /\b(400|401|404|410)\b/.test(error.message)) break;
      if (attempt < 2) outputNote(`${label} (proxy): ${error instanceof Error ? error.message : String(error)}, retrying once after a short backoff`);
    }
    if (attempt < 2) await sleep(Math.min(8000, RETRY_BASE_MS * 10));
  }
  const first = lastError instanceof Error ? lastError.message : String(lastError);
  const second = proxyError instanceof Error ? proxyError.message : String(proxyError);
  throw new Error(`${label}: ${first}; ${second}`);
}

// ---------------------------------------------------------------------------
// Fund data API (direct path of the finder and the fund pages)
// ---------------------------------------------------------------------------

/** One direct POST to the fund data API (no retry here: the caller falls back to the rendering proxy). */
function fetchGsApi(query: string, variables: JsonRecord, label: string, config: UpdaterConfig): Promise<string> {
  const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json', 'Content-Type': 'application/json', 'Accept-Language': 'en-US,en;q=0.9', Origin: GS_SITE };
  return fetchText(GS_FUNDS_API, label, { ...config, maxRetries: 0 }, headers, { method: 'POST', body: JSON.stringify({ query, variables }) });
}

/** The fund-finder request with the ETF filter (the variables the finder page sends). */
export function gsFinderVariables(): JsonRecord {
  return { fundRequest: { ...GS_REQUEST_LOCALE, offset: 0, limit: 200, sortBy: 'FN', sortOrder: 'ASC', filterParam: { funds: ['ETF'], searchText: '' } } };
}

/** The fund-detail request for a fund page URL (/funds/detail/PV<id>/<CUSIP>/<slug>), or null when the URL carries no ids. */
export function gsDetailVariables(fundPage: string): JsonRecord | null {
  const match = /\/funds\/detail\/(PV\d+)\/([A-Za-z0-9]{9})(?:\/|$)/i.exec(String(fundPage ?? ''));
  return match ? { fundDetailRequest: { ...GS_REQUEST_LOCALE, pvNumber: match[1].toUpperCase(), shareClassId: match[2].toUpperCase() } } : null;
}

/** The `data` object of a fund data API answer, or null for anything else (HTML, markdown, a GraphQL error answer). */
export function gsApiData(text: string): JsonRecord | null {
  const raw = String(text ?? '').trimStart();
  if (!raw.startsWith('{')) return null;
  try {
    const payload = JSON.parse(raw) as JsonRecord;
    if (Array.isArray(payload.errors) && payload.errors.length) return null;
    return payload.data && typeof payload.data === 'object' ? (payload.data as JsonRecord) : null;
  } catch {
    return null;
  }
}

/** True for a fund-detail answer of exactly this ticker (identity check). */
export function isGsFundDetail(text: string, ticker: string): boolean {
  const detail = gsApiData(text)?.fundsDetail;
  return Boolean(detail) && cleanText(detail.ticker).toUpperCase() === ticker.toUpperCase();
}

/** True for a fund-finder answer that lists at least one ETF. */
export function isGsFinder(text: string): boolean {
  const funds = gsApiData(text)?.fundShareClasses?.funds;
  return Array.isArray(funds) && funds.some((fund: JsonRecord) => fund?.fundType === 'ETF' && fund?.ticker && fund?.pvNumber);
}

// ---------------------------------------------------------------------------
// Fund page
// ---------------------------------------------------------------------------

function emptyReturnRow(asOfDate = ''): OfficialReturnRow {
  return { asOfDate, mo1: null, mo3: null, ytd: null, yr1: null, cagr3y: null, cagr5y: null, cagr10y: null, siAnn: null };
}

function returnRowFromLabeledCells(headers: string[], values: Array<number | null>, asOfDate: string): OfficialReturnRow {
  const row = emptyReturnRow(asOfDate);
  const slot = (header: string): Exclude<keyof OfficialReturnRow, 'asOfDate'> | null => {
    const key = header.toLowerCase().replace(/[\s.]+/g, '');
    if (key === 'sinceinception') return 'siAnn';
    if (key === '1mth' || key === '1month') return 'mo1';
    if (key === '3mth' || key === '3month') return 'mo3';
    if (key === 'ytd') return 'ytd';
    if (key === '1yr' || key === '1year') return 'yr1';
    if (key === '3yr' || key === '3year') return 'cagr3y';
    if (key === '5yr' || key === '5year') return 'cagr5y';
    if (key === '10yr' || key === '10year') return 'cagr10y';
    return null;
  };
  headers.forEach((header, index) => {
    const field = slot(header);
    if (field) row[field] = values[index] ?? null;
  });
  return row;
}

/**
 * Reads the Performance section. Goldman Sachs prints four value tables after
 * the tab anchors: a Cumulative table (Since Inception cumulative, 1Mth, 3Mth,
 * 6Mth, YTD), an Annualized table (1Yr, 3Yr, 5Yr, 10Yr), an Average Annualized
 * table (the standardized month-end subset — the only place the annualized
 * since-inception value appears) and a Quarterly Annualized table
 * (quarter-end). Each carries a `NAV` and a `Market Price…` row plus index
 * rows that are ignored. A Calendar Year Returns table (year columns) follows
 * and is skipped. Tenors map by header label because the quarterly table only
 * prints the tenors the fund actually has.
 */
export function parseOfficialReturns(lines: TextLine[], ticker: string): OfficialReturns {
  void ticker;
  const result: OfficialReturns = { monthEnd: { nav: null, marketPrice: null }, quarterEnd: { nav: null, marketPrice: null } };
  const anchorDate = (kind: RegExp): string => {
    for (const line of lines) {
      const match = kind.exec(line.text);
      if (match) {
        const asOf = firstDate(line.text) || monthDateToIso(line.text);
        if (asOf) return asOf;
      }
    }
    return '';
  };
  const cumulativeAsOf = anchorDate(/Cumulative Returns/i) || anchorDate(/Annualized Returns/i);
  const annualizedAsOf = anchorDate(/Average Annualized Returns/i) || anchorDate(/Annualized Returns/i);
  const quarterlyAsOf = anchorDate(/Quarterly Annualized Returns/i);
  type ValueTable = { headers: string[]; nav: Array<number | null> | null; marketPrice: Array<number | null> | null };
  const cumulative: ValueTable[] = [];
  const annualized: ValueTable[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const cells = lines[index].cells;
    if (cells.length < 3 || cells[0].toLowerCase() !== 'label') continue;
    const headers = cells.slice(1);
    if (headers.some((header) => /^\d{4}$/.test(header.trim()))) continue; // calendar years
    if (!headers.some((header) => /mth|month|yr|year|ytd|since inception/i.test(header))) continue;
    const table: ValueTable = { headers, nav: null, marketPrice: null };
    for (let next = index + 1; next < lines.length; next += 1) {
      const row = lines[next].cells;
      if (!row.length || row[0].toLowerCase() === 'label') break;
      if (row.length < 2) continue;
      const values = row.slice(1, headers.length + 1).map((cell) => numberOrNull(cell));
      if (/^nav$/i.test(row[0])) { if (!table.nav) table.nav = values; }
      else if (/market price/i.test(row[0])) { if (!table.marketPrice) table.marketPrice = values; }
      else if (table.nav && table.marketPrice) break;
    }
    if (!table.nav && !table.marketPrice) continue;
    (headers.some((header) => /mth|month/i.test(header)) ? cumulative : annualized).push(table);
  }
  const monthly = emptyReturnRow(annualizedAsOf || cumulativeAsOf);
  let monthlySeen = false;
  for (const table of cumulative) {
    const nav = table.nav ? returnRowFromLabeledCells(table.headers, table.nav, cumulativeAsOf) : null;
    const mp = table.marketPrice ? returnRowFromLabeledCells(table.headers, table.marketPrice, cumulativeAsOf) : null;
    if (nav) { monthly.mo1 = nav.mo1; monthly.mo3 = nav.mo3; monthly.ytd = nav.ytd; monthlySeen = true; }
    if (mp && !result.monthEnd.marketPrice) result.monthEnd.marketPrice = { ...emptyReturnRow(cumulativeAsOf), mo1: mp.mo1, mo3: mp.mo3, ytd: mp.ytd };
    else if (mp && result.monthEnd.marketPrice) { result.monthEnd.marketPrice.mo1 = mp.mo1; result.monthEnd.marketPrice.mo3 = mp.mo3; result.monthEnd.marketPrice.ytd = mp.ytd; }
  }
  // Year-tenor tables arrive in page order: Annualized, Average Annualized,
  // Quarterly Annualized. The middle table only contributes the annualized
  // since-inception value (its 1Yr/5Yr/10Yr repeat the Annualized table).
  const [annualizedTable, avgAnnualizedTable, quarterlyTable] = annualized.length >= 3 ? [annualized[0], annualized[1], annualized[2]] : [annualized[0], null, annualized[1]];
  if (annualizedTable) {
    const nav = annualizedTable.nav ? returnRowFromLabeledCells(annualizedTable.headers, annualizedTable.nav, annualizedAsOf) : null;
    const mp = annualizedTable.marketPrice ? returnRowFromLabeledCells(annualizedTable.headers, annualizedTable.marketPrice, annualizedAsOf) : null;
    if (nav) { monthly.yr1 = nav.yr1; monthly.cagr3y = nav.cagr3y; monthly.cagr5y = nav.cagr5y; monthly.cagr10y = nav.cagr10y; monthlySeen = true; }
    if (mp) {
      const target = result.monthEnd.marketPrice || emptyReturnRow(annualizedAsOf);
      target.yr1 = mp.yr1; target.cagr3y = mp.cagr3y; target.cagr5y = mp.cagr5y; target.cagr10y = mp.cagr10y;
      result.monthEnd.marketPrice = target;
    }
  }
  if (avgAnnualizedTable) {
    const nav = avgAnnualizedTable.nav ? returnRowFromLabeledCells(avgAnnualizedTable.headers, avgAnnualizedTable.nav, annualizedAsOf) : null;
    const mp = avgAnnualizedTable.marketPrice ? returnRowFromLabeledCells(avgAnnualizedTable.headers, avgAnnualizedTable.marketPrice, annualizedAsOf) : null;
    if (nav?.siAnn !== null && nav?.siAnn !== undefined) { monthly.siAnn = nav.siAnn; monthlySeen = true; }
    if (mp?.siAnn !== null && mp?.siAnn !== undefined && result.monthEnd.marketPrice) result.monthEnd.marketPrice.siAnn = mp.siAnn;
  }
  if (quarterlyTable) {
    if (quarterlyTable.nav) result.quarterEnd.nav = returnRowFromLabeledCells(quarterlyTable.headers, quarterlyTable.nav, quarterlyAsOf);
    if (quarterlyTable.marketPrice) result.quarterEnd.marketPrice = returnRowFromLabeledCells(quarterlyTable.headers, quarterlyTable.marketPrice, quarterlyAsOf);
  }
  if (monthlySeen) result.monthEnd.nav = monthly;
  return result;
}

/**
 * Official fund name: the page heading (`# Goldman Sachs … ETF`) first, then
 * the document title (which carries `| <TICKER> | Class …` suffix segments).
 */
export function parseFundName(source: string, ticker: string): string | null {
  void ticker;
  const patterns = [
    /^#{1,3}\s+(?:\*\*)?(Goldman Sachs[^\n|]*?\bETF\b[^\n|]*)$/im,
    /^Title:\s*(Goldman Sachs[^\n|]*?\bETF\b[^\n|]*)/im,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(source);
    if (!match) continue;
    const cleaned = cleanText(match[1].replace(/\*\*/g, '')).replace(/\s*\|\s*.*$/, '').replace(/\s*Goldman Sachs Asset Management$/i, '');
    if (cleaned) return cleaned;
  }
  return null;
}

/**
 * Distributions table -> ascending {epoch, amount} list. The page prints the
 * newest row first, repeats one row verbatim and renders a placeholder row of
 * `--` cells once a year, so rows are deduplicated and empty amounts skipped.
 */
export function parseGsDistributions(lines: TextLine[]): Distribution[] {
  let headerIndex = -1;
  let exIndex = 0;
  let amountIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const cells = lines[index].cells;
    const lower = cells.map((cell) => cell.toLowerCase());
    if (!lower.includes('ex-date')) continue;
    const amount = lower.findIndex((cell) => cell === '$ amount' || cell === 'amount');
    const fallback = lower.findIndex((cell) => cell === 'distributions');
    if (amount < 0 && fallback < 0) continue;
    headerIndex = index;
    exIndex = lower.indexOf('ex-date');
    amountIndex = amount >= 0 ? amount : fallback;
    break;
  }
  if (headerIndex < 0) return [];
  const seen = new Set<string>();
  const result: Distribution[] = [];
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const cells = lines[index].cells;
    if (!cells.length) continue;
    if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(cells[exIndex] || '')) break;
    const epoch = isoToEpoch(toIsoDate(cells[exIndex]));
    const amount = numberOrNull(cells[amountIndex]);
    if (epoch === null || amount === null || amount <= 0) continue;
    const key = `${epoch}:${amount}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ epoch, amount: round(amount, 6) });
  }
  result.sort((a, b) => a.epoch - b.epoch);
  return result;
}

/**
 * Top 10 Holdings block -> names + weights. Rows render as `| Name | x.xx% |`
 * pairs followed by an `Others` row; the headline states the top-10 share of
 * the portfolio ('35.85% of Total Portfolio').
 */
export function parseGsTopHoldings(lines: TextLine[]): GsTopHoldings | null {
  const anchor = lines.findIndex((line) => /top 10 holdings/i.test(line.text));
  if (anchor < 0) return null;
  const asOfDate = firstDate(lines[anchor].text) || monthDateToIso(lines[anchor].text) || null;
  let top10Pct: number | null = null;
  const rows: Array<{ name: string; weight: number | null }> = [];
  for (let index = anchor + 1; index < lines.length && rows.length < 10; index += 1) {
    const line = lines[index];
    const headline = /([\d.]+)%\s*of total portfolio/i.exec(line.text);
    if (headline) { top10Pct = numberOrNull(headline[1]); continue; }
    if (line.cells.length < 2) continue;
    const weightCell = line.cells[line.cells.length - 1];
    if (!/^[-+]?[\d,.]+%$/.test(weightCell)) continue;
    const name = cleanText(line.cells.slice(0, -1).join(' '));
    if (!name || /^others$/i.test(name)) break;
    rows.push({ name, weight: numberOrNull(weightCell) });
  }
  if (!rows.length) return null;
  return { asOfDate, top10Pct, rows };
}

/** '15,098.52MMUSD' -> USD; plain numbers pass through unchanged. */
export function aumToUsd(value: string): number | null {
  const amount = firstNumber(value);
  if (amount === null) return null;
  const raw = cleanText(value).toUpperCase();
  if (/MMUSD|MM\b|MUSD|MILLION/.test(raw)) return amount * 1e6;
  if (/(?<!M)M?BUSD|BN\b|BILLION/.test(raw)) return amount * 1e9;
  if (/KUSD|\bK\b|THOUSAND/.test(raw)) return amount * 1e3;
  return amount;
}

function emptyProductSummary(): ProductPageSummary {
  return {
    name: null, cusip: '', exchange: '', assetClass: '', benchmark: '', inception: null,
    nav: null, navChange: null, navChangePct: null, navAsOfDate: null,
    aumDaily: null, aumDailyAsOfDate: null, aumMonthly: null, aumMonthlyAsOfDate: null,
    totalHoldings: null, lbmaGoldPrice: null, lbmaGoldPriceAsOfDate: null,
    netExpenseRatio: null, grossExpenseRatio: null,
    marketPrice: null, marketPrice52wkRange: '', premiumDiscount: null, pricingAsOfDate: null,
    bidAsk: null, bidAskSpread30d: null,
    premiumDays: null, atNavDays: null, discountDays: null,
    distRate12M: null, secYieldSubsidized: null, secYieldUnsubsidized: null, yieldsAsOfDate: null,
    navTicker: '', iopvTicker: '', distributions: [], topHoldings: null, allHoldings: null,
    officialReturns: { monthEnd: { nav: null, marketPrice: null }, quarterEnd: { nav: null, marketPrice: null } },
    sections: { ...NO_SECTIONS }, loadedFully: false,
  };
}

/** A fund data API text value; the API's placeholders ('N/A', '--') are no value. */
function apiText(value: unknown): string {
  const text = cleanText(value);
  return /^(?:n\/a|na|-+|—)$/i.test(text) ? '' : text;
}

/** A fund data API date ('2026-10-15') -> ISO, anything else -> null. */
function apiDate(value: unknown): string | null {
  const iso = toIsoDate(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

/** A decimal string as published, without float noise ('-8.729369935E7' -> '-87293699.35'); '' when absent. */
function apiNumberText(value: unknown): string {
  const number = numberOrNull(value);
  return number === null ? '' : String(Number(number.toPrecision(15)));
}

/**
 * The fund data API `allHoldings` list (the All Holdings table of the fund page, daily) -> holdings
 * sheet rows with the shared columns plus ISIN and SEDOL. Weight is the issuer's own portfolio
 * percentage, Market Value its USD market value, Shares Held its share or par amount. The API's
 * ticker of a bond is the issuer's equity ticker (a JNJ bond says JNJ), so positions with a coupon
 * or a maturity date get '-' and are keyed by their identifier, as the N-PORT sheets were. The API
 * publishes no asset category: that column stays empty rather than guessed. Rows stay in the
 * issuer's order, duplicates included (the issuer lists them). Null when the answer has no list.
 */
export function parseGsAllHoldings(value: unknown): GsHoldings | null {
  const block = value && typeof value === 'object' ? (value as JsonRecord) : null;
  const list = Array.isArray(block?.holdings) ? (block?.holdings as unknown[]).filter((row): row is JsonRecord => Boolean(row) && typeof row === 'object') : [];
  if (!block || !list.length) return null;
  const ordered = list.map((row, index) => ({ row, index })).sort((a, b) => (numberOrNull(a.row.order) ?? a.index) - (numberOrNull(b.row.order) ?? b.index) || a.index - b.index);
  const bond = list.some((row) => numberOrNull(row.coupon) !== null || apiDate(row.maturityDate) !== null);
  const rows = ordered.map(({ row }) => {
    const debt = numberOrNull(row.coupon) !== null || apiDate(row.maturityDate) !== null;
    const out: JsonRecord = {
      Name: apiText(row.holding),
      Ticker: debt ? '-' : apiText(row.ticker) || '-',
      Identifier: apiText(row.cusip) || apiText(row.isin) || apiText(row.sedol),
      Weight: apiNumberText(row.portfolio),
      'Market Value': apiNumberText(row.marketValue),
      'Shares Held': apiNumberText(row.numberOfShares),
      'Asset Category': '',
    };
    if (bond) { out.Coupon = apiNumberText(row.coupon); out.Maturity = apiDate(row.maturityDate) || ''; }
    out.ISIN = apiText(row.isin);
    out.SEDOL = apiText(row.sedol);
    return out;
  }).filter((row) => row.Name || row.Identifier);
  if (!rows.length) return null;
  return { asOfDate: apiDate(block.asAtDate), headers: [...(bond ? BOND_HOLDINGS_HEADERS : HOLDINGS_HEADERS), ...GS_HOLDINGS_EXTRA_HEADERS], rows };
}

/**
 * Fund data API answer (`fundsDetail`) -> the same summary the page parser builds. Mapping of the
 * page labels: quickStats netAssetValue / totalFundAssetsDaily / totalFundAssetsMonthly /
 * noOfHoldings / lbmaGoldPrice (Quick Stats), feesAndExpenses net/grossExpensesRatio (Fees &
 * Expenses), pricingTable marketPrice / premiumDiscount / bidAsk / dayMedianBidAskSpread (Pricing
 * Table), the four returns tables keyed by row id (nav, marketPrice[Returns]), yield
 * twelveMthTrailingYield / thirtyDayYield[Un]Subsidized, distributions (expirationDate is the
 * Ex-Date column, total the $ Amount column), premiumsAndDiscount (first quarter = the tab the
 * page opens on) and topHoldings. The API answer is complete by definition, so every section is
 * present: a null there is an honest absence, never a partial render.
 */
export function parseFundDetail(detail: JsonRecord, ticker: string, now: Date = new Date()): ProductPageSummary {
  void ticker;
  const summary = emptyProductSummary();
  const list = (value: unknown): JsonRecord[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
  const stat = (items: unknown, label: string): JsonRecord | null => list(items).find((item) => item.label === label) || null;
  const value = (item: JsonRecord | null): number | null => (item ? numberOrNull(item.value) : null);
  const quick = detail.quickStats;
  const nav = stat(quick, 'netAssetValue');
  const aumDaily = stat(quick, 'totalFundAssetsDaily');
  const aumMonthly = stat(quick, 'totalFundAssetsMonthly');
  const lbma = stat(quick, 'lbmaGoldPrice');
  const money = (item: JsonRecord | null): number | null => (item && numberOrNull(item.value) !== null ? aumToUsd(`${cleanText(item.value)}${cleanText(item.suffix)}${cleanText(item.currency)}`) : null);
  const pricing = detail.pricingTable;
  const marketPrice = stat(pricing, 'marketPrice');
  const premium = stat(pricing, 'premiumDiscount');
  const yields = detail.yield;
  const distRate = stat(yields, 'twelveMthTrailingYield');
  const secSub = stat(yields, 'thirtyDayYieldSubsidized');
  const secUnsub = stat(yields, 'thirtyDayYieldUnSubsidized');
  const yieldsAsOfDate = apiDate(distRate?.asAtDate) || apiDate(secSub?.asAtDate) || apiDate(secUnsub?.asAtDate);
  // Same guard as the page parser: a yields block dated after today is never published.
  const yieldsValid = yieldsAsOfDate === null || yieldsAsOfDate <= now.toISOString().slice(0, 10);

  // Returns tables: rows keyed by id ('nav', 'marketPriceReturns' / 'marketPrice', benchmark rows ignored).
  const tenorCells = (row: JsonRecord): { headers: string[]; values: Array<number | null> } => {
    const map: Array<[string, string]> = [['oneMth', '1Mth'], ['threeMth', '3Mth'], ['ytd', 'YTD'], ['oneYr', '1Yr'], ['threeYr', '3Yr'], ['fiveYr', '5Yr'], ['tenYr', '10Yr'], ['sinceInception', 'Since Inception']];
    const present = map.filter(([key]) => key in row);
    return { headers: present.map(([, header]) => header), values: present.map(([key]) => numberOrNull(row[key])) };
  };
  const tableRow = (table: unknown, kind: 'nav' | 'marketPrice', asOf: string): OfficialReturnRow | null => {
    const row = list(table).find((item) => (kind === 'nav' ? item.id === 'nav' : item.id === 'marketPrice' || item.id === 'marketPriceReturns'));
    if (!row) return null;
    const { headers, values } = tenorCells(row);
    return returnRowFromLabeledCells(headers, values, asOf);
  };
  const cumulativeAsOf = apiDate(detail.cumulativeReturnsAsAtDate) || apiDate(detail.annualizedReturnsAsAtDate) || '';
  const annualizedAsOf = apiDate(detail.averageAnnualizedReturnsAsAtDate) || apiDate(detail.annualizedReturnsAsAtDate) || '';
  const quarterlyAsOf = apiDate(detail.quarterlyAnnualizedReturnsAsAtDate) || '';
  const officialReturns: OfficialReturns = { monthEnd: { nav: null, marketPrice: null }, quarterEnd: { nav: null, marketPrice: null } };
  for (const kind of ['nav', 'marketPrice'] as const) {
    const cumulative = tableRow(detail.cumulativeReturns, kind, cumulativeAsOf);
    const annualized = tableRow(detail.annualizedReturns, kind, annualizedAsOf);
    const average = tableRow(detail.averageAnnualizedReturns, kind, annualizedAsOf);
    // The page parser's rules: month tenors from the Cumulative table, year tenors from the Annualized
    // table, the annualized since-inception value only from the Average Annualized table.
    if (cumulative || annualized || average) {
      const row = emptyReturnRow(kind === 'nav' ? annualizedAsOf || cumulativeAsOf : cumulativeAsOf || annualizedAsOf);
      if (cumulative) { row.mo1 = cumulative.mo1; row.mo3 = cumulative.mo3; row.ytd = cumulative.ytd; }
      if (annualized) { row.yr1 = annualized.yr1; row.cagr3y = annualized.cagr3y; row.cagr5y = annualized.cagr5y; row.cagr10y = annualized.cagr10y; }
      if (average) row.siAnn = average.siAnn;
      officialReturns.monthEnd[kind] = row;
    }
    officialReturns.quarterEnd[kind] = tableRow(detail.quarterlyAnnualizedReturns, kind, quarterlyAsOf);
  }

  const seen = new Set<string>();
  const distributions: Distribution[] = [];
  for (const row of list(detail.distributions)) {
    const epoch = isoToEpoch(toIsoDate(row.expirationDate));
    const amount = numberOrNull(row.total);
    if (epoch === null || amount === null || amount <= 0) continue;
    const key = `${epoch}:${amount}`;
    if (seen.has(key)) continue; // the API repeats some rows verbatim, like the page table
    seen.add(key);
    distributions.push({ epoch, amount: round(amount, 6) });
  }
  distributions.sort((a, b) => a.epoch - b.epoch);

  const topSeries = list(detail.topHoldings?.data?.series)[0];
  const topRows = list(topSeries?.dataset).map((item) => ({ name: cleanText(item.name), weight: numberOrNull(item.y) })).filter((row) => row.name).slice(0, 10);
  const topWeights = topRows.map((row) => row.weight);
  // The page headline ('x% of Total Portfolio') is the sum of the ten published weights.
  const top10Pct = topWeights.length && topWeights.every((weight) => weight !== null) ? round(topWeights.reduce((sum: number, weight) => sum + (weight ?? 0), 0), 2) : null;
  const topHoldings: GsTopHoldings | null = topRows.length ? { asOfDate: apiDate(detail.topHoldings?.asAtDate), top10Pct, rows: topRows } : null;

  const firstQuarter = list(detail.premiumsAndDiscount?.quarterInsights)[0];
  const insight = (label: string): number | null => numberOrNull(list(firstQuarter?.insights).find((item) => normalizeLabel(cleanText(item.label)) === label)?.value);
  const cusip = cleanText(detail.cusip).toUpperCase();
  const range = stat(pricing, 'marketPriceWeekRange');
  // Partial answers happen (seen once on 2026-10-18: the month-end tables came back empty while the
  // quarterly one did not). The Cumulative table exists for every fund with any returns (a fund under
  // one year has no Annualized table, a brand-new fund has no table at all), so returns count as
  // present when it has rows or when no returns table has any; a missing Cumulative table next to
  // other returns tables is partial and, like a partial page render, keeps the published returns.
  const returnTables = [detail.cumulativeReturns, detail.annualizedReturns, detail.averageAnnualizedReturns, detail.quarterlyAnnualizedReturns].map((table) => list(table).length > 0);
  const returnsPresent = returnTables[0] || returnTables.every((present) => !present);
  const sections: PageSections = { pricing: list(pricing).length > 0, yields: true, returns: returnsPresent, distributions: true, topHoldings: true };
  return {
    ...summary,
    sections,
    loadedFully: sections.pricing && sections.returns,
    name: cleanText(detail.fundName) || null,
    cusip: /^[A-Z0-9]{9}$/.test(cusip) ? cusip : '',
    exchange: apiText(detail.exchange),
    assetClass: detail.marketingAssetClass ? normalizeCategory(cleanText(detail.marketingAssetClass)) : '',
    benchmark: apiText(detail.benchmark),
    inception: apiDate(detail.fundInceptionDate),
    nav: value(nav),
    navChange: nav ? numberOrNull(nav.upDownValue) : null,
    navChangePct: nav ? numberOrNull(nav.upDownPctValue) : null,
    navAsOfDate: apiDate(nav?.asAtDate),
    aumDaily: money(aumDaily),
    aumDailyAsOfDate: apiDate(aumDaily?.asAtDate),
    aumMonthly: money(aumMonthly),
    aumMonthlyAsOfDate: apiDate(aumMonthly?.asAtDate),
    totalHoldings: value(stat(quick, 'noOfHoldings')),
    lbmaGoldPrice: value(lbma),
    lbmaGoldPriceAsOfDate: apiDate(lbma?.asAtDate),
    netExpenseRatio: value(stat(detail.feesAndExpenses, 'netExpensesRatio')),
    grossExpenseRatio: value(stat(detail.feesAndExpenses, 'grossExpensesRatio')),
    marketPrice: value(marketPrice),
    marketPrice52wkRange: range ? cleanText(range.value) : '',
    premiumDiscount: value(premium),
    pricingAsOfDate: apiDate(marketPrice?.asAtDate) || apiDate(premium?.asAtDate),
    bidAsk: value(stat(pricing, 'bidAsk')),
    bidAskSpread30d: value(stat(pricing, 'dayMedianBidAskSpread')),
    premiumDays: insight('number of days at premium'),
    atNavDays: insight('number of days at nav'),
    discountDays: insight('number of days at discount'),
    distRate12M: yieldsValid ? value(distRate) : null,
    secYieldSubsidized: yieldsValid ? value(secSub) : null,
    secYieldUnsubsidized: yieldsValid ? value(secUnsub) : null,
    yieldsAsOfDate: yieldsValid ? yieldsAsOfDate : null,
    navTicker: apiText(detail.navTicker),
    iopvTicker: apiText(detail.intradayNavTicker),
    distributions,
    topHoldings,
    allHoldings: parseGsAllHoldings(detail.allHoldings),
    officialReturns,
  };
}

export function parseProductPage(text: string, ticker: string, now: Date = new Date()): ProductPageSummary {
  // Direct path: the fund data API answer (JSON); fallback path: the rendered page (HTML or proxy markdown).
  const detail = gsApiData(text)?.fundsDetail;
  if (detail) return parseFundDetail(detail, ticker, now);
  const source = htmlToText(stripProxyPreamble(text));
  const lines = toTextLines(source);
  const upper = ticker.toUpperCase();
  const empty = emptyProductSummary();
  if (!lines.length) return empty;
  const name = parseFundName(source, upper);
  const nav = lookupLabel(lines, 'Net Asset Value');
  const aumDaily = lookupLabel(lines, 'Total Fund Assets (Daily)') || lookupLabel(lines, /Total Fund Assets.*Daily/i);
  const aumMonthly = lookupLabel(lines, 'Total Fund Assets (Monthly)') || lookupLabel(lines, /Total Fund Assets.*Monthly/i);
  const holdingsCount = lookupLabel(lines, 'Number of Holdings');
  const lbma = lookupLabel(lines, 'LBMA Gold Price');
  const assetClass = lookupLabel(lines, 'Asset Class', { text: true });
  const inception = lookupLabel(lines, 'Fund Inception Date');
  const benchmark = lookupLabel(lines, 'Benchmark / Comparative Index', { text: true });
  const exchange = lookupLabel(lines, 'Exchange', { text: true });
  const netTer = lookupLabel(lines, 'Net Expense Ratio');
  const grossTer = lookupLabel(lines, 'Gross Expense Ratio');
  const marketPrice = lookupLabel(lines, 'Market Price');
  const range52 = lookupLabel(lines, /Market Price 52.*Range/i);
  const premium = lookupLabel(lines, 'Premium Discount') || lookupLabel(lines, /Premium.?Discount/i);
  const bidAsk = lookupLabel(lines, 'Bid/Ask');
  const spread = lookupLabel(lines, '30-Day Median Bid/Ask Spread') || lookupLabel(lines, /Median Bid\/Ask Spread/i);
  const premiumDays = lookupLabel(lines, 'Number of days at Premium');
  const atNavDays = lookupLabel(lines, 'Number of days at NAV');
  const discountDays = lookupLabel(lines, 'Number of days at Discount');
  const distRate = lookupLabel(lines, '12 Month Trailing Distribution Rate') || lookupLabel(lines, /Trailing Distribution Rate/i);
  const secSub = lookupLabel(lines, 'Standardized 30-Day Subsidized Yields') || lookupLabel(lines, /\bSubsidized Yields?/i);
  const secUnsub = lookupLabel(lines, 'Standardized 30-Day Unsubsidized Yields') || lookupLabel(lines, /\bUnsubsidized Yields?/i);
  const cusip = lookupLabel(lines, 'CUSIP');
  const navTicker = lookupLabel(lines, 'Nav Ticker', { text: true });
  const iopvTicker = lookupLabel(lines, 'Intraday Nav Ticker', { text: true });
  const cusipText = labelText(cusip).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  // The day-change line ('1.61 (1.12%)') follows the NAV value line.
  let navChange: number | null = null;
  let navChangePct: number | null = null;
  if (nav) {
    const labelIndex = lines.findIndex((line) => line.cells.some((cell) => normalizeLabel(cell).startsWith('net asset value')));
    for (let index = labelIndex + 1; index >= 0 && index < Math.min(lines.length, labelIndex + 4); index += 1) {
      const match = /^([-+]?[\d,.]+)\s*\(([-+]?[\d.]+)%\)$/.exec(lines[index].text);
      if (match) { navChange = numberOrNull(match[1]); navChangePct = numberOrNull(match[2]); break; }
    }
  }
  const headerCategory = lines.find((line) => /^(EQUITY|FIXED INCOME|COMMODITIES)$/i.test(line.text))?.text || '';
  const yieldsAsOfDate = labelAsOf(distRate) || labelAsOf(secSub);
  // A yields block dated after today is a misparsed section (seen: a December
  // estimate block read as the 30-day yield with a 100% value); drop the whole
  // trio rather than publish a fabricated yield.
  const yieldsValid = yieldsAsOfDate === null || yieldsAsOfDate <= now.toISOString().slice(0, 10);
  const officialReturns = parseOfficialReturns(lines, upper);
  const distributions = parseGsDistributions(lines);
  const topHoldings = parseGsTopHoldings(lines);
  // Page-loaded check: the pricing table (Market Price / Premium Discount / Bid/Ask labels) and the performance
  // tables (a Cumulative / Annualized Returns heading or a parsed returns table) must both be present. A page
  // missing either came back partial (rendering proxy), so what it lacks is unknown, not an honest absence.
  const sections: PageSections = {
    // a label line of its own or one carrying its as-of date: the returns tables also have 'Market Price' rows with percentages
    pricing: lines.some((line) => line.cells.some((cell) => /^(market price(?! returns)|premium.?discount|bid\/ask|30-day median)/i.test(normalizeLabel(cell)) && (line.cells.length === 1 || /as ?of/i.test(cell)))),
    yields: Boolean(distRate || secSub || secUnsub),
    returns: Boolean(officialReturns.monthEnd.nav || officialReturns.monthEnd.marketPrice || officialReturns.quarterEnd.nav) || lines.some((line) => /(Cumulative|Average Annualized|Quarterly Annualized|Annualized) Returns/i.test(line.text)),
    distributions: distributions.length > 0 || lines.some((line) => /^ex-date$/i.test(line.cells[0] || '')),
    topHoldings: topHoldings !== null || lines.some((line) => /top 10 holdings/i.test(line.text)),
  };
  return {
    ...empty,
    sections,
    loadedFully: sections.pricing && sections.returns,
    name,
    cusip: /^[A-Z0-9]{9}$/.test(cusipText) ? cusipText : '',
    exchange: labelText(exchange),
    assetClass: labelText(assetClass) || normalizeCategory(headerCategory),
    benchmark: labelText(benchmark),
    inception: monthDateToIso(labelText(inception)) || firstDate(labelText(inception)) || null,
    nav: labelNumber(nav),
    navChange,
    navChangePct,
    navAsOfDate: labelAsOf(nav),
    aumDaily: aumDaily ? aumToUsd(aumDaily.value) : null,
    aumDailyAsOfDate: labelAsOf(aumDaily),
    aumMonthly: aumMonthly ? aumToUsd(aumMonthly.value) : null,
    aumMonthlyAsOfDate: labelAsOf(aumMonthly),
    totalHoldings: labelNumber(holdingsCount),
    lbmaGoldPrice: labelNumber(lbma),
    lbmaGoldPriceAsOfDate: labelAsOf(lbma),
    netExpenseRatio: labelNumber(netTer),
    grossExpenseRatio: labelNumber(grossTer),
    marketPrice: sections.pricing ? labelNumber(marketPrice) : null,
    marketPrice52wkRange: sections.pricing ? cleanText(labelText(range52).replace(/USD$/i, '')) : '',
    premiumDiscount: sections.pricing ? labelNumber(premium) : null,
    pricingAsOfDate: sections.pricing ? labelAsOf(marketPrice) || labelAsOf(premium) : null,
    bidAsk: sections.pricing ? labelNumber(bidAsk) : null,
    bidAskSpread30d: sections.pricing ? labelNumber(spread) : null,
    premiumDays: labelNumber(premiumDays),
    atNavDays: labelNumber(atNavDays),
    discountDays: labelNumber(discountDays),
    distRate12M: yieldsValid ? labelNumber(distRate) : null,
    secYieldSubsidized: yieldsValid ? labelNumber(secSub) : null,
    secYieldUnsubsidized: yieldsValid ? labelNumber(secUnsub) : null,
    yieldsAsOfDate: yieldsValid ? yieldsAsOfDate : null,
    navTicker: labelText(navTicker),
    iopvTicker: labelText(iopvTicker),
    distributions,
    topHoldings,
    officialReturns,
  };
}

// ---------------------------------------------------------------------------
// CSV parsing (shared helper; the issuer publishes no holdings CSV)
// ---------------------------------------------------------------------------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === ',') { row.push(field); field = ''; continue; }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

/** ISIN for a U.S. CUSIP: `US` + CUSIP + Luhn check digit (labelled derived in meta.json). */
export function isinFromCusip(cusip: string): string {
  const base = cleanText(cusip).toUpperCase();
  if (!/^[A-Z0-9]{9}$/.test(base)) return '';
  const digits = `US${base}`.split('').map((char) => (/[0-9]/.test(char) ? char : String(char.charCodeAt(0) - 55))).join('');
  let sum = 0;
  let double = true;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = Number(digits[i]);
    if (double) { value *= 2; if (value > 9) value -= 9; }
    sum += value;
    double = !double;
  }
  return `US${base}${(10 - (sum % 10)) % 10}`;
}

// ---------------------------------------------------------------------------
// SEC EDGAR Form N-PORT-P fallback: the shared nport-reader block at the end of this file finds, reads and checks the filing
// ---------------------------------------------------------------------------

function secHeaders(): Record<string, string> {
  return { 'User-Agent': secUserAgent, Accept: 'application/json, application/xml, text/xml, text/plain' };
}

/** A fresh SEC state for a run (main and tests). */
export function resetSecState(): void {
  secState = { funds: null, names: null, reader: new Map() };
}

/** SEC's ticker -> registrant CIK + series id table, loaded once per run (a failed load is asked again by the next fund). */
function loadFundTickerTable(config: UpdaterConfig): Promise<Map<string, NportSeriesRef>> {
  if (!secState.funds) {
    const loading = fetchJson(SEC_FUND_TICKERS_URL, '[ edgar     ] fund ticker table', config, secHeaders()).then((payload) => parseSecFundTickers(payload));
    secState.funds = loading;
    loading.catch(() => { if (secState.funds === loading) secState.funds = null; });
  }
  return secState.funds;
}

/** SEC's company name -> ticker table for the N-PORT rows, loaded once per run. */
function loadCompanyNames(config: UpdaterConfig): Promise<Map<string, string>> {
  if (!secState.names) {
    const loading = fetchJson(SEC_COMPANY_TICKERS_URL, '[ edgar     ] company ticker table', config, secHeaders()).then((payload) => parseSecCompanyNames(payload));
    secState.names = loading;
    loading.catch(() => { if (secState.names === loading) secState.names = null; });
  }
  return secState.names;
}

/** Nasdaq Trader symbol directories for the N-PORT rows (shared nport-reader `readUsListings`), loaded once per run: a row with a
 * foreign ISIN keeps a ticker only for the company's own U.S. listing in U.S. dollars (Linde, NXP, IMAX). null when either failed. */
let usListings: Promise<Map<string, string> | null> | null = null;
function loadUsListings(getText: (url: string, label: string) => Promise<string>): Promise<Map<string, string> | null> {
  if (!usListings) usListings = readUsListings(getText);
  return usListings;
}

/** A holdings line whose API ticker needs SEC's company table: a ticker on a foreign (non-U.S., non-Puerto Rico) ISIN. */
export function gsNeedsNameCheck(row: JsonRecord): boolean {
  const isin = String(row.ISIN ?? '').toUpperCase();
  return String(row.Ticker ?? '-') !== '-' && /^[A-Z]{2}[0-9A-Z]{9}[0-9]$/.test(isin) && !/^(US|PR)/.test(isin);
}

/**
 * Holdings tickers, a bare symbol only for a U.S. listing (brand ticker hygiene): the API ticker of a foreign line is its local
 * code (MRK = Merck KGaA on Xetra, III, KPN, 2330), which would merge it with the U.S. company of that symbol. A ticker stays on
 * a U.S. or Puerto Rico ISIN (ADRs and CINS issues included) or a U.S. CUSIP with no ISIN, and on a foreign ISIN only when SEC's
 * company table (`names`, parseSecCompanyNames) lists that same ticker for the same company (Accenture, Linde, Eaton trade in
 * the U.S. under their own symbol) and the Nasdaq Trader directories (`listings`, shared nport-reader `nportUsListed`) list it
 * as that company's own shares, not as depositary or New York registry shares of another line: the London Shell line is not
 * the SHEL ADR, Xetra SAP not the SAP ADR, Amsterdam ASML not the New York shares (Q33). Without listings no foreign line keeps
 * its ticker. Futures (no ISIN), contra lines (000 codes) and currency cash get '-'.
 */
export function gsListedTickers(rows: ReadonlyArray<JsonRecord>, names: Map<string, string> | null, listings: Map<string, string> | null = null): JsonRecord[] {
  const keysOf = new Map<string, string[]>();
  if (names) names.forEach((ticker, key) => keysOf.set(ticker, (keysOf.get(ticker) || []).concat(key)));
  /** SEC lists `ticker` for this company: the same name key, or (an API name cut short, two words or more) a key starting with it. */
  const secListed = (name: unknown, ticker: string): boolean => {
    const keys = keysOf.get(ticker) || [];
    // nportNameKey already reads PUBLIC LIMITED COMPANY as plc and N.V. as NV (shared block)
    const key = nportNameKey(name);
    const core = key.replace(/ CL [A-Z]$/, '');
    return Boolean(core) && (keys.indexOf(key) >= 0 || keys.indexOf(core) >= 0 || (core.split(' ').length >= 2 && keys.some((secKey) => secKey.indexOf(core) === 0)));
  };
  return rows.map((row) => {
    const ticker = String(row.Ticker ?? '-');
    if (ticker === '-') return row;
    const isin = String(row.ISIN ?? '').toUpperCase();
    const cash = /^[A-Z]{3}$/.test(ticker) && /\b(DOLLAR|CURRENCY|CASH)\b/i.test(String(row.Name ?? ''));
    let listed = false;
    if (cash) listed = false;
    else if (/^(US|PR)[0-9A-Z]{9}[0-9]$/.test(isin)) listed = true;
    else if (gsNeedsNameCheck(row)) listed = secListed(row.Name, ticker) && nportUsListed(listings, ticker, row.Name);
    else listed = !isin && /^[0-9]{3}[0-9A-Z]{5}[0-9]$/.test(String(row.Identifier ?? ''));
    return listed ? row : { ...row, Ticker: '-' };
  });
}

/**
 * The Goldman Sachs holdings sheet of an N-PORT filing: HOLDINGS_HEADERS, plus Coupon and Maturity when the filing holds debt.
 * A missing number stays empty (never 0), a missing text is '-'; tickers come from nportTickers (U.S. equities only).
 */
export function nportHoldingsSheet(filing: NportFiling, tickers: ReadonlyArray<string>): { headers: string[]; rows: JsonRecord[] } {
  const debt = filing.positions.some((position) => Boolean(position.maturity) || position.coupon !== null);
  const rows = filing.positions.map((position, index) => ({
    Name: position.name || '-',
    Ticker: tickers[index] || '-',
    Identifier: nportIdentifier(position) || '-',
    Weight: nportCell(position.weight),
    'Market Value': nportCell(position.value, 2),
    'Shares Held': nportCell(position.balance),
    'Asset Category': position.assetCat || '-',
    ...(debt ? { Coupon: nportCell(position.coupon), Maturity: position.maturity || '-' } : {}),
  }));
  return { headers: debt ? BOND_HOLDINGS_HEADERS : HOLDINGS_HEADERS, rows };
}

/**
 * N-PORT series refs for tickers the SEC fund-ticker map does not (yet) list,
 * e.g. recently listed or converted share classes. Look the Series ID up on
 * the trust's filing list (CIK 0001479026, type NPORT-P): open the fund's most
 * recent filing and copy its Series ID; remove the entry once the map catches
 * up. https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001479026&type=NPORT-P
 */
const SEC_SERIES_OVERRIDES: Record<string, NportSeriesRef> = {
};

// ---------------------------------------------------------------------------
// Yahoo Finance chart: history, dividends, derived returns
// ---------------------------------------------------------------------------

export function parseChart(payload: JsonRecord): ParsedChart {
  const result = payload?.chart?.result?.[0];
  if (!result) throw new Error('Yahoo chart returned no result');
  const timestamps: number[] = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result.indicators?.quote?.[0] || {};
  const adjusted = result.indicators?.adjclose?.[0]?.adjclose || [];
  const days: ChartDay[] = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const close = numberOrNull(quote.close?.[i]);
    if (close === null) continue;
    const adjClose = numberOrNull(adjusted[i]) ?? close;
    days.push({ date: new Date(timestamps[i] * 1000).toISOString().slice(0, 10), close, adjClose, volume: numberOrNull(quote.volume?.[i]) ?? 0 });
  }
  const dividends: Array<{ epoch: number; amount: number }> = [];
  for (const [epoch, item] of Object.entries(result.events?.dividends || {})) {
    const amount = numberOrNull((item as JsonRecord)?.amount);
    if (amount !== null) dividends.push({ epoch: Number(epoch), amount });
  }
  dividends.sort((a, b) => a.epoch - b.epoch);
  return {
    days,
    dividends,
    exchangeName: cleanText(result.meta?.exchangeName || result.meta?.fullExchangeName),
    regularMarketPrice: numberOrNull(result.meta?.regularMarketPrice),
    regularMarketTime: numberOrNull(result.meta?.regularMarketTime),
    firstTradeDate: numberOrNull(result.meta?.firstTradeDate),
  };
}

function pctChange(start: number | null, end: number | null): number | null {
  if (start === null || end === null || start === 0) return null;
  return round((end / start - 1) * 100, 2);
}

function annualized(start: number | null, end: number | null, years: number): number | null {
  if (start === null || end === null || start <= 0 || end <= 0 || years <= 0) return null;
  return round(((end / start) ** (1 / years) - 1) * 100, 2);
}

function anchor(days: ChartDay[], target: Date): ChartDay | null {
  let found: ChartDay | null = null;
  for (const day of days) {
    if (new Date(`${day.date}T00:00:00Z`) <= target) found = day;
    else break;
  }
  return found;
}

export function priceReturns(days: ChartDay[], now = new Date()): PriceReturns {
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const last = ordered[ordered.length - 1];
  if (!last) return { ...EMPTY_PRICE_RETURNS };
  const date = new Date(`${last.date}T00:00:00Z`);
  const target = (years: number) => new Date(date.getTime() - years * 365.25 * 86_400_000);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const quarterStartMonth = Math.floor(date.getUTCMonth() / 3) * 3;
  const quarterStart = new Date(Date.UTC(date.getUTCFullYear(), quarterStartMonth, 1));
  const monthStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, date.getUTCDate()));
  const start = (d: ChartDay | null) => d?.adjClose ?? null;
  const end = last.adjClose;
  const spanYears = ordered.length > 1 ? (date.getTime() - new Date(`${ordered[0].date}T00:00:00Z`).getTime()) / (365.25 * 86_400_000) : 0;
  void now;
  return {
    asOfDate: last.date,
    mo1: pctChange(start(anchor(ordered, monthStart)), end),
    qtd: pctChange(start(anchor(ordered, quarterStart)), end),
    ytd: pctChange(start(anchor(ordered, yearStart)), end),
    yr1: pctChange(start(anchor(ordered, target(1))), end),
    cagr3y: annualized(start(anchor(ordered, target(3))), end, 3),
    cagr5y: annualized(start(anchor(ordered, target(5))), end, 5),
    cagr10y: annualized(start(anchor(ordered, target(10))), end, 10),
    // Annualizing a sub-year span fabricates triple-digit SI figures for newly
    // listed funds; the issuer prints '--' until a full year of history exists.
    siAnn: spanYears >= 1 ? annualized(ordered[0].adjClose, end, spanYears) : null,
  };
}

/**
 * Payment cadence from the ex-date gaps of the most recent distributions. The
 * median gap (not the mean) keeps a year-end special distribution from turning
 * a quarterly payer into "Irregular".
 */
export function inferDistributionFrequency(dividends: Array<{ epoch: number; amount: number }>): { frequency: string; paymentsPerYear: number | null } {
  if (!dividends.length) return { frequency: 'None', paymentsPerYear: null };
  if (dividends.length < 2) return { frequency: 'Unknown', paymentsPerYear: null };
  const recent = [...dividends].sort((a, b) => a.epoch - b.epoch).slice(-9);
  const gaps = recent.slice(1).map((item, index) => (item.epoch - recent[index].epoch) / 86_400).filter((gap) => gap > 0).sort((a, b) => a - b);
  if (!gaps.length) return { frequency: 'Unknown', paymentsPerYear: null };
  const median = gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2;
  if (median <= 45) return { frequency: 'Monthly', paymentsPerYear: 12 };
  if (median <= 135) return { frequency: 'Quarterly', paymentsPerYear: 4 };
  if (median <= 270) return { frequency: 'Semi-Annual', paymentsPerYear: 2 };
  if (median <= 500) return { frequency: 'Annual', paymentsPerYear: 1 };
  return { frequency: 'Irregular', paymentsPerYear: null };
}

/** Sortable coded label written into index.json (mirrors the client-side formatter). */
export function frequencyCodeLabel(value: unknown): string {
  const raw = String(value ?? '').trim();
  const normalized = raw.toLowerCase().replace(/[‐‑‒–—]/g, '-').replace(/\s+/g, ' ');
  if (!normalized || normalized === '-' || normalized === '—') return '00 - None';
  if (normalized === 'monthly') return '01 - Monthly';
  if (normalized === 'quarterly') return '04 - Quarterly';
  if (normalized === 'semi-annual' || normalized === 'semi-annually' || normalized === 'semiannual') return '06 - Semi-annually';
  if (normalized === 'annual' || normalized === 'annually') return '12 - Annually';
  if (normalized === 'none') return '00 - None';
  if (normalized === 'unknown') return '00 - Unknown';
  if (normalized === 'irregular') return '99 - Irregular';
  return raw;
}

/** Payments per year for an official finder frequency (Monthly/Quarterly/Annual…). */
export function paymentsPerYearForFrequency(frequency: unknown): number | null {
  const raw = String(frequency ?? '').trim().toLowerCase().replace(/[‐‑‒–—]/g, '-');
  if (raw === 'monthly') return 12;
  if (raw === 'quarterly') return 4;
  if (raw === 'semi-annual' || raw === 'semi-annually' || raw === 'semiannual') return 2;
  if (raw === 'annual' || raw === 'annually') return 1;
  return null;
}

/**
 * Payment frequency for the feed. The finder prints the official Distribution
 * Frequency for every fund (including 'None' for the physical gold trust), so
 * it wins; otherwise the inferred cadence wins unless it is 'Unknown' (fewer
 * than two distributions), in which case the previously published value is
 * kept so a thin dividend history never clobbers a known cadence with
 * 'Unknown'.
 */
export function selectDistributionFrequency(finderFrequency: unknown, inferredFrequency: string, dividendCount: number, previousFrequency: unknown): string {
  const finder = typeof finderFrequency === 'string' ? finderFrequency.trim() : '';
  if (finder && finder !== '—') return finder;
  if (dividendCount > 0 && inferredFrequency !== 'Unknown') return inferredFrequency;
  const previous = typeof previousFrequency === 'string' ? previousFrequency.trim() : '';
  return previous || '—';
}

function lastCompletedQuarterEnd(now = new Date()): string {
  const month = now.getUTCMonth();
  const quarterEndMonth = Math.floor(month / 3) * 3 - 1;
  const year = quarterEndMonth < 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  const normalizedMonth = (quarterEndMonth + 12) % 12;
  const day = new Date(Date.UTC(year, normalizedMonth + 1, 0));
  return day.toISOString().slice(0, 10);
}

export const DERIVED_RETURNS_BASIS = 'estimated from Yahoo Finance adjusted market-price closes (chart API), not official Goldman Sachs NAV returns; performanceAsOf is the last close date';
export const OFFICIAL_RETURNS_BASIS = 'official Goldman Sachs fund-page NAV returns (month-end table; performanceAsOf is its date); periods the page does not publish stay null and are never estimated from market prices';

/** Which definition stands behind `dividendYield`; null exactly when the yield is null. */
export const YIELD_BASIS_CODES = ['official-trailing-12m', 'official-distribution-rate', 'official-other', 'computed-trailing-12m', 'indicated'] as const;
export type YieldBasis = (typeof YIELD_BASIS_CODES)[number];
export const isYieldBasis = (value: unknown): value is YieldBasis => typeof value === 'string' && (YIELD_BASIS_CODES as readonly string[]).includes(value);

/**
 * Code for a published `yields.dividendYieldKind` text (meta.json). Every text this updater writes is listed:
 * the fund page's 12 Month Trailing Distribution Rate (also when carried from a previous run) -> official-trailing-12m,
 * the updater's own estimate -> indicated. An unknown text cannot be proven provider-published -> indicated.
 */
export function yieldBasisFromKind(kind: unknown, yieldValue: number | null): YieldBasis | null {
  if (yieldValue === null) return null;
  const text = String(kind ?? '');
  if (text.startsWith('12 Month Trailing') || text.startsWith('carried from the previous run (official fund page)')) return 'official-trailing-12m';
  if (text.startsWith('indicated')) return 'indicated';
  return 'indicated';
}

/** Code stored in a published meta.json: its own `dividendYieldBasis` when valid, else mapped from the kind text. */
export function yieldBasisFromYields(yields: JsonRecord | undefined | null): YieldBasis | null {
  const value = numberOrNull(yields?.dividendYield);
  if (value === null) return null;
  return isYieldBasis(yields?.dividendYieldBasis) ? yields.dividendYieldBasis : yieldBasisFromKind(yields?.dividendYieldKind, value);
}

export function deriveMetrics(effective: PriceReturns, fund: CatalogFund, dividends: Distribution[], frequency: { paymentsPerYear: number | null }, price: number | null, official: boolean): JsonRecord {
  const latest = dividends[dividends.length - 1];
  const indicated = fund.dividendYield ?? (latest && frequency.paymentsPerYear && price ? round((latest.amount * frequency.paymentsPerYear / price) * 100, 2) : null);
  return {
    ytd: effective.ytd,
    tr1y: effective.yr1,
    tr3y: annualizedToTotal(effective.cagr3y, 3),
    tr5y: annualizedToTotal(effective.cagr5y, 5),
    tr10y: annualizedToTotal(effective.cagr10y, 10),
    cagr3y: effective.cagr3y,
    cagr5y: effective.cagr5y,
    cagr10y: effective.cagr10y,
    siAnn: effective.siAnn,
    dividendYield: indicated,
    dividendYieldText: indicated === null ? '—' : `${indicated.toFixed(2)}%`,
    // fund.dividendYield is only ever set from the official fund page (fresh, retained or carried); anything else is the estimate
    dividendYieldBasis: indicated === null ? null : fund.dividendYield !== null ? 'official-trailing-12m' : 'indicated',
    secYield: fund.secYield,
    secYieldText: fund.secYield === null ? '—' : `${fund.secYield.toFixed(2)}%`,
    returnsBasis: official ? OFFICIAL_RETURNS_BASIS : DERIVED_RETURNS_BASIS,
    performanceAsOf: performanceAsOf(effective.asOfDate),
  };
}

/** ISO date the returns are as of (issuer table date, or last Yahoo close when derived); null when unknown. Never the NAV date. */
export function performanceAsOf(value: unknown): string | null {
  const iso = toIsoDate(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

// Yahoo's adjusted close is float32 and its last digits move with the request's period2, so a value
// sitting on a cent boundary (31.544998 vs 31.545001) flips between runs. Within that noise the
// published cent is kept: a rerun with the same source data changes nothing.
export const ADJ_CLOSE_NOISE = 1e-4;

export function historyRows(days: ChartDay[], published: JsonRecord[] = []): JsonRecord[] {
  // Yahoo recomputes the split/dividend-adjusted close on every request; storing
  // the raw float lets the last digit or two jitter between otherwise identical
  // requests, making every history row (and the fund) look "updated" on every
  // single run. Rounding to 2 decimals is well past any meaningful price
  // precision and absorbs that jitter; the published cent covers a cent boundary.
  const prior = new Map(published.map((row) => [toIsoDate(row.Date), row]));
  return days.map((day) => {
    let adjClose = String(round(day.adjClose, 2));
    const row = prior.get(day.date);
    const priorAdj = row ? numberOrNull(row['Adj Close']) : null;
    if (row && priorAdj !== null && adjClose !== String(row['Adj Close']) && Math.abs(day.adjClose - priorAdj) <= 0.005 + ADJ_CLOSE_NOISE) adjClose = String(row['Adj Close']);
    return { Date: formatDate(day.date), Close: String(day.close), 'Adj Close': adjClose, Volume: String(day.volume) };
  });
}

function distributionRows(dividends: Distribution[]): string[][] {
  return dividends.map((item) => [formatUsDate(item.epoch), String(round(item.amount, 6))]);
}

/**
 * Official NAV returns replace the Yahoo market-price estimate as a whole: a
 * period the page does not publish stays null (never filled from market
 * prices), so one metrics row carries exactly one basis. Only `qtd` stays
 * derived (the page publishes 3-month, not quarter-to-date); it is not part
 * of metrics.
 */
export function mergeOfficialReturns(derived: PriceReturns, official: OfficialReturnRow | null): PriceReturns {
  if (!official) return derived;
  return {
    ...derived,
    asOfDate: official.asOfDate || derived.asOfDate,
    mo1: official.mo1,
    qtd: derived.qtd,
    ytd: official.ytd,
    yr1: official.yr1,
    cagr3y: official.cagr3y,
    cagr5y: official.cagr5y,
    cagr10y: official.cagr10y,
    siAnn: official.siAnn,
  };
}

function returnRowJson(row: OfficialReturnRow | null): JsonRecord | null {
  if (!row) return null;
  const text = (value: number | null) => (value === null ? '—' : `${value.toFixed(2)}%`);
  return {
    asOfDate: row.asOfDate ? formatDate(row.asOfDate) : '—',
    mo1: row.mo1, mo1Text: text(row.mo1),
    mo3: row.mo3, mo3Text: text(row.mo3),
    ytd: row.ytd, ytdText: text(row.ytd),
    yr1: row.yr1, yr1Text: text(row.yr1),
    yr3: row.cagr3y, yr3Text: text(row.cagr3y),
    yr5: row.cagr5y, yr5Text: text(row.cagr5y),
    yr10: row.cagr10y, yr10Text: text(row.cagr10y),
    sinceInception: row.siAnn, sinceInceptionText: text(row.siAnn),
  };
}

// ---------------------------------------------------------------------------
// Previous feed access + writers
// ---------------------------------------------------------------------------

function parsePreviousFund(ticker: string, row: JsonRecord): CatalogFund {
  const metrics = row.metrics || {};
  const monthEnd = row.returns?.monthEnd || {};
  const seed = GOLDMAN_SACHS_FUNDS.find((item) => item.ticker === ticker);
  return {
    ticker,
    name: String(row.name || seed?.name || ticker),
    category: String(row.category || seed?.category || 'ETF'),
    categoryPath: String(row.category || seed?.category || 'ETF'),
    inception: toIsoDate(row.inceptionDate) || (seed ? monthDateToIso(seed.inceptionDate) : null) || null,
    exchange: String(row.exchange || ''),
    cusip: String(row.cusip || seed?.cusip || ''),
    isin: String(row.isin || ''),
    benchmark: '',
    ter: numberOrNull(row.terValue),
    grossTer: null,
    nav: numberOrNull(row.navValue),
    close: numberOrNull(row.closePriceValue),
    premiumDiscount: numberOrNull(row.premiumDiscountValue),
    netAssets: numberOrNull(row.aumValue),
    // only an official yield counts here: it is what deriveMetrics labels official-trailing-12m (an indicated one is recomputed)
    dividendYield: metrics.dividendYieldBasis === 'official-trailing-12m' ? numberOrNull(metrics.dividendYield) : null,
    secYield: numberOrNull(metrics.secYield),
    asOfDate: null,
    frequency: String(row.distributions?.frequency || ''),
    returnsAsOf: toIsoDate(monthEnd.asOfDate) || null,
    returns: { ytd: numberOrNull(monthEnd.ytd), yr1: numberOrNull(monthEnd.yr1), yr3: numberOrNull(monthEnd.yr3), yr5: numberOrNull(monthEnd.yr5), yr10: numberOrNull(monthEnd.yr10), sinceInception: numberOrNull(monthEnd.sinceInception) },
    fundPage: String(row.fundPage || seed?.fundPage || ''),
    source: 'previous index',
  };
}

async function readPreviousIndex(): Promise<Map<string, JsonRecord>> {
  const map = new Map<string, JsonRecord>();
  try {
    const data = JSON.parse(await readFile(INDEX_FILE, 'utf8')) as JsonRecord;
    for (const row of Array.isArray(data.funds) ? data.funds : []) if (row?.ticker) map.set(String(row.ticker), row);
  } catch {
    // No published index yet: the per-fund files below still count.
  }
  return map;
}

/** Index row rebuilt from a published funds/<TICKER>/meta.json (for funds missing from a shrunken index). */
export function indexRowFromMeta(meta: JsonRecord): JsonRecord | null {
  const ticker = sanitizeTicker(String(meta?.ticker ?? ''));
  if (!ticker) return null;
  const monthEnd = meta.returns?.monthEnd || {};
  const yields = meta.yields || {};
  const text = (value: unknown) => (typeof value === 'string' && value ? value : '—');
  return {
    ticker,
    name: String(meta.name || ticker),
    category: String(meta.category || 'ETF'),
    fundPage: String(meta.source?.fundPage || ''),
    dataFile: `./funds/${ticker}/meta.json`,
    cusip: meta.identifiers?.cusip || null,
    isin: meta.identifiers?.isin || null,
    ter: text(meta.expenseRatio?.display),
    terValue: numberOrNull(meta.expenseRatio?.value),
    terGross: numberOrNull(meta.expenseRatio?.gross) === null ? '—' : `${numberOrNull(meta.expenseRatio?.gross)}%`,
    terGrossValue: numberOrNull(meta.expenseRatio?.gross),
    nav: text(meta.nav?.display),
    navValue: numberOrNull(meta.nav?.value),
    aum: text(meta.aum?.display),
    aumValue: numberOrNull(meta.aum?.value),
    asOfDate: text(meta.nav?.asOfDate),
    inceptionDate: '—',
    exchange: String(meta.identifiers?.exchange || ''),
    closePrice: text(meta.marketPrice?.display),
    closePriceValue: numberOrNull(meta.marketPrice?.value),
    closePriceAsOfDate: meta.closePriceAsOfDate ?? null,
    premiumDiscount: text(meta.premiumDiscount?.display),
    premiumDiscountValue: numberOrNull(meta.premiumDiscount?.value),
    frequencyCode: text(meta.distributions?.frequencyCode),
    distributions: { frequency: meta.distributions?.frequency || '—', exDate: '—', dividend: '—' },
    returns: meta.returns || {},
    metrics: {
      ytd: numberOrNull(monthEnd.ytd), tr1y: numberOrNull(monthEnd.yr1), tr3y: annualizedToTotal(numberOrNull(monthEnd.yr3), 3), tr5y: annualizedToTotal(numberOrNull(monthEnd.yr5), 5), tr10y: annualizedToTotal(numberOrNull(monthEnd.yr10), 10),
      cagr3y: numberOrNull(monthEnd.yr3), cagr5y: numberOrNull(monthEnd.yr5), cagr10y: numberOrNull(monthEnd.yr10), siAnn: numberOrNull(monthEnd.sinceInception),
      dividendYield: numberOrNull(yields.dividendYield), dividendYieldText: text(yields.dividendYieldText), dividendYieldBasis: yieldBasisFromYields(yields),
      secYield: numberOrNull(yields.secYield), secYieldText: text(yields.secYieldText),
      returnsBasis: String(meta.returns?.derivedFrom || OFFICIAL_RETURNS_BASIS),
      performanceAsOf: performanceAsOf(monthEnd.asOfDate),
    },
    holdings: numberOrNull(meta.holdings?.totalRows) ?? 0,
    history: numberOrNull(meta.history?.totalRows) ?? 0,
  };
}

/** Every fund the feed already knows: the published index rows plus every per-fund meta.json (index rows win). */
async function readKnownFunds(): Promise<Map<string, JsonRecord>> {
  const known = await readPreviousIndex();
  try {
    for (const entry of await readdir(new URL('funds/', API_ROOT), { withFileTypes: true })) {
      if (!entry.isDirectory() || known.has(entry.name)) continue;
      const meta = await readPreviousMeta(entry.name);
      const row = meta ? indexRowFromMeta(meta) : null;
      if (row) known.set(String(row.ticker), row);
    }
  } catch {
    // No funds/ directory yet.
  }
  return known;
}

/** Published rows plus refreshed rows (refreshed win), sorted by ticker: a bounded run can only add or refresh, never drop. */
export function mergePublishedRows(known: Map<string, JsonRecord>, refreshed: JsonRecord[]): JsonRecord[] {
  const merged = new Map(known);
  for (const row of refreshed) merged.set(String(row.ticker), row);
  return Array.from(merged.values()).sort((a, b) => String(a.ticker).localeCompare(String(b.ticker)));
}

async function readPreviousMeta(ticker: string): Promise<JsonRecord | null> {
  try {
    return JSON.parse(await readFile(new URL(`funds/${ticker}/meta.json`, API_ROOT), 'utf8')) as JsonRecord;
  } catch {
    return null;
  }
}

async function readPreviousSheet(ticker: string, kind: 'holdings' | 'history'): Promise<JsonRecord[]> {
  const meta = await readPreviousMeta(ticker);
  const pages = meta?.[kind]?.pages;
  if (!Array.isArray(pages)) return [];
  const rows: JsonRecord[] = [];
  for (const page of pages) {
    try {
      const pagePath = String(page).includes('/') ? String(page) : `${kind}/${page}`;
      const data = JSON.parse(await readFile(new URL(`funds/${ticker}/${pagePath}`, API_ROOT), 'utf8')) as JsonRecord;
      if (Array.isArray(data.rows)) rows.push(...data.rows);
    } catch {
      // Keep the rows already recovered from earlier pages.
    }
  }
  return rows;
}

async function readPreviousHeaders(ticker: string, kind: 'holdings' | 'history'): Promise<string[] | null> {
  const meta = await readPreviousMeta(ticker);
  const first = Array.isArray(meta?.[kind]?.pages) ? meta[kind].pages[0] : null;
  if (!first) return null;
  try {
    const pagePath = String(first).includes('/') ? String(first) : `${kind}/${first}`;
    const data = JSON.parse(await readFile(new URL(`funds/${ticker}/${pagePath}`, API_ROOT), 'utf8')) as JsonRecord;
    return Array.isArray(data.headers) ? data.headers : null;
  } catch {
    return null;
  }
}

// Comparing raw text would treat a run that only refreshed generatedAt (with
// every fund's actual data unchanged) as a real change and rewrite the file
// every time. Compare with both timestamps stripped instead.
export function samePublishedContent(previous: string, value: unknown): boolean {
  const withoutRunTimestamp = (item: unknown): unknown => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const { generatedAt, savedAt, ...content } = item as Record<string, unknown>;
    return content;
  };
  try {
    return JSON.stringify(withoutRunTimestamp(JSON.parse(previous))) === JSON.stringify(withoutRunTimestamp(value));
  } catch { return false; }
}

/** Temp file + rename in the same directory: a crash never leaves a half-written JSON file. */
async function writeAtomic(file: URL, text: string): Promise<void> {
  await mkdir(new URL('.', file), { recursive: true });
  const temp = new URL(`${file.pathname.split('/').pop()}.tmp-${process.pid ?? 0}`, new URL('.', file));
  try {
    await writeFile(temp, text, 'utf8');
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function writeIfChanged(file: URL, value: unknown): Promise<boolean> {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  try {
    const previous = await readFile(file, 'utf8');
    if (previous === text || samePublishedContent(previous, value)) return false;
  } catch {
    // New file.
  }
  await writeAtomic(file, text);
  return true;
}

/** Writes the pages of one sheet (never deletes). Stale pages are pruned by prunePages AFTER the new meta.json is written. */
async function writePages(fundDir: URL, ticker: string, kind: 'holdings' | 'history', headers: string[], rows: JsonRecord[], pageSize: number, asOfDate: string | null, source: string): Promise<JsonRecord> {
  const dir = new URL(`${kind}/`, fundDir);
  const pageCount = rows.length ? Math.ceil(rows.length / pageSize) : 0;
  const kept = new Set<string>();
  for (let page = 0; page < pageCount; page += 1) {
    const name = `${String(page + 1).padStart(3, '0')}.json`;
    kept.add(name);
    await writeIfChanged(new URL(name, dir), { ticker, page: page + 1, pageSize, totalRows: rows.length, headers, rows: rows.slice(page * pageSize, (page + 1) * pageSize) });
  }
  return { pages: Array.from(kept).sort().map((name) => `${kind}/${name}`), pageSize, totalRows: rows.length, ...(kind === 'holdings' ? { asOfDate, asOf: asOfDate ? formatDate(asOfDate) : '—', source } : { asOf: asOfDate ? formatDate(asOfDate) : '—', source }) };
}

/** Removes page files that the manifest no longer lists (run after meta.json points at the new pages). */
async function prunePages(fundDir: URL, kind: 'holdings' | 'history', manifest: JsonRecord): Promise<void> {
  const dir = new URL(`${kind}/`, fundDir);
  const keep = new Set((manifest.pages as string[]).map((page) => page.split('/').pop()));
  try {
    for (const name of await readdir(dir)) if ((name.endsWith('.json') || name.includes('.tmp-')) && !keep.has(name)) await rm(new URL(name, dir), { force: true });
  } catch {
    // No directory: nothing to prune.
  }
}

/** Filters that need nothing but the catalog row: TICKERS, and TER when the catalog already carries a value (otherwise TER is judged after the fund page is read). */
function catalogFilterReasons(fund: CatalogFund, config: UpdaterConfig): string[] {
  const reasons: string[] = [];
  if (config.tickers && !config.tickers.has(fund.ticker)) reasons.push('TICKERS');
  if (fund.ter !== null && !rangeMatches(fund.ter, config.ter)) reasons.push('TER');
  return reasons;
}

export function postFetchFilterReasons(fund: CatalogFund, metrics: JsonRecord, config: UpdaterConfig): string[] {
  const reasons: string[] = [];
  if (!rangeMatches(fund.ter, config.ter)) reasons.push('TER');
  if (!rangeMatches(fund.netAssets, config.aum)) reasons.push('AUM');
  if (!rangeMatches(numberOrNull(metrics.dividendYield), config.dividendYield)) reasons.push('DIVIDEND_YIELD');
  if (!rangeMatches(numberOrNull(metrics.secYield), config.secYield)) reasons.push('SEC_YIELD');
  const annual: Record<ReturnPeriod, number | null> = { YTD: metrics.ytd, '1Y': metrics.tr1y, '3Y': metrics.cagr3y, '5Y': metrics.cagr5y, '10Y': metrics.cagr10y };
  const cumulative: Record<ReturnPeriod, number | null> = { YTD: metrics.ytd, '1Y': metrics.tr1y, '3Y': metrics.tr3y, '5Y': metrics.tr5y, '10Y': metrics.tr10y };
  // A bounded range excludes a fund with no figure (rangeMatches is false for null).
  for (const [period, range] of Object.entries(config.performance) as [ReturnPeriod, Range][]) if (!rangeMatches(annual[period], range)) reasons.push(`PERFORMANCE_${period}`);
  for (const [period, range] of Object.entries(config.totalReturn) as [ReturnPeriod, Range][]) if (!rangeMatches(cumulative[period], range)) reasons.push(`TOTAL_RETURN_${period}`);
  return reasons;
}

// ---------------------------------------------------------------------------
// Index rows: metrics contract, dataFile, placeholders
// ---------------------------------------------------------------------------

const METRIC_KEYS = ['ytd', 'tr1y', 'tr3y', 'tr5y', 'tr10y', 'cagr3y', 'cagr5y', 'cagr10y', 'siAnn', 'dividendYield', 'dividendYieldText', 'dividendYieldBasis', 'secYield', 'secYieldText', 'returnsBasis', 'performanceAsOf'] as const;
export const NO_DATA_BASIS = 'no data published for this fund yet; the next successful update fills it';

/** Every row carries the full metrics key set: numbers in percent, null (never 0) for unavailable, text '—' for missing text, and a non-empty returnsBasis. */
export function withMetricsContract<T extends JsonRecord>(row: T): T {
  const source: JsonRecord = row.metrics && typeof row.metrics === 'object' ? row.metrics : {};
  const metrics: JsonRecord = { ...source };
  delete metrics.null;
  for (const key of METRIC_KEYS) if (metrics[key] === undefined) metrics[key] = null;
  for (const key of ['dividendYieldText', 'secYieldText'] as const) if (metrics[key] === null) metrics[key] = '—';
  // the code travels with its yield: null exactly when the yield is null; a yield without a valid code is an unverified estimate
  metrics.dividendYieldBasis = numberOrNull(metrics.dividendYield) === null ? null : isYieldBasis(metrics.dividendYieldBasis) ? metrics.dividendYieldBasis : 'indicated';
  if (typeof metrics.returnsBasis !== 'string' || !metrics.returnsBasis.trim()) metrics.returnsBasis = String(row.returns?.derivedFrom || NO_DATA_BASIS);
  const ordered: JsonRecord = {};
  for (const key of METRIC_KEYS) ordered[key] = metrics[key];
  for (const [key, value] of Object.entries(metrics)) if (!(key in ordered)) ordered[key] = value;
  return { ...row, metrics: ordered };
}

/** Index row for a catalog fund that has no published data yet: no meta.json, so dataFile is null. */
export function placeholderRow(fund: Pick<CatalogFund, 'ticker' | 'name' | 'category' | 'fundPage' | 'cusip' | 'isin'>): JsonRecord {
  return withMetricsContract({
    ticker: fund.ticker,
    name: fund.name,
    category: fund.category,
    fundPage: fund.fundPage,
    dataFile: null,
    cusip: fund.cusip || null,
    isin: fund.isin || null,
    ter: '—', terValue: null, terGross: '—', terGrossValue: null,
    nav: '—', navValue: null, aum: '—', aumValue: null,
    asOfDate: '—', inceptionDate: '—', exchange: '',
    closePrice: '—', closePriceValue: null, closePriceAsOfDate: null, premiumDiscount: '—', premiumDiscountValue: null,
    frequencyCode: '00 - Unknown',
    distributions: { frequency: '—', exDate: '—', dividend: '—' },
    returns: {},
    holdings: 0,
    history: 0,
  });
}

/** dataFile points at a meta.json that exists, or is null; the metrics contract holds; gross TER keys exist. */
async function finalizeRow(row: JsonRecord): Promise<JsonRecord> {
  const exists = Boolean(await readPreviousMeta(String(row.ticker)));
  const meta = exists ? await readPreviousMeta(String(row.ticker)) : null;
  const rowMetrics: JsonRecord = row.metrics && typeof row.metrics === 'object' ? row.metrics : {};
  // A published row from before the key existed takes its code from the fund's meta.json (the yield is the same one).
  const fromMeta = !isYieldBasis(rowMetrics.dividendYieldBasis) && numberOrNull(rowMetrics.dividendYield) !== null && numberOrNull(meta?.yields?.dividendYield) === numberOrNull(rowMetrics.dividendYield) ? yieldBasisFromYields(meta?.yields) : null;
  const next: JsonRecord = withMetricsContract({ ...row, ...(fromMeta ? { metrics: { ...rowMetrics, dividendYieldBasis: fromMeta } } : {}), dataFile: exists ? `./funds/${row.ticker}/meta.json` : null });
  if (next.terGrossValue === undefined) { next.terGross = '—'; next.terGrossValue = null; }
  return next;
}

// ---------------------------------------------------------------------------
// Per-fund pipeline
// ---------------------------------------------------------------------------

const OFFICIAL_PRICING_SOURCE = 'official fund page Pricing Table';
const PROVIDER_LABEL = 'Goldman Sachs Asset Management fund finder + official fund data API (fund page figures, Distributions table, daily All Holdings) + SEC EDGAR Form N-PORT-P holdings fallback + Yahoo Finance public chart API';
const GS_HOLDINGS_SOURCE = 'Goldman Sachs fund data API All Holdings (am.gs.com/services/funds, daily';

/** A published returns block (returnRowJson shape) back as an official row; null when it carries no figure. */
function officialRowFromPublished(block: any): OfficialReturnRow | null {
  if (!block || typeof block !== 'object') return null;
  const asOf = toIsoDate(block.asOfDate);
  const row: OfficialReturnRow = {
    asOfDate: /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : '',
    mo1: numberOrNull(block.mo1), mo3: numberOrNull(block.mo3), ytd: numberOrNull(block.ytd), yr1: numberOrNull(block.yr1),
    cagr3y: numberOrNull(block.yr3), cagr5y: numberOrNull(block.yr5), cagr10y: numberOrNull(block.yr10), siAnn: numberOrNull(block.sinceInception),
  };
  return [row.mo1, row.mo3, row.ytd, row.yr1, row.cagr3y, row.cagr5y, row.cagr10y, row.siAnn].some((value) => value !== null) ? row : null;
}

/**
 * A fund page that came back partial (the rendering proxy dropped sections: see `loadedFully`) says nothing
 * about the sections it lacks. Every section that was published as official before and is absent from such a page
 * counts as a FAILED read: its previous official block is restored into `summary`/`fund` as one unit (values with
 * their dates, basis and sources), so the normal build below republishes it unchanged instead of flipping to
 * Yahoo-derived values or null. A page that loaded fully and lacks a field is an honest null and never gets here.
 * Returns the names of the kept sections.
 */
function retainPublishedSections(summary: ProductPageSummary, fund: CatalogFund, previousMeta: JsonRecord | null): string[] {
  if (summary.loadedFully || !previousMeta) return [];
  const kept: string[] = [];
  const pricing = previousMeta.marketPrice;
  if (!summary.sections.pricing && pricing?.source === OFFICIAL_PRICING_SOURCE && numberOrNull(pricing.value) !== null) {
    const asOf = toIsoDate(pricing.asOfDate);
    summary.marketPrice = numberOrNull(pricing.value);
    summary.pricingAsOfDate = /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : null;
    fund.close = summary.marketPrice;
    if (previousMeta.premiumDiscount?.source === OFFICIAL_PRICING_SOURCE) {
      summary.premiumDiscount = numberOrNull(previousMeta.premiumDiscount.value);
      fund.premiumDiscount = summary.premiumDiscount;
    }
    const facts = previousMeta.fundFacts || {};
    summary.bidAsk = numberOrNull(facts.bidAskMidpoint);
    summary.premiumDays = numberOrNull(facts.premiumDays);
    summary.atNavDays = numberOrNull(facts.atNavDays);
    summary.discountDays = numberOrNull(facts.discountDays);
    kept.push('pricing table');
  }
  const yields = previousMeta.yields || {};
  const officialYield = (kind: unknown, prefix: string) => typeof kind === 'string' && kind.startsWith(prefix);
  const keepDist = (officialYield(yields.dividendYieldKind, '12 Month Trailing') || yields.dividendYieldBasis === 'official-trailing-12m') && numberOrNull(yields.distributionRate) !== null;
  const keepSec = officialYield(yields.secYieldKind, 'Standardized 30-Day') && numberOrNull(yields.secYield) !== null;
  if (!summary.sections.yields && (keepDist || keepSec)) {
    if (keepDist) { summary.distRate12M = numberOrNull(yields.distributionRate); fund.dividendYield = summary.distRate12M; }
    if (keepSec) { summary.secYieldSubsidized = numberOrNull(yields.secYield); fund.secYield = summary.secYieldSubsidized; }
    summary.yieldsAsOfDate = monthDateToIso(String(keepDist ? yields.dividendYieldKind : yields.secYieldKind).replace(/^.*?\bas of /, '')) || null;
    kept.push('yields');
  }
  const monthEnd = officialRowFromPublished(previousMeta.returns?.monthEnd);
  if (!summary.sections.returns && previousMeta.returns?.derivedFrom === OFFICIAL_RETURNS_BASIS && monthEnd) {
    summary.officialReturns = {
      monthEnd: { nav: monthEnd, marketPrice: officialRowFromPublished(previousMeta.officialMarketPriceReturns?.monthEnd) },
      quarterEnd: { nav: officialRowFromPublished(previousMeta.returns?.quarterEnd), marketPrice: officialRowFromPublished(previousMeta.officialMarketPriceReturns?.quarterEnd) },
    };
    kept.push('month-end returns');
  }
  if (!summary.sections.distributions && String(previousMeta.distributions?.source || '').startsWith('official fund-page Distributions table') && Array.isArray(previousMeta.distributions?.rows) && previousMeta.distributions.rows.length) {
    kept.push('distributions');
  }
  const top = previousMeta.topHoldings;
  if (!summary.sections.topHoldings && !summary.topHoldings && top && Array.isArray(top.rows) && top.rows.length) {
    const asOf = toIsoDate(top.asOfDate);
    summary.topHoldings = { asOfDate: /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : null, top10Pct: numberOrNull(top.top10Pct), rows: top.rows };
    kept.push('top holdings');
  }
  return kept;
}

/** The ISO day of the published closing price, from the source the price came from; null when that source gives none (review B-28). */
export function closePriceDate(official: { price: number | null; date: string | null } | null, chart: { regularMarketPrice: number | null; regularMarketTime: number | null } | null, days: ReadonlyArray<{ date: string }>, published: unknown): string | null {
  if (official && official.price !== null) return calendarIso(official.date);
  if (chart && chart.regularMarketPrice !== null) return chart.regularMarketTime ? new Date(chart.regularMarketTime * 1000).toISOString().slice(0, 10) : null;
  if (days.length) return calendarIso(days[days.length - 1].date);
  return calendarIso(published);
}

/** Premium or discount in % from a NAV and a price of the same day; null when a day is unknown or the two differ (review B-28). */
export function sameDayPremium(nav: number | null, navDate: unknown, price: number | null, priceDate: unknown): number | null {
  const day = calendarIso(navDate);
  return nav && price && day && day === calendarIso(priceDate) ? round((price / nav - 1) * 100, 2) : null;
}

async function processFund(fund: CatalogFund, config: UpdaterConfig, previous: JsonRecord = {}): Promise<JsonRecord> {
  const reasons = catalogFilterReasons(fund, config);
  if (reasons.length) {
    return { __skipped: true, ticker: fund.ticker, __skipReasons: reasons };
  }
  // The fund is computed completely in memory and written once, at the end (step 6). Nothing is
  // created on disk before that, so a filtered-out or failed fund leaves no empty funds/<T>/ directory.
  const fundDir = new URL(`funds/${fund.ticker}/`, API_ROOT);
  const previousMeta = await readPreviousMeta(fund.ticker);

  // 1. Official fund page (required unless SKIP_GOLDMANSACHS) -------------------
  // A fund is either fully updated or fully kept from before: when a required source (the fund page
  // or the Yahoo chart) fails, this function throws and nothing of the fund is written.
  let summary: ProductPageSummary | null = null;
  let productVia: 'direct' | 'proxy' | null = null;
  let productFromApi = false;
  if (!config.skipGoldmanSachs) {
    if (!fund.fundPage) throw new Error('no official fund page URL; kept the published data');
    if (fund.source === 'previous index') {
      // Rebuilt from the published row: nothing of it may stand in for a value the fresh page leaves out.
      Object.assign(fund, { ter: null, grossTer: null, nav: null, close: null, premiumDiscount: null, netAssets: null, dividendYield: null, secYield: null, asOfDate: null, returnsAsOf: null, returns: { ...EMPTY_RETURNS } });
    }
    try {
      // Direct: the fund data API the page reads (identity-checked by ticker); a server-rendered page still
      // validates too. Fallback: the rendered public page through the read-only proxy.
      const label = `[ product   ] ${fund.ticker}`;
      const variables = gsDetailVariables(fund.fundPage);
      const page = await fetchIssuerText(fund.fundPage, label, config, (text) => isGsFundDetail(text, fund.ticker) || (!gsApiData(text) && /Net Asset Value|Total Fund Assets|Fund Inception Date/i.test(text)), undefined, { cache: false, direct: variables ? () => fetchGsApi(GS_DETAIL_QUERY, variables, label, config) : undefined });
      productVia = page.via;
      productFromApi = page.via === 'direct' && gsApiData(page.text) !== null;
      summary = parseProductPage(page.text, fund.ticker);
      if (config.storeRawDownloads) {
        const raw = new URL('raw/', API_ROOT);
        await mkdir(raw, { recursive: true });
        await writeFile(new URL(`${fund.ticker}-fund-page.${page.via === 'proxy' ? 'md' : gsApiData(page.text) ? 'json' : 'html'}`, raw), page.text, 'utf8');
      }
      if (summary.name) fund.name = summary.name;
      if (summary.cusip) fund.cusip = summary.cusip;
      if (summary.exchange) fund.exchange = summary.exchange;
      if (summary.benchmark) fund.benchmark = summary.benchmark;
      if ((!fund.category || fund.category === 'ETF') && summary.assetClass) { fund.category = summary.assetClass; fund.categoryPath = summary.assetClass; }
      if (summary.inception) fund.inception = summary.inception;
      if (summary.nav !== null) fund.nav = summary.nav;
      if (summary.aumDaily !== null) fund.netAssets = summary.aumDaily;
      else if (summary.aumMonthly !== null) fund.netAssets = summary.aumMonthly;
      if (summary.netExpenseRatio !== null) fund.ter = summary.netExpenseRatio;
      if (summary.grossExpenseRatio !== null) fund.grossTer = summary.grossExpenseRatio;
      if (summary.marketPrice !== null) fund.close = summary.marketPrice;
      if (summary.premiumDiscount !== null) fund.premiumDiscount = summary.premiumDiscount;
      if (summary.secYieldSubsidized !== null) fund.secYield = summary.secYieldSubsidized;
      if (summary.distRate12M !== null) fund.dividendYield = summary.distRate12M;
      if (summary.navAsOfDate) fund.asOfDate = summary.navAsOfDate;
    } catch (error) {
      throw new Error(`official fund page unavailable (${error instanceof Error ? error.message : String(error)}); kept the published data`);
    }
  }
  // A partial page keeps what was published as official (one `[ kept      ]` notice per fund naming the sections).
  const keptSections = summary ? retainPublishedSections(summary, fund, previousMeta) : [];
  if (keptSections.length) console.log(`[ ${'kept'.padEnd(9)} ] ${fund.ticker}: fund page came back partial, kept the published ${keptSections.join(', ')}`);
  // Only with SKIP_GOLDMANSACHS (no page read at all) the published fee and yield stand in; a page
  // that was read and omits a value is an honest null and is never refilled from the previous run.
  const carry = !summary;
  const previousMetrics = (previous.metrics as JsonRecord | undefined) || {};
  const previousYields = (previousMeta?.yields as JsonRecord | undefined) || {};
  if (carry) {
    if (fund.ter === null) fund.ter = numberOrNull(previous.terValue);
    if (fund.grossTer === null) fund.grossTer = numberOrNull((previousMeta?.expenseRatio as JsonRecord | undefined)?.gross);
    if (fund.secYield === null && String(previousYields.secYieldKind || '').startsWith('Standardized 30-Day')) fund.secYield = numberOrNull(previousMetrics.secYield);
    if (fund.dividendYield === null && (String(previousYields.dividendYieldKind || '').startsWith('12 Month Trailing') || previousYields.dividendYieldBasis === 'official-trailing-12m')) fund.dividendYield = numberOrNull(previousMetrics.dividendYield);
  }
  if (!fund.isin && fund.cusip) fund.isin = isinFromCusip(fund.cusip);

  // 2. Holdings: fund data API allHoldings -> N-PORT-P (EDGAR_FALLBACK) -> previous run ----------
  // The fund data API answer carries the fund page's All Holdings table (daily, every position). It
  // arrives with the identity-checked fund answer; an older list than the published one never
  // replaces it. Only when it is missing (proxy rendering, an empty or failed list) the public SEC
  // N-PORT-P filing is tried, which is months older and so never replaces published daily holdings
  // (strictly newer only, shared nport-reader block); otherwise the published sheet is kept as it is.
  let holdingsRows: JsonRecord[] = [];
  let holdingsHeaders: string[] = HOLDINGS_HEADERS;
  let holdingsAsOf: string | null = null;
  let holdingsSource = 'not available (no fund data API holdings list and no public SEC filing)';
  let holdingsDownload: string | null = null;
  let marketValueBasis: string | null = null;
  let nport: NportFiling | null = null;
  const apiHoldings = summary?.allHoldings ?? null;
  if (apiHoldings) {
    const published = toIsoDate(previousMeta?.holdings?.asOfDate ?? '');
    const stale = apiHoldings.asOfDate !== null && /^\d{4}-\d{2}-\d{2}$/.test(published) && apiHoldings.asOfDate < published;
    if (stale) outputNote(`[ ${'holdings'.padEnd(9)} ] ${fund.ticker}: fund data API list ${apiHoldings.asOfDate} is older than the published holdings ${published}; keeping the published holdings`);
    else if (apiHoldings.rows.some(gsNeedsNameCheck) && !(await loadCompanyNames(config).catch(() => null))) {
      // a foreign line's ticker cannot be checked without SEC's company table: the published sheet stays, never local codes
      outputNote(`[ ${'holdings'.padEnd(9)} ] ${fund.ticker}: SEC company ticker table unavailable, keeping the published holdings`);
    } else {
      const foreignLines = apiHoldings.rows.some(gsNeedsNameCheck);
      holdingsRows = gsListedTickers(apiHoldings.rows, foreignLines ? await loadCompanyNames(config) : null, foreignLines ? await loadUsListings((url, label) => fetchText(url, `[ holdings  ] ${label}`, config, secHeaders())) : null);
      holdingsHeaders = apiHoldings.headers;
      holdingsAsOf = apiHoldings.asOfDate;
      holdingsDownload = fund.fundPage;
      holdingsSource = `${GS_HOLDINGS_SOURCE}${apiHoldings.asOfDate ? `, as of ${apiHoldings.asOfDate}` : ''})`;
      marketValueBasis = 'Goldman Sachs fund data API market value (USD)';
    }
  }
  if (!holdingsRows.length && config.edgarFallback) {
    try {
      // the fund's own newest filing, read only when strictly newer than the published holdings (shared nport-reader block)
      const ref = (await loadFundTickerTable(config)).get(fund.ticker) || SEC_SERIES_OVERRIDES[fund.ticker] || null;
      const read = ref
        ? await readNportHoldings({ ticker: fund.ticker, cik: ref.cik, seriesId: ref.seriesId }, { asOf: previousMeta?.holdings?.asOfDate, rows: numberOrNull(previousMeta?.holdings?.totalRows) ?? 0 }, (url, label) => fetchText(url, `[ nport     ] ${label}`, config, secHeaders()), { cache: secState.reader })
        : { problem: `${fund.ticker}: not in the SEC fund ticker table` };
      if ('problem' in read) outputNote(`[ ${'nport'.padEnd(9)} ] ${read.problem}`);
      else {
        const sheet = nportHoldingsSheet(read.filing, nportTickers(read.filing.positions, await loadCompanyNames(config).catch(() => null), await loadUsListings((url, label) => fetchText(url, `[ nport     ] ${label}`, config, secHeaders()))));
        holdingsRows = sheet.rows;
        holdingsHeaders = sheet.headers;
        holdingsAsOf = read.filing.repPdDate || null;
        nport = read.filing;
        holdingsDownload = read.url;
        holdingsSource = `SEC EDGAR Form N-PORT-P (accession ${read.candidate.accession}, report period ${read.filing.repPdDate || 'n/a'})`;
        marketValueBasis = 'SEC Form N-PORT-P reported value (valUSD)';
      }
    } catch (error) {
      outputNote(`[ ${'nport'.padEnd(9)} ] ${fund.ticker}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const holdingsFresh = holdingsRows.length > 0; // fund data API or N-PORT; false when the previous sheet is re-read below
  if (!holdingsRows.length) {
    holdingsRows = await readPreviousSheet(fund.ticker, 'holdings');
    holdingsHeaders = (await readPreviousHeaders(fund.ticker, 'holdings')) || holdingsHeaders;
    holdingsAsOf = previousMeta?.holdings?.asOfDate || null;
    holdingsSource = previousMeta?.holdings?.source || holdingsSource;
    holdingsDownload = previousMeta?.source?.holdingsDownload || holdingsDownload;
    marketValueBasis = previousMeta?.holdings?.marketValueBasis || marketValueBasis;
  }

  // 3. Distributions: fund-page table -> Yahoo dividends -> previous run ------
  let dividends: Distribution[] = summary?.distributions || [];
  let distributionsSource = 'not available';
  const distributionsDownload: string | null = null;
  if (dividends.length) distributionsSource = `official fund-page Distributions table (distribution per share${productVia === 'proxy' ? ', via read-only rendering proxy' : ''})`;

  // 4. Yahoo chart: history + dividend fallback --------------------------------
  let chart: ParsedChart | null = null;
  let days: ChartDay[] = [];
  let historySource = 'Yahoo Finance public chart API (adjusted close)';
  if (!config.skipYahoo) {
    try {
      // Explicit period1/period2 (HISTORY_RANGE=Ny really shrinks the window; Yahoo ignores `range` next to period1).
      const fetchChart = async (from: number | null): Promise<ParsedChart> => parseChart(await fetchJson(`${YAHOO_CHART_URL}/${encodeURIComponent(fund.ticker)}?${yahooChartQuery(config.historyRange, Date.now(), from).toString()}`,
        `[ chart     ] ${fund.ticker}${from === null ? '' : ` from ${new Date(from * 1000).toISOString().slice(0, 10)}`}`, config, { 'User-Agent': 'Mozilla/5.0' }));
      const fetched = await fetchChart(null);
      // A fresh chart never shrinks the published history (and with it 3y, 5y, 10y and since inception): this covers a
      // HISTORY_RANGE window and a truncated `max` answer (2026-10-29: Yahoo served 2 bars for some funds). A full `max`
      // answer starts at inception: nothing older is published, so the chart stays unchanged. One that does not join is asked
      // again from the last published day minus 10 days, and when that does not join either the published history and
      // distributions stay while the issuer data is still updated (shared windowed-chart block, one visible `[ chart     ]`
      // line; until 2026-12-09 such a fund failed every run). GSCZ: Yahoo lists it from 2026-11-25, the two published
      // bars of Nov 19 and 20 are a short stub that the listing chart replaces
      const join = await joinWindowedChart(fund.ticker, fetched, await readPreviousSheet(fund.ticker, 'history'), Array.isArray(previousMeta?.distributions?.rows) ? previousMeta.distributions.rows : [], fetchChart);
      if (!join.kept) {
        chart = join.chart;
        days = chart.days;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Yahoo answers HTTP 404 / "no result" for a symbol it has no chart for: that is an honest empty
      // history (the published rows stay), not a failed source. Everything else fails the whole fund.
      if (!/\b404\b|no result/i.test(message)) throw new Error(`Yahoo chart unavailable (${message}); kept the published data`);
      outputNote(`[ ${'chart'.padEnd(9)} ] ${fund.ticker}: ${message}`);
    }
  }
  const previousHistory = await readPreviousSheet(fund.ticker, 'history');
  if (!days.length) {
    days = previousHistory.map((row) => ({ date: toIsoDate(row.Date), close: numberOrNull(row.Close) || 0, adjClose: numberOrNull(row['Adj Close']) || numberOrNull(row.Close) || 0, volume: numberOrNull(row.Volume) || 0 })).filter((row) => row.date && row.close > 0);
    if (previousHistory.length) historySource = previousMeta?.history?.source || 'previous run';
  }
  // Returns are derived from the same kept cents the history pages publish, so Yahoo's float noise
  // can flip neither a stored Adj Close nor a stored return.
  const history = historyRows(days, previousHistory);
  days = days.map((day, i) => ({ ...day, adjClose: numberOrNull(history[i]['Adj Close']) ?? day.adjClose }));
  if (!dividends.length && !keptSections.includes('distributions') && chart?.dividends.length) {
    dividends = chart.dividends.map((item) => ({ epoch: item.epoch, amount: round(item.amount, 6) }));
    distributionsSource = 'Yahoo Finance chart dividend events (fund-page Distributions table unavailable)';
  }
  let distributionTable: string[][] = dividends.length ? distributionRows(dividends) : [];
  if (!distributionTable.length && Array.isArray(previousMeta?.distributions?.rows) && previousMeta.distributions.rows.length) {
    distributionTable = previousMeta.distributions.rows;
    distributionsSource = previousMeta.distributions.source || 'previous run';
    dividends = distributionTable.map((row) => ({ epoch: isoToEpoch(toIsoDate(row[0])) ?? 0, amount: numberOrNull(row[1]) ?? 0 })).filter((item) => item.epoch > 0 && item.amount > 0);
  }

  // 5. Returns + metrics --------------------------------------------------------
  const inferred = inferDistributionFrequency(dividends);
  const distributionFrequency = selectDistributionFrequency(fund.frequency, inferred.frequency, dividends.length, previousMeta?.distributions?.frequency);
  const paymentsPerYear = paymentsPerYearForFrequency(distributionFrequency) ?? inferred.paymentsPerYear;
  const latest = dividends[dividends.length - 1] || null;
  const derived = priceReturns(days);
  let officialMonthly = summary?.officialReturns.monthEnd.nav || null;
  // The finder prints Since Inception next to the inception date in the same
  // row, so its SI always annualizes from the displayed inception; converted
  // funds' detail pages annualize from the (much later) ETF inception instead.
  // The finder value therefore wins whenever the finder card parsed.
  if (officialMonthly && fund.returns.sinceInception !== null) {
    officialMonthly = { ...officialMonthly, siAnn: fund.returns.sinceInception };
  }
  // Official values rebuilt from the published row count as official only when that row was official too
  // (the returns then travel with their own basis and date; an older mixed or derived row is recomputed).
  const publishedWasOfficial = fund.source !== 'previous index' || previousMetrics.returnsBasis === OFFICIAL_RETURNS_BASIS;
  if (!officialMonthly && publishedWasOfficial && (fund.returns.yr1 !== null || fund.returns.yr3 !== null || fund.returns.yr5 !== null || fund.returns.yr10 !== null || fund.returns.sinceInception !== null)) {
    // No fund page in this run (SKIP_GOLDMANSACHS): the catalog row carries the same month-end series.
    officialMonthly = { asOfDate: fund.returnsAsOf || '', mo1: null, mo3: null, ytd: fund.returns.ytd, yr1: fund.returns.yr1, cagr3y: fund.returns.yr3, cagr5y: fund.returns.yr5, cagr10y: fund.returns.yr10, siAnn: fund.returns.sinceInception };
  }
  const officialQuarterly = summary?.officialReturns.quarterEnd.nav || null;
  const merged = mergeOfficialReturns(derived, officialMonthly);
  // the shared "younger than one year" rule: no horizon the fund is too young for, official or derived
  const effective = withoutYoungReturns(merged, fund.inception, merged.asOfDate, { yr1: 1, cagr3y: 3, cagr5y: 5, cagr10y: 10, siAnn: 1 });
  const marketPrice = summary?.marketPrice ?? chart?.regularMarketPrice ?? (days.length ? days[days.length - 1].close : carry ? numberOrNull(previous.closePriceValue) : null);
  const nav = fund.nav ?? (carry ? numberOrNull(previous.navValue) : null);
  const metrics = deriveMetrics(effective, fund, dividends, { paymentsPerYear }, nav ?? marketPrice, Boolean(officialMonthly));
  const skipReasons = postFetchFilterReasons(fund, metrics, config);
  if (skipReasons.length) {
    return { __skipped: true, ticker: fund.ticker, __skipReasons: skipReasons };
  }
  // A new fund (nothing published) that no source answered (no fund page read, no fresh holdings, no Yahoo closes) is not
  // published as an empty meta.json: it fails and keeps its catalog-only index row (dataFile null).
  if (!previousMeta && !summary && !holdingsFresh && !(chart && chart.days.length)) throw new Error('no source answered (fund page, holdings and Yahoo chart); no data published for this fund yet');
  // Fresh holdings that look broken (no weight column, non-numeric weights, a bad weight sum, half the rows gone) never replace
  // the published ones; a fund with nothing published is not written. Checked after the filters: a skipped fund never fails.
  const publishedWeights = holdingsFresh && previousMeta ? holdingsWeightCount((await readPreviousHeaders(fund.ticker, 'holdings')) || HOLDINGS_HEADERS, await readPreviousSheet(fund.ticker, 'holdings')) : null;
  const holdingsProblem = holdingsFresh
    ? holdingsGuard(holdingsHeaders, holdingsRows, numberOrNull(previousMeta?.holdings?.totalRows), HOLDINGS_GUARD_RELAX[fund.ticker] ?? HOLDINGS_GUARD_RELAX['*'] ?? [], publishedWeights)
    : null;
  if (holdingsProblem) throw new Error(`holdings guard: ${holdingsProblem}; ${previousMeta ? 'kept the published data' : 'no data published for this fund yet'}`);

  // 6. Write sheets, meta.json and the index row --------------------------------
  const historyAsOf = derived.asOfDate || previousMeta?.history?.asOf || null;
  const holdingManifest = await writePages(fundDir, fund.ticker, 'holdings', holdingsHeaders, holdingsRows, config.holdingsPageSize, holdingsAsOf, holdingsSource);
  if (marketValueBasis) holdingManifest.marketValueBasis = marketValueBasis;
  if (summary?.totalHoldings !== null && summary?.totalHoldings !== undefined) holdingManifest.publishedTotalHoldings = summary.totalHoldings;
  const historyManifest = await writePages(fundDir, fund.ticker, 'history', historyHeaders(), history, config.historyPageSize, historyAsOf, historySource);
  const priceDate = marketPrice === null ? null : closePriceDate(summary ? { price: summary.marketPrice, date: summary.pricingAsOfDate } : null, chart, days, previous.closePriceAsOfDate);
  const premiumDiscount = fund.premiumDiscount ?? sameDayPremium(nav, summary?.navAsOfDate ?? fund.asOfDate, marketPrice, priceDate) ?? (carry ? numberOrNull(previous.premiumDiscountValue) : null);
  const netAssets = fund.netAssets ?? nport?.netAssets ?? (carry ? numberOrNull(previous.aumValue) : null);
  const asOfDate = fund.asOfDate || (carry ? toIsoDate(previous.asOfDate) : '') || null;
  const asOfLabel = asOfDate ? formatDate(asOfDate) : chart?.regularMarketTime ? formatDate(new Date(chart.regularMarketTime * 1000).toISOString().slice(0, 10)) : '—';
  const closePriceAsOfDate = priceDate ? formatDate(priceDate) : null;
  const text = (value: number | null) => (value === null ? '—' : `${value.toFixed(2)}%`);
  const returns: JsonRecord = {
    derivedFrom: officialMonthly ? OFFICIAL_RETURNS_BASIS : DERIVED_RETURNS_BASIS,
    monthEnd: {
      asOfDate: effective.asOfDate ? formatDate(effective.asOfDate) : '—',
      mo1: effective.mo1, mo1Text: text(effective.mo1),
      mo3: officialMonthly?.mo3 ?? null, mo3Text: text(officialMonthly?.mo3 ?? null),
      qtd: effective.qtd, qtdText: text(effective.qtd),
      ytd: effective.ytd, ytdText: text(effective.ytd),
      yr1: effective.yr1, yr1Text: text(effective.yr1),
      yr3: effective.cagr3y, yr3Text: text(effective.cagr3y),
      yr5: effective.cagr5y, yr5Text: text(effective.cagr5y),
      yr10: effective.cagr10y, yr10Text: text(effective.cagr10y),
      sinceInception: effective.siAnn, sinceInceptionText: text(effective.siAnn),
    },
    quarterEnd: officialQuarterly ? {
      asOfDate: officialQuarterly.asOfDate ? formatDate(officialQuarterly.asOfDate) : formatDate(lastCompletedQuarterEnd()),
      ytd: null,
      yr1: officialQuarterly.yr1,
      yr3: officialQuarterly.cagr3y,
      yr5: officialQuarterly.cagr5y,
      yr10: officialQuarterly.cagr10y,
      sinceInception: officialQuarterly.siAnn,
    } : { asOfDate: formatDate(lastCompletedQuarterEnd()), ytd: null, yr1: null, yr3: null, yr5: null, yr10: null, sinceInception: null },
  };

  const pageSuppliedTer = (summary?.netExpenseRatio ?? null) !== null;
  const pageSuppliedSecYield = (summary?.secYieldSubsidized ?? null) !== null;
  const pageSuppliedDistRate = (summary?.distRate12M ?? null) !== null;
  const meta: JsonRecord = {
    ticker: fund.ticker,
    name: fund.name,
    category: fund.category,
    categoryPath: fund.categoryPath || fund.category,
    source: {
      fundPage: fund.fundPage,
      officialProductPage: fund.fundPage,
      productPageRendering: productVia ? (productVia === 'proxy' ? 'read-only rendering proxy (r.jina.ai) of the official fund page' : productFromApi ? 'official fund data API behind the fund page (am.gs.com/services/funds, direct)' : 'official fund page (direct)') : 'not fetched in this run',
      productPageAsOf: summary?.navAsOfDate ? formatDate(summary.navAsOfDate) : null,
      holdingsDownload,
      distributionsDownload,
      navHistoryDownload: null,
      pricesDownload: null,
      yahooChart: `${YAHOO_CHART_URL}/${encodeURIComponent(fund.ticker)}`,
      holdingsSource,
      historySource,
      distributionsSource,
      provider: PROVIDER_LABEL,
    },
    identifiers: { cusip: fund.cusip || null, isin: fund.isin || null, isinBasis: fund.isin ? (fund.cusip && fund.isin === isinFromCusip(fund.cusip) ? 'derived from the published CUSIP (US prefix + check digit)' : 'previous run') : null, indexTicker: fund.benchmark || null, exchange: fund.exchange || null, morningstarCategory: null, navTicker: summary?.navTicker || null, iopvTicker: summary?.iopvTicker || null },
    expenseRatio: { display: fund.ter === null ? '—' : `${fund.ter}%`, value: fund.ter, gross: fund.grossTer, kind: pageSuppliedTer || fund.ter === null ? 'Net Expense Ratio published on the official fund page (gross expense ratio in `gross`)' : 'Net Expense Ratio carried from the previous run (official fund page)' },
    nav: { display: nav === null ? '—' : `$${nav.toFixed(2)}`, value: nav, asOfDate: summary?.navAsOfDate ? formatDate(summary.navAsOfDate) : asOfLabel },
    marketPrice: { display: marketPrice === null ? '—' : `$${marketPrice.toFixed(2)}`, value: marketPrice, asOfDate: closePriceAsOfDate ?? '—', source: summary?.marketPrice !== null && summary?.marketPrice !== undefined ? OFFICIAL_PRICING_SOURCE : chart ? 'Yahoo Finance last regular-session price' : 'previous run' },
    closePriceAsOfDate,
    premiumDiscount: { display: premiumDiscount === null ? '—' : `${premiumDiscount.toFixed(2)}%`, value: premiumDiscount, asOfDate: summary?.pricingAsOfDate ? formatDate(summary.pricingAsOfDate) : asOfLabel, source: fund.premiumDiscount !== null ? OFFICIAL_PRICING_SOURCE : 'computed from market price / fund-page NAV' },
    aum: { display: formatAumDisplay(netAssets), value: netAssets, asOfDate: summary?.aumDailyAsOfDate ? formatDate(summary.aumDailyAsOfDate) : summary?.aumMonthlyAsOfDate ? formatDate(summary.aumMonthlyAsOfDate) : (nport?.repPdDate ? formatDate(nport.repPdDate) : asOfLabel), source: summary?.aumDaily !== null && summary?.aumDaily !== undefined ? 'official fund page Total Fund Assets (Daily)' : summary?.aumMonthly !== null && summary?.aumMonthly !== undefined ? 'official fund page Total Fund Assets (Monthly)' : nport ? `SEC Form N-PORT-P net assets (${nport.repPdDate || 'n/a'})` : 'previous run' },
    fundFacts: { sharesOutstanding: null, portfolioTurnover: null, publishedTotalHoldings: summary?.totalHoldings ?? null, bidAskMidpoint: summary?.bidAsk ?? null, lbmaGoldPrice: summary?.lbmaGoldPrice ?? null, lbmaGoldPriceAsOf: summary?.lbmaGoldPriceAsOfDate ? formatDate(summary.lbmaGoldPriceAsOfDate) : null, premiumDays: summary?.premiumDays ?? null, atNavDays: summary?.atNavDays ?? null, discountDays: summary?.discountDays ?? null },
    yields: {
      dividendYield: metrics.dividendYield,
      dividendYieldText: metrics.dividendYieldText,
      dividendYieldBasis: metrics.dividendYieldBasis,
      dividendYieldKind: pageSuppliedDistRate ? `12 Month Trailing Distribution Rate published on the official fund page${summary?.yieldsAsOfDate ? ` as of ${formatDate(summary.yieldsAsOfDate)}` : ''}` : fund.dividendYield !== null ? 'carried from the previous run (official fund page)' : 'indicated (latest distribution x inferred payments per year / NAV)',
      distributionRate: summary?.distRate12M ?? null,
      secYield: metrics.secYield,
      secYieldText: metrics.secYieldText,
      secYieldKind: pageSuppliedSecYield ? `Standardized 30-Day Subsidized Yield published on the official fund page${summary?.yieldsAsOfDate ? ` as of ${formatDate(summary.yieldsAsOfDate)}` : ''}` : fund.secYield !== null ? 'carried from the previous run (official fund page)' : 'not published on the official fund page for this fund',
    },
    returns,
    officialMarketPriceReturns: summary ? { monthEnd: returnRowJson(summary.officialReturns.monthEnd.marketPrice), quarterEnd: returnRowJson(summary.officialReturns.quarterEnd.marketPrice) } : null,
    distributions: { frequency: distributionFrequency, frequencyCode: frequencyCodeLabel(distributionFrequency), paymentsPerYear, source: distributionsSource, headers: ['Ex-Date', 'Amount'], rows: distributionTable },
    topHoldings: summary?.topHoldings ? { asOfDate: summary.topHoldings.asOfDate ? formatDate(summary.topHoldings.asOfDate) : '—', asOf: summary.topHoldings.asOfDate ? formatDate(summary.topHoldings.asOfDate) : '—', top10Pct: summary.topHoldings.top10Pct, rows: summary.topHoldings.rows } : null,
    holdings: holdingManifest,
    history: historyManifest,
  };
  // Order: pages (above), then meta.json, then stale pages are removed, then the index row (written by the caller).
  await writeIfChanged(new URL('meta.json', fundDir), await dividendHeldMeta(new URL('meta.json', fundDir), meta));
  await prunePages(fundDir, 'holdings', holdingManifest);
  await prunePages(fundDir, 'history', historyManifest);

  return {
    ticker: fund.ticker,
    name: fund.name,
    category: fund.category,
    fundPage: fund.fundPage,
    dataFile: `./funds/${fund.ticker}/meta.json`,
    cusip: fund.cusip || null,
    isin: fund.isin || null,
    // terValue = NET expense ratio (after waivers), terGrossValue = GROSS when the page publishes it.
    ter: fund.ter === null ? '—' : `${fund.ter}%`,
    terValue: fund.ter,
    terGross: fund.grossTer === null ? '—' : `${fund.grossTer}%`,
    terGrossValue: fund.grossTer,
    nav: nav === null ? '—' : `$${nav.toFixed(2)}`,
    navValue: nav,
    aum: formatAumDisplay(netAssets),
    aumValue: netAssets,
    asOfDate: asOfLabel,
    inceptionDate: fund.inception ? formatDate(fund.inception) : chart?.firstTradeDate ? formatDate(new Date(chart.firstTradeDate * 1000).toISOString().slice(0, 10)) : (carry ? previous.inceptionDate : '') || '—',
    exchange: fund.exchange || chart?.exchangeName || (carry ? previous.exchange : '') || '',
    closePrice: marketPrice === null ? '—' : `$${marketPrice.toFixed(2)}`,
    closePriceValue: marketPrice,
    closePriceAsOfDate,
    premiumDiscount: premiumDiscount === null ? '—' : `${premiumDiscount.toFixed(2)}%`,
    premiumDiscountValue: premiumDiscount,
    frequencyCode: frequencyCodeLabel(distributionFrequency),
    distributions: { frequency: distributionFrequency, exDate: latest ? formatUsDate(latest.epoch) : '—', dividend: latest ? String(round(latest.amount, 6)) : '—' },
    returns,
    metrics,
    holdings: holdingsRows.length,
    history: history.length,
  };
}

function historyHeaders(): string[] {
  return ['Date', 'Close', 'Adj Close', 'Volume'];
}

function configLines(config: UpdaterConfig): string[] {
  return [
    `MAX_FETCHES=${config.maxFetches || 'all'}`,
    `REQUEST_SLEEP=${config.requestSleep}s`,
    `CONCURRENCY=${config.concurrency}`,
    `AUM=${config.aum ? JSON.stringify(config.aum) : '—'}`,
    `TER=${config.ter ? JSON.stringify(config.ter) : '—'}`,
    `TICKERS=${config.tickers ? Array.from(config.tickers).join(',') : 'all'}`,
    `EDGAR_FALLBACK=${config.edgarFallback}`,
    `HISTORY_RANGE=${config.historyRange}`,
  ];
}

const USAGE = `
Goldman Sachs ETF static data updater

Sources:
  catalog       Goldman Sachs Asset Management fund finder, ETFs only (official
                page; read-only r.jina.ai rendering fallback when a
                non-browser request is refused), pinned by
                the universe seed in this file
  fund page     official per-fund page: Quick Stats, Key Facts, Fees &
                Expenses, Pricing Table, Cumulative/Annualized/Quarterly
                returns, Rate, Distributions table, top-10 holdings
  holdings      the fund page's All Holdings list from the fund data API
                (daily, every position); SEC EDGAR Form N-PORT-P for the
                exact series only when that list is missing (EDGAR_FALLBACK)
  distributions Distributions table on the official fund page (Yahoo
                dividend events as the fallback)
  history       Yahoo Finance public chart API (adjusted market-price closes)

Controls (all filters use AND logic). Defaults live in
scripts/update-data.config.json; precedence is file < advanced JSON < nonblank
workflow inputs < environment variables, resolved by one shared resolveControls:
  MAX_FETCHES=0       all eligible funds; positive value is a resumable batch
  REQUEST_SLEEP=2     seconds between request starts of one worker (r.jina.ai proxy requests: one global gate, >= 3.2s)
  CONCURRENCY=2       parallel fund workers; each worker paces its own requests by REQUEST_SLEEP
  AUM=:
  TER=:
  DIVIDEND_YIELD=:    12 Month Trailing Distribution Rate percent min:max
  SEC_YIELD=:         published 30-day SEC yield percent min:max
  TICKERS="GSLC GBIL"  optional ticker allowlist
  PERFORMANCE_YTD|1Y|3Y|5Y|10Y=min:max   annualized ranges
  TOTAL_RETURN_YTD|1Y|3Y|5Y|10Y=min:max cumulative ranges
  HOLDINGS_PAGE_SIZE=250
  HISTORY_PAGE_SIZE=1000
  HISTORY_RANGE=max   max or Ny (last N years): an explicit Yahoo period1/period2 window
  MAX_RETRIES=2       retries after the initial request (integer >= 1)
  STORE_RAW_DOWNLOADS=off
  SEC_UA=             SEC User-Agent override (your contact; blank uses the line of ~/.config/daggerok/sec-ua)
  VERBOSE=off         print per-fund retry and fallback notices
  USE_SYSTEM_CA=auto  TLS trust store: auto restarts once with --use-system-ca on an untrusted-certificate error, true always, false never
  EDGAR_FALLBACK=true SEC N-PORT-P holdings when the fund data API list is missing
  SKIP_GOLDMANSACHS=off use the previously published catalog/fund-page data
  SKIP_YAHOO=off      keep previously published history when possible

Examples:
  TICKERS="GSLC GBIL AAAU" ./scripts/update-data.ts
  AUM="large:" TER=":0.10" ./scripts/update-data.ts
  PERFORMANCE_3Y="10:" TOTAL_RETURN_1Y="15:" ./scripts/update-data.ts
`;

/** The run stops taking new funds after this long and still writes the index (the workflow allows 30 minutes). */
export const SOFT_DEADLINE_MS = 25 * 60 * 1000;

const isoNow = (): string => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Funds in ticker order starting right after the cursor (wrapping); a cursor outside the set still positions by ticker order. */
export function rotateAfterCursor<T extends { ticker: string }>(funds: T[], cursor: string): T[] {
  if (!cursor) return funds;
  return funds.filter((fund) => fund.ticker.localeCompare(cursor) > 0).concat(funds.filter((fund) => fund.ticker.localeCompare(cursor) <= 0));
}

export type MainOptions = { apiRoot?: URL; deadlineMs?: number };

export async function main(env: Record<string, string | undefined> = process.env, options: MainOptions = {}): Promise<void> {
  const controls = await runtimeControls(env);
  if (env === process.env && controls.VERBOSE !== undefined) process.env.VERBOSE = controls.VERBOSE;
  installSystemCa((controls.USE_SYSTEM_CA ?? 'auto').toLowerCase());
  globalThis.fetch = guardSecContact(globalThis.fetch); // etf-std sec-contact block: no SEC request without the SEC_UA contact
  const config = readConfig(controls);
  if (options.apiRoot) setApiRootForTests(options.apiRoot);
  const startedAt = Date.now();
  const deadlineAt = startedAt + (options.deadlineMs ?? SOFT_DEADLINE_MS);
  secUserAgent = config.secUa;
  resetPacing(config.requestSleep);
  resetIssuerDirectState();
  resetSecState();
  outputPrintConfig('Goldman-Sachs', config);

  const previous = await readKnownFunds();
  const catalog = new Map<string, CatalogFund>();
  let catalogSource = 'previous api/goldmansachs/index.json';
  let finderRead = false;
  if (!config.skipGoldmanSachs) {
    try {
      // Direct: the finder's fund data API query (ETF filter); fallback: the rendered finder through the proxy.
      const finderLabel = '[ catalog   ] fund finder';
      const fetched = await fetchIssuerText(GS_CATALOG_URL, finderLabel, config, (text) => isGsFinder(text) || (/\/funds\/detail\/PV\d+\//i.test(text) && /Average Annual Returns|Distribution Frequency/i.test(text)), undefined, { cache: false, direct: () => fetchGsApi(GS_FINDER_QUERY, gsFinderVariables(), finderLabel, config) });
      const parsed = parseCatalogText(fetched.text);
      for (const fund of parsed) catalog.set(fund.ticker, fund);
      finderRead = parsed.length > 0;
      catalogSource = fetched.via === 'proxy' ? 'Goldman Sachs Asset Management fund finder via read-only rendering proxy' : 'Goldman Sachs Asset Management fund finder';
      if (config.storeRawDownloads) {
        const raw = new URL('raw/', API_ROOT);
        await mkdir(raw, { recursive: true });
        await writeFile(new URL(`fund-finder-${new Date().toISOString().slice(0, 10)}.${fetched.via === 'proxy' ? 'md' : gsApiData(fetched.text) ? 'json' : 'html'}`, raw), fetched.text, 'utf8');
      }
    } catch (error) {
      console.warn(`[ ${'catalog'.padEnd(9)} ] ${(error instanceof Error ? error.message : String(error)).replace(/^\[[^\]]*\] ?/, '')} - keeping the published feed`);
    }
  }
  // The checked-in universe seed pins the catalog: seed funds the live finder
  // did not return (card layout drift, pagination) still refresh by URL, and
  // live-only tickers are kept so new listings are never dropped silently.
  const seeds = seedCatalogFunds();
  for (const seed of seeds) if (!catalog.has(seed.ticker)) catalog.set(seed.ticker, seed);
  // The live catalog (finder plus seed; null when the finder was not read): a catalog-only row it no longer lists is dropped, never retried.
  const live = finderRead ? Array.from(catalog.keys()) : null;
  // Funds already published (index rows and funds/*/meta.json) always stay known, even when the live finder or the seed misses them.
  for (const [ticker, row] of Array.from(previous)) if (!catalog.has(ticker) && (!live || row.dataFile)) catalog.set(ticker, parsePreviousFund(ticker, row));

  const universe = Array.from(catalog.values()).sort((a, b) => a.ticker.localeCompare(b.ticker));
  if (!universe.length) throw new Error('No catalog rows available. Run this where am.gs.com is reachable or seed api/goldmansachs/index.json first.');
  console.log(`[ ${'catalog'.padEnd(9)} ] ${universe.length} Goldman Sachs ETFs (${catalogSource})`);

  // Q27: a TICKERS entry outside the live catalog (and the seed) and the published funds stops the run before any fund request
  assertKnownTickers(config.tickers ? Array.from(config.tickers) : null, knownTickers(live, Array.from(previous.values())).concat(seeds.map((seed) => seed.ticker)), 'the Goldman Sachs ETF catalog or published feed');

  // MAX_FETCHES batches walk the filtered set (TICKERS and catalog-level filters) in ticker order from the
  // saved cursor and wrap around. A TICKERS run is an explicit selection: it never reads, moves or deletes the cursor.
  // A closed fund is dropped here, before any per-fund request and before the MAX_FETCHES budget: never fetched, guarded or reported.
  const filtered = withoutClosedFunds(universe.filter((fund) => !catalogFilterReasons(fund, config).length), (fund) => fund.ticker, CLOSED_FUNDS);
  const useCursor = !config.tickers;
  let state: JsonRecord = {};
  if (useCursor) { try { state = JSON.parse(await readFile(STATE_FILE, 'utf8')) as JsonRecord; } catch { state = {}; } }
  const cursor = useCursor && typeof state.cursor === 'string' ? state.cursor : '';
  const ordered = rotateAfterCursor(filtered, cursor);
  const candidates = config.maxFetches > 0 ? ordered.slice(0, config.maxFetches) : ordered;
  if (cursor) console.log(`[ ${'cursor'.padEnd(9)} ] resuming after ${cursor}`);

  const queue = candidates.slice();
  const finished = new Set<string>();
  const results: JsonRecord[] = [];
  let failures = 0;
  let deadlineHit = false;
  outputPrintFilter(filtered.length, universe.length, outputHasOutputFilters(config));
  if (issuerDirectDisabled && !outputVerbose()) console.warn(ISSUER_PROXY_NOTICE);
  const output = outputCreateReporter(API_ROOT, candidates.length);
  const worker = async (): Promise<void> => {
    for (;;) {
      if (Date.now() > deadlineAt) { deadlineHit = true; return; }
      const fund = queue.shift();
      if (!fund) return;
      const before = await output.before(fund.ticker);
      try {
        // A catalog-only row (dataFile null: nothing published yet) is no published state: its placeholders never stand in for data.
        const published = previous.get(fund.ticker);
        const row = await processFund(fund, config, published && published.dataFile !== null ? published : {});
        if (row.__skipped) {
          await output.result(fund.ticker, before, 'skipped', (row.__skipReasons || ['not eligible']).join(', '));
        } else {
          results.push(row);
          await output.result(fund.ticker, before);
        }
      } catch (error) {
        failures += 1;
        await output.result(fund.ticker, before, 'failed', error instanceof Error ? error.message : String(error));
      }
      finished.add(fund.ticker);
    }
  };
  // One pacing lane per worker (see paceRequests).
  await Promise.all(Array.from({ length: config.concurrency }, (_, lane) => runOnLane(lane, worker)));
  if (deadlineHit) console.log(`[ ${'deadline'.padEnd(9)} ] soft deadline reached after ${Math.round((Date.now() - startedAt) / 1000)}s: ${queue.length} fund(s) left for the next run`);

  // Every known fund keeps its published row (a filtered, bounded, failed or interrupted run never drops one);
  // refreshed rows replace their old ones; catalog funds without data get a placeholder row (dataFile null).
  const merged = new Map<string, JsonRecord>(withoutStalePlaceholders(Array.from(previous.values()), live).map((row) => [String(row.ticker), row] as [string, JsonRecord]));
  for (const fund of universe) if (!merged.has(fund.ticker)) merged.set(fund.ticker, placeholderRow(fund));
  for (const row of results) merged.set(String(row.ticker), row);
  const finalized: JsonRecord[] = [];
  for (const row of Array.from(merged.values()).sort((a, b) => String(a.ticker).localeCompare(String(b.ticker)))) finalized.push(await finalizeRow(row));
  const offExchange = takeOffExchange(finalized, Array.from(previous.values()), { full: !config.tickers, known: OFF_EXCHANGE_FUNDS }); // valid-exchange block: only Cboe, Nasdaq, NYSE and NYSE Arca
  // the 52-week range and the swing metrics of every row from its published history pages (shared range-52w and swing blocks),
  // the dividend and the benchmark metrics, the price ranges of ranges.json and the candles of candles.json from one Yahoo daily chart per fund this run updated (shared dividends,
  // benchmark, price-ranges and candles blocks); the SPY and QQQ charts are read once per run before any fund chart
  const chartFetch = (url: string, ticker: string) => fetchJson(url, `[ dividend  ] ${ticker}`, config, { 'User-Agent': 'Mozilla/5.0' });
  const benchmarks = config.skipYahoo ? {} : await benchmarkLoad(chartFetch, (ticker, error) => outputNote(`[ bench     ] ${ticker}: ${error instanceof Error ? error.message : String(error)}; published ${ticker} benchmark metrics kept`));
  const candleRows = candlesTap(chartFetch);
  const rangeRows = priceRangesTap(candleRows.fetchChart);
  const benchRows = benchmarkTap(rangeRows.fetchChart, benchmarks);
  const previousRows = Array.from(previous.values());
  const funds = await withBenchmark(API_ROOT, await withDividends(API_ROOT, await withSwing(API_ROOT, await withRange52w(API_ROOT, markClosedFunds(finalized, CLOSED_FUNDS))), {
    fetchChart: benchRows.fetchChart,
    tickers: config.skipYahoo ? [] : results.map((row) => String(row.ticker)),
    previous: previousRows, concurrency: config.concurrency,
    onError: (ticker, error) => outputNote(`[ dividend  ] ${ticker}: ${error instanceof Error ? error.message : String(error)}; published dividend metrics kept`),
  }), {
    rows: config.skipYahoo ? {} : benchRows.seen, previous: previousRows,
    onError: (ticker, error) => outputNote(`[ bench     ] ${ticker}: ${error instanceof Error ? error.message : String(error)}; published benchmark metrics kept`),
  });
  const counts = { funds: funds.length, holdings: funds.reduce((sum, row) => sum + (numberOrNull(row.holdings) || 0), 0), history: funds.reduce((sum, row) => sum + (numberOrNull(row.history) || 0), 0) };
  // The index is written last, after every fund's files.
  await writeIfChanged(INDEX_FILE, {
    generatedAt: isoNow(),
    source: {
      provider: 'Goldman Sachs Asset Management, U.S.-listed ETFs',
      market: 'us',
      site: GS_SITE,
      catalog: GS_CATALOG_URL,
      catalogFallback: proxyUrl(GS_CATALOG_URL),
      holdings: 'Goldman Sachs fund data API All Holdings per fund (daily; SEC EDGAR Form N-PORT-P fallback)',
      distributions: 'official fund-page Distributions table per fund (Yahoo dividend events fallback)',
      history: 'Yahoo Finance public chart API (adjusted close)',
    },
    counts,
    funds,
  });
  await writePriceRanges(API_ROOT, funds, { rows: config.skipYahoo ? {} : rangeRows.seen, onError: (ticker, error) => outputNote(`[ ranges    ] ${ticker}: ${error instanceof Error ? error.message : String(error)}; published price ranges kept`) });
  await writeCandles(API_ROOT, funds, { rows: config.skipYahoo ? {} : candleRows.seen, onError: (ticker, error) => outputNote(`[ candles   ] ${ticker}: ${error instanceof Error ? error.message : String(error)}; published candles kept`) });
  await removeFundFiles(API_ROOT, offExchange);
  await reportStaleNav(funds); // stale-nav block: a brand whose newest NAV date stands still is a warning in the run
  // Q28: a fund is announced on its first successful publish (a catalog-only row is not published), new catalog-only rows as pending
  const newFunds = newFundsLines(newFundsReport(Array.from(previous.values()), funds));
  for (const line of newFunds) console.log(line);
  if (newFunds.length && env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `### NEW FUNDS\n\n${newFunds.join('\n')}\n`, 'utf8');
  if (useCursor) {
    // The cursor is the last fund of the contiguous prefix of this batch that finished (completion order does not
    // matter). A full pass that finished clears it; a bounded or interrupted batch resumes after it.
    let prefix = 0;
    while (prefix < candidates.length && finished.has(candidates[prefix].ticker)) prefix += 1;
    const next = prefix === 0 ? (cursor || null) : config.maxFetches === 0 && prefix >= ordered.length ? null : candidates[prefix - 1].ticker;
    await writeIfChanged(STATE_FILE, { cursor: next, savedAt: isoNow() });
  }
  console.log(output.summary(startedAt));
  console.log(outputCounts(counts.funds, counts.holdings, counts.history));
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `### Goldman Sachs data update\n\n- updated: ${results.length}\n- failed: ${failures}\n- counts: ${counts.funds} funds / ${counts.holdings.toLocaleString('en-US')} holdings rows / ${counts.history.toLocaleString('en-US')} history rows\n`, 'utf8');
  if (finished.size > 0 && failures === finished.size) {
    console.error(`[ ${'failed'.padEnd(9)} ] every selected fund failed`);
    process.exitCode = 1;
  }
}

// Config file defaults and explicit overrides: allowlisted scalar controls only,
// so GitHub Actions and the CLI resolve them through one code path without
// interpolating user input into bash. Precedence: config file < advanced JSON <
// nonblank inputs < environment.
export const CONTROL_NAMES = [
  'MAX_FETCHES', 'REQUEST_SLEEP', 'CONCURRENCY', 'AUM', 'TER', 'DIVIDEND_YIELD', 'SEC_YIELD', 'TICKERS',
  'HOLDINGS_PAGE_SIZE', 'HISTORY_PAGE_SIZE', 'HISTORY_RANGE', 'STORE_RAW_DOWNLOADS', 'MAX_RETRIES', 'SEC_UA',
  'EDGAR_FALLBACK', 'SKIP_YAHOO', 'SKIP_GOLDMANSACHS', 'VERBOSE', 'USE_SYSTEM_CA',
  ...['PERFORMANCE', 'TOTAL_RETURN'].flatMap((prefix) => ['YTD', '1Y', '3Y', '5Y', '10Y'].map((period) => `${prefix}_${period}`)),
] as const;
export type ControlName = (typeof CONTROL_NAMES)[number];
/** Environment aliases that keep working through the resolver. */
const CONTROL_ALIASES: Partial<Record<(typeof CONTROL_NAMES)[number], string>> = { HISTORY_PAGE_SIZE: 'HISTORICAL_PAGE_SIZE' };
export const CONFIG_FILE_URL = new URL('./update-data.config.json', pathToFileURL(__filename).href);

export function resolveControls(
  file: unknown = {},
  advanced: unknown = {},
  inputs: unknown = {},
  env: Record<string, string | undefined> = {},
): Record<string, string> {
  const result: Record<string, string> = {};
  const known = new Set<string>(CONTROL_NAMES);
  const apply = (value: unknown, skipEmpty = false): void => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Configuration must be a JSON object');
    for (const [key, raw] of Object.entries(value)) {
      if (!known.has(key)) throw new Error(`Unknown updater control: ${key}`);
      if (skipEmpty && (raw === '' || raw === undefined || raw === null)) continue;
      if (!['string', 'number', 'boolean'].includes(typeof raw)) throw new Error(`${key}: expected string, number or boolean`);
      const text = String(raw);
      if (/[\r\n\0]/.test(text)) throw new Error(`${key}: multiline/control characters are not allowed`);
      result[key] = text;
    }
  };
  apply(file);
  apply(advanced);
  apply(inputs, true);
  for (const key of CONTROL_NAMES) {
    // GOLDMANSACHS_<NAME> beats <NAME>, which beats the legacy alias; an explicitly empty value wins like any other.
    const alias = CONTROL_ALIASES[key];
    const value = env[`GOLDMANSACHS_${key}`] ?? env[key] ?? (alias ? env[alias] : undefined);
    if (value !== undefined) apply({ [key]: value });
  }
  for (const key of ['MAX_FETCHES', 'CONCURRENCY', 'HOLDINGS_PAGE_SIZE', 'HISTORY_PAGE_SIZE', 'MAX_RETRIES']) {
    const v = result[key];
    if (v === undefined || v.trim() === '') continue;
    const min = key === 'MAX_FETCHES' ? 0 : 1;
    if (!/^\d+$/.test(v.trim()) || !Number.isSafeInteger(Number(v)) || Number(v) < min) throw new Error(`${key}: expected integer >= ${min}`);
  }
  const sleep = result.REQUEST_SLEEP;
  if (sleep && sleep.trim() && (!Number.isFinite(Number(sleep)) || Number(sleep) < 0)) throw new Error('REQUEST_SLEEP: expected nonnegative seconds');
  for (const key of ['STORE_RAW_DOWNLOADS', 'EDGAR_FALLBACK', 'SKIP_YAHOO', 'SKIP_GOLDMANSACHS', 'VERBOSE']) {
    if (result[key] && !/^(0|1|true|false|yes|no|y|n|on|off)$/i.test(result[key])) throw new Error(`${key}: expected boolean`);
  }
  if (result.HISTORY_RANGE !== undefined && result.HISTORY_RANGE.trim()) parseHistoryRange(result.HISTORY_RANGE);
  if (result.USE_SYSTEM_CA !== undefined && !/^(auto|true|false)$/i.test(result.USE_SYSTEM_CA)) throw new Error('USE_SYSTEM_CA: expected auto, true or false');
  readConfig(result); // validate every min:max filter before any request or write
  return result;
}

export async function runtimeControls(env: Record<string, string | undefined> = process.env): Promise<Record<string, string>> {
  let file: unknown = {};
  try { file = JSON.parse(await readFile(CONFIG_FILE_URL, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return resolveControls(file, {}, {}, env);
}

if (require.main === module) {
  if (process.argv.some((arg) => ['-h', '--help', 'help'].includes(arg))) console.log(USAGE.trim());
  else main().catch((error) => { console.error(error instanceof Error ? error.stack : String(error)); process.exitCode = 1; });
}

// <holdings-guard> shared block of .claude/tools/etfs/etf-std/holdings-guard.block.ts, applied by apply-holdings-guard.ts: never edit it in one repo
/**
 * Sanity check of a fund's new holdings before they replace the published ones. Returns why they must be rejected
 * (the caller then keeps the fund's previous state and reports it as failed), or null when they may be written.
 * An empty sheet passes only when nothing was published before. Otherwise a Name and a weight column (Weight,
 * Weight (%) or Market Weight) are required, >= 80% of the rows carry a numeric weight, the weights add up to
 * 50..150 and the sheet keeps >= 50% of the previously published rows. `relax` switches off the checks a fund
 * legitimately fails: 'numeric' and 'sum' (geared, inverse, futures, look-through, top-N lists) and 'count'. No relax lets
 * a sheet without a single numeric weight replace a published sheet that had numeric weights (`previousWeights`: how many
 * rows of the published sheet carry a numeric weight, see holdingsWeightCount, which counts them only when they are at least
 * half of its rows; open-items etfs Q24, review B6).
 * Rows are arrays in header order or objects keyed by the header text. A fund in the brand's CLOSED_FUNDS never reaches the guard.
 */
export function holdingsGuard(headers: ReadonlyArray<string>, rows: ReadonlyArray<unknown>, previousRows: number | null | undefined, relax: ReadonlyArray<string> = [], previousWeights: number | null = null): string | null {
  const previous = Number(previousRows) > 0 ? Number(previousRows) : 0;
  if (!rows.length) return previous ? `no holdings rows (${previous} published)` : null;
  const names = headers.map((header) => String(header).trim().toLowerCase());
  const nameAt = names.indexOf('name');
  let weightAt = names.indexOf('weight');
  if (weightAt < 0) weightAt = names.indexOf('weight (%)');
  if (weightAt < 0) weightAt = names.indexOf('market weight');
  if (nameAt < 0 || weightAt < 0) return `no ${nameAt < 0 ? 'Name' : 'weight'} column (headers: ${headers.join(', ') || 'none'})`;
  const weights = holdingsGuardWeights(headers, rows, weightAt);
  const numeric = weights.count;
  const sum = weights.sum;
  if (numeric === 0 && Number(previousWeights) > 0) return `no row has a numeric weight, the published sheet had ${Number(previousWeights)}`;
  if (relax.indexOf('numeric') < 0 && numeric < rows.length * 0.8) return `only ${numeric} of ${rows.length} rows have a numeric weight`;
  if (relax.indexOf('sum') < 0 && (sum < 50 || sum > 150)) return `weights add up to ${sum.toFixed(2)}, outside 50..150`;
  if (relax.indexOf('count') < 0 && previous && rows.length < previous * 0.5) return `${rows.length} rows, less than half of the ${previous} published`;
  return null;
}

/**
 * How many rows carry a numeric weight (Weight, Weight (%) or Market Weight column): pass it for the published sheet as
 * holdingsGuard's previousWeights. 0 without such a column and when fewer than half of the rows carry one: a stray weight in a
 * sheet that has none by design (ProShares IQMM, a money market fund: 1 of 13 rows, failed every run from 2026-10-28; review
 * B6) is no weighted sheet the next one must match.
 */
export function holdingsWeightCount(headers: ReadonlyArray<string>, rows: ReadonlyArray<unknown>): number {
  const names = headers.map((header) => String(header).trim().toLowerCase());
  let weightAt = names.indexOf('weight');
  if (weightAt < 0) weightAt = names.indexOf('weight (%)');
  if (weightAt < 0) weightAt = names.indexOf('market weight');
  const count = weightAt < 0 ? 0 : holdingsGuardWeights(headers, rows, weightAt).count;
  return count * 2 >= rows.length ? count : 0;
}

/** Count and sum of the numeric weights in column weightAt; rows are arrays in header order or objects keyed by the header text. */
function holdingsGuardWeights(headers: ReadonlyArray<string>, rows: ReadonlyArray<unknown>, weightAt: number): { count: number; sum: number } {
  let count = 0;
  let sum = 0;
  for (let i = 0; i < rows.length; i++) {
    const row: any = rows[i];
    const weight = holdingsGuardNumber(Array.isArray(row) ? row[weightAt] : row && typeof row === 'object' ? row[headers[weightAt]] : undefined);
    if (weight !== null) {
      count++;
      sum += weight;
    }
  }
  return { count, sum };
}

/** A weight cell as a number: %, $, commas and spaces are ignored, (x) is negative; null when it is no plain number (a zero-width character inside counts as broken). */
function holdingsGuardNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let text = String(value === null || value === undefined ? '' : value).replace(/[ \t ,%$]/g, '').replace(/−/g, '-');
  const negative = /^\(.*\)$/.test(text);
  if (negative) text = text.slice(1, -1);
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return null;
  return negative ? -Number(text) : Number(text);
}

/** A fund its issuer closed (liquidated, delisted or merged away), confirmed from an official source: an SEC filing or the issuer's notice. */
export type ClosedFund = { ticker: string; closed: string; source: string };

/**
 * The brand's CLOSED_FUNDS entry for a ticker, or null. A closed fund is never fetched, never guarded and never reported failed: it keeps
 * its last published data and its index row carries `status: 'closed'`, `closedDate` and `closedSource`. A malformed entry throws, so a
 * typo (no ISO date, no https source) never ships.
 */
export function closedFund(list: ReadonlyArray<ClosedFund>, ticker: unknown): ClosedFund | null {
  const wanted = String(ticker === null || ticker === undefined ? '' : ticker).trim().toUpperCase();
  let found: ClosedFund | null = null;
  for (let i = 0; i < list.length; i++) {
    const fund = list[i];
    if (!/^[A-Z0-9][A-Z0-9.-]{0,9}$/.test(fund.ticker) || !/^\d{4}-\d{2}-\d{2}$/.test(fund.closed) || !/^https:\/\/\S+$/.test(fund.source)) throw new Error(`CLOSED_FUNDS: ${fund.ticker} needs an upper-case ticker, an ISO closing date and an https source`);
    if (fund.ticker === wanted) found = fund;
  }
  return found;
}

/** The index rows with every closed fund marked (`status: 'closed'`, `closedDate`, `closedSource`); other rows are returned as they are. */
export function markClosedFunds<T extends object>(rows: ReadonlyArray<T>, list: ReadonlyArray<ClosedFund>): T[] {
  return rows.map((row) => {
    const fund = closedFund(list, (row as { ticker?: unknown }).ticker);
    return fund ? ({ ...row, status: 'closed', closedDate: fund.closed, closedSource: fund.source } as T) : row;
  });
}

/** A run's queue without the closed funds, which are named once in the log: they are neither fetched nor counted as failed. */
export function withoutClosedFunds<T>(queue: ReadonlyArray<T>, tickerOf: (item: T) => string, list: ReadonlyArray<ClosedFund>): T[] {
  const closed: string[] = [];
  const open: T[] = [];
  for (let i = 0; i < queue.length; i++) {
    if (closedFund(list, tickerOf(queue[i]))) closed.push(tickerOf(queue[i]));
    else open.push(queue[i]);
  }
  if (closed.length) console.log(`[ closed    ] ${closed.join(', ')}: closed by the issuer, published data kept`);
  return open;
}
// </holdings-guard>

// <nport-reader> shared block of .claude/tools/etfs/etf-std/nport-reader.block.ts, applied by apply-block.ts: never edit it in one repo
/**
 * SEC EDGAR Form N-PORT-P holdings reader (open-items etfs ETF-H2), one copy for every brand. Pure functions plus one reader
 * that takes the brand's own `getText(url, label)` (its SEC User-Agent, timeout, retries and pacing). Rules it enforces:
 * - identifiers come from the position itself: `<cusip>` text (or a `value` attribute), `<isin value>`, `<ticker value>`,
 *   `<other value>`; a derivative's reference instrument (inside `<derivativeInfo>`) never lends its identifiers to the position
 * - CUSIP `000000000` and `N/A` are missing; a missing weight or value is null (an empty cell), never 0
 * - a ticker only for a common-stock row (assetCat EC, not a CVR, right, warrant or escrow line) traded in USD with a U.S.
 *   ISIN or none, or with a foreign ISIN when the Nasdaq Trader directories list that ticker for the same company (a U.S.
 *   listing such as Linde, NXP, IMAX); renamed issuers through `nportRenamedIssuers`; an abbreviated or reordered name the
 *   exact key misses through a looser key that must name one company (`nportLooseKey`, Q35: `Lowe's Cos` = `LOWES COMPANIES`,
 *   `SCHWAB CHARLES CORP`); never one ticker on two different securities (`nportTickers`)
 * - identity: the filing must name the fund's own series id, or, with no series id known, the fund's name (`nportIdentity`)
 * - freshness: the report period must be strictly newer than the published holdings (`nportIsFresh`)
 * - filings come newest report period first from the registrant's own archive folder, never from the filer agent's CIK
 *   (the accession number prefix)
 */
export type NportPosition = {
  name: string;
  title: string;
  lei: string;
  cusip: string;
  isin: string;
  ticker: string;
  other: string;
  otherDesc: string;
  balance: number | null;
  units: string;
  currency: string;
  /** valUSD, null when the filing has none */
  value: number | null;
  /** pctVal: percent of net assets (0.5 = 0.5%), null when the filing has none */
  weight: number | null;
  payoff: string;
  assetCat: string;
  issuerCat: string;
  country: string;
  /** derivCat of the position's derivativeInfo (FUT, FWD, SWP, OPT, ...), empty for a security */
  derivative: string;
  /** debtSec annualizedRt and maturityDt (ISO), null and '' for a non-debt row */
  coupon: number | null;
  maturity: string;
};

export type NportFiling = {
  seriesId: string;
  seriesName: string;
  regName: string;
  regCik: string;
  /** report period end (genInfo repPdDate) as ISO, '' when missing */
  repPdDate: string;
  netAssets: number | null;
  totalAssets: number | null;
  positions: NportPosition[];
};

export type NportCandidate = { accession: string; filed: string; period: string; cik: string };
export type NportSeriesRef = { cik: string; seriesId: string; classId: string };

/** XML text: entities decoded, tags dropped, whitespace collapsed. */
function nportText(raw: string): string {
  return String(raw)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m: string, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m: string, dec: string) => String.fromCharCode(Number(dec)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/[\s ]+/g, ' ')
    .trim();
}

/** Text of the first `<tag>` (any namespace prefix) in `xml`, '' when absent. */
function nportTag(xml: string, tag: string): string {
  const match = new RegExp(`<(?:[A-Za-z0-9_.-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_.-]+:)?${tag}>`, 'i').exec(xml);
  return match ? nportText(match[1]) : '';
}

/** The `attribute` of the first `<tag ...>` (any namespace prefix) in `xml`, '' when absent. */
function nportAttr(xml: string, tag: string, attribute: string): string {
  const match = new RegExp(`<(?:[A-Za-z0-9_.-]+:)?${tag}\\s[^>]*?\\b${attribute}\\s*=\\s*"([^"]*)"`, 'i').exec(xml);
  return match ? nportText(match[1]) : '';
}

/** A plain decimal or exponent number, null for an empty, N/A or broken cell. */
function nportNumber(raw: string): number | null {
  const text = String(raw).replace(/[\s,]/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** An identifier code, '' for N/A, NONE and all zeros (CUSIP 000000000 means "no CUSIP"). */
function nportCode(raw: string): string {
  const text = String(raw).trim().toUpperCase();
  return !text || /^(N\/?A|NONE|-+|0+)$/.test(text) ? '' : text;
}

/** ISO date of an N-PORT date (YYYY-MM-DD, possibly with a time), '' otherwise. */
function nportIso(raw: unknown): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw === null || raw === undefined ? '' : raw).trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : '';
}

/** One N-PORT-P primary_doc.xml (or the full submission .txt that embeds it) as series facts and positions. */
export function parseNportFiling(xml: string): NportFiling {
  const text = String(xml === null || xml === undefined ? '' : xml);
  const genInfo = /<(?:[A-Za-z0-9_.-]+:)?genInfo\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?genInfo>/i.exec(text);
  const fundInfo = /<(?:[A-Za-z0-9_.-]+:)?fundInfo\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?fundInfo>/i.exec(text);
  const gen = genInfo ? genInfo[1] : '';
  const fund = fundInfo ? fundInfo[1].replace(/<(?:[A-Za-z0-9_.-]+:)?returnInfo\b[\s\S]*?<\/(?:[A-Za-z0-9_.-]+:)?returnInfo>/gi, ' ') : '';
  const positions: NportPosition[] = [];
  const blocks = /<(?:[A-Za-z0-9_.-]+:)?invstOrSec\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?invstOrSec>/gi;
  let block: RegExpExecArray | null;
  while ((block = blocks.exec(text)) !== null) {
    const raw = block[1];
    const derivativeInfo = /<(?:[A-Za-z0-9_.-]+:)?derivativeInfo\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?derivativeInfo>/i.exec(raw);
    // The reference instrument of a derivative (SPY for a SPY option, a bond for a CDS) is another security: drop it first.
    const own = raw.replace(/<(?:[A-Za-z0-9_.-]+:)?derivativeInfo\b[^>]*>[\s\S]*?<\/(?:[A-Za-z0-9_.-]+:)?derivativeInfo>/gi, ' ');
    const identifiers = /<(?:[A-Za-z0-9_.-]+:)?identifiers\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?identifiers>/i.exec(own);
    const ids = identifiers ? identifiers[1] : '';
    const debt = /<(?:[A-Za-z0-9_.-]+:)?debtSec\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?debtSec>/i.exec(own);
    const name = nportTag(own, 'name');
    positions.push({
      name: name && !/^N\/?A$/i.test(name) ? name : nportTag(own, 'title'),
      title: nportTag(own, 'title'),
      lei: nportCode(nportTag(own, 'lei')),
      cusip: nportCode(nportTag(own, 'cusip') || nportAttr(ids, 'cusip', 'value')),
      isin: nportCode(nportAttr(ids, 'isin', 'value')),
      ticker: nportCode(nportAttr(ids, 'ticker', 'value')),
      other: nportCode(nportAttr(ids, 'other', 'value')),
      otherDesc: nportAttr(ids, 'other', 'otherDesc'),
      balance: nportNumber(nportTag(own, 'balance')),
      units: nportTag(own, 'units'),
      currency: (nportTag(own, 'curCd') || nportAttr(own, 'currencyConditional', 'curCd')).toUpperCase(),
      value: nportNumber(nportTag(own, 'valUSD')),
      weight: nportNumber(nportTag(own, 'pctVal')),
      payoff: nportTag(own, 'payoffProfile'),
      assetCat: (nportTag(own, 'assetCat') || nportAttr(own, 'assetConditional', 'assetCat')).toUpperCase(),
      issuerCat: (nportTag(own, 'issuerCat') || nportAttr(own, 'issuerConditional', 'issuerCat')).toUpperCase(),
      country: nportTag(own, 'invCountry').toUpperCase(),
      derivative: derivativeInfo ? (/\bderivCat\s*=\s*"([^"]*)"/i.exec(derivativeInfo[1]) || ['', 'OTHER'])[1].toUpperCase() : '',
      coupon: debt ? nportNumber(nportTag(debt[1], 'annualizedRt')) : null,
      maturity: debt ? nportIso(nportTag(debt[1], 'maturityDt')) : '',
    });
  }
  return {
    seriesId: nportTag(gen, 'seriesId').toUpperCase(),
    seriesName: nportTag(gen, 'seriesName'),
    regName: nportTag(gen, 'regName'),
    regCik: nportTag(gen, 'regCik').replace(/\D/g, ''),
    repPdDate: nportIso(nportTag(gen, 'repPdDate')),
    netAssets: nportNumber(nportTag(fund, 'netAssets')),
    totalAssets: nportNumber(nportTag(fund, 'totAssets')),
    positions,
  };
}

/**
 * A number as sheet text: '' for null, no exponent, at most `digits` decimals (trailing zeros dropped), and no binary float
 * artifact: `115797518.01` stays `115797518.01`, not the `115797518.01000001` of `toFixed(8)`.
 */
export function nportCell(value: number | null, digits = 8): string {
  if (value === null || !Number.isFinite(value)) return '';
  const fixed = value.toFixed(digits);
  // the shortest text of the rounded number; toFixed only where that text would be an exponent (very small or large numbers)
  const shortest = String(Number(fixed));
  if (!/e/i.test(shortest)) return shortest;
  return fixed.indexOf('.') < 0 ? fixed : fixed.replace(/0+$/, '').replace(/\.$/, '');
}

/** The position's own identifier for a sheet: CUSIP, else ISIN, else the "other" code (a Bloomberg or internal id), else ''. */
export function nportIdentifier(position: NportPosition): string {
  return position.cusip || position.isin || position.other;
}

/**
 * A company name as a lookup key: upper case, punctuation and legal suffixes dropped, `CLASS A` -> `CL A`. Initials are one
 * word whether written with dots, spaces or a slash (`N.V.` = `N V` = `NV`, `C.H. ROBINSON` = `C H ROBINSON`, `A/S` = `A S`,
 * `S.A.B. de C.V.` = `SAB DE CV`), `PUBLIC LIMITED COMPANY` is `plc`, and a leading `US` stays (`U.S. BANCORP` is not
 * `BANCORP, INC.`), so both spellings of one issuer give one key.
 */
export function nportNameKey(value: unknown): string {
  // EDGAR adds a state or qualifier suffix to company titles ("COSTCO WHOLESALE CORP /NEW", "BANK OF AMERICA CORP /DE/",
  // "US BANCORP \DE\", "ACUITY INC. (DE)"): drop a trailing one
  const raw = String(value === null || value === undefined ? '' : value).replace(/(?:\s*(?:[\/\\]\s*[A-Za-z]{2,3}\s*[\/\\]?|\(\s*[A-Za-z]{2,3}\s*\)))+\s*$/, '');
  let text = nportText(raw).toUpperCase().replace(/['’]/g, '').replace(/&/g, ' AND ').replace(/[^A-Z0-9]+/g, ' ').trim();
  text = text.replace(/\bCLASS\s+([A-Z])\b/g, 'CL $1').replace(/\bCL\s+([A-Z])\b/g, 'CL $1');
  // a run of single letters is one word, never the class letter after CL
  const words: string[] = [];
  let joining = false;
  text.split(' ').forEach((word) => {
    const letter = /^[A-Z]$/.test(word);
    if (letter && joining) words[words.length - 1] += word;
    else words.push(word);
    joining = letter && (joining || words[words.length - 2] !== 'CL');
  });
  text = words.join(' ').replace(/\bPUBLIC (?:(?:LIMITED|LTD)(?: (?:COMP[A-Z]*|CO))?|(?:COMPANY|CO) (?:LIMITED|LTD))\b/g, 'PLC').replace(/\b(?:S DE RL )?DE CV\b/g, ' ');
  const share = /\bCL [A-Z]\b/.exec(text);
  text = text.replace(/\b(THE|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|PLC|SA|SAB|NV|AG|SE|SPA|AS|ASA|ORDINARY|COMMON|STOCK|SHS|SHARES|ADR|DEPOSITARY|RECEIPT|USD|US|REG|REGISTERED)\b/g, (word: string, _name: string, at: number) => (word === 'US' && at === 0 ? word : ' ')).replace(/\s+/g, ' ').trim();
  if (share && !/\bCL [A-Z]\b/.test(text)) text = `${text} ${share[0]}`;
  return text;
}

/**
 * Abbreviated words of issuer names (open-items etfs Q35) -> one spelling, each seen in N-PORT-P filings of the brands against
 * the SEC company_tickers.json title of the same CUSIP issuer (2026-10-26): `LOWES COS` / `LOWES COMPANIES`, `AMERIPRISE FINL`,
 * `VICI PPTYS`, `TAIWAN SEMICONDUCTOR MFG`, `ZIONS BANCORP NA` / `ZIONS BANCORPORATION NATIONAL ASSOCIATION`. '' drops the word.
 */
function nportLooseWords(): Record<string, string> {
  return {
    COS: '', COMPANIES: '', AND: '', OF: '', NA: '', NATIONAL_ASSOCIATION: '', INCORPORATION: '', REIT: '',
    BANCORPORATION: 'BANCORP', FINL: 'FINANCIAL', PPTYS: 'PROPERTIES', PPTY: 'PROPERTY', MFG: 'MANUFACTURING', GRP: 'GROUP',
    HLDGS: 'HOLDINGS', HLDG: 'HOLDING', INTL: 'INTERNATIONAL', SVCS: 'SERVICES', TECH: 'TECHNOLOGIES', TECHNOLOGY: 'TECHNOLOGIES',
    SYS: 'SYSTEMS', NATL: 'NATIONAL', RES: 'RESOURCES', RLTY: 'REALTY', INDS: 'INDUSTRIES', INS: 'INSURANCE', BROS: 'BROTHERS', SVGS: 'SAVINGS',
  };
}

/**
 * The second, looser company key (open-items etfs Q35), used only for a row the exact key (`nportNameKey`) left without a
 * ticker: a Bloomberg location or article after a slash dropped (`Charles Schwab Corp/The`, `Energy Fuels Inc/canada`; never a
 * one-word start like `RE/MAX`), abbreviations read as one word (`nportLooseWords`), the share class dropped (the caller picks
 * the class) and the words sorted, so EDGAR's reordered titles meet the usual order: `SCHWAB CHARLES CORP` = `Charles Schwab
 * Corp`, `HORTON D R INC` = `DR Horton Inc`, `PRICE T ROWE GROUP INC` = `T Rowe Price Group Inc`. Several companies can share a
 * loose key: `parseSecCompanyNames` and `parseUsListings` keep such a key empty, so it never gives a ticker.
 */
export function nportLooseKey(value: unknown): string {
  let raw = String(value === null || value === undefined ? '' : value).trim();
  const slash = /^(.*\s\S*[A-Za-z]{2}[.,]?)\s*\/\s*([A-Za-z][A-Za-z .,']*)$/.exec(raw);
  if (slash) raw = slash[1];
  // a trailing EDGAR or Bloomberg qualifier after the legal form: `CHEVRON CORP NEW`, `US BANCORP DEL`, `PROGRESSIVE CORP OHIO`
  raw = raw.replace(/\b(CORP(?:ORATION)?|INC(?:ORPORATED)?|CO(?:MPANY)?|LTD|BANCORP|GROUP|GRP|TRUST|HOLDINGS?)\.?,?\s+(?:NEW|DEL|REINCORPORATION|OHIO|AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\.?$/i, '$1');
  const words = nportLooseWords();
  const key = nportNameKey(raw).replace(/ CL [A-Z]$/, '').replace(/\bNATIONAL ASSOCIATION\b/g, 'NATIONAL_ASSOCIATION');
  return key.split(' ').map((word) => (Object.prototype.hasOwnProperty.call(words, word) ? words[word] : word)).filter(Boolean).sort().join(' ');
}

/**
 * SEC company_tickers.json -> name key -> ticker (the first, largest company wins a shared key; the class-less key is added too).
 * Each loose key (`nportLooseKey`) is added as `\u0001<loose key>` -> the company's tickers, space-separated in the table's
 * order, or '' when two companies (CIKs) share it; `nportTickers` reads them for rows the exact key misses.
 */
export function parseSecCompanyNames(payload: unknown): Map<string, string> {
  const names = new Map<string, string>();
  const loose = new Map<string, { cik: string; tickers: string[] } | null>();
  const rows = payload && typeof payload === 'object' ? Object.keys(payload as object).map((key) => (payload as Record<string, unknown>)[key]) : [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as { ticker?: unknown; title?: unknown; cik_str?: unknown } | null;
    if (!row || typeof row !== 'object') continue;
    const ticker = String(row.ticker === null || row.ticker === undefined ? '' : row.ticker).trim().toUpperCase();
    const key = nportNameKey(row.title);
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker) || !key) continue;
    if (!names.has(key)) names.set(key, ticker);
    const core = key.replace(/ CL [A-Z]$/, '');
    if (core && !names.has(core)) names.set(core, ticker);
    const looseKey = nportLooseKey(row.title);
    const cik = String(row.cik_str === null || row.cik_str === undefined ? '' : row.cik_str).replace(/\D/g, '');
    if (!looseKey || !Number(cik)) continue;
    const seen = loose.get(looseKey);
    if (seen === undefined) loose.set(looseKey, { cik: String(Number(cik)), tickers: [ticker] });
    else if (seen && seen.cik === String(Number(cik))) { if (seen.tickers.indexOf(ticker) < 0) seen.tickers.push(ticker); }
    else loose.set(looseKey, null);
  }
  loose.forEach((seen, looseKey) => names.set(`\u0001${looseKey}`, seen ? seen.tickers.join(' ') : ''));
  return names;
}

/** SEC company_tickers_mf.json -> fund ticker -> registrant CIK (10 digits), series id, class id. */
export function parseSecFundTickers(payload: unknown): Map<string, NportSeriesRef> {
  const map = new Map<string, NportSeriesRef>();
  const record = (payload && typeof payload === 'object' ? payload : {}) as { fields?: unknown; data?: unknown };
  const fields = Array.isArray(record.fields) ? record.fields.map(String) : [];
  const rows = Array.isArray(record.data) ? record.data : [];
  const at = (row: unknown[], field: string): string => (fields.indexOf(field) < 0 ? '' : String(row[fields.indexOf(field)] === null || row[fields.indexOf(field)] === undefined ? '' : row[fields.indexOf(field)]).trim());
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const ticker = at(row, 'symbol').toUpperCase();
    const cik = at(row, 'cik').replace(/\D/g, '');
    const seriesId = at(row, 'seriesId').toUpperCase();
    if (!ticker || !Number(cik) || !/^S\d{9}$/.test(seriesId) || map.has(ticker)) continue;
    map.set(ticker, { cik: `0000000000${Number(cik)}`.slice(-10), seriesId, classId: at(row, 'classId').toUpperCase() });
  }
  return map;
}

/**
 * Is the row a contingent value right, a right, a warrant or an escrow line filed as equity? A placeholder CUSIP or ISIN
 * (`436CVR021`, `US009CVR0445`, `549ESC028`, `866CNT017`) says so; so does the name or title (`NOVO NORDISK A/S - CVR`,
 * `XYZ INC RIGHTS`, `... WARRANT FEB 2026`, `Luby's Inc Escrow`), except on a CUSIP with the common-stock issue number 10
 * (Schwab titles Enovix common stock 293594107 "Enovix Corp Warrants"). `CVR` as the first word is a company (CVR Energy).
 */
function nportIsRight(position: NportPosition): boolean {
  if (/^[0-9A-Z]{3}(?:CVR|ESC|CNT)/.test(position.cusip) || /^US[0-9A-Z]{3}(?:CVR|ESC|CNT)/.test(position.isin)) return true;
  if (/^[0-9A-Z]{6}10[0-9]$/.test(position.cusip)) return false;
  return [position.name, position.title].some((text) => /\S\s*\bCVRS?\b|\bCONTINGENT\b|\bRIGHTS?\b|\bRTS\b|\bWARRANTS?\b|\bWTS\b|\bESCROW\b/i.test(text));
}

/**
 * Renamed issuers (open-items etfs Q33): N-PORT filers keep an issuer's old name for months while SEC's company_tickers.json
 * titles only the new one, so the name match misses (JPMorgan JEPI's Exxon). Old name key (`nportNameKey`) -> [ticker, CUSIP
 * issuer number (the first six characters)]. Used only when the SEC table has no such key, the row's CUSIP (or U.S. ISIN) has
 * that issuer number and the SEC table still lists the ticker. Each entry was confirmed on 2026-10-26: an EC row without a
 * ticker in the N-PORT-P filings of large U.S. equity funds (VTI, SCHB, ITOT, JEPI, IWB, VB, SCHA, FNDX, FNDA, ...) whose name
 * is a former EDGAR name of the CIK that has the ticker today (data.sec.gov submissions `formerNames`, the date the old name
 * ended), the ticker the CIK's only common stock in the Nasdaq Trader directories. Add an entry only with the same evidence.
 * A function, not a const: blocks sit at the end of update-data.ts, below the top-level run, so only declarations are hoisted.
 */
export function nportRenamedIssuers(): Array<[string, string, string]> {
  return [
    ['AADI BIOSCIENCE', 'WHWK', '00032Q'], // CIK 1422142 Whitehawk Therapeutics, Inc., former EDGAR name until 2025-03-18
    ['ABACUS LIFE', 'ABX', '00258Y'], // CIK 1814287 Abacus Global Management, Inc., former EDGAR name until 2025-02-04
    ['ACUITY BRANDS', 'AYI', '00508Y'], // CIK 1144215 ACUITY INC. (DE), former EDGAR name until 2025-04-17
    ['AEROVATE THERAPEUTICS', 'JBIO', '008064'], // CIK 1798749 Jade Biosciences, Inc., former EDGAR name until 2025-04-30
    ['AILERON THERAPEUTICS', 'RNTX', '00887A'], // CIK 1420565 Rein Therapeutics, Inc., former EDGAR name until 2024-12-09
    ['ALLOVIR', 'KLRS', '482929'], // CIK 1754068 Kalaris Therapeutics, Inc., former EDGAR name until 2025-03-12
    ['AMC NETWORKS', 'AMCX', '00164V'], // CIK 1514991 AMC Global Media Inc., former EDGAR name until 2026-04-03
    ['AMMO', 'POWW', '00175J'], // CIK 1015383 Outdoor Holding Co, former EDGAR name until 2025-04-24
    ['ARDENT HEALTH PARTNERS', 'ARDT', '03980N'], // CIK 1756655 Ardent Health, Inc., former EDGAR name until 2025-05-23
    ['ARENA GROUP HOLDINGS', 'PAAI', '040044'], // CIK 894871 Paradium.AI, Inc., former EDGAR name until 2026-08-13
    ['ATEGRITY SPECIALTY HOLDINGS LLC', 'ASIC', '04681Y'], // CIK 2040491 Ategrity Specialty Insurance Co Holdings, former EDGAR name until 2025-06-11
    ['BAKKT HOLDINGS', 'BKKT', '05759B'], // CIK 1820302 Bakkt, Inc., former EDGAR name until 2026-01-20
    ['BED BATH AND BEYOND', 'NXH', '690370'], // CIK 1130713 NEIGHBORHOOD INTELLIGENCE, INC., former EDGAR name until 2026-08-14
    ['BLACKROCK FUNDING', 'BLK', '09290D'], // CIK 2012383 BlackRock, Inc., former EDGAR name until 2024-10-01
    ['BRIGHTSPHERE INVESTMENT GROUP', 'AAMI', '10948W'], // CIK 1748824 Acadian Asset Management Inc., former EDGAR name until 2024-11-14
    ['CARA THERAPEUTICS', 'TVRD', '140755'], // CIK 1346830 Tvardi Therapeutics, Inc., former EDGAR name until 2025-04-11
    ['CEA INDUSTRIES', 'BNC', '86887P'], // CIK 1482541 BNB Standard Corp, former EDGAR name until 2026-09-21
    ['CHROMADEX', 'NAGE', '171077'], // CIK 1386570 Niagen Bioscience, Inc., former EDGAR name until 2025-03-10
    ['CLEANCORE SOLUTIONS', 'ZONE', '184492'], // CIK 1956741 Zone Frontier Inc., former EDGAR name until 2026-08-20
    ['CORPORATE OFFICE PROPERTIES TRUST', 'CDP', '22002T'], // CIK 860546 COPT DEFENSE PROPERTIES, former EDGAR name until 2023-09-14
    ['CULLINAN ONCOLOGY', 'CGEM', '230031'], // CIK 1789972 Cullinan Therapeutics, Inc., former EDGAR name until 2024-04-02
    ['DIME COMMUNITY BANCSHARES', 'DCOM', '25432X'], // CIK 846617 Dime Commercial Bancshares, Inc. /NY/, former EDGAR name until 2026-05-27
    ['DOMO', 'HUCK', '257554'], // CIK 1505952 Huckleberry.ai, Inc., former EDGAR name until 2026-09-03
    ['EASTSIDE DISTILLING', 'BLNE', '277802'], // CIK 1534708 Beeline Holdings, Inc., former EDGAR name until 2025-03-11
    ['EQUITY RESIDENTIAL', 'VMRK', '29476L'], // CIK 906107 VIVMARK RESIDENTIAL, former EDGAR name until 2026-08-12
    ['EXP WORLD HOLDINGS', 'AGNT', '30212W'], // CIK 1495932 AGNT, Inc., former EDGAR name until 2026-06-01
    ['EXXON MOBIL', 'XOM', '30231G'], // holding company reorganization: XOM is CIK 2115436 ExxonMobil Holdings Corp since 2026, the old Exxon Mobil Corp is CIK 34088
    ['EYEPOINT PHARMACEUTICALS', 'EYPT', '30233G'], // CIK 1314102 EyePoint, Inc., former EDGAR name until 2025-12-08
    ['EZFILL HOLDINGS', 'NXXT', '652941'], // CIK 1817004 NEXTNRG, INC., former EDGAR name until 2025-02-14
    ['FORTUNE BRANDS HOME AND SECURITY', 'FBIN', '34964C'], // CIK 1519751 Fortune Brands Innovations, Inc., former EDGAR name until 2022-12-14
    ['FRANKLIN RESOURCES', 'BEN', '354613'], // CIK 38777 FRANKLIN TEMPLETON INC, former EDGAR name until 2026-08-14
    ['FREYR BATTERY', 'TE', '35834F'], // CIK 1992243 T1 Energy Inc., former EDGAR name until 2025-02-14
    ['GALLAGHER ARTHUR J AND', 'AJG', '363576'], // CIK 354190 Arthur J. Gallagher & Co., former EDGAR name until 2019-08-14
    ['GRAINGER WW', 'GWW', '384802'], // CIK 277135 W.W. GRAINGER, INC., former EDGAR name until 2019-10-15
    ['GRAY TELEVISION', 'GTN', '389375'], // CIK 43196 GRAY MEDIA, INC, former EDGAR name until 2025-02-24
    ['GREAT AJAX', 'RPT', '38983D'], // CIK 1614806 Rithm Property Trust Inc., former EDGAR name until 2024-11-13
    ['GREENIDGE GENERATION HOLDINGS', 'VIP', '39531G'], // CIK 1844971 Vulcan Infrastructure & Power Inc., former EDGAR name until 2026-07-09
    ['HANNON ARMSTRONG SUSTAINABLE INFRASTRUCTURE CAPITAL', 'HASI', '41068X'], // CIK 1561894 HA Sustainable Infrastructure Capital, Inc., former EDGAR name until 2024-07-02
    ['HARTFORD FINANCIAL SERVICES GROUP', 'HIG', '416515'], // CIK 874766 HARTFORD INSURANCE GROUP, INC., former EDGAR name until 2025-01-30
    ['HELIX ENERGY SOLUTIONS GROUP', 'HOS', '42330P'], // CIK 866829 HORNBECK OFFSHORE SERVICES, INC., former EDGAR name until 2026-08-31
    ['HYSTER YALE MATERIALS HANDLING', 'HY', '449172'], // CIK 1173514 HYSTER-YALE, INC., former EDGAR name until 2024-05-30
    ['IAC', 'PPLI', '44891N'], // CIK 1800227 People Inc, former EDGAR name until 2026-06-02
    ['IDENTIV', 'INVE', '45170X'], // CIK 1036044 INVE Technologies, Inc., former EDGAR name until 2026-08-25
    ['IRHYTHM TECHNOLOGIES', 'IRTC', '450056'], // CIK 1388658 iRhythm Holdings, Inc., former EDGAR name until 2026-01-12
    ['ISSUER DIRECT', 'ACCS', '46520M'], // CIK 843006 ACCESS Newswire Inc., former EDGAR name until 2025-01-16
    ['JANOVER', 'DFDV', '47100L'], // CIK 1805526 DeFi Development Corp., former EDGAR name until 2025-04-15
    ['JOHN BEAN TECHNOLOGIES', 'JBTM', '477839'], // CIK 1433660 JBT MAREL Corp, former EDGAR name until 2024-12-20
    ['LENDINGCLUB', 'HAPN', '52603A'], // CIK 1409970 Happen, Inc., former EDGAR name until 2026-06-18
    ['LIXTE BIOTECHNOLOGY HOLDINGS', 'NMAD', '539319'], // CIK 1335105 NOMAD POWER SOLUTIONS, INC., former EDGAR name until 2026-07-02
    ['MKS INSTRUMENTS', 'MKSI', '55306N'], // CIK 1049502 MKS INC, former EDGAR name until 2025-05-15
    ['MONTANA TECHNOLOGIES', 'AIRJ', '612160'], // CIK 1855474 AirJoule Technologies Corp., former EDGAR name until 2024-10-21
    ['MULTIPLAN', 'CTEV', '62548M'], // CIK 1793229 Claritev Corp, former EDGAR name until 2025-02-07
    ['NEWPARK RESOURCES', 'NPKI', '651718'], // CIK 71829 NPK International Inc., former EDGAR name until 2024-12-03
    ['ONCOLOGY INSTITUTE', 'STLN', '68236X'], // CIK 1799191 Starling Oncology, Inc., former EDGAR name until 2026-08-03
    ['OREILLY AUTOMOTIVE', 'ORLY', '67103H'], // CIK 898173 O REILLY AUTOMOTIVE INC, former EDGAR name until 1998-04-10
    ['ORION OFFICE REIT', 'ONL', '68629Y'], // CIK 1873923 Orion Properties Inc., former EDGAR name until 2025-03-07
    ['PALTALK', 'IPM', '69764K'], // CIK 1355839 INTELLIGENT PROTECTION MANAGEMENT CORP., former EDGAR name until 2025-01-02
    ['PARAMOUNT SKYDANCE', 'SKYD', '69932A'], // CIK 2041610 Skydance Corp, former EDGAR name until 2026-10-06
    ['PIEDMONT OFFICE REALTY TRUST', 'PDM', '720190'], // CIK 1042776 Piedmont Realty Trust, Inc., former EDGAR name until 2025-06-02
    ['PIERIS PHARMACEUTICALS', 'PVLA', '697947'], // CIK 1583648 PALVELLA THERAPEUTICS, INC., former EDGAR name until 2024-12-12
    ['PLUS THERAPEUTICS', 'CNSY', '72941H'], // CIK 1095981 CERENOME, INC., former EDGAR name until 2026-07-01
    ['RUMBLE', 'RUM', '78137L'], // CIK 1830081 RUM Group Inc., former EDGAR name until 2026-06-17
    ['SCHWEITZER MAUDUIT INTERNATIONAL', 'MATV', '808541'], // CIK 1000623 Mativ Holdings, Inc., former EDGAR name until 2022-07-01
    ['SEQLL', 'CIRC', '048592'], // CIK 1605888 CIRCLE8 GROUP INC, former EDGAR name until 2024-06-06
    ['SHOE CARNIVAL', 'SHOE', '824889'], // CIK 895447 SHOE STATION GROUP INC, former EDGAR name until 2026-06-11
    ['TANGER FACTORY OUTLET CENTERS', 'SKT', '875465'], // CIK 899715 TANGER INC., former EDGAR name until 2023-11-15
    ['TECNOGLASS', 'TGLS', '87877F'], // CIK 1534675 Tecnoglass Holdings Inc., former EDGAR name until 2026-07-07
    ['TEMPUR SEALY INTERNATIONAL', 'SGI', '88023U'], // CIK 1206264 SOMNIGROUP INTERNATIONAL INC., former EDGAR name until 2025-02-14
    ['TEVOGEN BIO HOLDINGS', 'TVGN', '88165K'], // CIK 1860871 Tevogen Inc., former EDGAR name until 2026-07-30
    ['TORO COMBINECO', 'TTGT', '87874R'], // CIK 2018064 TechTarget, Inc., former EDGAR name until 2024-11-20
    ['VIAD', 'PRSU', '92552R'], // CIK 884219 Pursuit Attractions & Hospitality, Inc., former EDGAR name until 2024-12-31
    ['WELLGISTICS HEALTH', 'MEDS', '949503'], // CIK 2030763 DataMeds AI, Inc., former EDGAR name until 2026-07-21
    ['ZOOM VIDEO COMMUNICATIONS', 'ZM', '98980L'], // CIK 1585521 Zoom Communications, Inc., former EDGAR name until 2024-11-12
    ['ZYMEWORKS DELAWARE', 'ZYME', '98985Y'], // CIK 1937653 Zymeworks Inc., former EDGAR name until 2022-10-13
  ];
}

/** Nasdaq Trader symbol directories: Nasdaq listings, and NYSE, NYSE American, NYSE Arca, Cboe and IEX listings. */
export function nportUsListingsUrls(): string[] {
  return ['https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt', 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt'];
}

/**
 * The Nasdaq Trader symbol directories (the texts of `nportUsListingsUrls()`, in any order) as U.S.-listed symbol -> security
 * name; test issues and ETFs left out, CQS class dots as SEC dashes (`BRK.B` -> `BRK-B`). An issuer listed under several
 * symbols (Liberty Global LBTYA, LBTYB, LBTYK) also gets the entry `\u0000<name key>` -> its symbols, which `nportUsListed` reads
 * to require the share class. null unless every text is a whole directory (a header with Security Name and the File Creation
 * Time footer), so a failed or cut download changes nothing.
 */
export function parseUsListings(texts: ReadonlyArray<string>): Map<string, string> | null {
  const listings = new Map<string, string>();
  if (!texts.length) return null;
  for (let t = 0; t < texts.length; t++) {
    const lines = String(texts[t] === null || texts[t] === undefined ? '' : texts[t]).split(/\r?\n/).filter((line) => line.trim());
    const header = (lines[0] || '').split('|').map((cell) => cell.trim().toUpperCase());
    const nameAt = header.indexOf('SECURITY NAME'), testAt = header.indexOf('TEST ISSUE'), etfAt = header.indexOf('ETF');
    if (nameAt < 0 || !/^FILE CREATION TIME/i.test(lines[lines.length - 1] || '')) return null;
    for (let i = 1; i < lines.length - 1; i++) {
      const cells = lines[i].split('|');
      const symbol = String(cells[0] || '').trim().toUpperCase().replace(/[./ ]/g, '-');
      if (!symbol || String(cells[testAt] || '').trim() === 'Y' || String(cells[etfAt] || '').trim() === 'Y' || listings.has(symbol)) continue;
      listings.set(symbol, String(cells[nameAt] || '').trim());
    }
  }
  const issuers = new Map<string, string[]>();
  const loose = new Map<string, string[]>();
  listings.forEach((name, symbol) => {
    const key = nportNameKey(nportIssuerName(name));
    if (key) issuers.set(key, (issuers.get(key) || []).concat(symbol));
    const looseKey = nportLooseKey(nportIssuerName(name));
    if (looseKey && nportListedCommon(name)) loose.set(looseKey, (loose.get(looseKey) || []).concat(symbol));
  });
  issuers.forEach((symbols, key) => { if (symbols.length > 1) listings.set(`\u0000${key}`, symbols.join(' ')); });
  loose.forEach((symbols, looseKey) => listings.set(`\u0001${looseKey}`, symbols.join(' ')));
  return listings;
}

/** Is a symbol directory security name a company's own common or ordinary shares (not preferred, depositary, notes, warrants, units, rights)? */
function nportListedCommon(name: string): boolean {
  return !/\bDEPOSITARY\b|\bADSS?\b|\bADRS?\b|\bREGISTRY\b|\bPREFERRED\b|\bPREF\b|\bPFD\b|\bNOTES?\b|\bDEBENTURES?\b|\bWARRANTS?\b|\bUNITS?\b|\bRIGHTS?\b|%|\bDUE\s+\d{4}\b|\bPERPETUAL\b|\bCUMULATIVE\b|\bSUBORDINATED\b|\bTRUST\s+(?:SECURITIES|CERTIFICATES)\b|\bETNS?\b|\bEXCHANGE[- ]TRADED\b/i.test(name);
}

/** The share class a name or title states (`Class C`, `CL C`, `Series A`, `LIBERTY GLOBAL-C`), '' for none. */
function nportShareClass(...texts: unknown[]): string {
  for (let i = 0; i < texts.length; i++) {
    const text = String(texts[i] === null || texts[i] === undefined ? '' : texts[i]);
    const match = /\b(?:CLASS|CL|SERIES|SER)\.?\s+([A-Z])\b/i.exec(text) || /[A-Z]-\s?([A-Z])(?:\s|$)/i.exec(text);
    if (match) return match[1].toUpperCase();
  }
  return '';
}

/** Both symbol directories through the brand's `getText`, null when one fails (`parseUsListings`); load once per run. */
export async function readUsListings(getText: (url: string, label: string) => Promise<string>): Promise<Map<string, string> | null> {
  try {
    return parseUsListings(await Promise.all(nportUsListingsUrls().map((url) => getText(url, `Nasdaq Trader ${url.replace(/^.*\//, '')}`))));
  } catch {
    return null;
  }
}

/** A security or sheet name without its share description: `Accenture plc Class A Ordinary Shares (Ireland)` -> `Accenture plc`. */
function nportIssuerName(value: unknown): string {
  return String(value === null || value === undefined ? '' : value).split(' - ')[0]
    .replace(/\s+(?:\(|(?:CLASS|SERIES)\s+[A-Z]\b|COMMON\b|ORDINARY\b|SUBORDINATE\b|SUB\.?\s+VOT|(?:LIMITED|RESTRICTED)\s+VOTING\b|VOTING\b|SHARES?\b|STOCK\b|AMERICAN\s+DEPOSITARY\b|TRADING\s+UNDER\b)[\s\S]*$/i, '');
}

/**
 * Is `ticker` the company's own U.S. listing? The Nasdaq Trader directories (`parseUsListings`) list it under the same company
 * (same name key, or one key the start of the other: `BUNGE GLOBAL` and the directory's `BUNGE`, a name cut short after two words
 * or more: `CHECK POINT SOFTWARE TECH`), and not as depositary or New York registry shares, which are another security than
 * the foreign line (Shell's SHEL ADR, ASML's New York shares). When the issuer has several listed classes, the name or title
 * must state the listed class (Liberty Latin America Class C is LILAK, not LILA). False without listings. Callers check that
 * the line trades in U.S. dollars: a Toronto or London line of the same company in its own currency never gets the U.S. ticker.
 */
export function nportUsListed(listings: Map<string, string> | null, ticker: string, name: unknown, title: unknown = ''): boolean {
  if (!listings) return false;
  const listed = listings.get(String(ticker).trim().toUpperCase().replace(/[./ ]/g, '-'));
  if (listed === undefined || /\bDEPOSITARY\b|\bADSS?\b|\bADRS?\b|\bREGISTRY\b/i.test(listed)) return false;
  const a = nportNameKey(nportIssuerName(listed)), b = nportNameKey(nportIssuerName(name));
  if (!a || !b) return false;
  const short = a.length < b.length ? a : b, long = a.length < b.length ? b : a;
  if (a !== b && !(short.length >= 4 && long.indexOf(`${short} `) === 0) && !(short.split(' ').length >= 2 && long.indexOf(short) === 0)) return false;
  const listedClass = nportShareClass(listed);
  return !listedClass || !listings.has(`\u0000${a}`) || nportShareClass(name, title) === listedClass;
}

/**
 * Exchange tickers for the positions, in their order ('' for none). A ticker is given only to a common-stock row (assetCat
 * EC; a preferred EP, a CVR, right, warrant or escrow line gets none, a name match would give it the issuer's common ticker):
 * - U.S. ISIN or none, traded in USD (or with no currency): the filer's own `<ticker value>`, else the SEC issuer-name table
 *   (`names`) when the row has a CUSIP or a U.S. ISIN, else a renamed issuer (`nportRenamedIssuers`)
 * - foreign ISIN (Linde IE, NXP NL, IMAX CA): only traded in USD and only when the symbol directories (`listings`,
 *   `parseUsListings`) confirm the filer's or the name-matched ticker for the same company (`nportUsListed`); a local line in
 *   another currency, and every foreign row without listings, gets none
 * A ticker that lands on two different securities (Alphabet A and C, an ordinary share and its ADR) is dropped from the
 * name-matched rows; when the filer itself gave it to two securities it is dropped from all of them. Rows still without a
 * ticker get the second, looser name match (`nportLooseTickers`), which never changes a ticker given here. Bonds, cash, funds
 * and derivatives stay identifier-keyed.
 */
export function nportTickers(positions: ReadonlyArray<NportPosition>, names: Map<string, string> | null = null, listings: Map<string, string> | null = null): string[] {
  const fromFiler: boolean[] = [];
  const secTickers = new Set<string>();
  if (names) names.forEach((ticker, key) => { if (key.charAt(0) !== '\u0001') secTickers.add(ticker); });
  const renames = nportRenamedIssuers();
  const renamed = (position: NportPosition, key: string): string => {
    const issuer = (position.cusip || (/^US[0-9A-Z]{10}$/.test(position.isin) ? position.isin.slice(2, 11) : '')).slice(0, 6);
    const hit = renames.filter((entry) => entry[0] === key && entry[2] === issuer && secTickers.has(entry[1]))[0];
    return hit ? hit[1] : '';
  };
  const tickers = positions.map((position, index) => {
    fromFiler[index] = false;
    const equity = position.assetCat === 'EC' && !position.derivative && !nportIsRight(position);
    const foreign = Boolean(position.isin) && position.isin.slice(0, 2) !== 'US';
    const usd = foreign ? position.currency === 'USD' && Boolean(listings) : !position.currency || position.currency === 'USD';
    if (!equity || !usd) return '';
    const filer = /^[A-Z][A-Z0-9.-]{0,9}$/.test(position.ticker) ? position.ticker : '';
    const key = nportNameKey(position.name);
    const named = names && (/^[0-9A-Z]{9}$/.test(position.cusip) || /^[A-Z]{2}[0-9A-Z]{10}$/.test(position.isin)) ? names.get(key) || names.get(key.replace(/ CL [A-Z]$/, '')) || '' : '';
    if (!foreign) {
      fromFiler[index] = Boolean(filer);
      return filer || named || (names ? renamed(position, key) : '');
    }
    if (filer && nportUsListed(listings, filer, position.name, position.title)) {
      fromFiler[index] = true;
      return filer;
    }
    return named && nportUsListed(listings, named, position.name, position.title) ? named : '';
  });
  const securities = new Map<string, { keys: string[]; filer: string[] }>();
  tickers.forEach((ticker, index) => {
    if (!ticker) return;
    const position = positions[index];
    const key = position.cusip || position.isin || position.other || nportNameKey(position.name);
    const seen = securities.get(ticker) || { keys: [], filer: [] };
    if (seen.keys.indexOf(key) < 0) seen.keys.push(key);
    if (fromFiler[index] && seen.filer.indexOf(key) < 0) seen.filer.push(key);
    securities.set(ticker, seen);
  });
  const exact = tickers.map((ticker, index) => {
    const seen = ticker ? securities.get(ticker) : undefined;
    if (!seen || seen.keys.length < 2) return ticker;
    return seen.filer.length === 1 && fromFiler[index] ? ticker : '';
  });
  return nportLooseTickers(positions, exact, names, listings);
}

/**
 * The second name match (open-items etfs Q35) for the common-stock rows `nportTickers` left without a ticker; the tickers it
 * already gave never change. The row's loose key (`nportLooseKey`) must name one company: in the SEC table (`\u0001` entries of
 * `parseSecCompanyNames`, one CIK) and/or in the symbol directories (`\u0001` entries of `parseUsListings`, common shares only),
 * and when both know the key they must agree on the company. Of that company's tickers only its listed common shares count
 * (with one SEC ticker and no listing, that ticker); several of them (Fox, Lennar, Zillow) need the class the row states in its
 * name or title, matched to the listed security name, else no ticker. A foreign ISIN needs the directory listing of the same
 * key (its own U.S. shares, never depositary ones). A ticker that a row of `exact` holds for another security, or that this pass
 * finds for two securities, is dropped.
 */
function nportLooseTickers(positions: ReadonlyArray<NportPosition>, exact: string[], names: Map<string, string> | null, listings: Map<string, string> | null): string[] {
  if (!names) return exact;
  const companyOf = new Map<string, string>();
  names.forEach((tickers, key) => { if (key.charAt(0) === '\u0001' && tickers) tickers.split(' ').forEach((ticker) => companyOf.set(ticker, key)); });
  const securityOf = (position: NportPosition): string => position.cusip || position.isin || position.other || nportNameKey(position.name);
  const listedClass = (symbol: string): string => nportShareClass(listings ? listings.get(symbol) : '');
  const found = positions.map((position, index) => {
    if (exact[index] || position.assetCat !== 'EC' || position.derivative || nportIsRight(position)) return '';
    const foreign = Boolean(position.isin) && position.isin.slice(0, 2) !== 'US';
    if (foreign ? position.currency !== 'USD' || !listings : position.currency && position.currency !== 'USD') return '';
    if (!/^[0-9A-Z]{9}$/.test(position.cusip) && !/^[A-Z]{2}[0-9A-Z]{10}$/.test(position.isin)) return '';
    const key = nportLooseKey(position.name);
    if (!key) return '';
    const sec = names.get(`\u0001${key}`);
    const listed = listings ? listings.get(`\u0001${key}`) : undefined;
    if (sec === '' || (sec === undefined && listed === undefined) || (foreign && !listed)) return '';
    const listedSymbols = listed ? listed.split(' ') : [];
    // the company: the SEC entry of the key, else the one SEC entry every listed symbol of the key belongs to
    const company = sec !== undefined ? `\u0001${key}` : companyOf.get(listedSymbols[0]) || '';
    if (!company || listedSymbols.some((symbol) => companyOf.get(symbol) !== company)) return '';
    const tickers = String(names.get(company) || '').split(' ').filter(Boolean);
    const common = tickers.filter((ticker) => listings && listings.has(ticker) && nportListedCommon(String(listings.get(ticker))));
    const candidates = common.length ? common : tickers.length === 1 && !foreign ? tickers : [];
    if (foreign && candidates.some((ticker) => listedSymbols.indexOf(ticker) < 0)) return '';
    const wanted = nportShareClass(position.name, position.title);
    if (candidates.length === 1) return !wanted || !listings || !listings.has(candidates[0]) || !listedClass(candidates[0]) || listedClass(candidates[0]) === wanted ? candidates[0] : '';
    const classed = wanted ? candidates.filter((ticker) => listedClass(ticker) === wanted) : [];
    return classed.length === 1 ? classed[0] : '';
  });
  const taken = new Map<string, string[]>();
  exact.forEach((ticker, index) => { if (ticker) taken.set(ticker, (taken.get(ticker) || []).concat(securityOf(positions[index]))); });
  found.forEach((ticker, index) => {
    if (!ticker) return;
    const seen = taken.get(ticker) || [];
    if (seen.indexOf(securityOf(positions[index])) < 0) taken.set(ticker, seen.concat(securityOf(positions[index])));
  });
  return exact.map((ticker, index) => ticker || (found[index] && (taken.get(found[index]) || []).length === 1 ? found[index] : ''));
}

/** The browse-edgar Atom feed of one series' NPORT-P filings. */
export function nportSeriesFeedUrl(seriesId: string, count = 10): string {
  return `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(String(seriesId).toUpperCase())}&type=NPORT-P&dateb=&owner=include&count=${count}&output=atom`;
}

/** The registrant's submissions JSON (report periods of its recent filings). */
export function nportSubmissionsUrl(cik: string): string {
  return `https://data.sec.gov/submissions/CIK${`0000000000${Number(String(cik).replace(/\D/g, '')) || 0}`.slice(-10)}.json`;
}

/** primary_doc.xml of a filing in the registrant's own folder. Throws without a registrant CIK: the accession prefix is the filer agent. */
export function nportDocumentUrl(registrantCik: string, accession: string): string {
  const cik = Number(String(registrantCik).replace(/\D/g, ''));
  if (!cik) throw new Error(`N-PORT ${accession}: no registrant CIK (the accession prefix is the filer agent, never used as the folder)`);
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${String(accession).replace(/-/g, '')}/primary_doc.xml`;
}

/** NPORT-P entries of a browse-edgar Atom feed (amendments and other forms skipped), with the registrant CIK of the filing link. */
export function parseNportFeed(atom: string): NportCandidate[] {
  const out: NportCandidate[] = [];
  const entries = /<entry>([\s\S]*?)<\/entry>/gi;
  let entry: RegExpExecArray | null;
  while ((entry = entries.exec(String(atom === null || atom === undefined ? '' : atom))) !== null) {
    const body = entry[1];
    const form = (nportTag(body, 'filing-type') || nportAttr(body, 'category', 'term')).toUpperCase();
    const accession = nportTag(body, 'accession-number');
    if (form !== 'NPORT-P' || !/^\d{10}-\d{2}-\d{6}$/.test(accession)) continue;
    const folder = /\/Archives\/edgar\/data\/(\d+)\//i.exec(nportTag(body, 'filing-href'));
    out.push({ accession, filed: nportIso(nportTag(body, 'filing-date')), period: nportIso(nportTag(body, 'period')), cik: folder ? folder[1] : '' });
  }
  return out;
}

/** NPORT-P filings of a registrant's submissions JSON (`filings.recent`), with report periods; the registrant is the JSON's own CIK. */
export function parseNportSubmissions(payload: unknown): NportCandidate[] {
  const record = (payload && typeof payload === 'object' ? payload : {}) as { cik?: unknown; filings?: { recent?: Record<string, unknown> } };
  const recent = record.filings && record.filings.recent ? record.filings.recent : {};
  const column = (name: string): unknown[] => (Array.isArray(recent[name]) ? (recent[name] as unknown[]) : []);
  const forms = column('form'), accessions = column('accessionNumber'), filed = column('filingDate'), periods = column('reportDate');
  const cik = String(record.cik === null || record.cik === undefined ? '' : record.cik).replace(/\D/g, '');
  const out: NportCandidate[] = [];
  for (let i = 0; i < forms.length; i++) {
    const accession = String(accessions[i] === null || accessions[i] === undefined ? '' : accessions[i]);
    if (String(forms[i]).toUpperCase() !== 'NPORT-P' || !/^\d{10}-\d{2}-\d{6}$/.test(accession)) continue;
    out.push({ accession, filed: nportIso(filed[i]), period: nportIso(periods[i]), cik });
  }
  return out;
}

/**
 * Candidates newest report period first, then newest filing: a late filing for an older period never wins. A missing
 * period is taken from `known` (the registrant's submissions) by accession; candidates still without one go last.
 */
export function nportNewestFirst(candidates: ReadonlyArray<NportCandidate>, known: ReadonlyArray<NportCandidate> = []): NportCandidate[] {
  const periods = new Map<string, string>();
  for (let i = 0; i < known.length; i++) if (known[i].period) periods.set(known[i].accession, known[i].period);
  return candidates
    .map((candidate) => (candidate.period ? candidate : { ...candidate, period: periods.get(candidate.accession) || '' }))
    .sort((a, b) => (a.period && b.period ? b.period.localeCompare(a.period) : a.period ? -1 : b.period ? 1 : 0) || b.filed.localeCompare(a.filed));
}

/**
 * Does the filing belong to the fund? With a series id: only the same series id. Without one: the normalized series name
 * equals the fund name, or (`loose`, reported to the caller) one contains the other. Returns the problem, or null.
 */
export function nportIdentity(filing: Pick<NportFiling, 'seriesId' | 'seriesName'>, fund: { seriesId?: string | null; name?: string | null }): { problem: string | null; loose: boolean } {
  const wantedSeries = String(fund.seriesId || '').trim().toUpperCase();
  if (wantedSeries) return { problem: filing.seriesId === wantedSeries ? null : `names series ${filing.seriesId || 'none'}, not ${wantedSeries}`, loose: false };
  const filed = nportNameKey(filing.seriesName), wanted = nportNameKey(fund.name);
  if (!filed || !wanted) return { problem: 'no series id and no fund name to match', loose: false };
  if (filed === wanted) return { problem: null, loose: false };
  if (filed.indexOf(wanted) >= 0 || wanted.indexOf(filed) >= 0) return { problem: null, loose: true };
  return { problem: `names series "${filing.seriesName}", not "${String(fund.name)}"`, loose: false };
}

/**
 * May a filing replace the published holdings? Nothing published (no rows): any dated or undated report. Otherwise only a
 * report period strictly newer than the published holdings date; both must be ISO dates (convert the brand's display
 * date first), an unknown date on either side keeps the published sheet.
 */
export function nportIsFresh(repPdDate: unknown, publishedAsOf: unknown, publishedRows: unknown): boolean {
  if (!(Number(publishedRows) > 0)) return true;
  const report = nportIso(repPdDate), published = nportIso(publishedAsOf);
  return Boolean(report && published && String(publishedAsOf).trim().length === 10 && report > published);
}

export type NportRead = { filing: NportFiling; candidate: NportCandidate; url: string; loose: boolean } | { problem: string };

/**
 * The newest N-PORT-P filing of one fund, or why there is none. Candidates: the series' Atom feed (when a series id is known;
 * an empty feed means no filing yet) with periods from the registrant's submissions, else (no series id, or the feed failed)
 * the registrant's NPORT-P filings themselves; newest period first.
 * Documents are read until one passes the identity check (at most `maxDocuments`); that newest own filing is returned only
 * when it is fresh against the published holdings (`published.asOf` ISO, `published.rows`). Errors of the optional
 * submissions request are tolerated; others come back as `problem`. `cache` (one Map per run) keeps the submissions and
 * the parsed documents, so funds of one registrant share requests.
 */
export async function readNportHoldings(
  fund: { ticker: string; cik: string; seriesId?: string | null; name?: string | null },
  published: { asOf?: unknown; rows?: unknown },
  getText: (url: string, label: string) => Promise<string>,
  options: { maxDocuments?: number; cache?: Map<string, unknown> } = {},
): Promise<NportRead> {
  const cache = options.cache || new Map<string, unknown>();
  const once = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
    if (!cache.has(key)) cache.set(key, load().catch((error: unknown) => { cache.delete(key); throw error; }));
    return (await cache.get(key)) as T;
  };
  const cik = String(fund.cik || '').replace(/\D/g, '');
  if (!Number(cik)) return { problem: `${fund.ticker}: no registrant CIK` };
  let known: NportCandidate[] = [];
  try {
    known = await once(`submissions:${Number(cik)}`, async () => parseNportSubmissions(JSON.parse(await getText(nportSubmissionsUrl(cik), `${fund.ticker} N-PORT periods`))));
  } catch {
    known = [];
  }
  // null: no series feed (no series id, or the feed failed), so the registrant's own NPORT-P filings are scanned instead
  let candidates: NportCandidate[] | null = null;
  try {
    if (fund.seriesId) candidates = parseNportFeed(await getText(nportSeriesFeedUrl(fund.seriesId), `${fund.ticker} N-PORT filings`));
  } catch (error) {
    if (!known.length) return { problem: `${fund.ticker}: N-PORT filings unavailable (${error instanceof Error ? error.message : String(error)})` };
  }
  const sorted = nportNewestFirst(candidates || known, known);
  if (!sorted.length) return { problem: `${fund.ticker}: no NPORT-P filing yet` };
  const limit = Math.max(1, options.maxDocuments || (candidates ? 3 : 12));
  const misses: string[] = [];
  for (let i = 0; i < sorted.length && i < limit; i++) {
    const candidate = sorted[i];
    const url = nportDocumentUrl(Number(candidate.cik) ? candidate.cik : cik, candidate.accession);
    let filing: NportFiling;
    try {
      filing = await once(`document:${url}`, async () => parseNportFiling(await getText(url, `${fund.ticker} N-PORT ${candidate.accession}`)));
    } catch (error) {
      misses.push(`${candidate.accession} unreadable (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }
    const identity = nportIdentity(filing, fund);
    if (identity.problem) {
      misses.push(`${candidate.accession} ${identity.problem}`);
      continue;
    }
    if (!filing.positions.length) return { problem: `${fund.ticker}: ${candidate.accession} has no positions` };
    if (!nportIsFresh(filing.repPdDate, published.asOf, published.rows)) return { problem: `${fund.ticker}: N-PORT ${filing.repPdDate || 'undated'} is not newer than the published holdings (${String(published.asOf || 'undated')})` };
    return { filing, candidate, url, loose: identity.loose };
  }
  return { problem: `${fund.ticker}: no N-PORT-P filing of its own${misses.length ? `: ${misses.join('; ')}` : ''}` };
}
// </nport-reader>

// <calendar-dates> shared block of .claude/tools/etfs/etf-std/calendar-dates.block.ts, applied by apply-block.ts: never edit it in one repo
/**
 * A calendar date as ISO `YYYY-MM-DD`, or null. Pure text work, never `Date.parse` or local getters, so a run in Tokyo
 * publishes the same day as CI (open-items etfs ETF-H4). Accepts ISO (`2026-10-24`, with a time the date part is kept as
 * written), `2026/10/24`, U.S. `10/24/2026` and `10-24-26` (two-digit years up to 69 are 20xx), month names in either order
 * (`Oct 24, 2026`, `October 24 2026`, `Sept. 30, 2026`, `24 Oct 2026`, `24-Oct-26`), an optional weekday or `as of` in front.
 * A day that does not exist (`02/30/2026`) is null.
 */
export function calendarIso(value: unknown): string | null {
  const text = String(value === null || value === undefined ? '' : value).replace(/[\s ]+/g, ' ').trim()
    .replace(/^as of:? /i, '').replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,? /i, '');
  const year = (raw: string): number => (raw.length === 2 ? (Number(raw) <= 69 ? 2000 : 1900) + Number(raw) : Number(raw));
  const month = (raw: string): number => {
    const word = raw.toLowerCase();
    const names = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    for (let i = 0; i < names.length; i++) if (word.length >= 3 && names[i].indexOf(word) === 0) return i + 1;
    return 0;
  };
  let y = 0, m = 0, d = 0, match: RegExpExecArray | null;
  if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text)) || (match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text))) {
    y = Number(match[1]); m = Number(match[2]); d = Number(match[3]);
  } else if ((match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(text))) {
    y = year(match[3]); m = Number(match[1]); d = Number(match[2]);
  } else if ((match = /^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(text))) {
    y = Number(match[3]); m = month(match[1]); d = Number(match[2]);
  } else if ((match = /^(\d{1,2})(?:st|nd|rd|th)?[ -]([A-Za-z]{3,9})\.?,?[ -](\d{4}|\d{2})$/.exec(text))) {
    y = year(match[3]); m = month(match[2]); d = Number(match[1]);
  } else {
    return null;
  }
  const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (y < 1900 || y > 2999 || m < 1 || m > 12 || d < 1 || d > days[m - 1]) return null;
  return `${y}-${m < 10 ? '0' : ''}${m}-${d < 10 ? '0' : ''}${d}`;
}

/**
 * Is the fund at least `years` old on `asOf`? Calendar anniversary, inclusive: a fund started 2025-10-24 is one year old on
 * 2026-10-24 (a 29 February start on 1 March). Unknown or unreadable dates answer true, so a value is never dropped for want
 * of a date. The shared "younger than one year" rule: since-inception returns are annualized only from one year on.
 */
export function fundAgeAtLeast(inception: unknown, asOf: unknown, years: number): boolean {
  const start = calendarIso(inception), end = calendarIso(asOf);
  if (!start || !end) return true;
  return end >= `${Number(start.slice(0, 4)) + years}${start.slice(4)}`;
}

/**
 * The returns with every horizon the fund is too young for set to null: `horizons` maps a key of `returns` to the years it
 * needs (`{ yr1: 1, cagr3y: 3, siAnn: 1 }`). Keys that are absent or already null stay as they are; the object is copied.
 */
export function withoutYoungReturns<T extends object>(returns: T, inception: unknown, asOf: unknown, horizons: Record<string, number>): T {
  const out: Record<string, unknown> = { ...(returns as Record<string, unknown>) };
  const keys = Object.keys(horizons);
  for (let i = 0; i < keys.length; i++) {
    if (out[keys[i]] !== undefined && out[keys[i]] !== null && !fundAgeAtLeast(inception, asOf, horizons[keys[i]])) out[keys[i]] = null;
  }
  return out as T;
}
// </calendar-dates>

// <windowed-chart> shared block of .claude/tools/etfs/etf-std/windowed-chart.block.ts, applied by apply-block.ts: never edit it in one repo
export type WindowedChartDay = { date: string; close: number; adjClose: number; volume: number; adjCloseRaw?: number };
export type WindowedChartDividend = { epoch: number; amount: number };

/**
 * A HISTORY_RANGE window (`period1` N years back) never shrinks the published history, and with it the 3y, 5y, 10y and
 * since-inception returns (open-items etfs Q25; was a byte-identical copy in Fidelity, Invesco and JPMorgan). The published
 * rows older than the first fresh day are put in front of the fresh days; their Adj Close is rescaled by the ratio measured on
 * the overlapping days (Yahoo re-adjusts the whole series after each distribution). Published distributions older than the
 * window are kept as well. Returns the chart unchanged when nothing published is older, and null when the window cannot be
 * joined safely (no overlap, Close changed, inconsistent or implausible ratio): the caller then keeps the fund as published.
 * `published` rows carry `Date` (any calendarIso form), `Close`, `Adj Close`, `Volume`; distribution rows are
 * [date, amount, ...] arrays. The chart's days must be sorted by ISO date.
 */
export function mergeWindowedChart<C extends { days: WindowedChartDay[]; dividends: WindowedChartDividend[] }>(chart: C, published: ReadonlyArray<Record<string, unknown>>, publishedDistributions: ReadonlyArray<unknown> = []): C | null {
  if (!chart.days.length || !published.length) return chart;
  const firstFresh = chart.days[0].date;
  const parsed = windowedChartPublished(published, publishedDistributions);
  const rows = parsed.rows;
  const older = rows.filter((row) => row.date < firstFresh);
  if (!older.length) return chart;
  const byDate = new Map<string, { close: number; adjClose: number }>();
  for (let i = 0; i < rows.length; i++) byDate.set(rows[i].date, rows[i]);
  const adjRatios: number[] = [];
  const closeRatios: number[] = [];
  for (let i = 0; i < chart.days.length; i++) {
    const day = chart.days[i];
    const prior = byDate.get(day.date);
    if (!prior) continue;
    adjRatios.push((day.adjCloseRaw === undefined ? day.adjClose : day.adjCloseRaw) / prior.adjClose);
    if (prior.close > 0) closeRatios.push(day.close / prior.close);
  }
  if (!adjRatios.length) return null;
  const mean = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
  if (closeRatios.length && Math.abs(mean(closeRatios) - 1) > 1e-3) return null;
  if (Math.max.apply(null, adjRatios) / Math.min.apply(null, adjRatios) - 1 > 5e-3) return null;
  const measured = mean(adjRatios);
  if (measured < 0.5 || measured > 1.001) return null;
  const factor = Math.abs(measured - 1) < 1e-4 ? 1 : measured;
  const days: WindowedChartDay[] = older.map((row) => {
    const raw = row.adjClose * factor;
    return { date: row.date, close: row.close, adjClose: factor === 1 ? row.adjClose : Math.round(raw * 100) / 100, volume: row.volume, adjCloseRaw: raw };
  });
  const firstFreshEpoch = Date.UTC(Number(firstFresh.slice(0, 4)), Number(firstFresh.slice(5, 7)) - 1, Number(firstFresh.slice(8, 10))) / 1000;
  const kept = parsed.dividends.filter((dividend) => dividend.epoch < firstFreshEpoch);
  return { ...chart, days: days.concat(chart.days), dividends: kept.concat(chart.dividends.filter((dividend) => dividend.epoch >= firstFreshEpoch)) };
}

/** The usable published history rows (date order) and distributions (epoch order) of mergeWindowedChart and joinWindowedChart. */
function windowedChartPublished(published: ReadonlyArray<Record<string, unknown>>, publishedDistributions: ReadonlyArray<unknown>): { rows: Array<{ date: string; close: number; adjClose: number; volume: number }>; dividends: WindowedChartDividend[] } {
  const num = (value: unknown): number | null => {
    const text = String(value === null || value === undefined ? '' : value).replace(/[\s,$]/g, '');
    return text && Number.isFinite(Number(text)) ? Number(text) : null;
  };
  const rows: Array<{ date: string; close: number; adjClose: number; volume: number }> = [];
  for (let i = 0; i < published.length; i++) {
    const date = calendarIso(published[i].Date), close = num(published[i].Close), adjClose = num(published[i]['Adj Close']);
    if (date && close !== null && adjClose !== null && adjClose > 0) rows.push({ date, close, adjClose, volume: num(published[i].Volume) || 0 });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const dividends: WindowedChartDividend[] = [];
  for (let i = 0; i < publishedDistributions.length; i++) {
    const cells = publishedDistributions[i];
    const date = Array.isArray(cells) ? calendarIso(cells[0]) : null;
    const amount = Array.isArray(cells) ? num(cells[1]) : null;
    if (!date || amount === null || amount <= 0) continue;
    dividends.push({ epoch: Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 1000, amount });
  }
  dividends.sort((a, b) => a.epoch - b.epoch);
  return { rows, dividends };
}

/**
 * The fresh Yahoo chart of one fund settled against its published history, never null (`kept` is true only in step 3), so a
 * chart that does not join no longer fails the fund every run (2026-12-09: Franklin DVAL, MULT, USFI since 2026-10-23 and
 * Goldman-Sachs GSCZ since 2026-11-20 were locked out with their issuer data, review B2). In order:
 * 1. `mergeWindowedChart` joins it: the merged chart, no line
 * 2. listing restart: the chart starts on or before Yahoo's `firstTradeDate` (the answer is complete since the listing), every
 *    published day is older than its first day and the oldest is at most 31 days older (a pre-listing stub, GSCZ: two bars of
 *    Nov 19 and 20 2026, Yahoo lists the fund from Nov 25): the fresh chart replaces the stub
 * 3. otherwise the published history is kept (`kept: true`): the chart has only the published days (each marked with
 *    `adjCloseRaw`, as the older days of a window) and the published distributions, every other field from the fresh chart.
 *    The brand writes its published history unchanged (this chart, or its own "Yahoo skipped" path) and still publishes its
 *    fresh issuer data: never a failed fund for it
 * Steps 2 and 3 print one `[ chart     ]` line through `log` (console.warn, visible without VERBOSE); `note` is appended to the
 * step 3 line (joinWindowedChart's retry). `published` and `publishedDistributions` as in mergeWindowedChart. Synchronous: for
 * a brand helper that has no request at hand; with one, use joinWindowedChart.
 */
export function settleWindowedChart<C extends { days: WindowedChartDay[]; dividends: WindowedChartDividend[]; firstTradeDate?: number | null }>(ticker: string, chart: C, published: ReadonlyArray<Record<string, unknown>>, publishedDistributions: ReadonlyArray<unknown> = [], log: (line: string) => void = (line) => console.warn(line), note = ''): { chart: C; kept: boolean } {
  const merged = mergeWindowedChart(chart, published, publishedDistributions);
  if (merged) return { chart: merged, kept: false };
  const parsed = windowedChartPublished(published, publishedDistributions);
  const dates = parsed.rows.map((row) => row.date);
  const last = dates[dates.length - 1] ?? '';
  const epochOf = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 1000;
  const span = chart.days.length ? `${chart.days.length} days ${chart.days[0].date}..${chart.days[chart.days.length - 1].date}` : '0 days';
  const first = chart.days.length ? chart.days[0].date : '';
  const listed = typeof chart.firstTradeDate === 'number' && Number.isFinite(chart.firstTradeDate) ? new Date(chart.firstTradeDate * 1000).toISOString().slice(0, 10) : '';
  if (first && listed && first <= listed && dates.length && last < first && epochOf(first) - epochOf(dates[0]) <= 31 * 86_400) {
    log(`[ ${'chart'.padEnd(9)} ] ${ticker}: Yahoo lists the fund from ${listed}: the chart (${span}) replaces the ${dates.length} published days ${dates[0]}..${last}`);
    return { chart, kept: false };
  }
  const days: WindowedChartDay[] = parsed.rows.map((row) => ({ date: row.date, close: row.close, adjClose: row.adjClose, volume: row.volume, adjCloseRaw: row.adjClose }));
  log(`[ ${'chart'.padEnd(9)} ] ${ticker}: the chart (${span}) does not join the published history (${dates.length} days until ${last || 'none'})${note}: kept the published history, the issuer data is updated`);
  return { chart: { ...chart, days, dividends: parsed.dividends }, kept: true };
}

/**
 * settleWindowedChart with one more request first: when no fresh day is a published day, `refetch(period1)` asks again from
 * the last published day minus 10 days (epoch seconds), so the answer can overlap; the retry chart is used when it joins (one
 * `[ chart     ]` line), else the first chart is settled (listing restart or kept, the retry's outcome in the line).
 */
export async function joinWindowedChart<C extends { days: WindowedChartDay[]; dividends: WindowedChartDividend[]; firstTradeDate?: number | null }>(ticker: string, chart: C, published: ReadonlyArray<Record<string, unknown>>, publishedDistributions: ReadonlyArray<unknown> = [], refetch: ((period1: number) => Promise<C>) | null = null, log: (line: string) => void = (line) => console.warn(line)): Promise<{ chart: C; kept: boolean }> {
  const merged = mergeWindowedChart(chart, published, publishedDistributions);
  if (merged) return { chart: merged, kept: false };
  const dates = windowedChartPublished(published, []).rows.map((row) => row.date);
  const last = dates[dates.length - 1] ?? '';
  let note = '';
  if (refetch && last && !chart.days.some((day) => dates.indexOf(day.date) >= 0)) {
    const period1 = Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5, 7)) - 1, Number(last.slice(8, 10))) / 1000 - 10 * 86_400;
    const from = new Date(period1 * 1000).toISOString().slice(0, 10);
    try {
      const again = await refetch(period1);
      const joined = mergeWindowedChart(again, published, publishedDistributions);
      const span = (days: WindowedChartDay[]): string => (days.length ? `${days.length} days ${days[0].date}..${days[days.length - 1].date}` : '0 days');
      if (joined) {
        log(`[ ${'chart'.padEnd(9)} ] ${ticker}: the chart (${span(chart.days)}) did not join the published history (until ${last}); the request from ${from} joined it`);
        return { chart: joined, kept: false };
      }
      note = `, nor the request from ${from} (${span(again.days)})`;
    } catch (error) {
      note = `, the request from ${from} failed (${error instanceof Error ? error.message : String(error)})`;
    }
  }
  return settleWindowedChart(ticker, chart, published, publishedDistributions, log, note);
}

/** A Yahoo chart URL with `period1` set to the given epoch seconds (added when the URL has none): the request of joinWindowedChart's retry. */
export function windowedChartUrl(url: string, period1: number): string {
  const value = `period1=${Math.max(0, Math.floor(period1))}`;
  return /[?&]period1=\d*/.test(url) ? url.replace(/([?&])period1=\d*/, (_match: string, separator: string) => `${separator}${value}`) : `${url}${url.indexOf('?') >= 0 ? '&' : '?'}${value}`;
}
// </windowed-chart>

// <fund-selection> shared block of .claude/tools/etfs/etf-std/fund-selection.block.ts, applied by apply-block.ts: never edit it in one repo
/** An index row as far as these helpers read it: the ticker and whether it has published data (`dataFile`, null for a catalog-only row). */
export type FundSelectionRow = { ticker?: unknown; dataFile?: unknown };

function fundSelectionTicker(row: FundSelectionRow): string {
  return String(row.ticker === null || row.ticker === undefined ? '' : row.ticker).trim().toUpperCase();
}

/**
 * The tickers a TICKERS entry may name: the live catalog plus every fund with published data (closed funds included). When
 * the live catalog could not be read (`live` null) every previous index row counts, since nothing tells a real catalog-only
 * row from a stale one. A catalog-only row from an earlier mistyped TICKERS run is therefore not "known" (open-items etfs Q27).
 */
export function knownTickers(live: ReadonlyArray<string> | null, previous: ReadonlyArray<FundSelectionRow>): string[] {
  const out: string[] = [];
  const add = (ticker: string): void => { if (ticker && out.indexOf(ticker) < 0) out.push(ticker); };
  if (live) for (let i = 0; i < live.length; i++) add(String(live[i]).trim().toUpperCase());
  for (let i = 0; i < previous.length; i++) if (!live || previous[i].dataFile) add(fundSelectionTicker(previous[i]));
  return out;
}

/** Throws before any fund request when TICKERS names a fund outside `known` (see knownTickers): a clear error, nothing fetched or written. */
export function assertKnownTickers(selected: ReadonlyArray<string> | null, known: ReadonlyArray<string>, where: string): void {
  const unknown = (selected || []).map((ticker) => String(ticker).trim().toUpperCase()).filter((ticker) => ticker && known.indexOf(ticker) < 0);
  if (unknown.length) throw new Error(`TICKERS: ${unknown.join(', ')} not in ${where}; nothing was fetched or written`);
}

/**
 * The index rows without stale catalog-only rows: a row with no published data whose ticker the live catalog no longer lists
 * (an earlier mistyped TICKERS entry, a fund withdrawn before launch). Rows with data always stay; nothing is dropped when the
 * live catalog could not be read (`live` null).
 */
export function withoutStalePlaceholders<T extends FundSelectionRow>(rows: ReadonlyArray<T>, live: ReadonlyArray<string> | null): T[] {
  if (!live) return rows.slice();
  const listed = live.map((ticker) => String(ticker).trim().toUpperCase());
  return rows.filter((row) => Boolean(row.dataFile) || listed.indexOf(fundSelectionTicker(row)) >= 0);
}

/**
 * New funds of a run (open-items etfs Q28): `published` - first published in this run (the previous index had no row for it,
 * or only a catalog-only one), so a fund whose first read failed is announced when it finally succeeds; `pending` - new in the
 * catalog this run but not published yet. Nothing is reported on a first run (empty previous index).
 */
export function newFundsReport(previous: ReadonlyArray<FundSelectionRow>, next: ReadonlyArray<FundSelectionRow>): { published: string[]; pending: string[] } {
  const report = { published: [] as string[], pending: [] as string[] };
  if (!previous.length) return report;
  const before = new Map<string, boolean>();
  for (let i = 0; i < previous.length; i++) before.set(fundSelectionTicker(previous[i]), Boolean(previous[i].dataFile));
  for (let i = 0; i < next.length; i++) {
    const ticker = fundSelectionTicker(next[i]);
    if (!ticker || before.get(ticker)) continue;
    if (next[i].dataFile) report.published.push(ticker);
    else if (!before.has(ticker)) report.pending.push(ticker);
  }
  report.published.sort();
  report.pending.sort();
  return report;
}

/** The log and step-summary lines of a newFundsReport: `NEW FUNDS: A, B` and `NEW FUNDS (not published yet): C`; none when empty. */
export function newFundsLines(report: { published: ReadonlyArray<string>; pending: ReadonlyArray<string> }): string[] {
  const lines: string[] = [];
  if (report.published.length) lines.push(`NEW FUNDS: ${report.published.join(', ')}`);
  if (report.pending.length) lines.push(`NEW FUNDS (not published yet): ${report.pending.join(', ')}`);
  return lines;
}
// </fund-selection>

// <range-52w> shared block of .claude/tools/etfs/etf-std/range-52w.block.ts, applied by apply-block.ts: never edit it in one repo
export type Range52w = {
  week52Low: number | null; week52High: number | null; range52w: number | null; range52wClose: number | null; range52wAsOf: string | null;
  range52wSince: string | null; range52wBasis: string | null;
};

/**
 * The price columns of a history sheet, tried in this order: the market close first, NAV only when no market price is
 * published. A function, not a const: the block sits at the end of update-data.ts, after the top-level `await main()`.
 */
export function range52wColumns(): string[] {
  return ['Close', 'Market Price', 'NAV', 'NAV per Share'];
}

/** The split-adjusted 1Y range of one fund in ranges.json (price-ranges block) */
export type Range52wAdjusted = { asOf: string; close: number; low: number; high: number };

/** The 1Y window of `ticker` in a parsed ranges.json; null without the file, the entry or a full year of bars */
export function range52wAdjusted(doc: unknown, ticker: unknown): Range52wAdjusted | null {
  const file = doc && typeof doc === 'object' ? (doc as { windows?: unknown; ranges?: unknown }) : {};
  const at = Array.isArray(file.windows) ? file.windows.indexOf('1Y') : -1;
  const ranges = file.ranges && typeof file.ranges === 'object' ? (file.ranges as Record<string, unknown>) : {};
  const entry = typeof ticker === 'string' && Object.prototype.hasOwnProperty.call(ranges, ticker) ? (ranges[ticker] as Record<string, unknown> | null) : null;
  if (at < 0 || !entry || !Array.isArray(entry.low) || !Array.isArray(entry.high)) return null;
  const asOf = calendarIso(entry.asOf), close = entry.close, low: unknown = entry.low[at], high: unknown = entry.high[at];
  if (!asOf || typeof close !== 'number' || typeof low !== 'number' || typeof high !== 'number' || !(close > 0 && low > 0 && high >= low)) return null;
  return { asOf, close, low, high };
}

/** The seven `metrics` keys of the 52-week range, all null: a catalog-only row and a fund without history carry this. */
export function range52wEmpty(): Range52w {
  return { week52Low: null, week52High: null, range52w: null, range52wClose: null, range52wAsOf: null, range52wSince: null, range52wBasis: null };
}

/**
 * The 52-week range from the closes of a fund's published history sheet (owner, 2026-10-29: closes, not intraday highs and
 * lows; no extra requests). `headers` are the sheet headers, `rows` objects keyed by header or arrays in header order.
 * - Price column: the first of range52wColumns() with at least two numeric values (`$1,234.50` reads as 1234.5); the date
 *   column is `Date`, else `As Of`, else the first header. Dates go through calendarIso, so every published format works
 * - Window: the last dated close and every close up to 52 weeks (364 days) before it. `week52Low` and `week52High` are the
 *   lowest and highest close of the window, `range52w` the position of the last close between them in percent
 *   (0 = at the low, 100 = at the high, 2 decimals). The last close is part of the window, so it never falls outside;
 *   `range52wClose` and `range52wAsOf` are that close and its date (it can differ from the row's closePrice source)
 * - A fund with less than 52 weeks of history gets the range since its first published close, and `range52wSince` names
 *   that date (owner: "alternative" - the range since launch with a note); a full window has `range52wSince: null`
 * - `range52wBasis` names the column used. Fewer than two closes give range52wEmpty(); a flat window (high = low) keeps
 *   low and high but `range52w: null`, never a made-up 0 or 50
 * - Splits (review B-7, IWF 4 for 1 in October 2025): a provider history keeps the prices before a split as they were, so
 *   the window mixes two scales. `adjusted` is the split-adjusted 1Y range of ranges.json (range52wAdjusted); it is asked
 *   only when two neighbour closes of the window differ 1.4 times or more. The same low and high there (within 1.2 times):
 *   a real price move, the history stays. Else its close is on the scale of the last close and at most 14 days away: the
 *   whole range, close and date come from it (basis `Close`). Else (no entry, a fund under a year old, or on the split day
 *   an entry from before the split): a jump of more than 3 times leaves the days on the scale of the last close
 *   (onOneScale, review B-21) and `range52wSince` names the first of them; a jump of 1.8 times or more that is still there
 *   (a split of 2 for 1 and up) makes low, high and position null, never a mix, and the close and its date stay; a
 *   smaller one is left as a real move (young leveraged funds)
 */
export function range52wMetrics(headers: string[], rows: unknown[], adjusted?: Range52wAdjusted | null): Range52w {
  const list = Array.isArray(headers) ? headers.map((h) => String(h)) : [];
  const dateHeader = list.indexOf('Date') >= 0 ? 'Date' : list.indexOf('As Of') >= 0 ? 'As Of' : list[0];
  const cell = (row: unknown, header: string): unknown => {
    if (Array.isArray(row)) return row[list.indexOf(header)];
    return row && typeof row === 'object' ? (row as Record<string, unknown>)[header] : undefined;
  };
  const price = (value: unknown): number | null => {
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
    const text = String(value === null || value === undefined ? '' : value).replace(/[$,\s]/g, '');
    if (!/^\d+(\.\d+)?$/.test(text)) return null;
    const number = Number(text);
    return number > 0 ? number : null;
  };
  const all = Array.isArray(rows) ? rows : [], columns = range52wColumns();
  for (let c = 0; c < columns.length; c++) {
    const column = columns[c];
    if (list.indexOf(column) < 0 || !dateHeader) continue;
    const points: Array<{ date: string; close: number }> = [];
    for (let i = 0; i < all.length; i++) {
      const date = calendarIso(cell(all[i], dateHeader)), close = price(cell(all[i], column));
      if (date && close !== null) points.push({ date, close });
    }
    if (points.length < 2) continue;
    points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const last = points[points.length - 1];
    const end = Date.UTC(Number(last.date.slice(0, 4)), Number(last.date.slice(5, 7)) - 1, Number(last.date.slice(8, 10)));
    const start = new Date(end - 364 * 86400000).toISOString().slice(0, 10);
    let window = points.filter((p) => p.date >= start);
    if (window.length < 2) continue;
    let low = 0, high = 0, jump = 1, since = points[0].date > start ? points[0].date : null;
    const round = (value: number, digits: number): number => Number(value.toFixed(digits));
    const apart = (a: number, b: number): number => Math.max(a, b) / Math.min(a, b);
    const measure = (): void => {
      low = high = window[0].close;
      jump = 1;
      for (let i = 1; i < window.length; i++) {
        low = Math.min(low, window[i].close); high = Math.max(high, window[i].close);
        jump = Math.max(jump, apart(window[i].close, window[i - 1].close));
      }
    };
    measure();
    if (jump >= 1.4 && !(adjusted && apart(low, adjusted.low) < 1.2 && apart(high, adjusted.high) < 1.2)) {
      const usable = adjusted && apart(last.close, adjusted.close) < 1.2 && Math.abs(Date.parse(`${adjusted.asOf}T00:00:00Z`) - end) <= 14 * 86400000 ? adjusted : null;
      const kept = !usable && jump > 3 ? onOneScale(points) : [];
      if (kept.length > 1) {
        window = kept.filter((p) => p.date >= start);
        since = kept[0].date > start ? kept[0].date : null;
        measure();
      }
      if (!usable && jump >= 1.8) return { ...range52wEmpty(), range52wClose: round(last.close, 4), range52wAsOf: last.date, range52wBasis: column };
      if (usable) return {
        week52Low: usable.low, week52High: usable.high,
        range52w: usable.high > usable.low ? round(((usable.close - usable.low) / (usable.high - usable.low)) * 100, 2) : null,
        range52wClose: usable.close, range52wAsOf: usable.asOf, range52wSince: null, range52wBasis: 'Close',
      };
    }
    return {
      week52Low: round(low, 4), week52High: round(high, 4),
      range52w: high > low ? round(((last.close - low) / (high - low)) * 100, 2) : null, range52wClose: round(last.close, 4), range52wAsOf: last.date,
      range52wSince: since,
      range52wBasis: column,
    };
  }
  return range52wEmpty();
}
/**
 * The index rows with the five 52-week keys in every `metrics`, computed from each fund's published history pages
 * (`funds/<T>/history/*.json` under `feedRoot`, the folder of index.json). Call it on the final rows right before
 * index.json is written: updated, unchanged and kept funds all get the range of the history they publish, a row without
 * `dataFile` or without history pages gets range52wEmpty(). A row without a `metrics` object is left as it is. The seven
 * keys go in front of `returnsBasis` and `performanceAsOf`, so those two stay the last keys of `metrics`. The published
 * ranges.json of `feedRoot` (written by the run before, writePriceRanges comes later) settles a split inside the window.
 */
export async function withRange52w<T>(feedRoot: URL | string, funds: T[]): Promise<T[]> {
  const fs = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const root = feedRoot instanceof URL ? new URL(feedRoot.href.replace(/\/?$/, '/')) : new URL(pathToFileURL(String(feedRoot).replace(/\/?$/, '/')).href); // global URL, also with older @types/node (Amplify)
  const adjusted: unknown = await fs.readFile(new URL('ranges.json', root), 'utf8').then((text) => JSON.parse(text)).catch(() => null);
  const out: T[] = [];
  for (const fund of Array.isArray(funds) ? funds : []) {
    const row = fund as unknown as Record<string, unknown>;
    if (!row || typeof row !== 'object' || !row.metrics || typeof row.metrics !== 'object') { out.push(fund); continue; }
    let range = range52wEmpty();
    const dataFile = typeof row.dataFile === 'string' ? row.dataFile : '';
    if (dataFile) {
      const dir = new URL(`${dataFile.replace(/^\.\//, '').replace(/[^/]*$/, '')}history/`, root);
      const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => /\.json$/.test(name)).sort();
      let headers: string[] = [];
      const rows: unknown[] = [];
      for (const name of names) {
        const page = await fs.readFile(new URL(name, dir), 'utf8').then((text) => JSON.parse(text)).catch(() => null);
        if (!page || !Array.isArray(page.rows)) continue;
        if (!headers.length && Array.isArray(page.headers)) headers = page.headers;
        for (const item of page.rows) rows.push(item);
      }
      range = range52wMetrics(headers, rows, range52wAdjusted(adjusted, row.ticker));
    }
    // the range keys go in front of returnsBasis and performanceAsOf, which stay the last two keys (metrics contract)
    const metrics: Record<string, unknown> = {}, old = row.metrics as Record<string, unknown>, tail = ['returnsBasis', 'performanceAsOf'];
    for (const key of Object.keys(old)) if (tail.indexOf(key) < 0 && !(key in range)) metrics[key] = old[key];
    Object.assign(metrics, range);
    for (const key of tail) if (key in old) metrics[key] = old[key];
    out.push({ ...row, metrics } as unknown as T);
  }
  return out;
}
// </range-52w>

// <swing> shared block of .claude/tools/etfs/etf-std/swing.block.ts, applied by apply-block.ts: never edit it in one repo
// The formulas are those of investments/Stocks/scripts/metrics/swing.ts (screener plan 1.5 and 1.6), rewritten without
// top-level consts: the block sits after the top-level `await main()` of update-data.ts, so a const would not exist yet
// while main() runs. etf-std/blocks.test.ts runs both on one price set and expects identical output.
export type SwingDay = { date: string; close: number };

export type SwingMetrics = {
  athPrice: number | null; // highest close of the series
  athDate: string | null; // date of that close (the earliest one on a tie)
  athBasis: string | null; // which history the ATH covers: `daily closes since <first date>`
  pctFromAth: number | null; // (price / athPrice - 1) × 100
  volatility1y: number | null; // sample stdev of the last 252 daily log returns × √252 × 100
  sigmaFromMean60d: number | null; // (price - mean of the last 60 closes) / sample stdev of those closes
  high60d: number | null; // highest of the last 60 closes
  low60d: number | null; // lowest of the last 60 closes
};

/** The nine swing keys of an index row's `metrics`: pctFrom52wHigh plus SwingMetrics */
export type SwingRow = { pctFrom52wHigh: number | null } & SwingMetrics;

/** Sessions in a trading year: volatility1y uses this many daily returns (one more close) */
export function swingYearSessions(): number {
  return 252;
}

/** Closes behind sigmaFromMean60d, high60d and low60d */
export function swingWindow(): number {
  return 60;
}

function swingRoundTo(value: number, digits: number): number | null {
  if (!Number.isFinite(value)) return null;
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

function swingIsPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Sample standard deviation (n - 1); null below 2 values or when every value is equal */
export function sampleStdev(values: number[]): number | null {
  if (values.length < 2) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) sum += values[i];
  const mean = sum / values.length;
  let squares = 0;
  for (let i = 0; i < values.length; i += 1) squares += (values[i] - mean) * (values[i] - mean);
  const sd = Math.sqrt(squares / (values.length - 1));
  return sd > 0 && Number.isFinite(sd) ? sd : null;
}

/** (price / reference - 1) × 100, 2 decimals; null when a value is missing or not positive */
export function pctFrom(price: unknown, reference: unknown): number | null {
  return swingIsPositive(price) && swingIsPositive(reference) ? swingRoundTo((price / reference - 1) * 100, 2) : null;
}

/** pctFrom52wHigh = (price / week52High - 1) × 100 */
export function pctFrom52wHigh(price: unknown, week52High: unknown): number | null {
  return pctFrom(price, week52High);
}

/** Highest close and its first date; null for an empty series */
export function allTimeHigh(days: SwingDay[]): { price: number; date: string } | null {
  let best: SwingDay | null = null;
  for (let i = 0; i < days.length; i += 1) if (swingIsPositive(days[i].close) && (!best || days[i].close > best.close)) best = days[i];
  return best ? { price: best.close, date: best.date } : null;
}

/** Annualized volatility in percent from the last 252 daily log returns (253 closes); null with fewer closes */
export function volatility1y(closes: number[]): number | null {
  const sessions = swingYearSessions();
  if (closes.length < sessions + 1) return null;
  const tail = closes.slice(closes.length - sessions - 1);
  const returns: number[] = [];
  for (let i = 1; i < tail.length; i += 1) {
    if (!swingIsPositive(tail[i]) || !swingIsPositive(tail[i - 1])) return null;
    returns.push(Math.log(tail[i] / tail[i - 1]));
  }
  const sd = sampleStdev(returns);
  return sd === null ? null : swingRoundTo(sd * Math.sqrt(sessions) * 100, 2);
}

/** Distance of the price from the mean of the last 60 closes in sample standard deviations; null with fewer closes or no spread */
export function sigmaFromMean(price: unknown, closes: number[], window?: number): number | null {
  const size = window === undefined ? swingWindow() : window;
  if (!swingIsPositive(price) || closes.length < size) return null;
  const tail = closes.slice(closes.length - size);
  const sd = sampleStdev(tail);
  if (sd === null) return null;
  let sum = 0;
  for (let i = 0; i < tail.length; i += 1) sum += tail[i];
  return swingRoundTo((price - sum / tail.length) / sd, 2);
}

/** Every swing metric of one security. `price` is the last price (the last close when the quote has none) */
export function swingMetrics(days: SwingDay[], price: unknown): SwingMetrics {
  const closes = days.map((d) => d.close);
  const ath = allTimeHigh(days);
  const size = swingWindow();
  const tail = closes.length >= size ? closes.slice(closes.length - size) : [];
  return {
    athPrice: ath ? swingRoundTo(ath.price, 4) : null,
    athDate: ath ? ath.date : null,
    athBasis: ath ? `daily closes since ${days[0].date}` : null,
    pctFromAth: ath ? pctFrom(price, ath.price) : null,
    volatility1y: volatility1y(closes),
    sigmaFromMean60d: sigmaFromMean(price, closes),
    high60d: tail.length ? swingRoundTo(Math.max.apply(null, tail), 4) : null,
    low60d: tail.length ? swingRoundTo(Math.min.apply(null, tail), 4) : null,
  };
}

/** The nine swing keys, all null: a catalog-only row, a fund without a close series and a too short series carry this. */
export function swingEmpty(): SwingRow {
  return { pctFrom52wHigh: null, athPrice: null, athDate: null, athBasis: null, pctFromAth: null, volatility1y: null, sigmaFromMean60d: null, high60d: null, low60d: null };
}

/**
 * The days on the price scale of the last one, in date order (review B-21): Yahoo leaves some old prices unadjusted for a
 * split (Amplify TACK: 308.46 on 2026-04-17, 30.77 on 2026-04-20) and serves bad days (Tema CANC: 3.64 and 3.04, then
 * 24.71). Two neighbour closes more than 3 times apart are a change of scale, read from the last day back:
 * - prices that are back within 31 days are bad days: only those days go (VanEck HAP: 31.77, 7.73, 31.71)
 * - prices that do not come back are another scale: every day before the jump goes
 * - February 5 and 6 2018 stay: the inverse volatility funds really lost over 80% (ProShares SVXY)
 * - a gap of more than 31 days without prices is no jump, whatever the two closes are
 * Checked on 2026-12-24 on the Yahoo chart of all 2,733 funds: it changes XDEF, TACK, IBCA and CANC, each on a wrong price
 */
export function onOneScale<T extends { date: string; close: number }>(days: T[]): T[] {
  const list = (Array.isArray(days) ? days : []).filter((d) => d && typeof d.date === 'string' && swingIsPositive(d.close));
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const kept: T[] = [];
  let next: T | null = null, away = false;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const day = list[i];
    if (next) {
      const real = next.date === '2018-02-05' || next.date === '2018-02-06';
      const late = Date.parse(`${next.date}T00:00:00Z`) - Date.parse(`${day.date}T00:00:00Z`) > 31 * 86400000;
      if (away && late) break;
      const far = !real && !late && Math.max(day.close, next.close) / Math.min(day.close, next.close) > 3;
      away = far;
      if (far) continue;
    }
    kept.push(day);
    next = day;
  }
  return kept.reverse();
}

/** False when onOneScale cut more than 31 days off the start: a return since the first kept day is not one since inception */
export function scaleReachesStart(days: Array<{ date: string }>, kept: Array<{ date: string }>): boolean {
  return days.length > 0 && kept.length > 0 && Date.parse(`${kept[0].date}T00:00:00Z`) - Date.parse(`${days[0].date}T00:00:00Z`) <= 31 * 86400000;
}

/** Sorted by date, one close per date (the last one read wins), positive closes only. */
function swingSorted(days: SwingDay[]): SwingDay[] {
  const byDate: Record<string, number> = {};
  const dates: string[] = [];
  for (let i = 0; i < days.length; i += 1) {
    const day = days[i];
    if (!day || typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !swingIsPositive(day.close)) continue;
    if (!(day.date in byDate)) dates.push(day.date);
    byDate[day.date] = day.close;
  }
  dates.sort();
  return dates.map((date) => ({ date, close: byDate[date] }));
}

/**
 * The swing keys of one fund from its daily closes (any order). The price is the last close: every brand reads the same
 * kind of series, so a rerun on the same closes publishes the same values. pctFrom52wHigh compares it with the highest
 * close of the last 52 weeks (364 days up to the last close, the window of the range-52w block) of the same series.
 * Only the days on the price scale of the last close count (onOneScale), `athBasis` names the first of them.
 */
export function swingRow(days: SwingDay[]): SwingRow {
  const sorted = onOneScale(swingSorted(days));
  if (!sorted.length) return swingEmpty();
  const last = sorted[sorted.length - 1];
  const end = Date.UTC(Number(last.date.slice(0, 4)), Number(last.date.slice(5, 7)) - 1, Number(last.date.slice(8, 10)));
  const start = new Date(end - 364 * 86400000).toISOString().slice(0, 10);
  let high = 0;
  for (let i = 0; i < sorted.length; i += 1) if (sorted[i].date >= start && sorted[i].close > high) high = sorted[i].close;
  const metrics = swingMetrics(sorted, last.close);
  return {
    pctFrom52wHigh: pctFrom52wHigh(last.close, high), athPrice: metrics.athPrice, athDate: metrics.athDate, athBasis: metrics.athBasis, pctFromAth: metrics.pctFromAth,
    volatility1y: metrics.volatility1y, sigmaFromMean60d: metrics.sigmaFromMean60d, high60d: metrics.high60d, low60d: metrics.low60d,
  };
}

/**
 * The daily closes of a published history sheet: the `Close` column only (the split-adjusted, not dividend-adjusted Yahoo
 * close the history brands publish), the date column `Date`, else `As Of`, else the first header, read with calendarIso.
 * `rows` are objects keyed by header or arrays in header order. No `Close` column gives an empty list: NAV and issuer
 * market prices are not split-adjusted, those brands read the Yahoo chart instead (swingDaysFromChart).
 */
export function swingDaysFromHistory(headers: string[], rows: unknown[]): SwingDay[] {
  const list = Array.isArray(headers) ? headers.map((h) => String(h)) : [];
  if (list.indexOf('Close') < 0) return [];
  const dateHeader = list.indexOf('Date') >= 0 ? 'Date' : list.indexOf('As Of') >= 0 ? 'As Of' : list[0];
  const cell = (row: unknown, header: string): unknown => {
    if (Array.isArray(row)) return row[list.indexOf(header)];
    return row && typeof row === 'object' ? (row as Record<string, unknown>)[header] : undefined;
  };
  const out: SwingDay[] = [];
  const all = Array.isArray(rows) ? rows : [];
  for (let i = 0; i < all.length; i += 1) {
    const raw = cell(all[i], 'Close');
    const text = typeof raw === 'number' ? String(raw) : String(raw === null || raw === undefined ? '' : raw).replace(/[$,\s]/g, '');
    const date = calendarIso(cell(all[i], dateHeader));
    if (!date || !/^\d+(\.\d+)?(e[-+]?\d+)?$/i.test(text)) continue;
    const close = Number(text);
    if (close > 0) out.push({ date, close });
  }
  return out;
}

/**
 * The daily closes of a Yahoo chart answer (swingChartUrl): `indicators.quote[0].close`, which Yahoo adjusts for splits
 * and not for dividends, dated by the UTC day of the timestamp (as in Stocks). Null when the answer has no result (unknown
 * ticker, error payload, not JSON) or bars other than daily (`meta.dataGranularity` not `1d`); missing closes are skipped.
 */
export function swingDaysFromChart(payload: unknown): SwingDay[] | null {
  let json: unknown = payload;
  if (typeof payload === 'string') {
    try { json = JSON.parse(payload); } catch (_) { return null; }
  }
  const chart = json && typeof json === 'object' ? (json as { chart?: { result?: unknown } }).chart : undefined;
  const results = chart && Array.isArray(chart.result) ? chart.result : null;
  const result = results && results[0] && typeof results[0] === 'object' ? (results[0] as Record<string, unknown>) : null;
  if (!result) return null;
  const meta = result.meta && typeof result.meta === 'object' ? (result.meta as Record<string, unknown>) : {};
  if (typeof meta.dataGranularity === 'string' && meta.dataGranularity !== '1d') return null;
  const stamps = Array.isArray(result.timestamp) ? (result.timestamp as unknown[]) : [];
  const indicators = result.indicators as { quote?: Array<{ close?: unknown[] }> } | undefined;
  const quote = indicators && Array.isArray(indicators.quote) && indicators.quote[0] ? indicators.quote[0] : {};
  const closes = Array.isArray(quote.close) ? quote.close : [];
  const out: SwingDay[] = [];
  for (let i = 0; i < stamps.length; i += 1) {
    const stamp = stamps[i], close = closes[i];
    if (typeof stamp !== 'number' || !Number.isFinite(stamp) || !swingIsPositive(close)) continue;
    out.push({ date: new Date(stamp * 1000).toISOString().slice(0, 10), close });
  }
  return out;
}

/**
 * The Yahoo chart request of one fund: the whole daily history since listing. Explicit period1=0 and period2 (tomorrow), never
 * `range=max`: Yahoo answers `range=max&interval=1d` with weekly bars for a long history. The answer also carries the dividend
 * events (`events=div%7Csplit`) for the dividends block, so a tap on the same request serves both blocks.
 */
export function swingChartUrl(ticker: string, nowMs?: number): string {
  const period2 = Math.floor((nowMs === undefined ? Date.now() : nowMs) / 1000) + 86400;
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=0&period2=${period2}&interval=1d&includePrePost=false&events=div%7Csplit`;
}

export type SwingOptions = {
  /**
   * Yahoo mode (brands whose history has no `Close` column): GETs swingChartUrl(ticker) through the brand's own fetch helper
   * (its timeouts, retries and headers) and returns the body text or parsed JSON. Without it the block reads the `Close`
   * column of the published history pages (history mode, no requests).
   */
  fetchChart?: (url: string, ticker: string) => Promise<unknown>;
  /** Yahoo mode: the tickers this run updated. Other rows keep their published swing keys. Default: every row with `dataFile` */
  tickers?: string[] | null;
  /** Yahoo mode: the previously published index rows; a fund whose chart failed or was not requested keeps their swing keys */
  previous?: unknown[] | null;
  /** Yahoo mode: parallel chart requests (the brand's CONCURRENCY), default 4 */
  concurrency?: number;
  /** Yahoo mode: one call per failed chart, for the brand's log */
  onError?: (ticker: string, error: unknown) => void;
};

/**
 * The index rows with the nine swing keys in every `metrics`. Call it on the final rows right after withRange52w, right
 * before index.json is written. The keys go in front of `returnsBasis` and `performanceAsOf`, which stay the last two keys.
 * - History mode (no `fetchChart`): from the `Close` column of each fund's published history pages
 *   (`funds/<T>/history/*.json` under `feedRoot`, the folder of index.json), so kept funds get the same values again
 * - Yahoo mode: from swingChartUrl for the funds of `tickers`; a failed or empty chart, a chart that starts more than 31
 *   days after the published `athBasis` date (a truncated `max` answer) and a fund not requested keep the swing keys
 *   published before (`previous`, else the row's own), so a failed source never changes a published fund
 * - A row without `dataFile` gets swingEmpty(); a row without a `metrics` object is left as it is
 */
export async function withSwing<T>(feedRoot: URL | string, funds: T[], options?: SwingOptions): Promise<T[]> {
  const opts: SwingOptions = options || {};
  const list = Array.isArray(funds) ? funds : [];
  const rows = list.map((fund) => fund as unknown as Record<string, unknown>);
  const keys = Object.keys(swingEmpty());
  const tickerOf = (row: unknown): string => (row && typeof row === 'object' && typeof (row as Record<string, unknown>).ticker === 'string' ? String((row as Record<string, unknown>).ticker) : '');
  const hasData = (row: Record<string, unknown>): boolean => !!row && typeof row === 'object' && !!row.metrics && typeof row.metrics === 'object' && typeof row.dataFile === 'string' && row.dataFile !== '';
  const published = (row: unknown): SwingRow | null => {
    const metrics = row && typeof row === 'object' ? (row as Record<string, unknown>).metrics : null;
    if (!metrics || typeof metrics !== 'object') return null;
    const out = swingEmpty() as unknown as Record<string, unknown>;
    for (let k = 0; k < keys.length; k += 1) {
      if (!(keys[k] in (metrics as Record<string, unknown>))) return null;
      out[keys[k]] = (metrics as Record<string, unknown>)[keys[k]];
    }
    return out as unknown as SwingRow;
  };
  const computed: Array<SwingRow | null> = rows.map(() => null);
  if (opts.fetchChart) {
    const fetchChart = opts.fetchChart;
    const before: Record<string, unknown> = {};
    const previous = Array.isArray(opts.previous) ? opts.previous : [];
    for (let i = 0; i < previous.length; i += 1) if (tickerOf(previous[i])) before[tickerOf(previous[i])] = previous[i];
    const wanted = Array.isArray(opts.tickers) ? opts.tickers.map((t) => String(t)) : null;
    const queue: number[] = [];
    for (let i = 0; i < rows.length; i += 1) if (hasData(rows[i]) && (!wanted || wanted.indexOf(tickerOf(rows[i])) >= 0)) queue.push(i);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < queue.length) {
        const index = queue[next];
        next += 1;
        const ticker = tickerOf(rows[index]);
        try {
          const days = swingDaysFromChart(await fetchChart(swingChartUrl(ticker), ticker));
          if (!days || !days.length) throw new Error('Yahoo chart returned no daily closes');
          if (days.length > 1 && onOneScale(days).length < 2) throw new Error('Yahoo chart has one close on the current price scale');
          const row = swingRow(days);
          // a truncated `max` answer (Yahoo served 2 bars on 2026-10-29) never shrinks the ATH history: a series that starts
          // more than 31 days after the published one is a failed source
          const old = published(before[ticker]) || published(rows[index]);
          const since = old && typeof old.athBasis === 'string' ? /(\d{4}-\d{2}-\d{2})$/.exec(old.athBasis) : null;
          const first = days[0].date;
          if (since && first && Date.parse(`${first}T00:00:00Z`) - Date.parse(`${since[1]}T00:00:00Z`) > 31 * 86400000) throw new Error(`Yahoo chart starts ${first}, after the published history since ${since[1]}`);
          computed[index] = row;
        } catch (error) {
          if (opts.onError) opts.onError(ticker, error);
        }
      }
    };
    const lanes = Math.max(1, Math.min(queue.length || 1, Math.floor(Number(opts.concurrency) || 4)));
    const workers: Array<Promise<void>> = [];
    for (let i = 0; i < lanes; i += 1) workers.push(worker());
    await Promise.all(workers);
    for (let i = 0; i < rows.length; i += 1) {
      if (computed[i] || !hasData(rows[i])) continue;
      computed[i] = published(before[tickerOf(rows[i])]) || published(rows[i]);
    }
  } else {
    const fs = await import('node:fs/promises');
    const { pathToFileURL } = await import('node:url');
    const root = feedRoot instanceof URL ? new URL(feedRoot.href.replace(/\/?$/, '/')) : new URL(pathToFileURL(String(feedRoot).replace(/\/?$/, '/')).href);
    for (let i = 0; i < rows.length; i += 1) {
      if (!hasData(rows[i])) continue;
      const dir = new URL(`${String(rows[i].dataFile).replace(/^\.\//, '').replace(/[^/]*$/, '')}history/`, root);
      const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => /\.json$/.test(name)).sort();
      let headers: string[] = [];
      const sheet: unknown[] = [];
      for (const name of names) {
        const page = await fs.readFile(new URL(name, dir), 'utf8').then((text) => JSON.parse(text)).catch(() => null);
        if (!page || !Array.isArray(page.rows)) continue;
        if (!headers.length && Array.isArray(page.headers)) headers = page.headers;
        for (const item of page.rows) sheet.push(item);
      }
      const days = swingDaysFromHistory(headers, sheet);
      // one close on the current price scale (a bad last day): the row keeps its published keys
      computed[i] = days.length > 1 && onOneScale(days).length < 2 ? published(rows[i]) : swingRow(days);
    }
  }
  const out: T[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object' || !row.metrics || typeof row.metrics !== 'object') { out.push(list[i]); continue; }
    const swing = (computed[i] || swingEmpty()) as unknown as Record<string, unknown>;
    // the swing keys go in front of returnsBasis and performanceAsOf, which stay the last two keys (metrics contract)
    const metrics: Record<string, unknown> = {}, old = row.metrics as Record<string, unknown>, tail = ['returnsBasis', 'performanceAsOf'];
    for (const key of Object.keys(old)) if (tail.indexOf(key) < 0 && keys.indexOf(key) < 0) metrics[key] = old[key];
    for (let k = 0; k < keys.length; k += 1) metrics[keys[k]] = swing[keys[k]];
    for (const key of tail) if (key in old) metrics[key] = old[key];
    out.push({ ...row, metrics } as unknown as T);
  }
  return out;
}
// </swing>

// <dividends> shared block of .claude/tools/etfs/etf-std/dividends.block.ts, applied by apply-block.ts: never edit it in one repo
// The formulas are those of investments/Stocks/scripts/update-data.ts `dividendMetrics` and scripts/metrics/dividends.ts
// `dividendHistory` and `forwardDividend` (since 2026-12-09: dividendRate = the last N regular payments, specials out, a cut at
// its new level; since 2026-12-24 a large payment of every year is in, review B-26), rewritten without top-level consts (the block sits after `await main()`). Two ETF differences: the listing
// year (year of `meta.firstTradeDate`) is dropped from the yearly sums, and the cut tolerance is 20% instead of 10% (also in the
// cut test of dividendForward).
// Source: the dividend events of the Yahoo daily chart (swingChartUrl, split adjusted), never the brand distributions.
// etf-std/blocks.test.ts runs this block and the Stocks functions on the same data and expects identical output.
export type DividendEvent = { date: string; amount: number };

/** A payment far above the `usual` one; yearly: as large about a year earlier too */
export type DividendSpecial = { date: string; amount: number; usual: number; yearly: boolean };

/** asOf: last daily bar; firstDay: first daily bar; listed: meta.firstTradeDate (null only in tests, then no year is dropped) */
export type DividendsChart = { asOf: string; firstDay: string; listed: string | null; events: DividendEvent[] };

/** The eight dividend keys of an index row's `metrics`, in key order */
export type DividendRow = {
  dividendRate: number | null; // the last N regular payments, specials out, a cut at its new level (dividendForward), 4 decimals
  dividendGrowth: number | null; // last complete calendar year against the year before, percent
  dividendGrowth3y: number | null; // yearly rate over 3 years, percent
  dividendGrowth5y: number | null; // yearly rate over 5 years, percent
  dividendStreak: number | null; // complete calendar years in a row with a higher sum than the base year
  dividendCut10y: boolean | null; // a confirmed cut in the last 10 complete calendar years
  paymentsPerYear: number | null; // the regular payments summed in dividendRate
  payFrequency: string | null; // weekly, monthly, quarterly, semiannual, annual or irregular (dividendPayFrequency)
};

/** A drop smaller than this share of the base year is ordinary fluctuation, not a cut (Stocks: 0.1) */
export function dividendCutTolerance(): number {
  return 0.2;
}

/** A year more than this factor above both neighbours is a special dividend or a shifted payment */
export function dividendSpikeFactor(): number {
  return 1.2;
}

/** Window of the cut flag in complete calendar years */
export function dividendCutWindowYears(): number {
  return 10;
}

/** Complete calendar years kept for the streak (plus the current partial year) */
export function dividendAnnualYears(): number {
  return 30;
}

/** The eight dividend keys, all null: a catalog-only row and a fund that never paid carry this */
export function dividendsEmpty(): DividendRow {
  return { dividendRate: null, dividendGrowth: null, dividendGrowth3y: null, dividendGrowth5y: null, dividendStreak: null, dividendCut10y: null, paymentsPerYear: null, payFrequency: null };
}

/** The first six keys: a row published before 2026-11-15 has only these, and still counts as published */
function dividendCoreKeys(): string[] {
  return ['dividendRate', 'dividendGrowth', 'dividendGrowth3y', 'dividendGrowth5y', 'dividendStreak', 'dividendCut10y'];
}

/** Calendar month index (year × 12 + month - 1) of an ISO date */
function dividendMonthIndex(date: string): number {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

/**
 * Payments in the 365.25 days up to asOf and the payment frequency, first rule that matches:
 * no event in the window -> null; 40 events or more -> weekly; 11 calendar months or more, or the last 4 events of the whole
 * history in 4 consecutive calendar months with the newest in the window -> monthly; first bar less than 365 days before asOf
 * -> null (too young to tell); 3 to 5 months and 6 events or fewer -> quarterly; 2 months -> semiannual; 1 month -> annual;
 * else irregular. Months, not events, are counted: supplemental payments keep a monthly payer monthly, a December special
 * keeps a quarterly payer quarterly. `events` sorted by date (dividendsFromChart order)
 */
export function dividendPayFrequency(events: DividendEvent[], asOf: string, firstDay: string): { paymentsPerYear: number | null; payFrequency: string | null } {
  const list: DividendEvent[] = [];
  const all = Array.isArray(events) ? events : [];
  for (let i = 0; i < all.length; i += 1) {
    const event = all[i];
    if (event && typeof event.date === 'string' && typeof event.amount === 'number' && Number.isFinite(event.amount) && event.amount > 0) list.push(event);
  }
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  const cutoff = new Date(asOfMs - 365.25 * 86400000).toISOString().slice(0, 10);
  const seen: Record<string, boolean> = {};
  let count = 0, months = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (!(list[i].date > cutoff)) continue;
    count += 1;
    const month = list[i].date.slice(0, 7);
    if (!seen[month]) { seen[month] = true; months += 1; }
  }
  if (!count) return { paymentsPerYear: null, payFrequency: null };
  let frequency: string | null;
  let lastFour = false;
  if (list.length >= 4 && list[list.length - 1].date > cutoff) {
    lastFour = true;
    for (let i = list.length - 3; i < list.length; i += 1) if (dividendMonthIndex(list[i].date) - dividendMonthIndex(list[i - 1].date) !== 1) lastFour = false;
  }
  const firstMs = Date.parse(`${firstDay}T00:00:00Z`);
  if (count >= 40) frequency = 'weekly';
  else if (months >= 11 || lastFour) frequency = 'monthly';
  else if (!Number.isFinite(firstMs) || asOfMs - firstMs < 365 * 86400000) frequency = null;
  else if (months >= 3 && months <= 5 && count <= 6) frequency = 'quarterly';
  else if (months === 2) frequency = 'semiannual';
  else if (months === 1) frequency = 'annual';
  else frequency = 'irregular';
  return { paymentsPerYear: count, payFrequency: frequency };
}

/** A payment above this factor times the median of the regular payments before it is a special dividend */
export function dividendSpecialFactor(): number {
  return 3;
}

/** The special test looks at up to this many regular payments before the event */
export function dividendSpecialLookback(): number {
  return 8;
}

/** Under this many regular payments before an event nothing is special */
export function dividendSpecialMinBase(): number {
  return 3;
}

/** Regular payments a year of a frequency (0 for irregular or unknown): the forward rate sums the payments of this many periods */
export function dividendPaymentsByFrequency(frequency: string | null): number {
  if (frequency === 'weekly') return 52;
  if (frequency === 'monthly') return 12;
  if (frequency === 'quarterly') return 4;
  if (frequency === 'semiannual') return 2;
  if (frequency === 'annual') return 1;
  return 0;
}

/** ISO date n calendar months before `iso`, the day clamped to the month's last day (Stocks scripts/metrics/ranges.ts minusMonths) */
export function dividendMinusMonths(iso: string, n: number): string {
  const parts = iso.split('-');
  const y = Number(parts[0]), m = Number(parts[1]), d = Number(parts[2]);
  const target = new Date(Date.UTC(y, m - 1 - n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

function dividendDayMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function dividendByDate(a: DividendEvent, b: DividendEvent): number {
  return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
}

/**
 * The payments split into regular ones and specials, both sorted by date (Stocks scripts/metrics/dividends.ts splitDividends).
 * A special is above dividendSpecialFactor() times `usual`, the median of the up to dividendSpecialLookback() regular payments
 * before it, and above that factor times the last regular payment, while neither neighbour event is above the first line too
 * (two in a row are a new level). Under dividendSpecialMinBase() regular payments before it nothing is special.
 * `yearly` (review B-26, 2026-12-24): a payment about a year earlier (within 31 days) was above that line too and at least the
 * special / the factor: a large payment of every December (VEA, VWO), counted in full by dividendForward, never a one-off
 */
export function dividendSplit(events: DividendEvent[]): { regular: DividendEvent[]; specials: DividendSpecial[] } {
  const list: DividendEvent[] = [];
  const all = Array.isArray(events) ? events : [];
  for (let i = 0; i < all.length; i += 1) {
    const event = all[i];
    if (event && typeof event.date === 'string' && typeof event.amount === 'number' && Number.isFinite(event.amount) && event.amount > 0) list.push(event);
  }
  list.sort(dividendByDate);
  const factor = dividendSpecialFactor();
  const regular: DividendEvent[] = [];
  const specials: DividendSpecial[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const event = list[i];
    const base = regular.slice(-dividendSpecialLookback()).map((e) => e.amount).sort((a, b) => a - b);
    if (base.length >= dividendSpecialMinBase()) {
      const mid = Math.floor(base.length / 2);
      const usual = base.length % 2 ? base[mid] : (base[mid - 1] + base[mid]) / 2;
      const above = (e: DividendEvent | undefined): boolean => !!e && e.amount > factor * usual;
      if (above(event) && event.amount > factor * regular[regular.length - 1].amount && !above(list[i - 1]) && !above(list[i + 1])) {
        const yearly = list.some((e) => Math.abs(dividendDayMs(event.date) - dividendDayMs(e.date) - 365.25 * 86400000) <= 31 * 86400000 && above(e) && event.amount <= factor * e.amount);
        specials.push({ date: event.date, amount: event.amount, usual, yearly });
        continue;
      }
    }
    regular.push(event);
  }
  return { regular, specials };
}

/**
 * The date the forward rate is counted at: asOf, or the last day a payment up to 31 days past the 12 calendar months was still
 * inside them while its successor (a payment about a year later, within 31 days) is not in the data yet (review B-26,
 * 2026-12-24: VEA pays most of the year on 2025-12-19 and the chart of 2026-12-24 has no December 2026). Without it the rate
 * falls for the days between the anniversary and the new payment. An irregular payer has no season to wait for, and
 * a payer silent for over 31 days more than its longest gap of the last year has stopped or skipped (ALIT, CVR): asOf
 */
export function dividendHeldAsOf(events: DividendEvent[], asOf: string, firstDay: string): string {
  const list = (Array.isArray(events) ? events : []).filter((e) => e && typeof e.date === 'string' && typeof e.amount === 'number' && Number.isFinite(e.amount) && e.amount > 0).sort(dividendByDate);
  const day = 86400000;
  const from = dividendMinusMonths(asOf, 12);
  const held = list.filter((e) => e.date <= from && dividendDayMs(from) - dividendDayMs(e.date) < 31 * day)[0];
  if (!held || dividendDayMs(list[list.length - 1].date) - dividendDayMs(held.date) >= (365.25 - 31) * day) return asOf;
  if (dividendPayFrequency(list, asOf, firstDay).payFrequency === 'irregular') return asOf;
  const last = dividendDayMs(list[list.length - 1].date);
  let gap = 0;
  for (let i = 1; i < list.length; i += 1) if (last - dividendDayMs(list[i].date) < (365.25 + 31) * day) gap = Math.max(gap, dividendDayMs(list[i].date) - dividendDayMs(list[i - 1].date));
  if (dividendDayMs(asOf) - last > gap + 31 * day) return asOf;
  return new Date(dividendDayMs(dividendMinusMonths(held.date, -12)) - day).toISOString().slice(0, 10);
}

/**
 * The yearly dividend per share behind dividendRate (Stocks scripts/metrics/dividends.ts forwardDividend, line by line; Q34 a,
 * 2026-12-09), from the regular payments: frequency from dividendPayFrequency of all payments, N by dividendPaymentsByFrequency;
 * a special with no regular payment within half a period counts as one of `usual`; while the newest regular payment is within
 * 1.5 periods of asOf the payments of the last N periods counted back from it (dates after newest - (N - 0.5) periods, never
 * before the 12 calendar months), and for quarterly and slower payers a cut (more than `tolerance` below the payment before it
 * and the same-season one a year earlier, every later payment still below its year-ago one) caps the older payments of the
 * window at the cut amount, except one above dividendSpecialFactor() times the payment before it whose year-ago payment was that
 * large too (VEA 2024-12 0.713 after 0.144, 2025-12 1.04 after 0.287: its December is large every year). A quarterly or
 * semiannual payer has such a cut only when it was steady: none of the last 3 years dipped (lower than both neighbours: more than
 * `tolerance` below the smaller one for a quarterly payer, below the larger one for a semiannual payer), and for a semiannual one
 * the payment before has a year-ago one: the small December of EZU (0.035
 * after 1.231, 0.326 after 1.043 two years earlier) says nothing about its June, the April of IBIE (0.062, then 0.670, 0.100)
 * nothing about its July (2026-12-25). An uneven payer has a cut only at a new level: its last two or more payments are all more
 * than `tolerance` below every payment of the 3 years before them (TACK 0.131, 0.096 after 0.68 to 1.61), the first of them is
 * the cut. Else (irregular, young, stopped) the regular payments in the exclusive 12 calendar months. The yearly
 * specials of the exclusive 12 calendar months come on top in full (less the `usual` already counted for one in place of a
 * regular payment), only the newer of two a year apart; the cut test never sees them. All of it is counted at dividendHeldAsOf
 */
export function dividendForward(events: DividendEvent[], lastDay: string, firstDay: string, tolerance?: number): { rate: number; paymentsPerYear: number | null; payFrequency: string | null } {
  const cutTolerance = tolerance === undefined ? dividendCutTolerance() : tolerance;
  const asOf = dividendHeldAsOf(events, lastDay, firstDay);
  const day = 86400000;
  const split = dividendSplit(events);
  const frequency = dividendPayFrequency(Array.isArray(events) ? events.slice().sort(dividendByDate) : [], asOf, firstDay).payFrequency;
  const n = dividendPaymentsByFrequency(frequency);
  const period = n ? (365.25 / n) * day : 0;
  const regular = split.regular.slice();
  const filled: Record<string, boolean> = {};
  if (n) {
    for (let s = 0; s < split.specials.length; s += 1) {
      const special = split.specials[s];
      let near = false;
      for (let i = 0; i < split.regular.length; i += 1) if (Math.abs(dividendDayMs(split.regular[i].date) - dividendDayMs(special.date)) <= period / 2) near = true;
      if (!near) { regular.push({ date: special.date, amount: special.usual }); filled[special.date] = true; }
    }
    regular.sort(dividendByDate);
  }
  const from = dividendMinusMonths(asOf, 12);
  const withYearly = (sum: number, counted: DividendEvent[]): { rate: number; paymentsPerYear: number | null; payFrequency: string | null } => {
    let rate = sum, count = counted.length;
    const yearly = split.specials.filter((e) => e.yearly && e.date > from && (!filled[e.date] || counted.some((c) => c.date === e.date)));
    for (let i = 0; i < yearly.length; i += 1) {
      if (yearly.some((e) => dividendDayMs(e.date) - dividendDayMs(yearly[i].date) > 300 * day)) continue;
      rate += yearly[i].amount - (filled[yearly[i].date] ? yearly[i].usual : 0);
      if (!filled[yearly[i].date]) count += 1;
    }
    return { rate, paymentsPerYear: count || null, payFrequency: frequency };
  };
  const newest = regular[regular.length - 1];
  if (n && newest && dividendDayMs(asOf) - dividendDayMs(newest.date) <= 1.5 * period) {
    const start = Math.max(dividendDayMs(newest.date) - (n - 0.5) * period, dividendDayMs(from));
    let first = regular.length - 1;
    while (first > 0 && dividendDayMs(regular[first - 1].date) > start) first -= 1;
    let cut = -1;
    if (n <= 4) {
      const below = (amount: number, base: number): boolean => amount < (1 - cutTolerance) * base - 1e-9;
      const paired = (i: number): boolean => i - n >= 0 && Math.abs(dividendDayMs(regular[i].date) - dividendDayMs(regular[i - n].date) - 365.25 * day) <= period / 2;
      const lower = (i: number): boolean => paired(i) && below(regular[i].amount, regular[i - n].amount);
      const dip = (i: number): boolean => regular[i].amount < Math.min(regular[i - 1].amount, regular[i + 1].amount) && below(regular[i].amount, (n === 4 ? Math.min : Math.max)(regular[i - 1].amount, regular[i + 1].amount));
      const steady = (i: number): boolean => {
        if (n === 1) return true;
        for (let j = Math.max(1, i - 3 * n + 1); j < i - 1; j += 1) if (dip(j)) return false;
        return n === 4 || paired(i - 1);
      };
      const level = (): number => {
        for (let j = regular.length - 2; j >= first && paired(j); j -= 1) {
          let low = Infinity, high = 0;
          for (let k = Math.max(0, j - 3 * n); k < j; k += 1) low = Math.min(low, regular[k].amount);
          for (let k = j; k < regular.length; k += 1) high = Math.max(high, regular[k].amount);
          if (below(high, low)) return j;
        }
        return -1;
      };
      for (let i = regular.length - 1; i >= first && i >= 1; i -= 1) {
        if (filled[regular[i].date]) continue;
        if (!lower(i)) break;
        if (below(regular[i].amount, regular[i - 1].amount)) { cut = steady(i) ? i : level(); break; }
      }
    }
    let rate = 0;
    const jump = (i: number): boolean => i >= 1 && regular[i].amount > dividendSpecialFactor() * regular[i - 1].amount;
    const seasonal = (i: number): boolean => jump(i) && jump(i - n) && Math.abs(dividendDayMs(regular[i].date) - dividendDayMs(regular[i - n].date) - 365.25 * day) <= period / 2;
    for (let i = first; i < regular.length; i += 1) rate += i < cut && !seasonal(i) ? Math.min(regular[i].amount, regular[cut].amount) : regular[i].amount;
    return withYearly(rate, regular.slice(first));
  }
  const recent = regular.filter((e) => e.date > from);
  return withYearly(recent.reduce((sum, e) => sum + e.amount, 0), recent);
}

function dividendRoundTo(value: number, digits: number): number | null {
  if (!Number.isFinite(value)) return null;
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

function dividendIsoDay(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/** Unrounded sums by calendar year, years after `listedYear` only; `years` newest first */
function dividendYearSums(events: DividendEvent[], listedYear?: number | null): { years: number[]; sums: Record<number, number> } {
  const sums: Record<number, number> = {};
  const years: number[] = [];
  const list = Array.isArray(events) ? events : [];
  for (let i = 0; i < list.length; i += 1) {
    const event = list[i];
    if (!event || typeof event.date !== 'string' || typeof event.amount !== 'number' || !Number.isFinite(event.amount) || event.amount <= 0) continue;
    const year = Number(event.date.slice(0, 4));
    if (!Number.isFinite(year)) continue;
    if (typeof listedYear === 'number' && Number.isFinite(listedYear) && year <= listedYear) continue;
    if (!(year in sums)) { sums[year] = 0; years.push(year); }
    sums[year] += event.amount;
  }
  years.sort((a, b) => b - a);
  return { years, sums };
}

/**
 * The Yahoo daily chart answer (text or parsed JSON) as dividend events. Null (a failed source) when there is no result, the
 * bars are not daily, there is no finite timestamp, `meta.firstTradeDate` is missing (completeness unproven) or the first bar
 * is more than 31 days after it (a truncated answer). Missing `events.dividends` is an honest empty list
 */
export function dividendsFromChart(payload: unknown): DividendsChart | null {
  let json: unknown = payload;
  if (typeof payload === 'string') {
    try { json = JSON.parse(payload); } catch (_) { return null; }
  }
  const chart = json && typeof json === 'object' ? (json as { chart?: { result?: unknown } }).chart : undefined;
  const results = chart && Array.isArray(chart.result) ? chart.result : null;
  const result = results && results[0] && typeof results[0] === 'object' ? (results[0] as Record<string, unknown>) : null;
  if (!result) return null;
  const meta = result.meta && typeof result.meta === 'object' ? (result.meta as Record<string, unknown>) : {};
  if (typeof meta.dataGranularity === 'string' && meta.dataGranularity !== '1d') return null;
  const stamps = Array.isArray(result.timestamp) ? (result.timestamp as unknown[]) : [];
  let first = Infinity, last = -Infinity;
  for (let i = 0; i < stamps.length; i += 1) {
    const stamp = stamps[i];
    if (typeof stamp !== 'number' || !Number.isFinite(stamp)) continue;
    if (stamp < first) first = stamp;
    if (stamp > last) last = stamp;
  }
  if (first === Infinity) return null;
  const listed = meta.firstTradeDate;
  if (typeof listed !== 'number' || !Number.isFinite(listed)) return null;
  if (first - listed > 31 * 86400) return null;
  const events: DividendEvent[] = [];
  const raw = result.events && typeof result.events === 'object' ? (result.events as Record<string, unknown>).dividends : null;
  if (raw && typeof raw === 'object') {
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i += 1) {
      const item = (raw as Record<string, unknown>)[keys[i]];
      if (!item || typeof item !== 'object') continue;
      const amount = (item as Record<string, unknown>).amount, when = (item as Record<string, unknown>).date;
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) continue;
      const seconds = typeof when === 'number' && Number.isFinite(when) ? when : Number(keys[i]);
      if (!Number.isFinite(seconds)) continue;
      events.push({ date: dividendIsoDay(seconds), amount });
    }
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { asOf: dividendIsoDay(last), firstDay: dividendIsoDay(first), listed: dividendIsoDay(listed), events };
}

/** Calendar-year sums newest first, years after the listing year and within the last 30 complete years, 4 decimals (the current partial year included) */
export function dividendAnnual(events: DividendEvent[], asOf: string, listedYear?: number | null): Array<{ year: number; dps: number }> {
  const complete = Number(String(asOf).slice(0, 4)) - 1;
  const totals = dividendYearSums(events, listedYear);
  const out: Array<{ year: number; dps: number }> = [];
  for (let i = 0; i < totals.years.length; i += 1) {
    const year = totals.years[i];
    if (year > complete - dividendAnnualYears()) out.push({ year, dps: dividendRoundTo(totals.sums[year], 4) || 0 });
  }
  return out;
}

/**
 * Streak of yearly increases and the 10-year cut flag (Stocks scripts/metrics/dividends.ts, line by line): a year is compared
 * with its base (the year before, or the year before a spike), a cut is a drop of more than `tolerance` that the next complete
 * year does not recover, a year without payment after a paying year is a cut, years before the first payment are unknown
 */
export function dividendHistory(annual: Array<{ year: number; dps: number }>, asOf: string, tolerance?: number): { dividendStreak: number | null; dividendCut10y: boolean | null } {
  const cutTolerance = tolerance === undefined ? dividendCutTolerance() : tolerance;
  const spike = dividendSpikeFactor();
  const none = { dividendStreak: null, dividendCut10y: null };
  const lastYear = Number(String(asOf).slice(0, 4));
  if (!Number.isFinite(lastYear) || !annual.length) return none;
  const complete = lastYear - 1; // the current calendar year is partial
  const byYear: Record<number, number> = {};
  let first = Infinity;
  annual.forEach((a) => {
    if (!Number.isFinite(a.year) || !Number.isFinite(a.dps) || a.dps <= 0 || a.year > complete) return;
    byYear[a.year] = (byYear[a.year] === undefined ? 0 : byYear[a.year]) + a.dps;
    first = Math.min(first, a.year);
  });
  if (first === Infinity) return none;
  /** dps of a year, 0 for a year without payments after the first one, null before it */
  const dps = (y: number): number | null => (y < first ? null : byYear[y] === undefined ? 0 : byYear[y]);
  const base = (y: number): number | null => {
    const prev = dps(y - 1), before = dps(y - 2), cur = dps(y);
    if (prev === null) return null;
    if (before !== null && before > 0 && cur !== null && prev > spike * before && prev > spike * cur) return before;
    return prev;
  };
  const isCut = (y: number): boolean => {
    const b = base(y), cur = dps(y);
    if (b === null || cur === null || b <= 0 || cur >= (1 - cutTolerance) * b) return false;
    const next = y < complete ? dps(y + 1) : null;
    return next === null || next < (1 - cutTolerance) * b;
  };
  let paidInWindow = false;
  let cut = false;
  for (let y = complete - dividendCutWindowYears() + 1; y <= complete; y += 1) {
    const now = dps(y), prev = dps(y - 1);
    if ((now === null ? 0 : now) > 0 || (prev === null ? 0 : prev) > 0) paidInWindow = true;
    if (isCut(y)) cut = true;
  }
  let streak: number | null = null;
  const last = dps(complete);
  if ((last === null ? 0 : last) > 0) {
    streak = 0;
    for (let y = complete; ; y -= 1) {
      const b = base(y), cur = dps(y);
      if (b === null || cur === null || !(b > 0) || !(cur > b)) break;
      streak += 1;
    }
  }
  return { dividendStreak: streak, dividendCut10y: paidInWindow ? cut : null };
}

/**
 * The chart of one fund with `listed` set to the day the listing year rule works from: the earlier of meta.firstTradeDate and
 * the first bar. When that day is in the first five days of January and a date the provider knows (`inceptionDate`,
 * `inceptionDateFundPage`) is in an earlier calendar year, the fund traded before and the year is complete, so it is kept.
 * A fund converted or moved mid-year still loses that year: the chart has only a part of it
 */
export function dividendListedChart(chart: DividendsChart, row: unknown): DividendsChart {
  if (!chart.listed) return chart;
  const day = chart.firstDay && chart.firstDay < chart.listed ? chart.firstDay : chart.listed;
  const year = Number(day.slice(0, 4));
  const source = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
  // the date is ISO in two brands and text such as `Dec 31 2018` in the others: only its year is read
  const older = [source.inceptionDate, source.inceptionDateFundPage].some((known) => {
    const match = typeof known === 'string' ? /\b(?:19|20)\d{2}\b/.exec(known) : null;
    return match !== null && Number(match[0]) < year;
  });
  return { ...chart, listed: older && day.slice(5) <= '01-05' ? `${year - 1}-12-31` : day };
}

/** The eight keys of one fund from its chart: no wall clock, so a rerun on the same answer gives the same values */
export function dividendRow(chart: DividendsChart, tolerance?: number): DividendRow {
  const listedYear = chart.listed ? Number(chart.listed.slice(0, 4)) : null;
  const events = Array.isArray(chart.events) ? chart.events : [];
  const complete = Number(String(chart.asOf).slice(0, 4)) - 1; // the current calendar year is partial
  const totals = dividendYearSums(events, listedYear);
  const dps = (y: number): number | null => (y in totals.sums ? totals.sums[y] : null);
  const growth = (back: number): number | null => {
    const a = dps(complete), b = dps(complete - back);
    if (a === null || b === null || b <= 0) return null;
    return dividendRoundTo((back === 1 ? a / b - 1 : Math.pow(a / b, 1 / back) - 1) * 100, 2);
  };
  const history = dividendHistory(dividendAnnual(events, chart.asOf, listedYear), chart.asOf, tolerance);
  const payments = dividendForward(events, chart.asOf, chart.firstDay, tolerance);
  return {
    dividendRate: payments.rate > 0 ? dividendRoundTo(payments.rate, 4) : null,
    dividendGrowth: growth(1), dividendGrowth3y: growth(3), dividendGrowth5y: growth(5),
    dividendStreak: history.dividendStreak, dividendCut10y: history.dividendCut10y,
    paymentsPerYear: payments.paymentsPerYear, payFrequency: payments.payFrequency,
  };
}

/**
 * Wraps the brand fetch that withSwing uses (Yahoo-mode brands): every answer also fills `seen[ticker]` with its parsed
 * dividend events (null for an incomplete chart), the payload goes back untouched; a rejected fetch stores nothing
 */
export function dividendsTap(fetchChart: (url: string, ticker: string) => Promise<unknown>): { fetchChart: (url: string, ticker: string) => Promise<unknown>; seen: Record<string, DividendsChart | null> } {
  const seen: Record<string, DividendsChart | null> = {};
  return {
    seen,
    fetchChart: async (url: string, ticker: string): Promise<unknown> => {
      const payload = await fetchChart(url, ticker);
      seen[ticker] = dividendsFromChart(payload);
      return payload;
    },
  };
}

/** Own-request mode: the run stops taking new funds this long after it started (the soft deadline of every brand, etf-updater-contract) */
export function dividendSoftDeadlineMs(): number {
  return 25 * 60000;
}

/** Own-request mode: the requests get at least this long, also when the fund loop already reached the soft deadline (old fixed budget: 150 s) */
export function dividendMinBudgetMs(): number {
  return 60000;
}

/**
 * The published refresh date of each fund's Yahoo chart: `asOf` of its ranges.json entry, else of its candles.json entry (both
 * are written from the same request as the dividends in own-request mode); a fund in neither file is absent. A missing or
 * broken file counts as empty
 */
export async function dividendRefreshDates(feedRoot: URL | string): Promise<Record<string, string>> {
  const fs = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const root = feedRoot instanceof URL ? new URL(feedRoot.href.replace(/\/?$/, '/')) : new URL(pathToFileURL(String(feedRoot).replace(/\/?$/, '/')).href);
  const out: Record<string, string> = {};
  const files = [['ranges.json', 'ranges'], ['candles.json', 'candles']];
  for (let f = 0; f < files.length; f += 1) {
    const text = await fs.readFile(new URL(files[f][0], root), 'utf8').catch(() => '');
    let doc: unknown = null;
    try { doc = text ? JSON.parse(text) : null; } catch (_) { doc = null; }
    const entries = doc && typeof doc === 'object' ? (doc as Record<string, unknown>)[files[f][1]] : null;
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
    const tickers = Object.keys(entries);
    for (let i = 0; i < tickers.length; i += 1) {
      const entry = (entries as Record<string, unknown>)[tickers[i]];
      const asOf = entry && typeof entry === 'object' ? (entry as Record<string, unknown>).asOf : null;
      if (!(tickers[i] in out) && typeof asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(asOf)) out[tickers[i]] = asOf;
    }
  }
  return out;
}

/**
 * Own-request mode: the order of the requests, oldest refresh first (dividendRefreshDates; a fund without a date before every
 * dated one), equal dates in row order. A budget cut then leaves the most recently refreshed funds for the next run, so every
 * fund is reached within a few runs (review EB3: "dividend keys null first" put the non-paying funds in front of every run
 * and Goldman-Sachs read the same 77 of 200 funds run after run)
 */
export function dividendQueueOrder(tickers: string[], refreshed: Record<string, string>): number[] {
  const order: number[] = [];
  for (let i = 0; i < tickers.length; i += 1) order.push(i);
  const dateOf = (i: number): string => (Object.prototype.hasOwnProperty.call(refreshed, tickers[i]) ? refreshed[tickers[i]] : '');
  order.sort((a, b) => {
    const da = dateOf(a), db = dateOf(b);
    return da < db ? -1 : da > db ? 1 : a - b;
  });
  return order;
}

/**
 * The indicated yield in % (review B-20, 2026-12-24): the yearly regular payments per share (`dividendRate`) / the last close, both
 * from the same split adjusted Yahoo history, so one special or old payment is never multiplied by a frequency. A yearly payer
 * whose newest payment is not in that history yet (no rate, or a `held` one of dividendHeldAsOf): the brand's own latest payment,
 * as paid. Null without a close, without a payment in the 12 months before `feedDay` (the newest bar of the feed) or when the
 * fund's own last bar is older than that
 */
export function dividendIndicatedYield(row: Record<string, unknown>, feedDay: string, held?: boolean): number | null {
  const metrics = (row.metrics && typeof row.metrics === 'object' ? row.metrics : {}) as Record<string, unknown>;
  const close = metrics.range52wClose, asOf = calendarIso(metrics.range52wAsOf);
  if (typeof close !== 'number' || !Number.isFinite(close) || close <= 0 || !calendarIso(feedDay)) return null;
  const from = dividendMinusMonths(feedDay, 12);
  if (asOf && asOf <= from) return null;
  let rate = typeof metrics.dividendRate === 'number' && metrics.dividendRate > 0 ? metrics.dividendRate : null;
  const own = row.distributions && typeof row.distributions === 'object' ? row.distributions as Record<string, unknown> : null;
  if ((rate === null || held) && own &&/^(annual|yearly)/i.test(String(own.frequency || ''))) {
    const date = calendarIso(own.exDate), amount = Number(String(own.dividend === null || own.dividend === undefined ? '' : own.dividend).replace(/[$,\s]/g, ''));
    if (date && date > from && Number.isFinite(amount) && amount > 0) rate = amount;
  }
  return rate === null ? null : dividendRoundTo((rate / close) * 100, 2);
}

/** What stands behind an indicated yield; it starts with "indicated", which the brands map to the code of the basis */
export function dividendIndicatedKind(value: number | null): string {
  return value === null ? 'indicated yield not computable: no regular distribution in the last 12 months of the price history'
    : 'indicated yield computed by the updater: regular distributions of a year / last close (special and old distributions left out)';
}

/**
 * Puts the indicated yield into one published object (an index row, its `metrics`, a meta.json or its `yields`): the figure under
 * each name the brands use, its text, code and kind. Only a number is replaced. `official`: the fund has an official yield, so
 * only the separate indicated figure (ProShares, VanEck, SPDR) changes
 */
export function dividendSetIndicated(target: unknown, value: number | null, official: boolean): void {
  if (!target || typeof target !== 'object') return;
  const item = target as Record<string, unknown>;
  const before = item.dividendYield, effective = item.effectiveYield;
  const names = official ? ['indicatedYield', 'indicatedDividendYield'] : ['indicatedYield', 'indicatedDividendYield', 'dividendYield', 'effectiveYield'];
  // SP-Funds and WisdomTree publish the same figure as distributionRate
  if (!official && typeof before === 'number' && item.distributionRate === before) item.distributionRate = value;
  for (let i = 0; i < names.length; i += 1) {
    if (typeof item[names[i]] !== 'number') continue;
    item[names[i]] = value;
    if (`${names[i]}Text` in item) item[`${names[i]}Text`] = value === null ? '—' : `${value.toFixed(2)}%`;
  }
  if (official) return;
  if (typeof before === 'number') {
    if (typeof item.dividendYieldKind === 'string') item.dividendYieldKind = dividendIndicatedKind(value);
    if (typeof item.dividendYieldBasisText === 'string') item.dividendYieldBasisText = dividendIndicatedKind(value);
  }
  if (typeof effective === 'number' && typeof item.effectiveYieldBasis === 'string') item.effectiveYieldBasis = dividendIndicatedKind(value);
  if (value !== null) return;
  const codes = ['dividendYieldBasis', 'dividendYieldSource', 'effectiveYieldBasisCode'];
  for (let i = 0; i < codes.length; i += 1) if (item[codes[i]] === 'indicated') item[codes[i]] = null;
  const flags = ['dividendYieldComputed', 'effectiveYieldComputed'];
  for (let i = 0; i < flags.length; i += 1) if (item[flags[i]] === true) item[flags[i]] = false;
}

/**
 * Fresh meta.json objects that dividendHeldMeta kept back from the fund loop's write, by file URL; dividendWriteIndicated uses them
 * up. Kept on the function itself: a top-level const would not exist yet while the `await main()` above this block runs
 */
function dividendHeld(): Record<string, Record<string, unknown>> {
  const store = dividendHeld as unknown as { files?: Record<string, Record<string, unknown>> };
  if (!store.files) store.files = {};
  return store.files;
}

/** Sorted JSON of a meta.json without its time stamps: equal texts mean the same published content */
function dividendMetaText(value: unknown): string {
  return JSON.stringify(value, (key, item) => {
    if (key === 'generatedAt' || key === 'catalogReadAt' || key === 'savedAt') return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const sorted: Record<string, unknown> = {}, names = Object.keys(item).sort();
    for (let i = 0; i < names.length; i += 1) sorted[names[i]] = (item as Record<string, unknown>)[names[i]];
    return sorted;
  });
}

/** The indicated figure in every part of a meta.json that can carry it */
function dividendSetMeta(meta: Record<string, unknown>, value: number | null, official: boolean): void {
  dividendSetIndicated(meta, value, official);
  dividendSetIndicated(meta.yields, value, official);
  dividendSetIndicated(meta.metrics, value, official);
}

/**
 * Wraps the meta in the fund loop's write: `writeIfChanged(file, await dividendHeldMeta(file, meta))`. The loop knows only its own
 * indicated figure, withDividends puts the final one in later; without this every run would write the file twice and give an
 * unchanged fund a new time stamp. When the published file differs from `meta` in that figure alone, the published content is
 * returned (nothing to write) and `meta` waits for dividendWriteIndicated, which writes it if the final figure moved
 */
export async function dividendHeldMeta<T>(file: URL | string, meta: T): Promise<T> {
  const fs = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const url = file instanceof URL ? file : pathToFileURL(file);
  delete dividendHeld()[url.href];
  let published: Record<string, unknown> | null = null;
  try { published = JSON.parse(await fs.readFile(url, 'utf8')); } catch (_) { published = null; }
  if (!published || typeof published !== 'object' || Array.isArray(published)) return meta;
  const text = dividendMetaText(published);
  if (dividendMetaText(meta) === text) return meta;
  const parts = [published.yields, published.metrics, published];
  const names = ['indicatedYield', 'indicatedDividendYield', 'dividendYield', 'effectiveYield'];
  for (let n = 0; n < names.length; n += 1) {
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i] as Record<string, unknown> | null | undefined;
      if (!part || typeof part !== 'object' || !(names[n] in part)) continue;
      const value = part[names[n]];
      if (value !== null && typeof value !== 'number') continue;
      for (let k = 0; k < 2; k += 1) {
        const settled = JSON.parse(JSON.stringify(meta)) as Record<string, unknown>;
        dividendSetMeta(settled, value, k === 1);
        if (dividendMetaText(settled) !== text) continue;
        dividendHeld()[url.href] = JSON.parse(JSON.stringify(meta)) as Record<string, unknown>;
        return published as unknown as T;
      }
    }
  }
  return meta;
}

/**
 * The same figure in the fund's published meta.json (`dataFile` under `feedRoot`), which the fund loop wrote before the rate was
 * known, or the meta that dividendHeldMeta kept back. The file keeps its indent and is written only when its content changes; a
 * missing or broken file is left alone
 */
export async function dividendWriteIndicated(feedRoot: URL | string, dataFile: string, value: number | null, official: boolean): Promise<boolean> {
  const fs = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const root = feedRoot instanceof URL ? new URL(feedRoot.href.replace(/\/?$/, '/')) : new URL(pathToFileURL(String(feedRoot).replace(/\/?$/, '/')).href);
  const file = new URL(dataFile, root);
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  let meta: Record<string, unknown> | null = null;
  try { meta = text ? JSON.parse(text) : null; } catch (_) { meta = null; }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return false;
  const held = dividendHeld()[file.href];
  delete dividendHeld()[file.href];
  const published = held ? dividendMetaText(meta) : '';
  if (held) meta = held;
  dividendSetMeta(meta, value, official);
  if (held && dividendMetaText(meta) === published) return false;
  const indent = /^\{\r?\n( +)/.exec(text);
  const next = JSON.stringify(meta, null, indent ? indent[1].length : 0) + (text.slice(-1) === '\n' ? '\n' : '');
  if (next === text) return false;
  const temporary = new URL(`${file.href}.tmp-${process.pid}`);
  await fs.writeFile(temporary, next);
  await fs.rename(temporary, file);
  return true;
}

export type DividendsOptions = {
  /** Tap mode: `dividendsTap(...).seen` of the swing request */
  charts?: Record<string, DividendsChart | null>;
  /** Own-request mode: GETs swingChartUrl(ticker) through the brand's own Yahoo fetch, returns the body text or parsed JSON */
  fetchChart?: (url: string, ticker: string) => Promise<unknown>;
  /** Own-request mode: the funds this run updated; always pass it (`[]` under SKIP_YAHOO) */
  tickers?: string[] | null;
  /** The previously published index rows: a fund that is not recomputed keeps their dividend keys */
  previous?: unknown[] | null;
  /** Own-request mode: parallel chart requests, default 4 */
  concurrency?: number;
  /** Own-request mode: time for all requests (tests); default the time left to `deadlineAt`, at least dividendMinBudgetMs() */
  budgetMs?: number;
  /** Own-request mode: epoch ms of the run's soft deadline; default process start + dividendSoftDeadlineMs() */
  deadlineAt?: number;
  /** One call per failed chart, for the brand's log */
  onError?: (ticker: string, error: unknown) => void;
  /** The budget line, printed whenever the budget leaves funds unread (default console.warn: visible without VERBOSE) */
  log?: (line: string) => void;
};

/**
 * The index rows with the eight dividend keys in every `metrics`, after the swing keys and before `returnsBasis` and
 * `performanceAsOf`. Wired once: `withDividends(feedRoot, await withSwing(...), options)`.
 * - Tap mode (`charts`): a fund with a complete chart gets fresh keys, an incomplete chart is reported and keeps the published keys
 * - Own-request mode (`fetchChart`): one swingChartUrl request per fund of `tickers`, oldest refresh first (dividendQueueOrder over
 *   the published ranges.json and candles.json of `feedRoot`), until the soft deadline (`deadlineAt`, at least dividendMinBudgetMs());
 *   funds left unread keep their published keys and are named in one `[ dividend  ]` budget line through `log`
 * - A fund whose dividendYieldBasis is `indicated` gets dividendIndicatedYield in the row and in its meta.json
 * - A failed source never changes a published fund (`previous`, else the row's own keys); a row without `dataFile` gets
 *   dividendsEmpty(); a row without a `metrics` object is left as it is
 */
export async function withDividends<T>(feedRoot: URL | string, funds: T[], options?: DividendsOptions): Promise<T[]> {
  const opts: DividendsOptions = options || {};
  const list = Array.isArray(funds) ? funds : [];
  const rows = list.map((fund) => fund as unknown as Record<string, unknown>);
  const keys = Object.keys(dividendsEmpty());
  const tickerOf = (row: unknown): string => (row && typeof row === 'object' && typeof (row as Record<string, unknown>).ticker === 'string' ? String((row as Record<string, unknown>).ticker) : '');
  const hasData = (row: Record<string, unknown>): boolean => !!row && typeof row === 'object' && !!row.metrics && typeof row.metrics === 'object' && typeof row.dataFile === 'string' && row.dataFile !== '';
  const core = dividendCoreKeys();
  // published = the six keys of 2026-11-14 present; paymentsPerYear and payFrequency are null until a fresh chart fills them
  const own = (row: unknown): DividendRow | null => {
    const metrics = row && typeof row === 'object' ? (row as Record<string, unknown>).metrics : null;
    if (!metrics || typeof metrics !== 'object') return null;
    for (let k = 0; k < core.length; k += 1) if (!(core[k] in (metrics as Record<string, unknown>))) return null;
    const out = dividendsEmpty() as unknown as Record<string, unknown>;
    for (let k = 0; k < keys.length; k += 1) {
      if (keys[k] in (metrics as Record<string, unknown>)) out[keys[k]] = (metrics as Record<string, unknown>)[keys[k]];
    }
    return out as unknown as DividendRow;
  };
  const before: Record<string, unknown> = {};
  const previous = Array.isArray(opts.previous) ? opts.previous : [];
  for (let i = 0; i < previous.length; i += 1) if (tickerOf(previous[i])) before[tickerOf(previous[i])] = previous[i];
  const published = (row: Record<string, unknown>): DividendRow => own(before[tickerOf(row)]) || own(row) || dividendsEmpty();
  const computed: Array<DividendRow | null> = rows.map(() => null);
  const held: boolean[] = [];
  const isHeld = (chart: DividendsChart): boolean => dividendHeldAsOf(chart.events, chart.asOf, chart.firstDay) !== chart.asOf;
  const report = (ticker: string, error: unknown): void => { if (opts.onError) opts.onError(ticker, error); };
  if (opts.charts && typeof opts.charts === 'object') {
    const charts = opts.charts;
    for (let i = 0; i < rows.length; i += 1) {
      if (!hasData(rows[i])) continue;
      const ticker = tickerOf(rows[i]);
      if (!Object.prototype.hasOwnProperty.call(charts, ticker)) continue;
      const chart = charts[ticker];
      if (chart) { computed[i] = dividendRow(dividendListedChart(chart, rows[i])); held[i] = isHeld(chart); }
      else report(ticker, new Error('Yahoo chart is not a complete daily history'));
    }
  } else if (opts.fetchChart) {
    const fetchChart = opts.fetchChart;
    const wanted = Array.isArray(opts.tickers) ? opts.tickers.map((t) => String(t)) : null;
    const picked: number[] = [];
    for (let i = 0; i < rows.length; i += 1) if (hasData(rows[i]) && !(wanted && wanted.indexOf(tickerOf(rows[i])) < 0)) picked.push(i);
    const refreshed = await dividendRefreshDates(feedRoot);
    const queue = dividendQueueOrder(picked.map((i) => tickerOf(rows[i])), refreshed).map((k) => picked[k]);
    const started = Date.now();
    const deadlineAt = opts.deadlineAt !== undefined && Number.isFinite(Number(opts.deadlineAt)) ? Number(opts.deadlineAt) : started - process.uptime() * 1000 + dividendSoftDeadlineMs();
    const budget = opts.budgetMs !== undefined && Number.isFinite(Number(opts.budgetMs)) ? Math.max(0, Number(opts.budgetMs)) : Math.max(dividendMinBudgetMs(), deadlineAt - started);
    let next = 0, spent = false;
    const worker = async (): Promise<void> => {
      while (next < queue.length) {
        if (Date.now() - started >= budget) { spent = true; return; }
        const index = queue[next];
        next += 1;
        const ticker = tickerOf(rows[index]);
        try {
          const chart = dividendsFromChart(await fetchChart(swingChartUrl(ticker), ticker));
          if (!chart) throw new Error('Yahoo chart is not a complete daily history');
          computed[index] = dividendRow(dividendListedChart(chart, rows[index]));
          held[index] = isHeld(chart);
        } catch (error) {
          report(ticker, error);
        }
      }
    };
    const lanes = Math.max(1, Math.min(queue.length || 1, Math.floor(Number(opts.concurrency) || 4)));
    const workers: Array<Promise<void>> = [];
    for (let i = 0; i < lanes; i += 1) workers.push(worker());
    await Promise.all(workers);
    if (spent) {
      const left = queue.slice(next).map((i) => tickerOf(rows[i]));
      const line = `[ ${'dividend'.padEnd(9)} ] budget of ${Math.round(budget / 1000)} s reached: ${left.length} of ${queue.length} funds not read this run (oldest refresh first next run), their published dividend metrics and chart data kept: ${left.slice(0, 10).join(', ')}${left.length > 10 ? ` and ${left.length - 10} more` : ''}`;
      (opts.log || ((text: string) => console.warn(text)))(line);
    }
  }
  const out: T[] = [];
  let feedDay = '';
  for (let i = 0; i < rows.length; i += 1) {
    const bars = rows[i] && typeof rows[i] === 'object' ? rows[i].metrics as Record<string, unknown> | null : null;
    const day = bars && typeof bars === 'object' ? calendarIso(bars.range52wAsOf) : null;
    if (day && day > feedDay) feedDay = day;
  }
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object' || !row.metrics || typeof row.metrics !== 'object') { out.push(list[i]); continue; }
    const values = (hasData(row) ? computed[i] || published(row) : dividendsEmpty()) as unknown as Record<string, unknown>;
    // the dividend keys go in front of returnsBasis and performanceAsOf, which stay the last two keys (metrics contract)
    const metrics: Record<string, unknown> = {}, old = row.metrics as Record<string, unknown>, tail = ['returnsBasis', 'performanceAsOf'];
    const oldKeys = Object.keys(old);
    for (let k = 0; k < oldKeys.length; k += 1) if (tail.indexOf(oldKeys[k]) < 0 && keys.indexOf(oldKeys[k]) < 0) metrics[oldKeys[k]] = old[oldKeys[k]];
    for (let k = 0; k < keys.length; k += 1) metrics[keys[k]] = values[keys[k]];
    for (let k = 0; k < tail.length; k += 1) if (tail[k] in old) metrics[tail[k]] = old[tail[k]];
    const done: Record<string, unknown> = { ...row, metrics };
    if (hasData(row)) {
      const official = metrics.dividendYieldBasis !== 'indicated';
      const indicated = dividendIndicatedYield(done, feedDay, held[i]);
      dividendSetIndicated(metrics, indicated, official);
      dividendSetIndicated(done, indicated, official);
      await dividendWriteIndicated(feedRoot, String(row.dataFile), indicated, official);
    }
    out.push(done as unknown as T);
  }
  return out;
}
// </dividends>

// <benchmark> shared block of .claude/tools/etfs/etf-std/benchmark.block.ts, applied by apply-block.ts: never edit it in one repo
// Fund against SPY and QQQ from the Yahoo daily chart the swing and dividends blocks already request (plan
// .claude/docs/open-items/etf-benchmark-screeners-plan.md, section 3.1): `close` (split adjusted) for price metrics,
// `adjclose` (dividend and split adjusted) for total-return metrics. Two benchmark requests per run, kept in memory.
// No top-level consts (the block sits after `await main()`), no wall clock in any formula: a rerun on the same answers
// gives the same values. Horizons start on the calendar date H years before the last bar (Feb 29 -> Feb 28); Stocks
// `priceReturns` steps back H × 365.25 days, so the two pick the same bar unless a bar sits on the day in between.
// `fromStart: false`: days on another price scale were cut off the start (onOneScale), so there is no return since inception.
export type BenchSeries = { dates: string[]; close: number[]; adj: number[]; fromStart?: boolean };

/** The 32 benchmark keys of an index row's `metrics`, in key order; a key left out means "keep the published value" */
export type BenchmarkRow = Record<string, number | string | null>;

/** { SPY, QQQ }: null for a benchmark whose chart failed this run */
export type Benchmarks = Record<string, BenchSeries | null>;

export function benchmarkTickers(): string[] {
  return ['SPY', 'QQQ'];
}

/** 'SPY' -> 'Spy', 'QQQ' -> 'Qqq': the key suffix of a benchmark */
export function benchmarkSuffix(ticker: string): string {
  const t = String(ticker).toUpperCase();
  return t.charAt(0) + t.slice(1).toLowerCase();
}

/** Horizons in years of perf, maxDrawdown and vs */
function benchHorizons(): number[] {
  return [1, 3, 5, 10];
}

/** The eleven keys of one benchmark, in key order */
function benchKeysOf(ticker: string): string[] {
  const b = benchmarkSuffix(ticker);
  return [`vs${b}1y`, `vs${b}3y`, `vs${b}5y`, `vs${b}10y`, `beta1y${b}`, `corr1y${b}`, `upCapture3y${b}`, `downCapture3y${b}`, `relStrength3m${b}`, `stressReturn${b}`, `stressBasis${b}`];
}

/** The 32 keys in key order: perf, perfSi, maxDrawdown, the eleven of SPY, the eleven of QQQ, benchmarkAsOf */
export function benchmarkKeys(): string[] {
  const out: string[] = [];
  const horizons = benchHorizons();
  for (let i = 0; i < horizons.length; i += 1) out.push(`perf${horizons[i]}y`);
  out.push('perfSi');
  for (let i = 0; i < horizons.length; i += 1) out.push(`maxDrawdown${horizons[i]}y`);
  const tickers = benchmarkTickers();
  for (let i = 0; i < tickers.length; i += 1) {
    const keys = benchKeysOf(tickers[i]);
    for (let k = 0; k < keys.length; k += 1) out.push(keys[k]);
  }
  out.push('benchmarkAsOf');
  return out;
}

/** 32 nulls: a catalog-only row and a fund without a chart carry this */
export function benchmarkEmpty(): BenchmarkRow {
  const out: BenchmarkRow = {};
  const keys = benchmarkKeys();
  for (let k = 0; k < keys.length; k += 1) out[keys[k]] = null;
  return out;
}

/** 2 decimals, null for a non-finite value, never -0 */
function benchRound(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const r = Math.round(value * 100) / 100;
  return r === 0 ? 0 : r;
}

function benchPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function benchDayMs(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

/** The calendar date `years` before an ISO date, Feb 29 -> Feb 28 */
function benchYearsBack(iso: string, years: number): string {
  const year = String(Number(iso.slice(0, 4)) - years);
  const rest = iso.slice(4);
  return `${'0000'.slice(year.length)}${year}${rest === '-02-29' ? '-02-28' : rest}`;
}

/** Index of the last date on or before `iso`, -1 when every date is after it */
function benchOnOrBefore(dates: string[], iso: string): number {
  let lo = 0, hi = dates.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= iso) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** start(H) on `dates` up to its last date: null when the series starts after the anchor or the bar is more than 7 days before it */
function benchStart(dates: string[], years: number): number | null {
  if (!dates.length) return null;
  const anchor = benchYearsBack(dates[dates.length - 1], years);
  if (dates[0] > anchor) return null;
  const i = benchOnOrBefore(dates, anchor);
  if (i < 0 || benchDayMs(anchor) - benchDayMs(dates[i]) > 7 * 86400000) return null;
  return i;
}

/**
 * The Yahoo daily chart answer (text or parsed JSON, swingChartUrl) as a close and adjusted-close series. Null (a failed
 * source) under the rules of dividendsFromChart: no result, bars other than daily, no finite `meta.firstTradeDate`, first bar
 * more than 31 days after it; and when `indicators.adjclose[0].adjclose` is missing or fewer than 2 bars have both closes
 * finite and positive. The date of a bar is the UTC day of its timestamp; a repeated day keeps the later bar. Only the days
 * on the price scale of the last close are kept (onOneScale), fewer than 2 of them are a failed source too
 */
export function benchSeriesFromChart(payload: unknown): BenchSeries | null {
  let json: unknown = payload;
  if (typeof payload === 'string') {
    try { json = JSON.parse(payload); } catch (_) { return null; }
  }
  const chart = json && typeof json === 'object' ? (json as { chart?: { result?: unknown } }).chart : undefined;
  const results = chart && Array.isArray(chart.result) ? chart.result : null;
  const result = results && results[0] && typeof results[0] === 'object' ? (results[0] as Record<string, unknown>) : null;
  if (!result) return null;
  const meta = result.meta && typeof result.meta === 'object' ? (result.meta as Record<string, unknown>) : {};
  if (typeof meta.dataGranularity === 'string' && meta.dataGranularity !== '1d') return null;
  const stamps = Array.isArray(result.timestamp) ? (result.timestamp as unknown[]) : [];
  let first = Infinity;
  for (let i = 0; i < stamps.length; i += 1) {
    const stamp = stamps[i];
    if (typeof stamp === 'number' && Number.isFinite(stamp) && stamp < first) first = stamp;
  }
  if (first === Infinity) return null;
  const listed = meta.firstTradeDate;
  if (typeof listed !== 'number' || !Number.isFinite(listed)) return null;
  if (first - listed > 31 * 86400) return null;
  const indicators = result.indicators && typeof result.indicators === 'object' ? (result.indicators as Record<string, unknown>) : {};
  const quotes = Array.isArray(indicators.quote) ? (indicators.quote as unknown[]) : [];
  const quote = quotes[0] && typeof quotes[0] === 'object' ? (quotes[0] as Record<string, unknown>) : {};
  const adjusted = Array.isArray(indicators.adjclose) ? (indicators.adjclose as unknown[]) : [];
  const adjBlock = adjusted[0] && typeof adjusted[0] === 'object' ? (adjusted[0] as Record<string, unknown>) : {};
  if (!Array.isArray(adjBlock.adjclose)) return null;
  const adjs = adjBlock.adjclose as unknown[];
  const closes = Array.isArray(quote.close) ? (quote.close as unknown[]) : [];
  const out: BenchSeries = { dates: [], close: [], adj: [] };
  for (let i = 0; i < stamps.length; i += 1) {
    const stamp = stamps[i], close = closes[i], adj = adjs[i];
    if (typeof stamp !== 'number' || !Number.isFinite(stamp) || !benchPositive(close) || !benchPositive(adj)) continue;
    const date = new Date(stamp * 1000).toISOString().slice(0, 10);
    const n = out.dates.length;
    if (n && out.dates[n - 1] === date) { out.close[n - 1] = close; out.adj[n - 1] = adj; continue; }
    if (n && out.dates[n - 1] > date) continue; // out of order: never rewrite the past
    out.dates.push(date); out.close.push(close); out.adj.push(adj);
  }
  const days = out.dates.map((date, i) => ({ date, close: out.close[i], adj: out.adj[i] }));
  const kept = onOneScale(days);
  if (kept.length < 2) return null;
  if (kept.length === days.length) return out;
  const cut: BenchSeries = { dates: kept.map((day) => day.date), close: kept.map((day) => day.close), adj: kept.map((day) => day.adj) };
  if (!scaleReachesStart(days, kept)) cut.fromStart = false;
  return cut;
}

/** The dates present in both series, with both closes of each */
function benchCommon(fund: BenchSeries, bench: BenchSeries): { dates: string[]; fc: number[]; fa: number[]; bc: number[]; ba: number[] } {
  const at: Record<string, number> = {};
  for (let i = 0; i < bench.dates.length; i += 1) at[bench.dates[i]] = i;
  const out = { dates: [] as string[], fc: [] as number[], fa: [] as number[], bc: [] as number[], ba: [] as number[] };
  for (let i = 0; i < fund.dates.length; i += 1) {
    const k = at[fund.dates[i]];
    if (k === undefined) continue;
    out.dates.push(fund.dates[i]); out.fc.push(fund.close[i]); out.fa.push(fund.adj[i]); out.bc.push(bench.close[k]); out.ba.push(bench.adj[k]);
  }
  return out;
}

/**
 * The benchmark's latest fall of 10% or more on its closes inside the last 5 years up to its last bar: the running peak
 * starts as the highest close of the whole series up to the window start, an episode runs from a peak to the lowest close
 * before the close gets back to that peak (or the series ends); the one with the latest trough wins. Null when none
 */
export function benchmarkStress(bench: BenchSeries): { peak: string; trough: string; fall: number } | null {
  const c = bench.close, d = bench.dates;
  if (d.length < 2) return null;
  let from = benchOnOrBefore(d, benchYearsBack(d[d.length - 1], 5));
  if (from < 0) from = 0;
  let peak = 0;
  for (let i = 0; i <= from; i += 1) if (c[i] >= c[peak]) peak = i;
  let best: { p: number; t: number } | null = null, cur: { p: number; t: number } | null = null;
  for (let i = from; i < d.length; i += 1) {
    if (c[i] >= c[peak]) {
      if (cur && c[cur.t] / c[cur.p] - 1 <= -0.1) best = cur;
      peak = i; cur = null;
      continue;
    }
    if (!cur || c[i] < c[cur.t]) cur = { p: peak, t: i };
  }
  if (cur && c[cur.t] / c[cur.p] - 1 <= -0.1) best = cur;
  return best ? { peak: d[best.p], trough: d[best.t], fall: (c[best.t] / c[best.p] - 1) * 100 } : null;
}

/** pow(product of (1 + r), 1 / n) - 1 of the fund over the benchmark's, × 100; null below 6 months or a flat benchmark */
function benchCapture(fund: number, bench: number, months: number): number | null {
  if (months < 6) return null;
  const b = Math.pow(bench, 1 / months) - 1;
  return b === 0 ? null : benchRound(((Math.pow(fund, 1 / months) - 1) / b) * 100);
}

/** The eleven keys of one benchmark plus the asOf of the common series (empty object for a stale fund chart) */
function benchAgainst(fund: BenchSeries, bench: BenchSeries, ticker: string): { values: BenchmarkRow; asOf: string | null } {
  const keys = benchKeysOf(ticker);
  const values: BenchmarkRow = {};
  const fundEnd = fund.dates[fund.dates.length - 1], benchEnd = bench.dates[bench.dates.length - 1];
  // a fund chart more than 7 days older than the benchmark's: stale, its keys keep the published values
  if (benchDayMs(benchEnd) - benchDayMs(fundEnd) > 7 * 86400000) return { values, asOf: null };
  for (let k = 0; k < keys.length; k += 1) values[keys[k]] = null;
  const m = benchCommon(fund, bench);
  const n = m.dates.length;
  if (n < 2) return { values, asOf: n ? m.dates[n - 1] : null };
  const e = n - 1;
  const horizons = benchHorizons();
  for (let h = 0; h < horizons.length; h += 1) {
    const years = horizons[h];
    const s = fund.dates[0] > benchYearsBack(m.dates[e], years) ? null : benchStart(m.dates, years);
    if (s === null) continue;
    const growth = (x: number[]): number => (Math.pow(x[e] / x[s], 1 / years) - 1) * 100;
    values[keys[h]] = benchRound(growth(m.fa) - growth(m.ba));
  }
  // beta and correlation of daily log returns of adjclose over the last 252 returns
  if (n >= 253) {
    const x: number[] = [], y: number[] = [];
    for (let i = n - 252; i < n; i += 1) { x.push(Math.log(m.ba[i] / m.ba[i - 1])); y.push(Math.log(m.fa[i] / m.fa[i - 1])); }
    let mx = 0, my = 0;
    for (let i = 0; i < x.length; i += 1) { mx += x[i]; my += y[i]; }
    mx /= x.length; my /= y.length;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < x.length; i += 1) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) * (x[i] - mx); syy += (y[i] - my) * (y[i] - my); }
    if (sxx > 0) {
      values[keys[4]] = benchRound(sxy / sxx);
      if (syy > 0) values[keys[5]] = benchRound(sxy / Math.sqrt(sxx * syy));
    }
  }
  // up and down capture over the last 36 complete calendar months (month ends = last common bar of each month)
  const lastMonth = m.dates[e].slice(0, 7);
  const ends: number[] = [];
  for (let i = 0; i < e; i += 1) {
    if (m.dates[i].slice(0, 7) === lastMonth) break;
    if (m.dates[i + 1].slice(0, 7) !== m.dates[i].slice(0, 7)) ends.push(i);
  }
  if (ends.length >= 37) {
    const used = ends.slice(ends.length - 37);
    let fu = 1, bu = 1, nu = 0, fd = 1, bd = 1, nd = 0;
    for (let k = 1; k < used.length; k += 1) {
      const fr = m.fa[used[k]] / m.fa[used[k - 1]], br = m.ba[used[k]] / m.ba[used[k - 1]];
      if (br > 1) { fu *= fr; bu *= br; nu += 1; } else if (br < 1) { fd *= fr; bd *= br; nd += 1; }
    }
    values[keys[6]] = benchCapture(fu, bu, nu);
    values[keys[7]] = benchCapture(fd, bd, nd);
  }
  // relative strength: 63-bar price change of the fund minus the benchmark's, on the common series
  if (n >= 64) values[keys[8]] = benchRound((m.fc[e] / m.fc[e - 63] - m.bc[e] / m.bc[e - 63]) * 100);
  // the fund in the benchmark's latest 10% fall: total return from the peak date to the trough date
  const stress = benchmarkStress(bench);
  if (stress) {
    const p = benchOnOrBefore(fund.dates, stress.peak), t = benchOnOrBefore(fund.dates, stress.trough);
    if (p >= 0 && t >= 0 && fund.dates[p] === stress.peak && fund.dates[t] === stress.trough) {
      values[keys[9]] = benchRound((fund.adj[t] / fund.adj[p] - 1) * 100);
      values[keys[10]] = `${String(ticker).toUpperCase()} ${Math.round(stress.fall)}% ${stress.peak} to ${stress.trough}`;
    }
  }
  return { values, asOf: m.dates[e] };
}

/**
 * The 32 keys of one fund: perf (price, `close`), perfSi, maxDrawdown (total return, `adj`), then per benchmark vs, beta,
 * correlation, captures, relative strength and the stress pair, then benchmarkAsOf. `null`, never 0, where a rule says so;
 * the keys of a benchmark that is null in `benchmarks` (failed chart) or of a stale fund chart are left out (keep published)
 */
export function benchmarkRow(fund: BenchSeries, benchmarks: Benchmarks): BenchmarkRow {
  const all: BenchmarkRow = {};
  const d = fund.dates, end = d.length - 1;
  const horizons = benchHorizons();
  for (let h = 0; h < horizons.length; h += 1) {
    const s = end >= 0 ? benchStart(d, horizons[h]) : null;
    all[`perf${horizons[h]}y`] = s === null ? null : benchRound((fund.close[end] / fund.close[s] - 1) * 100);
    let dd: number | null = null;
    if (s !== null) {
      let peak = 0, low = 0;
      for (let i = s; i <= end; i += 1) {
        if (fund.adj[i] > peak) peak = fund.adj[i];
        const fall = fund.adj[i] / peak - 1;
        if (fall < low) low = fall;
      }
      dd = benchRound(low * 100);
    }
    all[`maxDrawdown${horizons[h]}y`] = dd;
  }
  all.perfSi = d.length >= 253 && fund.fromStart !== false ? benchRound((fund.close[end] / fund.close[0] - 1) * 100) : null;
  let asOf: string | null = null;
  const tickers = benchmarkTickers();
  for (let i = 0; i < tickers.length; i += 1) {
    const bench = benchmarks ? benchmarks[tickers[i]] : null;
    if (!bench || !bench.dates || bench.dates.length < 2 || end < 0) continue;
    const against = benchAgainst(fund, bench, tickers[i]);
    const keys = benchKeysOf(tickers[i]);
    for (let k = 0; k < keys.length; k += 1) if (keys[k] in against.values) all[keys[k]] = against.values[keys[k]];
    if (asOf === null && against.asOf) asOf = against.asOf;
  }
  all.benchmarkAsOf = asOf || (end >= 0 ? d[end] : null);
  const out: BenchmarkRow = {};
  const keys = benchmarkKeys();
  for (let k = 0; k < keys.length; k += 1) if (keys[k] in all) out[keys[k]] = all[keys[k]];
  return out;
}

/**
 * The SPY and QQQ daily charts through the brand's own Yahoo fetch, once per run and before any fund chart. A failed or
 * incomplete chart is null (its eleven keys keep the published values for every fund) and is reported once
 */
export async function benchmarkLoad(fetchChart: (url: string, ticker: string) => Promise<unknown>, onError?: (ticker: string, error: unknown) => void): Promise<Benchmarks> {
  const out: Benchmarks = {};
  const tickers = benchmarkTickers();
  for (let i = 0; i < tickers.length; i += 1) {
    const ticker = tickers[i];
    try {
      const series = benchSeriesFromChart(await fetchChart(swingChartUrl(ticker), ticker));
      if (!series) throw new Error('Yahoo chart is not a complete daily history with adjusted closes');
      out[ticker] = series;
    } catch (error) {
      out[ticker] = null;
      if (onError) onError(ticker, error);
    }
  }
  return out;
}

/**
 * Wraps the fetch of the swing request (Yahoo-mode brands) or of the dividends request (history-mode brands): every answer
 * also fills `seen[ticker]` with the fund's 32 values (null for an incomplete chart), the payload goes back untouched; only
 * the values are kept, never the series; a rejected fetch stores nothing and rethrows
 */
export function benchmarkTap(fetchChart: (url: string, ticker: string) => Promise<unknown>, benchmarks: Benchmarks): { fetchChart: (url: string, ticker: string) => Promise<unknown>; seen: Record<string, BenchmarkRow | null> } {
  const seen: Record<string, BenchmarkRow | null> = {};
  return {
    seen,
    fetchChart: async (url: string, ticker: string): Promise<unknown> => {
      const payload = await fetchChart(url, ticker);
      const series = benchSeriesFromChart(payload);
      seen[ticker] = series ? benchmarkRow(series, benchmarks) : null;
      return payload;
    },
  };
}

export type BenchmarkOptions = {
  /** `benchmarkTap(...).seen`; `{}` under SKIP_YAHOO */
  rows?: Record<string, BenchmarkRow | null>;
  /** The previously published index rows: a fund without fresh values keeps their benchmark keys */
  previous?: unknown[] | null;
  /** One call per fund whose chart was incomplete, for the brand's log */
  onError?: (ticker: string, error: unknown) => void;
};

/**
 * The index rows with the 32 benchmark keys in every `metrics`, after the dividend keys and before `returnsBasis` and
 * `performanceAsOf`. Wired once: `withBenchmark(feedRoot, await withDividends(...), options)`.
 * - A fund in `rows` with values gets them key by key (a key left out keeps the published value); in `rows` with null is
 *   reported and keeps the published keys; absent keeps the published keys silently
 * - Published keys: `previous` (by ticker) first, else the row's own, else null; a row without `dataFile` gets
 *   benchmarkEmpty(); a row without a `metrics` object is left as it is
 */
export async function withBenchmark<T>(feedRoot: URL | string, funds: T[], options?: BenchmarkOptions): Promise<T[]> {
  const opts: BenchmarkOptions = options || {};
  const list = Array.isArray(funds) ? funds : [];
  const keys = benchmarkKeys();
  const tail = ['returnsBasis', 'performanceAsOf'];
  const tickerOf = (row: unknown): string => (row && typeof row === 'object' && typeof (row as Record<string, unknown>).ticker === 'string' ? String((row as Record<string, unknown>).ticker) : '');
  const metricsOf = (row: unknown): Record<string, unknown> | null => {
    const metrics = row && typeof row === 'object' ? (row as Record<string, unknown>).metrics : null;
    return metrics && typeof metrics === 'object' ? (metrics as Record<string, unknown>) : null;
  };
  const before: Record<string, unknown> = {};
  const previous = Array.isArray(opts.previous) ? opts.previous : [];
  for (let i = 0; i < previous.length; i += 1) if (tickerOf(previous[i])) before[tickerOf(previous[i])] = previous[i];
  const rows = opts.rows && typeof opts.rows === 'object' ? opts.rows : {};
  const out: T[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const row = list[i] as unknown as Record<string, unknown>;
    const old = metricsOf(row);
    if (!old) { out.push(list[i]); continue; }
    const values: Record<string, unknown> = benchmarkEmpty();
    if (typeof row.dataFile === 'string' && row.dataFile !== '') {
      const ticker = tickerOf(row);
      const earlier = metricsOf(before[ticker]);
      const published = earlier && keys.some((key) => key in earlier) ? earlier : old;
      for (let k = 0; k < keys.length; k += 1) if (keys[k] in published) values[keys[k]] = published[keys[k]];
      if (Object.prototype.hasOwnProperty.call(rows, ticker)) {
        const fresh = rows[ticker];
        if (fresh) {
          for (let k = 0; k < keys.length; k += 1) if (fresh[keys[k]] !== undefined) values[keys[k]] = fresh[keys[k]];
        } else if (opts.onError) {
          opts.onError(ticker, new Error('Yahoo chart is not a complete daily history with adjusted closes'));
        }
      }
    }
    // the benchmark keys go in front of returnsBasis and performanceAsOf, which stay the last two keys (metrics contract)
    const metrics: Record<string, unknown> = {};
    const oldKeys = Object.keys(old);
    for (let k = 0; k < oldKeys.length; k += 1) if (tail.indexOf(oldKeys[k]) < 0 && keys.indexOf(oldKeys[k]) < 0) metrics[oldKeys[k]] = old[oldKeys[k]];
    for (let k = 0; k < keys.length; k += 1) metrics[keys[k]] = values[keys[k]];
    for (let k = 0; k < tail.length; k += 1) if (tail[k] in old) metrics[tail[k]] = old[tail[k]];
    out.push({ ...row, metrics } as unknown as T);
  }
  return out;
}
// </benchmark>

// <price-ranges> shared block of .claude/tools/etfs/etf-std/price-ranges.block.ts, applied by apply-block.ts: never edit it in one repo
// `api/<feed>/ranges.json`: the lowest and highest daily close of nine windows (1W to 10Y) per fund, read by the accounts
// app (workspace pattern .claude/docs/patterns/price-ranges-feed, plan .claude/docs/plans/price-ranges.md section 7). The
// rules and the file text are those of Stocks scripts/metrics/ranges.ts; etf-std/blocks.test.ts runs both on the shared
// test vector and on one price set and expects identical output. Source: the split-adjusted `close` of the Yahoo daily
// chart the brand already requests (swing request in Yahoo-mode brands, dividends request in history-mode brands), read by
// a tap: no extra request. No top-level consts (the block sits after `await main()`), no wall clock in any range.

/** One symbol of ranges.json: the last bar, the first bar and low and high per window (null = history too short) */
export type PriceRangesEntry = { asOf: string; close: number; since: string; low: Array<number | null>; high: Array<number | null> };

/** Window names in file order; a reader finds a window by its name, never by its index */
export function priceRangeWindows(): string[] {
  return ['1W', '1M', '1Q', '6M', '1Y', '2Y', '3Y', '5Y', '10Y'];
}

/** First day of a window ending on `lastDate` (the day is inside): 1W = 7 days back, the others calendar months back, the day clipped to a shorter month */
export function priceRangeStart(lastDate: string, window: string): string {
  if (window === '1W') return new Date(Date.parse(`${lastDate}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10);
  const months: Record<string, number> = { '1M': 1, '1Q': 3, '6M': 6, '1Y': 12, '2Y': 24, '3Y': 36, '5Y': 60, '10Y': 120 };
  if (!(window in months)) throw new Error(`unknown price range window ${window}`);
  const y = Number(lastDate.slice(0, 4)), m = Number(lastDate.slice(5, 7)), d = Number(lastDate.slice(8, 10));
  const target = new Date(Date.UTC(y, m - 1 - months[window], 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

function priceRangesRound(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * The nine windows of one daily close series (any order; a repeated date keeps the last bar read, bars without an ISO date
 * or a finite positive close are dropped). A window is every bar on or after its start; it is covered only when the
 * history has a bar on or before the start, else null in low and high. Null under 2 bars
 */
export function priceRangesOf(days: Array<{ date: string; close: number }>): PriceRangesEntry | null {
  const byDate: Record<string, number> = {};
  const list = Array.isArray(days) ? days : [];
  for (let i = 0; i < list.length; i += 1) {
    const day = list[i];
    if (!day || typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
    if (typeof day.close !== 'number' || !Number.isFinite(day.close) || day.close <= 0) continue;
    byDate[day.date] = day.close;
  }
  const dates = Object.keys(byDate).sort();
  if (dates.length < 2) return null;
  const first = dates[0], last = dates[dates.length - 1];
  const low: Array<number | null> = [], high: Array<number | null> = [];
  const windows = priceRangeWindows();
  for (let w = 0; w < windows.length; w += 1) {
    const start = priceRangeStart(last, windows[w]);
    if (first > start) { low.push(null); high.push(null); continue; }
    let min = Infinity, max = -Infinity;
    for (let i = dates.length - 1; i >= 0 && dates[i] >= start; i -= 1) {
      const close = byDate[dates[i]];
      if (close < min) min = close;
      if (close > max) max = close;
    }
    low.push(priceRangesRound(min));
    high.push(priceRangesRound(max));
  }
  return { asOf: last, close: priceRangesRound(byDate[last]), since: first, low, high };
}

/**
 * Wraps the brand's Yahoo daily chart fetch (the swing request in Yahoo mode, the dividends request in history mode):
 * every answer also fills `seen[ticker]` with the fund's entry, null for an answer that is no daily series (weekly bars, no
 * result, not JSON, under 2 closes) or a truncated one (first bar more than 31 days after `meta.firstTradeDate` when the
 * answer has it). The payload goes back untouched; only the entry is kept, never the series; a rejected fetch stores
 * nothing and rethrows. Days on another price scale than the last close (onOneScale) are left out with one `[ scale     ]`
 * line (console.warn, visible without VERBOSE); `since` stays the first bar of the chart, a window before the change is null
 */
export function priceRangesTap(fetchChart: (url: string, ticker: string) => Promise<unknown>): { fetchChart: (url: string, ticker: string) => Promise<unknown>; seen: Record<string, PriceRangesEntry | null> } {
  const seen: Record<string, PriceRangesEntry | null> = {};
  return {
    seen,
    fetchChart: async (url: string, ticker: string): Promise<unknown> => {
      const payload = await fetchChart(url, ticker);
      const days = swingDaysFromChart(payload);
      const kept = days ? onOneScale(days) : [];
      let entry = days ? priceRangesOf(kept) : null;
      if (days && kept.length < days.length) {
        const gone = days.filter((day) => kept.indexOf(day) < 0);
        const bad = gone[gone.length - 1], after = kept.filter((day) => day.date > bad.date)[0];
        console.warn(`[ ${'scale'.padEnd(9)} ] ${ticker}: ${gone.length} days from ${gone[0].date} to ${bad.date} are on another price scale (${bad.close.toFixed(2)}, then ${after.close.toFixed(2)} on ${after.date}): left out of the metrics`);
        if (entry) entry.since = days[0].date;
      }
      if (entry) {
        let json: unknown = payload;
        if (typeof payload === 'string') {
          try { json = JSON.parse(payload); } catch (_) { json = null; }
        }
        const chart = json && typeof json === 'object' ? (json as { chart?: { result?: unknown } }).chart : undefined;
        const result = chart && Array.isArray(chart.result) && chart.result[0] && typeof chart.result[0] === 'object' ? (chart.result[0] as Record<string, unknown>) : {};
        const meta = result.meta && typeof result.meta === 'object' ? (result.meta as Record<string, unknown>) : {};
        const listed = meta.firstTradeDate;
        if (typeof listed === 'number' && Number.isFinite(listed) && Date.parse(`${entry.since}T00:00:00Z`) - listed * 1000 > 31 * 86400000) entry = null;
      }
      seen[ticker] = entry;
      return payload;
    },
  };
}

/** The file text of ranges.json: one top-level key per line, `ranges` with one symbol per line, a newline at the end */
export function priceRangesText(doc: Record<string, unknown>): string {
  const keys = Object.keys(doc);
  const lines: string[] = [];
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k];
    if (key !== 'ranges') { lines.push(`${JSON.stringify(key)}: ${JSON.stringify(doc[key])}`); continue; }
    const ranges = doc.ranges && typeof doc.ranges === 'object' ? (doc.ranges as Record<string, unknown>) : {};
    const symbols = Object.keys(ranges).map((symbol) => `${JSON.stringify(symbol)}: ${JSON.stringify(ranges[symbol])}`);
    lines.push(symbols.length ? `"ranges": {\n${symbols.join(',\n')}\n}` : '"ranges": {}');
  }
  return `{\n${lines.join(',\n')}\n}\n`;
}

export type PriceRangesOptions = {
  /** `priceRangesTap(...).seen`; `{}` when no chart was read this run (SKIP_YAHOO, deadline) */
  rows?: Record<string, PriceRangesEntry | null>;
  /** One call per fund whose chart gave no usable series (or a truncated one), for the brand's log */
  onError?: (ticker: string, error: unknown) => void;
  /** Clock of `generatedAt` (tests) */
  now?: () => Date;
};

/**
 * Writes `<feedRoot>/ranges.json` (feedRoot = the folder of index.json) after the index rows are final. Entries: every
 * fund of `funds` with a `dataFile`, sorted by ticker; a fund with a fresh entry in `rows` gets it, a fund with null in
 * `rows`, with a fresh entry that starts more than 31 days after its published `since` (a truncated answer) or not in
 * `rows` keeps its published entry (the first two are reported); a fund that left the index or has no `dataFile` loses
 * it. The file is written atomically (tmp file plus rename) and only when its text changed with `generatedAt` left out;
 * no file is created while there is no entry. Returns true when it wrote
 */
export async function writePriceRanges(feedRoot: URL | string, funds: unknown[], options?: PriceRangesOptions): Promise<boolean> {
  const opts: PriceRangesOptions = options || {};
  const fs = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const root = feedRoot instanceof URL ? new URL(feedRoot.href.replace(/\/?$/, '/')) : new URL(pathToFileURL(String(feedRoot).replace(/\/?$/, '/')).href);
  const file = new URL('ranges.json', root);
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  let published: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) published = parsed as Record<string, unknown>;
  } catch (_) { published = null; }
  const old = published && published.ranges && typeof published.ranges === 'object' && !Array.isArray(published.ranges) ? (published.ranges as Record<string, unknown>) : {};
  const rows = opts.rows && typeof opts.rows === 'object' ? opts.rows : {};
  const tickers: string[] = [];
  const list = Array.isArray(funds) ? funds : [];
  for (let i = 0; i < list.length; i += 1) {
    const row = list[i] as Record<string, unknown> | null;
    if (!row || typeof row !== 'object' || typeof row.ticker !== 'string' || !row.ticker || typeof row.dataFile !== 'string' || row.dataFile === '') continue;
    if (tickers.indexOf(row.ticker) < 0) tickers.push(row.ticker);
  }
  tickers.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const ranges: Record<string, unknown> = {};
  for (let i = 0; i < tickers.length; i += 1) {
    const ticker = tickers[i];
    const before = old[ticker] && typeof old[ticker] === 'object' ? (old[ticker] as Record<string, unknown>) : null;
    let entry: unknown = before;
    if (Object.prototype.hasOwnProperty.call(rows, ticker)) {
      const fresh = rows[ticker];
      const since = before && typeof before.since === 'string' ? Date.parse(`${before.since}T00:00:00Z`) : NaN;
      if (!fresh) {
        if (opts.onError) opts.onError(ticker, new Error('Yahoo chart is not a complete daily close series'));
      } else if (Number.isFinite(since) && Date.parse(`${fresh.since}T00:00:00Z`) - since > 31 * 86400000) {
        if (opts.onError) opts.onError(ticker, new Error(`Yahoo chart starts ${fresh.since}, after the published price ranges since ${String(before ? before.since : '')}`));
      } else {
        entry = fresh;
      }
    }
    if (entry) ranges[ticker] = entry;
  }
  const count = Object.keys(ranges).length;
  if (!published && !count) return false;
  const stamp = (opts.now ? opts.now() : new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const doc: Record<string, unknown> = {
    schemaVersion: 1, generatedAt: stamp, basis: 'Close', source: 'Yahoo Finance public chart API (split-adjusted daily close)',
    windows: priceRangeWindows(), counts: { symbols: count }, ranges,
  };
  const withoutStamp = (value: Record<string, unknown>): string => {
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) if (key !== 'generatedAt') copy[key] = value[key];
    return JSON.stringify(copy);
  };
  if (published && typeof published.generatedAt === 'string' && withoutStamp(published) === withoutStamp(doc)) doc.generatedAt = published.generatedAt;
  const next = priceRangesText(doc);
  if (next === text) return false;
  await fs.mkdir(root, { recursive: true });
  const tmp = new URL(`ranges.json.${process.pid}.tmp`, root);
  await fs.writeFile(tmp, next, 'utf8');
  await fs.rename(tmp, file);
  return true;
}
// </price-ranges>

// <candles> shared block of .claude/tools/etfs/etf-std/candles.block.ts, applied by apply-block.ts: never edit it in one repo
// `api/<feed>/candles.json`: the last three candles of D W M Q Y by daily closes and the highest close before the previous
// and before the current month per fund, read by the accounts app (workspace pattern .claude/docs/patterns/candles-feed,
// plan .claude/docs/plans/swing-low-screener-84a94096.md section 0). The rules and the file text are those of the pattern;
// etf-std/blocks.test.ts runs this block on the shared test vector of the pattern. Source: the split-adjusted `close` of
// the Yahoo daily chart the brand already requests (swing request in Yahoo-mode brands, dividends request in history-mode
// brands), read by a tap in front of the price ranges tap: no extra request. No top-level consts (the block sits after
// `await main()`), no wall clock in any candle: everything is counted from the date of the last bar.

/** One candle: [period start, lowest daily close, highest daily close, close of its last bar] */
export type CandlesCandle = [string, number, number, number];

/** One symbol of candles.json: the last bar, the first bar, three candles per timeframe (oldest first, null = no bars) and the ATH before the previous and the current month; `chartSince` is never published */
export type CandlesEntry = { asOf: string; close: number; since: string; D: Array<CandlesCandle | null>; W: Array<CandlesCandle | null>; M: Array<CandlesCandle | null>; Q: Array<CandlesCandle | null>; Y: Array<CandlesCandle | null>; ath: Array<[number, string] | null>; chartSince?: string };

/** Timeframe names in file order */
export function candleTimeframes(): string[] {
  return ['D', 'W', 'M', 'Q', 'Y'];
}

/** Start of the period that holds `date`: D the date, W its Monday, M the first of its month, Q of its quarter, Y January 1 */
export function candlePeriodStart(timeframe: string, date: string): string {
  if (timeframe === 'D') return date;
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  if (timeframe === 'W') {
    const at = Date.UTC(y, m - 1, d);
    return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
  }
  if (timeframe === 'M') return new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
  if (timeframe === 'Q') return new Date(Date.UTC(y, Math.floor((m - 1) / 3) * 3, 1)).toISOString().slice(0, 10);
  if (timeframe === 'Y') return new Date(Date.UTC(y, 0, 1)).toISOString().slice(0, 10);
  throw new Error(`unknown candle timeframe ${timeframe}`);
}

/** The period start `periods` periods after (negative: before) a period start: W 7 days a period, M Q Y 1, 3, 12 calendar months */
export function candlePeriodShift(timeframe: string, start: string, periods: number): string {
  const y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7)), d = Number(start.slice(8, 10));
  if (timeframe === 'W') return new Date(Date.UTC(y, m - 1, d) + periods * 7 * 86400000).toISOString().slice(0, 10);
  const months: Record<string, number> = { M: 1, Q: 3, Y: 12 };
  if (!(timeframe in months)) throw new Error(`no period shift for candle timeframe ${timeframe}`);
  return new Date(Date.UTC(y, m - 1 + months[timeframe] * periods, 1)).toISOString().slice(0, 10);
}

function candlesRound(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * The candles of one daily close series (any order; a repeated date keeps the last bar read, bars without an ISO date or
 * a finite positive close are dropped). D: the last three bars; W M Q Y: the period of the last bar, the one before it and
 * one more back, each holding every bar with start <= date < the next period start (null when it has none). ath: the
 * highest close before the previous and before the current month (the earliest date of equal closes; null when no bar is
 * that old). Null under 2 bars
 */
export function candlesOf(days: Array<{ date: string; close: number }>): CandlesEntry | null {
  const byDate: Record<string, number> = {};
  const list = Array.isArray(days) ? days : [];
  for (let i = 0; i < list.length; i += 1) {
    const day = list[i];
    if (!day || typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
    if (typeof day.close !== 'number' || !Number.isFinite(day.close) || day.close <= 0) continue;
    byDate[day.date] = day.close;
  }
  const dates = Object.keys(byDate).sort();
  if (dates.length < 2) return null;
  const first = dates[0], last = dates[dates.length - 1];
  const daily: Array<CandlesCandle | null> = [];
  for (let k = 3; k >= 1; k -= 1) {
    const i = dates.length - k;
    if (i < 0) { daily.push(null); continue; }
    const close = candlesRound(byDate[dates[i]]);
    daily.push([dates[i], close, close, close]);
  }
  const periods: Record<string, Array<CandlesCandle | null>> = {};
  const timeframes = ['W', 'M', 'Q', 'Y'];
  for (let t = 0; t < timeframes.length; t += 1) {
    const timeframe = timeframes[t];
    const current = candlePeriodStart(timeframe, last);
    const candles: Array<CandlesCandle | null> = [];
    for (let back = 2; back >= 0; back -= 1) {
      const start = candlePeriodShift(timeframe, current, -back);
      const next = candlePeriodShift(timeframe, current, 1 - back);
      let min = Infinity, max = -Infinity, close = 0, found = false;
      for (let i = 0; i < dates.length; i += 1) {
        if (dates[i] < start) continue;
        if (dates[i] >= next) break;
        const value = byDate[dates[i]];
        if (value < min) min = value;
        if (value > max) max = value;
        close = value;
        found = true;
      }
      candles.push(found ? [start, candlesRound(min), candlesRound(max), candlesRound(close)] : null);
    }
    periods[timeframe] = candles;
  }
  const month = candlePeriodStart('M', last);
  const ath: Array<[number, string] | null> = [];
  const limits = [candlePeriodShift('M', month, -1), month];
  for (let a = 0; a < limits.length; a += 1) {
    let best: [number, string] | null = null;
    for (let i = 0; i < dates.length && dates[i] < limits[a]; i += 1) {
      if (!best || byDate[dates[i]] > best[0]) best = [byDate[dates[i]], dates[i]];
    }
    ath.push(best ? [candlesRound(best[0]), best[1]] : null);
  }
  return { asOf: last, close: candlesRound(byDate[last]), since: first, D: daily, W: periods.W, M: periods.M, Q: periods.Q, Y: periods.Y, ath };
}

/**
 * Wraps the brand's Yahoo daily chart fetch (the swing request in Yahoo mode, the dividends request in history mode):
 * every answer also fills `seen[ticker]` with the fund's entry, null for an answer that is no daily series (weekly bars, no
 * result, not JSON, under 2 closes) or a truncated one (first bar more than 31 days after `meta.firstTradeDate` when the
 * answer has it). The payload goes back untouched; only the entry is kept, never the series; a rejected fetch stores
 * nothing and rethrows. Days on another price scale than the last close are left out (onOneScale), `chartSince`
 * then holds the first bar of the chart
 */
export function candlesTap(fetchChart: (url: string, ticker: string) => Promise<unknown>): { fetchChart: (url: string, ticker: string) => Promise<unknown>; seen: Record<string, CandlesEntry | null> } {
  const seen: Record<string, CandlesEntry | null> = {};
  return {
    seen,
    fetchChart: async (url: string, ticker: string): Promise<unknown> => {
      const payload = await fetchChart(url, ticker);
      const days = swingDaysFromChart(payload);
      let entry = days ? candlesOf(onOneScale(days)) : null;
      if (entry && days && entry.since > days[0].date) entry.chartSince = days[0].date;
      if (entry) {
        let json: unknown = payload;
        if (typeof payload === 'string') {
          try { json = JSON.parse(payload); } catch (_) { json = null; }
        }
        const chart = json && typeof json === 'object' ? (json as { chart?: { result?: unknown } }).chart : undefined;
        const result = chart && Array.isArray(chart.result) && chart.result[0] && typeof chart.result[0] === 'object' ? (chart.result[0] as Record<string, unknown>) : {};
        const meta = result.meta && typeof result.meta === 'object' ? (result.meta as Record<string, unknown>) : {};
        const listed = meta.firstTradeDate;
        if (typeof listed === 'number' && Number.isFinite(listed) && Date.parse(`${entry.chartSince || entry.since}T00:00:00Z`) - listed * 1000 > 31 * 86400000) entry = null;
      }
      seen[ticker] = entry;
      return payload;
    },
  };
}

/** The file text of candles.json: one top-level key per line, `candles` with one symbol per line, a newline at the end */
export function candlesText(doc: Record<string, unknown>): string {
  const keys = Object.keys(doc);
  const lines: string[] = [];
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k];
    if (key !== 'candles') { lines.push(`${JSON.stringify(key)}: ${JSON.stringify(doc[key])}`); continue; }
    const candles = doc.candles && typeof doc.candles === 'object' ? (doc.candles as Record<string, unknown>) : {};
    const symbols = Object.keys(candles).map((symbol) => `${JSON.stringify(symbol)}: ${JSON.stringify(candles[symbol])}`);
    lines.push(symbols.length ? `"candles": {\n${symbols.join(',\n')}\n}` : '"candles": {}');
  }
  return `{\n${lines.join(',\n')}\n}\n`;
}

export type CandlesOptions = {
  /** `candlesTap(...).seen`; `{}` when no chart was read this run (SKIP_YAHOO, deadline) */
  rows?: Record<string, CandlesEntry | null>;
  /** One call per fund whose chart gave no usable series (or a truncated one), for the brand's log */
  onError?: (ticker: string, error: unknown) => void;
  /** Clock of `generatedAt` (tests) */
  now?: () => Date;
};

/**
 * Writes `<feedRoot>/candles.json` (feedRoot = the folder of index.json) after the index rows are final. Entries: every
 * fund of `funds` with a `dataFile`, sorted by ticker; a fund with a fresh entry in `rows` gets it, a fund with null in
 * `rows`, with a fresh entry that starts more than 31 days after its published `since` (a truncated answer) or not in
 * `rows` keeps its published entry (the first two are reported); a fund that left the index or has no `dataFile` loses
 * it. The file is written atomically (tmp file plus rename) and only when its text changed with `generatedAt` left out;
 * no file is created while there is no entry. Returns true when it wrote
 */
export async function writeCandles(feedRoot: URL | string, funds: unknown[], options?: CandlesOptions): Promise<boolean> {
  const opts: CandlesOptions = options || {};
  const fs = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const root = feedRoot instanceof URL ? new URL(feedRoot.href.replace(/\/?$/, '/')) : new URL(pathToFileURL(String(feedRoot).replace(/\/?$/, '/')).href);
  const file = new URL('candles.json', root);
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  let published: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) published = parsed as Record<string, unknown>;
  } catch (_) { published = null; }
  const old = published && published.candles && typeof published.candles === 'object' && !Array.isArray(published.candles) ? (published.candles as Record<string, unknown>) : {};
  const rows = opts.rows && typeof opts.rows === 'object' ? opts.rows : {};
  const tickers: string[] = [];
  const list = Array.isArray(funds) ? funds : [];
  for (let i = 0; i < list.length; i += 1) {
    const row = list[i] as Record<string, unknown> | null;
    if (!row || typeof row !== 'object' || typeof row.ticker !== 'string' || !row.ticker || typeof row.dataFile !== 'string' || row.dataFile === '') continue;
    if (tickers.indexOf(row.ticker) < 0) tickers.push(row.ticker);
  }
  tickers.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const candles: Record<string, unknown> = {};
  for (let i = 0; i < tickers.length; i += 1) {
    const ticker = tickers[i];
    const before = old[ticker] && typeof old[ticker] === 'object' ? (old[ticker] as Record<string, unknown>) : null;
    let entry: unknown = before;
    if (Object.prototype.hasOwnProperty.call(rows, ticker)) {
      const fresh = rows[ticker];
      const since = before && typeof before.since === 'string' ? Date.parse(`${before.since}T00:00:00Z`) : NaN;
      if (!fresh) {
        if (opts.onError) opts.onError(ticker, new Error('Yahoo chart is not a complete daily close series'));
      } else if (Number.isFinite(since) && Date.parse(`${fresh.chartSince || fresh.since}T00:00:00Z`) - since > 31 * 86400000) {
        if (opts.onError) opts.onError(ticker, new Error(`Yahoo chart starts ${fresh.since}, after the published candles since ${String(before ? before.since : '')}`));
      } else {
        const { chartSince: _chart, ...rest } = fresh; // the start of the chart only settles the check above
        entry = rest;
      }
    }
    if (entry) candles[ticker] = entry;
  }
  const count = Object.keys(candles).length;
  if (!published && !count) return false;
  const stamp = (opts.now ? opts.now() : new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const doc: Record<string, unknown> = {
    schemaVersion: 1, generatedAt: stamp, basis: 'Close', source: 'Yahoo Finance public chart API (split-adjusted daily close)',
    timeframes: candleTimeframes(), counts: { symbols: count }, candles,
  };
  const withoutStamp = (value: Record<string, unknown>): string => {
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) if (key !== 'generatedAt') copy[key] = value[key];
    return JSON.stringify(copy);
  };
  if (published && typeof published.generatedAt === 'string' && withoutStamp(published) === withoutStamp(doc)) doc.generatedAt = published.generatedAt;
  const next = candlesText(doc);
  if (next === text) return false;
  await fs.mkdir(root, { recursive: true });
  const tmp = new URL(`candles.json.${process.pid}.tmp`, root);
  await fs.writeFile(tmp, next, 'utf8');
  await fs.rename(tmp, file);
  return true;
}
// </candles>

// <sec-contact> shared block of .claude/tools/etfs/etf-std/sec-contact.block.ts, applied by apply-block.ts: never edit it in one repo
import * as secContactFs from 'node:fs';
import * as secContactPath from 'node:path';
/**
 * ~/.config/daggerok/sec-ua: the owner's SEC contact, one line, outside every repo (investments/scripts/update-data.sh asks for it
 * once). Only from $HOME, never the account's home directory: a test child started with a bare env (PATH, TZ) reads no file
 */
export function secContactFile(): string | null {
  const home = process.env.HOME ?? '';
  return home ? secContactPath.join(home, '.config', 'daggerok', 'sec-ua') : null;
}
/**
 * The default of SEC_UA when the environment has none (env SEC_UA > this file > blank): the file trimmed, '' when it is missing.
 * Never read under bun test (NODE_ENV=test): tests pass a path. A second line or a NUL is an error, like the CR/LF/NUL check of
 * every control. Function declarations only: the brand calls it at module load, before the rest of this block runs.
 */
export function secContactFromFile(path: string | null = process.env.NODE_ENV === 'test' ? null : secContactFile()): string {
  if (!path) return '';
  let text = '';
  try { text = secContactFs.readFileSync(path, 'utf8'); } catch { return ''; }
  const value = text.trim();
  if (/[\r\n\0]/.test(value)) throw new Error(`${path}: one line expected (the SEC contact: your name and email)`);
  return value;
}
/**
 * The SEC contact when the run has none: the line of ~/.config/daggerok/sec-ua, '' without it. Under bun test (NODE_ENV=test)
 * a fixed dummy contact instead, so the mocked SEC paths of the brand tests run as before and no test reads the real file
 */
export function secContactDefault(): string {
  return process.env.NODE_ENV === 'test' ? 'Test Agent test@invalid.test' : secContactFromFile(secContactFile());
}
/**
 * SEC contact guard (2026-12-09, recipe etf-std/rollout-sec-ua-env.md). No repo file holds the contact: the brand's config
 * default and code fallback are '', SEC_UA comes from the environment (the owner's shell, the repository secret SEC_UA in CI).
 * This guard adds the default of the local machine, so every brand gets it whatever its config plumbing. Wired once in main(),
 * right after installSystemCa(...): `globalThis.fetch = guardSecContact(globalThis.fetch);`
 * - the contact goes to sec.gov only: there a blank or missing User-Agent gets secContactDefault() (read once per run)
 * - still blank on sec.gov: the request never leaves the machine, one notice line per run, then it fails at once as a failed
 *   source, so the EDGAR fallback is skipped and the published data of the fund is kept
 * - elsewhere a User-Agent that is blank or carries the contact (an email address, or the value of SEC_UA) becomes the plain tool
 *   name: the Vanguard sites answer 403 to an email address there (2026-12-24, B-2); every other request passes unchanged
 */
// texts as functions: the brand's main() runs before this block's consts are initialized (the block sits at the end of the file)
function secContactMissingText(): string { return 'SEC_UA is blank: SEC EDGAR requests are skipped (set SEC_UA or ~/.config/daggerok/sec-ua, see README)'; }
function secContactGenericUaText(): string { return 'daggerok ETF feed'; }
export const SEC_CONTACT_MISSING = secContactMissingText();
export const SEC_CONTACT_GENERIC_UA = secContactGenericUaText();
export function secContactHost(url: string): boolean {
  try { return /(^|\.)sec\.gov$/i.test(new URL(url).hostname); } catch { return false; }
}
/** A User-Agent that carries the SEC contact: any email address, or the SEC_UA of the environment as it is */
export function secContactInAgent(agent: string): boolean {
  const contact = (process.env.SEC_UA ?? '').trim();
  return agent.includes('@') || (contact !== '' && agent.trim() === contact);
}
export function guardSecContact(fetchImpl: typeof fetch, log: (line: string) => void = console.warn, fallback: () => string = secContactDefault): typeof fetch {
  if ('secContactGuard' in fetchImpl) return fetchImpl; // a second main() in the same process wraps nothing twice
  let noticed = false;
  let local: string | null = null;
  const guarded = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = typeof input === 'object' && 'url' in input && 'headers' in input ? input : null;
    const url = typeof input === 'string' ? input : request ? request.url : String(input);
    const headers = new Headers(init && init.headers ? init.headers : request ? request.headers : undefined);
    const agent = headers.get('User-Agent');
    if (!secContactHost(url)) {
      if (agent === null || (agent.trim() && !secContactInAgent(agent))) return fetchImpl(input, init);
      headers.set('User-Agent', secContactGenericUaText());
      return fetchImpl(input, Object.assign({}, init, { headers }));
    }
    if (agent !== null && agent.trim()) return fetchImpl(input, init);
    if (local === null) local = fallback().trim();
    if (!local) {
      if (!noticed) { noticed = true; log(`[ notice    ] ${secContactMissingText()}`); }
      throw new Error(secContactMissingText());
    }
    headers.set('User-Agent', local);
    return fetchImpl(input, Object.assign({}, init, { headers }));
  };
  Object.defineProperty(guarded, 'secContactGuard', { value: true });
  return guarded as unknown as typeof fetch;
}
// </sec-contact>

// <stale-nav> shared block of .claude/tools/etfs/etf-std/stale-nav.block.ts, applied by apply-block.ts: never edit it in one repo
/** An index row as far as this block reads it: the date of its NAV. */
export type StaleNavRow = { asOfDate?: unknown };

/** The weekdays after `from` and before `today` (both ISO, `today` itself is not over yet). An exchange holiday counts as a weekday. */
export function weekdaysBetween(from: string, today: string): number {
  let count = 0;
  for (let at = Date.parse(`${from}T00:00:00Z`) + 86400000; at < Date.parse(`${today}T00:00:00Z`); at += 86400000) {
    const day = new Date(at).getUTCDay();
    if (day !== 0 && day !== 6) count += 1;
  }
  return count;
}

/**
 * The newest NAV date of the whole brand and whether the brand stands still: more than 3 weekdays without a newer NAV of any
 * fund (review B-22: Global-X stood still from 2026-12-15 and Sprott from 2026-12-17 while every run was green). One newest
 * date for all funds on purpose: closed and thinly updated funds are old in a healthy feed. An issuer that is one day late
 * around an exchange holiday stays under the limit. A date more than 7 days ahead is a typo of the site and is not read
 * (Themes dates its files a day or two ahead).
 */
export function staleNav(rows: ReadonlyArray<StaleNavRow>, now: Date): { newest: string | null; weekdays: number; stale: boolean } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
  let newest: string | null = null;
  for (let i = 0; i < rows.length; i++) {
    const day = calendarIso(rows[i].asOfDate);
    if (day && day <= limit && (!newest || day > newest)) newest = day;
  }
  const weekdays = newest ? weekdaysBetween(newest, today) : 0;
  return { newest, weekdays, stale: rows.length > 0 && (!newest || weekdays > 3) };
}

/**
 * Prints the newest NAV date of the run; when the brand stands still, a warning in the log, in the step summary and as an
 * annotation of the GitHub run. The run stays green: the published data is old, not wrong. Under bun test only with an
 * explicit `now`, since the mocked feeds carry fixed old dates.
 */
export async function reportStaleNav(rows: ReadonlyArray<StaleNavRow>, now?: Date, env: Record<string, string | undefined> = process.env): Promise<void> {
  if (!now && process.env.NODE_ENV === 'test') return;
  const found = staleNav(rows, now ?? new Date());
  if (!found.stale) {
    if (found.newest) console.log(`[ source    ] newest NAV date ${found.newest}`);
    return;
  }
  const text = found.newest
    ? `STALE NAV: the newest NAV date of all ${rows.length} funds is ${found.newest}, ${found.weekdays} weekdays without a newer one: the source is blocked, stopped or changed its layout`
    : `STALE NAV: none of the ${rows.length} funds has a readable NAV date: the source changed its layout`;
  console.warn(`[ stale     ] WARNING ${text}`);
  if (env.GITHUB_ACTIONS === 'true') console.log(`::warning title=Stale NAV::${text}`);
  if (env.GITHUB_STEP_SUMMARY) {
    const fs = await import('node:fs/promises');
    await fs.appendFile(env.GITHUB_STEP_SUMMARY, `### STALE NAV\n\n${text}\n\n`, 'utf8').catch(() => undefined);
  }
}
// </stale-nav>

// <valid-exchange> shared block of .claude/tools/etfs/etf-std/valid-exchange.block.ts, applied by apply-block.ts: never edit it in one repo
/** An index row as far as this block reads it. */
export type ExchangeRow = { ticker?: unknown; exchange?: unknown };

/**
 * True for the only valid exchanges (Cboe, Nasdaq, NYSE, NYSE Arca and American, by name, Yahoo code or MIC), false for any
 * other named venue (TXSE, OTC, foreign), null when the row names none.
 */
export function onValidExchange(exchange: unknown): boolean | null {
  const name = String(exchange ?? '').trim();
  if (!/[a-z]/i.test(name) || /^(n\/a|null|undefined|unknown)$/i.test(name)) return null;
  if (/texas|chicago|otc|over.the.counter/i.test(name)) return false;
  return /^(nasdaq|nyse|new york stock exchange|national association of securities dealers|cboe|bats)/i.test(name)
    || /^(NGM|NMS|NCM|NYQ|PCX|ASE|BTS|XNAS|XNGS|XNMS|XNCM|XNYS|ARCX|XASE)$/i.test(name);
}

/**
 * Takes the funds off the valid exchanges out of `rows` (in place) and returns their tickers. `known`: funds proven to be
 * listed elsewhere, used only while the row names no exchange (a failed source must not bring them back). A published fund
 * leaves only in a `full` run, and only while at most 3 funds or 5% of the feed go at once: more is a broken source, then
 * the published rows stay. A fund that is not published yet is never added.
 */
export function takeOffExchange(rows: ExchangeRow[], previous: ReadonlyArray<ExchangeRow>, options: { full: boolean; known?: ReadonlyArray<string> }): string[] {
  const published = previous.map((row) => String(row.ticker));
  const venue = (row: ExchangeRow): string | null => {
    const valid = onValidExchange(row.exchange);
    if (valid === false) return String(row.exchange);
    return valid === null && (options.known ?? []).indexOf(String(row.ticker)) >= 0 ? 'known' : null;
  };
  const off = rows.filter((row) => venue(row) !== null);
  const leaving = off.filter((row) => published.indexOf(String(row.ticker)) >= 0);
  const broken = leaving.length > Math.max(3, Math.floor(published.length * 0.05));
  if (options.full && broken) console.warn(`[ exchange  ] WARNING ${leaving.length} of ${published.length} published funds look off the valid exchanges: a broken source, none is dropped`);
  const out = options.full && !broken ? off : off.filter((row) => leaving.indexOf(row) < 0);
  if (out.length) console.log(`[ exchange  ] off the valid exchanges, not published: ${out.map((row) => `${row.ticker} (${venue(row)})`).join(', ')}`);
  for (const row of out) rows.splice(rows.indexOf(row), 1);
  return out.map((row) => String(row.ticker));
}

/** Removes funds/<T>/ and the tradingview.json stamp of funds that left the feed; ranges.json and candles.json follow the index rows. */
export async function removeFundFiles(feedRoot: URL | string, tickers: ReadonlyArray<string>): Promise<void> {
  if (!tickers.length) return;
  const fs = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const root = feedRoot instanceof URL ? new URL(feedRoot.href.replace(/\/?$/, '/')) : new URL(pathToFileURL(String(feedRoot).replace(/\/?$/, '/')).href);
  for (const ticker of tickers) if (/^[A-Z0-9][A-Z0-9.-]*$/.test(ticker)) await fs.rm(new URL(`funds/${ticker}/`, root), { recursive: true, force: true });
  const file = new URL('tradingview.json', root);
  const text = await fs.readFile(file, 'utf8').catch(() => null);
  if (text === null) return;
  let stamps: { tickers?: Record<string, unknown> };
  try { stamps = JSON.parse(text); } catch { return; }
  const listed = tickers.filter((ticker) => stamps?.tickers?.[ticker] !== undefined);
  if (!listed.length || !stamps.tickers) return;
  for (const ticker of listed) delete stamps.tickers[ticker];
  const temp = new URL(`tradingview.json.${process.pid}.tmp`, root);
  await fs.writeFile(temp, `${JSON.stringify(stamps, null, 2)}\n`, 'utf8');
  await fs.rename(temp, file);
}
// </valid-exchange>
