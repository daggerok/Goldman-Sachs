// Bun's test runner provides these globals at runtime.
/// <reference types="bun" />
/// <reference lib="esnext" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CLOSED_FUNDS,
  onValidExchange,
  takeOffExchange,
  CONTROL_NAMES,
  HOLDINGS_GUARD_RELAX,
  DERIVED_RETURNS_BASIS,
  NO_DATA_BASIS,
  OFFICIAL_RETURNS_BASIS,
  annualizedToTotal,
  aumToUsd,
  closePriceDate,
  closedFund,
  sameDayPremium,
  deriveMetrics,
  fetchText,
  firstDate,
  firstNumber,
  frequencyCodeLabel,
  gsDetailVariables,
  gsListedTickers,
  holdingsGuard,
  holdingsWeightCount,
  indexRowFromMeta,
  inferDistributionFrequency,
  installSystemCa,
  isCertError,
  isGsFinder,
  isGsFundDetail,
  isinFromCusip,
  main,
  mergeOfficialReturns,
  mergePublishedRows,
  monthDateToIso,
  nportHoldingsSheet,
  nportIsFresh,
  nportTickers,
  numberOrNull,
  paceRequests,
  parseAumRange,
  parseCatalogText,
  parseChart,
  parseCsv,
  parseHistoryRange,
  parseNportFiling,
  parseOfficialReturns,
  parseProductPage,
  parseRange,
  parseRanges,
  parseSecCompanyNames,
  parseUsListings,
  parseSecFundTickers,
  paymentsPerYearForFrequency,
  performanceAsOf,
  placeholderRow,
  postFetchFilterReasons,
  priceReturns,
  readConfig,
  recordIssuerDirectResult,
  resetIssuerDirectState,
  resetPacing,
  resolveControls,
  rotateAfterCursor,
  runOnLane,
  runtimeControls,
  seedCatalogFunds,
  selectDistributionFrequency,
  setApiRootForTests,
  setFetchTuningForTests,
  toIsoDate,
  toTextLines,
  withMetricsContract,
  yieldBasisFromKind,
  yieldBasisFromYields,
  yahooChartQuery,
  cliFlags, CLI_FLAGS_HELP,
} from './update-data';
import { GOLDMAN_SACHS_FUNDS } from './update-data';

// ---------------------------------------------------------------------------
// Fixtures: verbatim shapes observed on am.gs.com (2026-09-21)
// ---------------------------------------------------------------------------

const FUND_FINDER_MARKDOWN = [
  'Title: Fund Finder - Goldman Sachs Asset Management',
  '',
  'URL Source: https://am.gs.com/en-us/individual/funds?locale=en-us&audience=individual&sf=funds&filters=funds%7CETF&limit=100',
  '',
  'Markdown Content:',
  '# Fund Finder',
  '',
  '48 Funds (48 Share Classes)',
  '',
  '## [Goldman Sachs Access Treasury 0-1 Year ETF](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf)',
  '',
  'GBIL',
  '',
  'FIXED INCOME',
  '',
  'FUND OVERVIEW',
  '',
  '|  | Symbol | NAVas of Sep 17, 2026 | Average Annual Returnsas of Aug 31, 2026 | Distribution Frequency | Documents |',
  '| 1Yr | 3Yr | 5Yr | 10Yr | Inception |',
  '| [381430529](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf) | GBIL | 99.98 USD | 3.7% | 4.52% | 3.5% | - | 2.31%<br>Sep 6, 2016 | Monthly | article |',
  '',
  '## [Goldman Sachs ActiveBeta U.S. Large Cap Equity ETF](https://am.gs.com/en-us/individual/funds/detail/PV102394/381430503/goldman-sachs-active-beta-u-s-large-cap-equity-etf)',
  '',
  'GSLC',
  '',
  'EQUITY',
  '',
  'FUND OVERVIEW',
  '',
  '|  | Symbol | NAVas of Sep 17, 2026 | Average Annual Returnsas of Aug 31, 2026 | Distribution Frequency | Documents |',
  '| 1Yr | 3Yr | 5Yr | 10Yr | Inception |',
  '| [381430503](https://am.gs.com/en-us/individual/funds/detail/PV102394/381430503/goldman-sachs-active-beta-u-s-large-cap-equity-etf) | GSLC | 145.45 USD | 16.62% | 19.58% | 11.38% | 14.48% | 14.03%<br>Sep 17, 2015 | Quarterly | article |',
  '',
  '## [Goldman Sachs Data Enhanced Emerging Markets Equity ETF](https://am.gs.com/en-us/individual/funds/detail/PV110439/38149W390/goldman-sachs-data-enhanced-emerging-markets-equity-etf)',
  '',
  'GEMQ',
  '',
  'EQUITY',
  '',
  'FUND OVERVIEW',
  '',
  '|  | Symbol | NAVas of Sep 17, 2026 | Average Annual Returnsas of -- | Distribution Frequency | Documents |',
  '| 1Yr | 3Yr | 5Yr | 10Yr | Inception |',
  '| [38149W390](https://am.gs.com/en-us/individual/funds/detail/PV110439/38149W390/goldman-sachs-data-enhanced-emerging-markets-equity-etf) | GEMQ | 23.94 USD | - | - | - | - | -<br>Sep 9, 2026 | Annually | article |',
].join('\n');

const FUND_FINDER_HTML = `<!DOCTYPE html><html><head><title>Fund Finder - Goldman Sachs Asset Management</title>
<script>window.app = {"a":1};</script><style>.x{color:red}</style></head>
<body><div>48 Funds (48 Share Classes)</div>
<div class="fund-card"><h2><a href="/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf">Goldman Sachs Access Treasury 0-1 Year ETF</a></h2>
<div>GBIL</div><div>FIXED INCOME</div><div>FUND OVERVIEW</div>
<table><tr><th></th><th>Symbol</th><th>NAV as of Sep 17, 2026</th><th>Average Annual Returns as of Aug 31, 2026</th><th>Distribution Frequency</th><th>Documents</th></tr>
<tr><th>1Yr</th><th>3Yr</th><th>5Yr</th><th>10Yr</th><th>Inception</th></tr>
<tr><td><a href="/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf">381430529</a></td><td>GBIL</td><td>99.98 USD</td><td>3.7%</td><td>4.52%</td><td>3.5%</td><td>-</td><td>2.31%<br>Sep 6, 2016</td><td>Monthly</td><td>article</td></tr>
</table></div>
<div class="fund-card"><h2><a href="/en-us/individual/funds/detail/PV103623/38150K103/goldman-sachs-physical-gold-etf">Goldman Sachs Physical Gold ETF</a></h2>
<div>AAAU</div><div>COMMODITIES</div><div>FUND OVERVIEW</div>
<table><tr><th></th><th>Symbol</th><th>NAV as of Sep 17, 2026</th><th>Average Annual Returns as of Aug 31, 2026</th><th>Distribution Frequency</th><th>Documents</th></tr>
<tr><th>1Yr</th><th>3Yr</th><th>5Yr</th><th>10Yr</th><th>Inception</th></tr>
<tr><td><a href="/en-us/individual/funds/detail/PV103623/38150K103/goldman-sachs-physical-gold-etf">38150K103</a></td><td>AAAU</td><td>43.05 USD</td><td>32.81%</td><td>32.65%</td><td>20.02%</td><td>-</td><td>17.36%<br>Jul 26, 2018</td><td>None</td><td>article</td></tr>
</table></div></body></html>`;

const FUND_PAGE_MARKDOWN = [
  'Title: Goldman Sachs Access Treasury 0-1 Year ETF | GBIL | Class Common Shares',
  '',
  'URL Source: https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf',
  '',
  'Markdown Content:',
  '# Goldman Sachs Access Treasury 0-1 Year ETF',
  '',
  'FIXED INCOME',
  '',
  '#### Share Class',
  '',
  'Common Shares',
  '',
  '#### Symbol',
  '',
  'GBIL',
  '',
  '#### CUSIP',
  '',
  '381430529',
  '',
  '## Fund Data',
  '',
  '### Quick Stats',
  '',
  'Net Asset Valuesas of Sep 17, 2026',
  '',
  '99.98USD',
  '',
  '0.01 (0.01%)',
  '',
  'Total Fund Assets (Daily)as of Sep 17, 2026',
  '',
  '7,877.70MMUSD',
  '',
  'Total Fund Assets (Monthly)as of Aug 31, 2026',
  '',
  '7,639.03MMUSD',
  '',
  'Number of Holdings',
  '',
  '40',
  '',
  '### Key Facts',
  '',
  'Asset Class',
  '',
  'Fixed Income',
  '',
  'Fund Inception Date',
  '',
  'Sep 6, 2016',
  '',
  'Benchmark / Comparative Index',
  '',
  'FTSE US Treasury 0-1 Year Composite Select Index (Total Return, Unhedged, USD)',
  '',
  'Exchange',
  '',
  'NYSE Arca',
  '',
  'Nav Ticker',
  '',
  'GBIL.NV',
  '',
  'Intraday Nav Ticker',
  '',
  'GBILIV',
  '',
  '### Fees & Expenses',
  '',
  'Net Expense Ratio',
  '',
  '0.12%',
  '',
  'Gross Expense Ratio',
  '',
  '0.14%',
  '',
  '## Performance',
  '',
  'Market Priceas of Sep 17, 2026',
  '',
  '99.99USD',
  '',
  'Market Price 52 - week Range ($)as of Sep 17, 2026',
  '',
  '100.26-99.85USD',
  '',
  'Premium Discountas of Sep 17, 2026',
  '',
  '0.01%',
  '',
  'Bid/Ask',
  '',
  '99.99USD',
  '',
  '30-Day Median Bid/Ask Spreadas of Sep 17, 2026',
  '',
  '0.01%',
  '',
  '- [**Cumulative Returns (%)** as of Aug 31, 2026](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf#)',
  '- [**Annualized Returns (%)** as of Aug 31, 2026](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf#)',
  '',
  '| label | Since Inception | 1Mth | 3Mth | 6Mth | YTD |',
  '| --- | --: | --: | --: | --: | --: |',
  '| NAV | 25.65 | 0.31 | 0.89 | 1.74 | 2.30 |',
  '| Market Price Returns | 25.64 | 0.29 | 0.89 | 1.74 | 2.28 |',
  '| FTSE US Treasury 0-1 Year Composite Select Index (Total Return, Unhedged, USD) | 27.02 | 0.31 | 0.92 | 1.81 | 2.39 |',
  '',
  '| label | 1Yr | 3Yr | 5Yr | 10Yr |',
  '| --- | --: | --: | --: | --: |',
  '| NAV | 3.70 | 4.52 | 3.50 | N/A |',
  '| Market Price Returns | 3.69 | 4.50 | 3.50 | N/A |',
  '',
  '- [**Average Annualized Returns (%)** as of Aug 31, 2026](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf#)',
  '- [**Quarterly Annualized Returns (%)** as of Jun 30, 2026](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf#)',
  '- [**Calendar Year Returns** as of Aug 31, 2026](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf#)',
  '',
  '| label | Since Inception | 1Yr | 5Yr |',
  '| --- | --: | --: | --: |',
  '| NAV | 2.31 | 3.70 | 3.50 |',
  '| Market Price | 2.31 | 3.69 | 3.50 |',
  '',
  '| label | Since Inception | 1Yr | 5Yr |',
  '| --- | --: | --: | --: |',
  '| NAV | 2.29 | 3.81 | 3.37 |',
  '| Market Price | 2.29 | 3.82 | 3.36 |',
  '',
  '|  | 2017 | 2018 | 2019 |',
  '| NAV | 0.71 | 1.77 | 2.32 |',
  '',
  '| Number of days at Premium | 14 |',
  '| Number of days at NAV | 32 |',
  '| Number of days at Discount | 16 |',
  '',
  '12 Month Trailing Distribution Rateas of Aug 31, 2026',
  '',
  '3.67',
  '',
  'Standardized 30-Day Subsidized Yieldsas of Aug 31, 2026',
  '',
  '3.69',
  '',
  'Standardized 30-Day Unsubsidized Yieldsas of Aug 31, 2026',
  '',
  '3.67',
  '',
  '| Ex-Date | Record Date | Pay Date | $ Amount | Distributions | Short Term Cap Gains | Long Term Cap Gains |',
  '| 09/01/2026 | 09/01/2026 | 09/08/2026 | 0.3047 | 0.3047 | -- | -- |',
  '| 08/03/2026 | 08/03/2026 | 08/07/2026 | 0.3053 | 0.3053 | -- | -- |',
  '| 12/31/2025 | 12/31/2025 | 01/07/2026 | -- | -- | -- | -- |',
  '| 12/31/2025 | 12/31/2025 | 01/07/2026 | 0.3382 | 0.3382 | -- | -- |',
  '| 12/31/2025 | 12/31/2025 | 01/07/2026 | 0.3382 | 0.3382 | -- | -- |',
  '',
  '## Allocations',
  '',
  'All Holdingsas of Sep 17, 2026',
  '',
  'download',
  '',
  '- [**Top 10 Holdings** as of Sep 17, 2026](https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf#)',
  '',
  '53.52% of Total Portfolio',
  '',
  '| US GOVT T-BILL 08 OCT 2026 | 7.2% |',
  '',
  '| US GOVT T-BILL 27 NOV 2026 | 7.15% |',
  '',
  '| Others | 46.48% |',
].join('\n');

const FUND_PAGE_HTML = `<html><head><title>Goldman Sachs ActiveBeta U.S. Large Cap Equity ETF | GSLC | Class Common Shares</title></head><body>
<h1>Goldman Sachs ActiveBeta U.S. Large Cap Equity ETF</h1>
<div>EQUITY</div>
<h4>Share Class</h4><div>Common Shares</div>
<h4>Symbol</h4><div>GSLC</div>
<h4>CUSIP</h4><div>381430503</div>
<h2>Fund Data</h2><h3>Quick Stats</h3>
<div>Net Asset Value as of Sep 17, 2026</div><div>145.45USD</div><div>1.61 (1.12%)</div>
<div>Total Fund Assets (Daily) as of Sep 17, 2026</div><div>15,098.52MMUSD</div>
<div>Total Fund Assets (Monthly) as of Aug 31, 2026</div><div>15,182.53MMUSD</div>
<div>Number of Holdings</div><div>427.0</div>
<h3>Key Facts</h3>
<table><tr><th>Asset Class</th><td>Equity</td></tr>
<tr><th>Fund Inception Date</th><td>Sep 17, 2015</td></tr>
<tr><th>Benchmark / Comparative Index</th><td>Goldman Sachs ActiveBeta U.S. Large Cap Equity Index</td></tr>
<tr><th>Exchange</th><td>NYSE Arca</td></tr>
<tr><th>Nav Ticker</th><td>GSLC.NV</td></tr>
<tr><th>Intraday Nav Ticker</th><td>GSLCIV</td></tr></table>
<h3>Fees &amp; Expenses</h3>
<div>Net Expense Ratio</div><div>0.09%</div>
<div>Gross Expense Ratio</div><div>0.09%</div>
<h2>Performance</h2>
<div>Market Price as of Sep 17, 2026</div><div>145.41USD</div>
<div>Premium Discount as of Sep 17, 2026</div><div>-0.03%</div>
<div>Bid/Ask</div><div>145.46USD</div>
<div><a href="#">Cumulative Returns (%)</a> as of Aug 31, 2026</div>
<div><a href="#">Annualized Returns (%)</a> as of Aug 31, 2026</div>
<table><tr><th>label</th><th>Since Inception</th><th>1Mth</th><th>3Mth</th><th>6Mth</th><th>YTD</th></tr>
<tr><td>NAV</td><td>321.75</td><td>2.47</td><td>2.14</td><td>11.13</td><td>11.11</td></tr>
<tr><td>Market Price Returns</td><td>321.96</td><td>2.48</td><td>2.20</td><td>11.22</td><td>11.13</td></tr></table>
<table><tr><th>label</th><th>1Yr</th><th>3Yr</th><th>5Yr</th><th>10Yr</th></tr>
<tr><td>NAV</td><td>16.62</td><td>19.58</td><td>11.38</td><td>14.48</td></tr>
<tr><td>Market Price Returns</td><td>16.61</td><td>19.59</td><td>11.40</td><td>14.49</td></tr></table>
<div><a href="#">Quarterly Annualized Returns (%)</a> as of Jun 30, 2026</div>
<table><tr><th>label</th><th>1Yr</th><th>5Yr</th><th>10Yr</th></tr>
<tr><td>NAV</td><td>18.03</td><td>11.95</td><td>14.50</td></tr>
<tr><td>Market Price</td><td>18.09</td><td>11.95</td><td>14.50</td></tr></table>
<div>12 Month Trailing Distribution Rate as of Aug 31, 2026</div><div>0.92</div>
<div>Standardized 30-Day Subsidized Yields as of Aug 31, 2026</div><div>0.97</div>
<div>Standardized 30-Day Unsubsidized Yields as of Aug 31, 2026</div><div>0.97</div>
<table><tr><th>Ex-Date</th><th>Record Date</th><th>Pay Date</th><th>$ Amount</th><th>Distributions</th><th>Short Term Cap Gains</th><th>Long Term Cap Gains</th></tr>
<tr><td>06/24/2026</td><td>06/24/2026</td><td>06/30/2026</td><td>0.3447</td><td>0.3447</td><td>--</td><td>--</td></tr>
<tr><td>03/25/2026</td><td>03/25/2026</td><td>03/31/2026</td><td>0.3409</td><td>0.3409</td><td>--</td><td>--</td></tr></table>
<div>Top 10 Holdings as of Sep 17, 2026</div><div>35.85% of Total Portfolio</div>
<table><tr><td>NVIDIA Corp</td><td>8.01%</td></tr>
<tr><td>Apple Inc</td><td>7.45%</td></tr>
<tr><td>Others</td><td>64.15%</td></tr></table>
</body></html>`;

// The live render keeps a separator row, spaced labels and no <br> between return and date.
const FUND_FINDER_LIVE = [
  'Markdown Content:',
  '# Fund Finder',
  '',
  '## [Goldman Sachs Access Emerging Markets USD Bond ETF](https://am.gs.com/en-us/individual/funds/detail/PV102979/381430388/goldman-sachs-access-emerging-markets-usd-bond-etf)',
  '',
  'GEMD',
  '',
  'FIXED INCOME',
  '',
  'FUND OVERVIEW',
  '',
  '|  | Symbol | NAV as of Sep 17, 2026 | Average Annual Returns as of Aug 31, 2026 | Distribution Frequency | Documents |',
  '| --- | --- | --- | --- | --- |',
  '| 1Yr | 3Yr | 5Yr | 10Yr | Inception |',
  '| [381430388](https://am.gs.com/en-us/individual/funds/detail/PV102979/381430388/goldman-sachs-access-emerging-markets-usd-bond-etf) | GEMD | 41.04 USD | 6.11% | 8.03% | - | - | 2.02% Feb 15, 2022 | Monthly | article |',
  '',
  '* * *',
].join('\n');

// Fund data API (am.gs.com/services/funds, GraphQL POST) answers, the direct path since the October 2026
// redesign made the finder and the fund pages client-rendered (2026-10-18 shapes, trimmed).
const finderRow = (ticker: string, pv: string, cusip: string, name: string, assetClass: string, frequency: string, inception: string, nav: string, returns: string[], returnsAsOf: string, fundType = 'ETF') => ({
  fundName: name, fundType, pvNumber: pv, shareClassId: cusip, ticker, marketingAssetClass: assetClass, distributionFrequency: frequency, shareClassInceptionDate: inception,
  dailyPerformance: { nav: { asAtDate: '2026-09-17', value: nav } },
  monthlyPerformance: { asAtDate: returnsAsOf, annualisedReturns1yr: returns[0], annualisedReturns3yr: returns[1], annualisedReturns5yr: returns[2], annualisedReturns10yr: returns[3], annualisedReturnsSinceIncept: returns[4] },
});
const FUND_FINDER_JSON = JSON.stringify({ data: { fundShareClasses: { funds: [
  finderRow('GBIL', 'PV102645', '381430529', 'Goldman Sachs Access Treasury 0-1 Year ETF', 'Fixed Income', 'Monthly', '2016-09-06', '99.98', ['3.70', '4.52', '3.50', '--', '2.31'], '2026-08-31'),
  finderRow('AAAU', 'PV103623', '38150K103', 'Goldman Sachs Physical Gold ETF', 'Commodities', 'None', '2018-07-26', '43.05', ['32.81', '32.65', '20.02', '--', '17.36'], '2026-08-31'),
] } } });

const FUND_DETAIL_JSON = JSON.stringify({ data: { fundsDetail: {
  fundName: 'Goldman Sachs Access Treasury 0-1 Year ETF', ticker: 'GBIL', cusip: '381430529', marketingAssetClass: 'Fixed Income', fundInceptionDate: '2016-09-06',
  benchmark: 'FTSE US Treasury 0-1 Year Composite Select Index', exchange: 'NYSE Arca', navTicker: 'GBIL.NV', intradayNavTicker: 'GBILIV',
  quickStats: [
    { label: 'netAssetValue', asAtDate: '2026-09-17', value: '99.98', currency: 'USD', suffix: null, upDownValue: '0.01', upDownPctValue: '0.01' },
    { label: 'totalFundAssetsDaily', asAtDate: '2026-09-17', value: '7877.70', currency: 'USD', suffix: 'MM' },
    { label: 'totalFundAssetsMonthly', asAtDate: '2026-08-31', value: '7639.03', currency: 'USD', suffix: 'MM' },
    { label: 'noOfHoldings', asAtDate: null, value: '40', currency: null, suffix: null },
  ],
  feesAndExpenses: [{ label: 'netExpensesRatio', value: '0.12', suffix: '%' }, { label: 'grossExpensesRatio', value: '0.14', suffix: '%' }],
  pricingTable: [
    { label: 'marketPrice', asAtDate: '2026-09-17', value: '99.99', currency: 'USD' },
    { label: 'premiumDiscount', asAtDate: '2026-09-17', value: '0.01', suffix: '%' },
    { label: 'bidAsk', asAtDate: null, value: '99.99', currency: 'USD' },
    { label: 'dayMedianBidAskSpread', asAtDate: '2026-09-17', value: '0.01', suffix: '%' },
  ],
  cumulativeReturnsAsAtDate: '2026-08-31',
  cumulativeReturns: [{ id: 'nav', oneMth: '0.31', threeMth: '0.89', sixMth: '1.74', ytd: '2.30', sinceInception: '25.65' }, { id: 'marketPriceReturns', oneMth: '0.29', threeMth: '0.89', ytd: '2.28' }, { id: 'benchmark', oneMth: '9.99' }],
  annualizedReturnsAsAtDate: '2026-08-31',
  annualizedReturns: [{ id: 'nav', oneYr: '3.70', threeYr: '4.52', fiveYr: '3.50', tenYr: 'N/A' }, { id: 'marketPriceReturns', oneYr: '3.69', threeYr: '4.50', fiveYr: '3.50', tenYr: 'N/A' }],
  averageAnnualizedReturnsAsAtDate: '2026-08-31',
  averageAnnualizedReturns: [{ id: 'nav', oneYr: '3.70', threeYr: 'N/A', sinceInception: '2.31' }, { id: 'marketPrice', sinceInception: '2.31' }],
  quarterlyAnnualizedReturnsAsAtDate: '2026-06-30',
  quarterlyAnnualizedReturns: [{ id: 'nav', oneYr: '3.81', threeYr: 'N/A', fiveYr: '3.37', tenYr: 'N/A', sinceInception: '2.29' }, { id: 'marketPrice', oneYr: '3.82', threeYr: 'N/A', fiveYr: '3.36', tenYr: 'N/A', sinceInception: '2.29' }],
  yield: [{ label: 'twelveMthTrailingYield', value: '3.67', asAtDate: '2026-08-31' }, { label: 'thirtyDayYieldSubsidized', value: '3.69', asAtDate: '2026-08-31' }, { label: 'thirtyDayYieldUnSubsidized', value: '3.67', asAtDate: '2026-08-31' }],
  distributions: [
    { total: '0.3047', income: '0.3047', expirationDate: '09/01/2026', recordDate: '09/01/2026', payableDate: '09/08/2026' },
    { total: '--', income: '--', expirationDate: '12/31/2025', recordDate: '12/31/2025', payableDate: '01/07/2026' },
    { total: '0.3382', income: '0.3382', expirationDate: '12/31/2025', recordDate: '12/31/2025', payableDate: '01/07/2026' },
    { total: '0.3382', income: '0.3382', expirationDate: '12/31/2025', recordDate: '12/31/2025', payableDate: '01/07/2026' },
  ],
  premiumsAndDiscount: { asAtDate: '2026-09-17', quarterInsights: [{ id: 'Q3', insights: [{ label: 'Number of days at Premium', value: 14 }, { label: 'Number of days at NAV', value: 32 }, { label: 'Number of days at Discount', value: 16 }] }, { id: 'Q2', insights: [{ label: 'Number of days at Premium', value: 1 }] }] },
  topHoldings: { asAtDate: '2026-09-17', data: { series: [{ name: 'Top Ten Holdings', dataset: [{ name: 'US GOVT T-BILL 08 OCT 2026', y: 7.2 }, { name: 'US GOVT T-BILL 27 NOV 2026', y: 7.15 }] }] } },
} } });

// allHoldings of the fund data API (the fund page's daily All Holdings table), trimmed to five positions.
const ALL_HOLDINGS = { asAtDate: '2026-10-15', holdings: [
  { order: '1', holding: 'JOHNSON & JOHNSON', ticker: 'JNJ', cusip: '478160AV6', isin: 'US478160AV64', sedol: 'BBMT8C9', coupon: '4.5', maturityDate: '2040-09-01', marketValue: '305166.61', numberOfShares: '340000', portfolio: '0.04' },
  { order: '0', holding: 'US GOVT T-BILL 08 OCT 2026', ticker: 'B', cusip: '912797QA1', isin: null, sedol: null, coupon: null, maturityDate: '2026-10-08', marketValue: '567000000.00', numberOfShares: '570000000', portfolio: '7.20' },
  { order: '2', holding: 'CMRC/EMINI S&P 500 12/2026', ticker: 'ESZ6', cusip: null, isin: null, sedol: 'ESZ6', coupon: null, maturityDate: null, marketValue: '98556150.00', numberOfShares: '253', portfolio: '0.65' },
  { order: '3', holding: 'US DOLLAR', ticker: 'USD', cusip: '911990257', isin: 'USD018400003', sedol: null, coupon: '3.88', maturityDate: '2026-10-15', marketValue: '-87293699.35', numberOfShares: '-8.729369935E7', portfolio: null },
  { order: '4', holding: 'GOLDMAN SACHS FS TREASURY OBLIGATIONS INSTL', ticker: 'FTOXX', cusip: '38141W323', isin: 'US38141W3234', sedol: null, coupon: null, maturityDate: null, marketValue: '7210000000.00', numberOfShares: '7210000000', portfolio: '91.46' },
] };
const detailWithHoldings = (holdings: unknown) => FUND_DETAIL_JSON.replace('"premiumsAndDiscount":', `"allHoldings":${JSON.stringify(holdings)},"premiumsAndDiscount":`);

// ---------------------------------------------------------------------------
// Shared harness: clean env, pinned TZ, restored globals, mocked network
// ---------------------------------------------------------------------------

const realFetch = globalThis.fetch;
// the seven 52-week keys withRange52w puts into every index row in front of returnsBasis and performanceAsOf (range-52w block)
const RANGE_KEYS = ['week52Low', 'week52High', 'range52w', 'range52wClose', 'range52wAsOf', 'range52wSince', 'range52wBasis'];
// the nine swing keys of the swing block follow the range keys, in front of returnsBasis and performanceAsOf
const SWING_KEYS = ['pctFrom52wHigh', 'athPrice', 'athDate', 'athBasis', 'pctFromAth', 'volatility1y', 'sigmaFromMean60d', 'high60d', 'low60d'];
const DIVIDEND_KEYS = ['dividendRate', 'dividendGrowth', 'dividendGrowth3y', 'dividendGrowth5y', 'dividendStreak', 'dividendCut10y', 'paymentsPerYear', 'payFrequency'];
const BENCHMARK_KEYS = ['perf1y', 'perf3y', 'perf5y', 'perf10y', 'perfSi', 'maxDrawdown1y', 'maxDrawdown3y', 'maxDrawdown5y', 'maxDrawdown10y',
  'vsSpy1y', 'vsSpy3y', 'vsSpy5y', 'vsSpy10y', 'beta1ySpy', 'corr1ySpy', 'upCapture3ySpy', 'downCapture3ySpy', 'relStrength3mSpy', 'stressReturnSpy', 'stressBasisSpy',
  'vsQqq1y', 'vsQqq3y', 'vsQqq5y', 'vsQqq10y', 'beta1yQqq', 'corr1yQqq', 'upCapture3yQqq', 'downCapture3yQqq', 'relStrength3mQqq', 'stressReturnQqq', 'stressBasisQqq', 'benchmarkAsOf'];
const realLog = console.log;
const initialExitCode = process.exitCode;
const initialTz = process.env.TZ;

const readRepo = (path: string) => readFileSync(new URL(`../${path}`, pathToFileURL(__filename).href), 'utf8');
const configFile = () => JSON.parse(readRepo('scripts/update-data.config.json')) as Record<string, string>;
const rowFor = (index: { funds: Array<{ ticker: string }> }, ticker: string) => index.funds.find((row) => row.ticker === ticker) as any;

type Hit = { url: string };
type Mock = { hits: Hit[]; peak: number; restore: () => void; dir: string; api: string };
const mocks: Mock[] = [];

beforeEach(() => {
  process.env.TZ = 'UTC';
});

afterEach(() => {
  while (mocks.length) mocks.pop()!.restore();
  globalThis.fetch = realFetch;
  console.log = realLog;
  // main() sets process.exitCode = 1 when every fund failed: never let it leak into the runner's exit status
  process.exitCode = initialExitCode ?? 0;
  setFetchTuningForTests(45_000, 800);
  resetIssuerDirectState();
  if (initialTz === undefined) delete process.env.TZ;
  else process.env.TZ = initialTz;
});

function chartJson(days = 400): string {
  const end = Date.UTC(2026, 8, 17) / 1000;
  const timestamp: number[] = [];
  const close: number[] = [];
  for (let i = 0; i < days; i += 1) { timestamp.push(end - (days - 1 - i) * 86_400); close.push(100 + i * 0.05); }
  return JSON.stringify({ chart: { result: [{ meta: { exchangeName: 'PCX', dataGranularity: '1d', regularMarketPrice: 120, regularMarketTime: end, firstTradeDate: timestamp[0] }, timestamp, indicators: { quote: [{ close, volume: close.map(() => 1000) }], adjclose: [{ adjclose: close }] }, events: { dividends: { [Date.UTC(2026, 8, 10) / 1000]: { amount: 0.25, date: Date.UTC(2026, 8, 10) / 1000 } } } }] } });
}

/** Mocks catalog, fund pages and Yahoo in a temp output dir; `handler` may override any URL (undefined falls through). */
function mockWorld(opts: { latency?: number; handler?: (url: string) => Response | Promise<Response> | undefined } = {}): Mock {
  const dir = mkdtempSync(join(tmpdir(), 'gs-mock-'));
  const api = join(dir, 'api') + '/';
  mkdirSync(api, { recursive: true });
  setApiRootForTests(pathToFileURL(api));
  const mock: Mock = { hits: [], peak: 0, restore: () => undefined, dir, api };
  let inFlight = 0;
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    let url = String(input);
    // The direct path POSTs GraphQL to /services/funds. Key each request by what it asks for, so a
    // handler matching '/detail/' covers a fund both directly (fund data API) and through the proxy.
    if (url.endsWith('am.gs.com/services/funds')) {
      const ask = JSON.parse(String(init?.body ?? '{}')).variables?.fundDetailRequest;
      url = ask ? `${url}/detail/${ask.pvNumber}/${ask.shareClassId}` : `${url}/finder`;
    }
    mock.hits.push({ url });
    inFlight += 1;
    mock.peak = Math.max(mock.peak, inFlight);
    try {
      await new Promise((resolve) => setTimeout(resolve, opts.latency ?? 5));
      const custom = opts.handler?.(url);
      if (custom) return await custom;
      if (url.endsWith('/services/funds/finder')) return new Response(FUND_FINDER_JSON);
      if (url.includes('am.gs.com/en-us/individual/funds?')) return new Response(FUND_FINDER_HTML);
      if (url.includes('am.gs.com')) return new Response(FUND_PAGE_HTML);
      if (url.includes('query1.finance.yahoo.com')) return new Response(chartJson());
      return new Response('unavailable', { status: 503 });
    } finally {
      inFlight -= 1;
    }
  }) as typeof fetch;
  mock.restore = () => { globalThis.fetch = realFetch; rmSync(dir, { recursive: true, force: true }); };
  mocks.push(mock);
  return mock;
}

/** Runs main() in-process with a clean explicit env (never process.env) and silenced output. */
async function run(env: Record<string, string>, options: { deadlineMs?: number; log?: string[] } = {}): Promise<void> {
  console.log = (...args: unknown[]) => { options.log?.push(args.join(' ')); };
  try {
    await main({ REQUEST_SLEEP: '0', MAX_RETRIES: '1', USE_SYSTEM_CA: 'false', EDGAR_FALLBACK: 'false', ...env }, options);
  } finally {
    console.log = realLog;
  }
}

const readJson = (mock: Mock, path: string) => JSON.parse(readFileSync(join(mock.api, path), 'utf8'));
const snapshot = (root: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path); else out[path.slice(root.length)] = readFileSync(path, 'utf8');
    }
  };
  walk(root);
  return out;
};
const THREE = 'GBIL,AAAU,GSLC';
const NULL_RETURNS = { ytd: null, yr1: null, yr3: null, yr5: null, yr10: null, sinceInception: null };

// ---------------------------------------------------------------------------
// controls: resolver, config file, workflow and docs parity (no network)
// ---------------------------------------------------------------------------

describe('controls', () => {
  test('precedence: file < advanced < nonblank input < env, an explicit empty env wins', () => {
    const cases: Array<[unknown[], string, string]> = [
      [[{ CONCURRENCY: 2 }, { CONCURRENCY: 3 }, { CONCURRENCY: '4' }, { CONCURRENCY: '5' }], 'CONCURRENCY', '5'],
      [[{ CONCURRENCY: 2 }, { CONCURRENCY: 3 }, { CONCURRENCY: '4' }], 'CONCURRENCY', '4'],
      [[{ CONCURRENCY: 2 }, { CONCURRENCY: 3 }], 'CONCURRENCY', '3'],
      [[{ TICKERS: 'GSLC' }, { TICKERS: 'GBIL' }, { TICKERS: '' }], 'TICKERS', 'GBIL'],
      [[{ CONCURRENCY: 2 }, {}, { CONCURRENCY: '' }], 'CONCURRENCY', '2'],
      [[{ SKIP_YAHOO: true }, {}, {}, { SKIP_YAHOO: 'false' }], 'SKIP_YAHOO', 'false'],
      [[{ SEC_UA: 'a' }, {}, {}, { SEC_UA: '' }], 'SEC_UA', ''],
      [[{ MAX_FETCHES: 7 }, {}, {}, { UNRELATED: 'x' }], 'MAX_FETCHES', '7'],
    ];
    for (const [args, key, expected] of cases) {
      expect((resolveControls as (...a: unknown[]) => Record<string, string>)(...args)[key]).toBe(expected);
    }
  });

  test('brand env aliases (GOLDMANSACHS_<NAME>, HISTORICAL_PAGE_SIZE) work and keep their precedence', () => {
    const resolve = (file: Record<string, unknown>, env: Record<string, string>) => resolveControls(file, {}, {}, env);
    expect(resolve({}, { GOLDMANSACHS_CONCURRENCY: '7' }).CONCURRENCY).toBe('7');
    expect(resolve({}, { HISTORICAL_PAGE_SIZE: '123' }).HISTORY_PAGE_SIZE).toBe('123');
    expect(resolve({ CONCURRENCY: 2 }, { GOLDMANSACHS_CONCURRENCY: '7', CONCURRENCY: '5' }).CONCURRENCY).toBe('7');
    expect(resolve({}, { HISTORY_PAGE_SIZE: '5', HISTORICAL_PAGE_SIZE: '9' }).HISTORY_PAGE_SIZE).toBe('5');
    expect(resolve({ TICKERS: 'GSLC' }, { GOLDMANSACHS_TICKERS: '' }).TICKERS).toBe('');
    expect(readConfig(resolve({}, { GOLDMANSACHS_SKIP_YAHOO: 'true', HISTORICAL_PAGE_SIZE: '50' })).historyPageSize).toBe(50);
    expect(() => resolve({}, { GOLDMANSACHS_CONCURRENCY: '0' })).toThrow('CONCURRENCY');
  });

  test('validation is strict: bad values are errors, never silent fallbacks', () => {
    const resolverRejects: unknown[][] = [
      [{ UNKNOWN: 1 }], [{ SEC_UA: 'x\nEVIL=yes' }], [{ CONCURRENCY: 0 }], [{ MAX_RETRIES: 0 }], [{ MAX_RETRIES: -1 }],
      [{ SEC_YIELD: '3:1' }], [{ HISTORY_RANGE: 'forever' }], [{ MAX_FETCHES: 1.5 }], [{ REQUEST_SLEEP: '-1' }],
      [{ VERBOSE: 'maybe' }], [{ USE_SYSTEM_CA: 'maybe' }], [{ EDGAR_FALLBACK: 'sometimes' }], [{ AUM: '1:2:3' }],
      [{ TER: '5:1' }], [{ PERFORMANCE_1Y: 'a:b' }], [{ TICKERS: ['GSLC'] }], [{ TICKERS: null }], [{ OUTPUT_DIR: '/tmp' }],
      [null], [[]],
      [{}, { SEC_UA: 'x\rfoo' }], [{}, []], [{}, {}, { TICKERS: 'A\nB' }], [{}, {}, {}, { SEC_UA: 'x\0bad' }],
      [{}, {}, {}, { HISTORY_RANGE: 'ytd' }], [{}, {}, {}, { USE_SYSTEM_CA: 'maybe' }],
    ];
    for (const args of resolverRejects) expect(() => (resolveControls as (...a: unknown[]) => unknown)(...args)).toThrow();
    const configRejects: Array<[Record<string, string>, string]> = [
      [{ CONCURRENCY: 'abc' }, 'CONCURRENCY'], [{ MAX_RETRIES: '0' }, 'MAX_RETRIES'], [{ REQUEST_SLEEP: '-2' }, 'REQUEST_SLEEP'],
      [{ TICKERS: 'GSLC, not a ticker!' }, 'TICKERS'], [{ AUM: 'huge:' }, 'AUM'], [{ TER: 'x:1' }, 'TER'],
    ];
    for (const [env, name] of configRejects) expect(() => readConfig(env)).toThrow(name);
    for (const value of ['auto', 'TRUE', 'False']) expect(resolveControls({}, {}, {}, { USE_SYSTEM_CA: value }).USE_SYSTEM_CA).toBe(value);
  });

  test('range filters: min:max bounds, presets, colon-only is inactive, a missing figure fails a bounded range', () => {
    expect(parseRange('', 'X')).toBeUndefined();
    expect(parseRange(':', 'X')).toBeUndefined();
    expect(parseRange('0.1%:0.5%', 'X')).toEqual({ min: 0.1, max: 0.5 });
    expect(parseRange('2:', 'X')).toEqual({ min: 2, max: undefined });
    expect(() => parseRange('5:1', 'X')).toThrow(/must not exceed/);
    expect(() => parseRange('5', 'X')).toThrow(/colon is required/);
    expect(parseAumRange('10M:2B')).toEqual({ min: 10_000_000, max: 2_000_000_000 });
    expect(parseAumRange('large')).toEqual({ min: 10_000_000_000, max: undefined });
    expect(parseAumRange('micro')).toEqual({ min: 10_000_000, max: 300_000_000 });
    expect(() => parseAumRange('42')).toThrow(/colon is required/);
    expect(parseRanges({ PERFORMANCE_YTD: ':', PERFORMANCE_1Y: ':', TOTAL_RETURN_1Y: ':' }, 'PERFORMANCE')).toEqual({});
    expect(readConfig(resolveControls({ SEC_YIELD: '4:' })).secYield).toEqual({ min: 4, max: undefined });
    expect(readConfig(resolveControls({ SEC_YIELD: ':2.5' })).secYield).toEqual({ min: undefined, max: 2.5 });

    const config = readConfig({ TOTAL_RETURN_10Y: '1:', PERFORMANCE_5Y: ':50' });
    const fund = { ter: 0.1, netAssets: 1e9 } as Parameters<typeof postFetchFilterReasons>[0];
    expect(postFetchFilterReasons(fund, { tr10y: null, cagr5y: null }, config)).toEqual(['PERFORMANCE_5Y', 'TOTAL_RETURN_10Y']);
    expect(postFetchFilterReasons(fund, { tr10y: 20, cagr5y: 10 }, config)).toEqual([]);
    expect(postFetchFilterReasons(fund, { tr10y: null, cagr5y: null }, readConfig({}))).toEqual([]);
    expect(postFetchFilterReasons({ ...fund, ter: null } as typeof fund, {}, readConfig({ TER: ':0.5' }))).toEqual(['TER']);
  });
  test('cli flags set their env vars', () => { expect(cliFlags(['-l', '3', '-p', '2']).env).toEqual({ MAX_FETCHES: '3', CONCURRENCY: '2' }); expect(CLI_FLAGS_HELP).toContain('--limit'); expect(CLI_FLAGS_HELP).toContain('for tests'); });
});

describe('controls 2', () => {
  test('the scheduled path equals the config defaults and the environment overrides the file', async () => {
    const defaults = configFile();
    expect(resolveControls(defaults, {}, {}, {})).toEqual(defaults);
    expect(await runtimeControls({})).toEqual(defaults);
    const config = readConfig(defaults);
    expect(config).toMatchObject({
      maxFetches: 0, requestSleep: 2, concurrency: 2, holdingsPageSize: 250, historyPageSize: 1000, historyRange: 'max', maxRetries: 2,
      tickers: null, performance: {}, totalReturn: {}, edgarFallback: true, skipYahoo: false, skipGoldmanSachs: false,
      storeRawDownloads: false, secUa: '',
    });
    for (const key of ['aum', 'ter', 'dividendYield', 'secYield'] as const) expect(config[key]).toBeUndefined();
    const controls = await runtimeControls({ TICKERS: 'GSLC GBIL', SKIP_YAHOO: 'true', PERFORMANCE_1Y: '15:' });
    const overridden = readConfig(controls);
    expect(Array.from((overridden.tickers ?? []))).toEqual(['GSLC', 'GBIL']);
    expect(overridden.skipYahoo).toBe(true);
    expect(overridden.performance['1Y']).toEqual({ min: 15, max: undefined });
  });

  test('USE_SYSTEM_CA: only untrusted-certificate errors restart the script, once, in auto mode', async () => {
    expect(configFile().USE_SYSTEM_CA).toBe('auto');
    expect(isCertError({ code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' })).toBe(true);
    expect(isCertError(new Error('fetch failed', { cause: new Error('self-signed certificate in certificate chain') }))).toBe(true);
    expect(isCertError({ code: 'ECONNRESET', message: 'socket hang up' })).toBe(false);
    expect(isCertError(null)).toBe(false);

    let calls = 0;
    const reexec = (() => { calls += 1; throw new Error('reexec'); }) as () => never;
    installSystemCa('false', reexec, false);
    installSystemCa('auto', reexec, true);
    expect(globalThis.fetch).toBe(realFetch);
    expect(() => installSystemCa('true', reexec, false)).toThrow('reexec');
    expect(calls).toBe(1);

    calls = 0;
    let next: () => Promise<Response> = async () => { throw Object.assign(new Error('fetch failed'), { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' }); };
    globalThis.fetch = (async () => next()) as unknown as typeof fetch;
    installSystemCa('auto', reexec, false);
    await expect(fetch('https://example.invalid/')).rejects.toThrow('reexec');
    expect(calls).toBe(1);
    next = async () => { throw new Error('ECONNRESET'); };
    await expect(fetch('https://example.invalid/')).rejects.toThrow('ECONNRESET');
    next = async () => new Response('ok');
    expect(await (await fetch('https://example.invalid/')).text()).toBe('ok');
    expect(calls).toBe(1);
  });

  test('config keys and CONTROL_NAMES are in sync, and --help lists every control', () => {
    expect(Object.keys(configFile()).sort()).toEqual([...CONTROL_NAMES].sort());
    for (const value of Object.values(configFile())) expect(typeof value).toBe('string');
    const usage = readRepo('scripts/update-data.ts');
    for (const name of CONTROL_NAMES) {
      const tenor = name.match(/^(PERFORMANCE|TOTAL_RETURN)_(1Y|3Y|5Y|10Y)$/);
      expect(usage).toContain(tenor ? `${tenor[1]}_YTD|1Y|3Y|5Y|10Y` : name);
    }
    expect(usage).not.toContain('example.com');
  });
});

// ---------------------------------------------------------------------------
// parsing: provider payloads, missing values become null
// ---------------------------------------------------------------------------

describe('parsing', () => {
  test('scalar helpers: signs, placeholders become null, dates, units', () => {
    const cases: Array<[unknown, unknown]> = [
      [numberOrNull('+0.25'), 0.25], [numberOrNull('-0.01%'), -0.01], [numberOrNull('$15,193,857,213.48'), 15_193_857_213.48],
      [numberOrNull('(1.5)'), -1.5], [numberOrNull('--'), null], [numberOrNull('N/A'), null], [numberOrNull('—'), null], [numberOrNull(''), null],
      [toIsoDate('2026-09-17'), '2026-09-17'], [toIsoDate('08/05/2010'), '2010-08-05'], [toIsoDate('10/10/19'), '2019-10-10'],
      [toIsoDate('Sep 17, 2015'), '2015-09-17'], [toIsoDate(''), ''],
      [monthDateToIso('August 31, 2026'), '2026-08-31'], [monthDateToIso('Net Asset Valuesas of Sep 17, 2026'), '2026-09-17'],
      [monthDateToIso('2.31%<br>Sep 6, 2016'), '2016-09-06'], [monthDateToIso('--'), ''],
      [aumToUsd('15,098.52MMUSD'), 15_098_520_000], [aumToUsd('123.45'), 123.45], [aumToUsd('--'), null],
      [firstNumber('3.25% As of 09/17/2026'), 3.25], [firstNumber('145.45USD'), 145.45], [firstNumber('--'), null],
      [firstDate('Ex-Date 09/01/2026'), '2026-09-01'], [firstDate('no date here'), null],
      [isinFromCusip('381430503'), 'US3814305039'], [isinFromCusip('bad'), ''],
      [annualizedToTotal(10, 3), 33.1], [annualizedToTotal(null, 3), null],
      [parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n\r\n1,2'), [['a', 'b'], ['x, y', 'he said "hi"'], ['1', '2']]],
    ];
    for (const [actual, expected] of cases) expect(actual).toEqual(expected);
  });

  test('dates parse the same in every time zone, east and west of UTC', () => {
    const dates = ['Sep 17 2026', 'September 5 2026', 'Oct 24, 2026', '24 Oct 2026', '10/24/2026', '10/24/26', '2026-10-24', 'not a date'];
    const script = `import { toIsoDate } from ${JSON.stringify(new URL('./update-data.ts', pathToFileURL(__filename).href).pathname)}; console.log(${JSON.stringify(dates)}.map((raw) => toIsoDate(raw)).join('|'));`;
    for (const tz of ['Pacific/Kiritimati', 'Asia/Tokyo', 'America/Los_Angeles', 'UTC']) {
      const child = Bun.spawnSync([process.execPath, '-e', script], { env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', TZ: tz } });
      expect(new TextDecoder().decode(child.stdout).trim()).toBe('2026-09-17|2026-09-05|2026-10-24|2026-10-24|2026-10-24|2026-10-24|2026-10-24|not a date');
    }
  });

  test('fund finder: proxied markdown, relative links, live render and direct HTML', () => {
    const gbil = {
      name: 'Goldman Sachs Access Treasury 0-1 Year ETF', category: 'Fixed Income', cusip: '381430529',
      fundPage: 'https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf',
      inception: '2016-09-06', nav: 99.98, asOfDate: '2026-09-17', frequency: 'Monthly', returnsAsOf: '2026-08-31', source: 'goldman',
      returns: { ytd: null, yr1: 3.7, yr3: 4.52, yr5: 3.5, yr10: null, sinceInception: 2.31 },
    };
    const relative = FUND_FINDER_MARKDOWN.replaceAll('](https://am.gs.com/', '](/');
    for (const text of [FUND_FINDER_MARKDOWN, relative]) {
      const funds = parseCatalogText(text);
      expect(funds.map((fund) => fund.ticker)).toEqual(['GBIL', 'GEMQ', 'GSLC']);
      expect(funds.find((fund) => fund.ticker === 'GBIL')).toMatchObject(gbil);
      expect(funds.find((fund) => fund.ticker === 'GSLC')).toMatchObject({ category: 'Equity', frequency: 'Quarterly', returns: { yr10: 14.48, sinceInception: 14.03 } });
      expect(funds.find((fund) => fund.ticker === 'GEMQ')).toMatchObject({ nav: 23.94, returns: NULL_RETURNS, returnsAsOf: null, inception: '2026-09-09', frequency: 'Annually' });
    }
    const live = parseCatalogText(FUND_FINDER_LIVE);
    expect(live.map((fund) => fund.ticker)).toEqual(['GEMD']);
    expect(live[0]).toMatchObject({ cusip: '381430388', nav: 41.04, frequency: 'Monthly', inception: '2022-02-15', returnsAsOf: '2026-08-31', returns: { yr1: 6.11, yr3: 8.03, yr5: null, yr10: null, sinceInception: 2.02 } });
    const html = parseCatalogText(FUND_FINDER_HTML);
    expect(html.map((fund) => fund.ticker)).toEqual(['AAAU', 'GBIL']);
    expect(html[0]).toMatchObject({ name: 'Goldman Sachs Physical Gold ETF', category: 'Commodities', cusip: '38150K103', nav: 43.05, frequency: 'None', inception: '2018-07-26', returns: { yr1: 32.81, sinceInception: 17.36 } });
    expect(() => parseCatalogText('<html><body>Access denied</body></html>')).toThrow(/no ETF rows/);
  });

  test('fund page: proxied markdown and direct HTML renderings', () => {
    const md = parseProductPage(FUND_PAGE_MARKDOWN, 'GBIL');
    expect(md).toMatchObject({
      name: 'Goldman Sachs Access Treasury 0-1 Year ETF', cusip: '381430529', exchange: 'NYSE Arca', assetClass: 'Fixed Income', inception: '2016-09-06',
      nav: 99.98, navChange: 0.01, navChangePct: 0.01, navAsOfDate: '2026-09-17', aumDaily: 7_877_700_000, aumMonthly: 7_639_030_000,
      aumMonthlyAsOfDate: '2026-08-31', totalHoldings: 40, netExpenseRatio: 0.12, grossExpenseRatio: 0.14, marketPrice: 99.99,
      premiumDiscount: 0.01, premiumDays: 14, atNavDays: 32, discountDays: 16, distRate12M: 3.67, secYieldSubsidized: 3.69,
      secYieldUnsubsidized: 3.67, yieldsAsOfDate: '2026-08-31', navTicker: 'GBIL.NV', iopvTicker: 'GBILIV',
    });
    expect(md.distributions).toEqual([
      { epoch: Date.UTC(2025, 11, 31) / 1000, amount: 0.3382 },
      { epoch: Date.UTC(2026, 7, 3) / 1000, amount: 0.3053 },
      { epoch: Date.UTC(2026, 8, 1) / 1000, amount: 0.3047 },
    ]);
    expect(md.topHoldings).toMatchObject({ asOfDate: '2026-09-17', top10Pct: 53.52, rows: [{ name: 'US GOVT T-BILL 08 OCT 2026', weight: 7.2 }, { name: 'US GOVT T-BILL 27 NOV 2026', weight: 7.15 }] });
    expect(md.officialReturns.monthEnd.nav).toEqual({ asOfDate: '2026-08-31', mo1: 0.31, mo3: 0.89, ytd: 2.3, yr1: 3.7, cagr3y: 4.52, cagr5y: 3.5, cagr10y: null, siAnn: 2.31 });
    expect(md.officialReturns.monthEnd.marketPrice).toMatchObject({ mo1: 0.29, siAnn: 2.31 });
    expect(md.officialReturns.quarterEnd.nav).toEqual({ asOfDate: '2026-06-30', mo1: null, mo3: null, ytd: null, yr1: 3.81, cagr3y: null, cagr5y: 3.37, cagr10y: null, siAnn: 2.29 });

    const html = parseProductPage(FUND_PAGE_HTML, 'GSLC');
    expect(html).toMatchObject({
      name: 'Goldman Sachs ActiveBeta U.S. Large Cap Equity ETF', cusip: '381430503', assetClass: 'Equity', inception: '2015-09-17', nav: 145.45,
      aumDaily: 15_098_520_000, totalHoldings: 427, netExpenseRatio: 0.09, marketPrice: 145.41, premiumDiscount: -0.03, distRate12M: 0.92,
      secYieldSubsidized: 0.97, navTicker: 'GSLC.NV',
    });
    expect(html.distributions.map((d) => d.amount)).toEqual([0.3409, 0.3447]);
    expect(html.topHoldings).toMatchObject({ top10Pct: 35.85, rows: [{ name: 'NVIDIA Corp', weight: 8.01 }, { name: 'Apple Inc', weight: 7.45 }] });
    expect(html.officialReturns.monthEnd.nav).toEqual({ asOfDate: '2026-08-31', mo1: 2.47, mo3: 2.14, ytd: 11.11, yr1: 16.62, cagr3y: 19.58, cagr5y: 11.38, cagr10y: 14.48, siAnn: null });
  });
});

describe('parsing 2', () => {
  test('fund data API (direct path): finder and fund detail answers, identity checks, missing values are null', () => {
    const funds = parseCatalogText(FUND_FINDER_JSON.replace('"funds":[', `"funds":[${JSON.stringify({ ...JSON.parse(FUND_FINDER_JSON).data.fundShareClasses.funds[0], ticker: 'GXXX', fundType: 'MF' })},`));
    expect(funds.map((fund) => fund.ticker)).toEqual(['AAAU', 'GBIL']); // mutual funds are skipped
    expect(funds[1]).toMatchObject({
      name: 'Goldman Sachs Access Treasury 0-1 Year ETF', category: 'Fixed Income', cusip: '381430529', inception: '2016-09-06', nav: 99.98, asOfDate: '2026-09-17',
      frequency: 'Monthly', returnsAsOf: '2026-08-31', returns: { yr1: 3.7, yr3: 4.52, yr5: 3.5, yr10: null, sinceInception: 2.31 }, source: 'goldman',
      fundPage: 'https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf',
    });
    const young = parseCatalogText(JSON.stringify({ data: { fundShareClasses: { funds: [finderRow('GNEW', 'PV999999', '38149W999', 'Goldman Sachs New ETF', 'Equity', 'Annually', '2026-09-09', '23.94', ['--', '--', '--', '--', '--'], '--')] } } }));
    expect(young[0]).toMatchObject({ returns: NULL_RETURNS, returnsAsOf: null, fundPage: 'https://am.gs.com/en-us/individual/funds/detail/PV999999/38149W999/goldman-sachs-new-etf' });
    expect(isGsFinder(FUND_FINDER_JSON)).toBe(true);
    expect(isGsFinder('{"errors":[{"message":"Validation Error"}],"data":{"fundShareClasses":null}}')).toBe(false);

    const detail = parseProductPage(FUND_DETAIL_JSON, 'GBIL');
    expect(detail).toMatchObject({
      name: 'Goldman Sachs Access Treasury 0-1 Year ETF', cusip: '381430529', exchange: 'NYSE Arca', assetClass: 'Fixed Income', inception: '2016-09-06',
      nav: 99.98, navChange: 0.01, navChangePct: 0.01, navAsOfDate: '2026-09-17', aumDaily: 7_877_700_000, aumMonthly: 7_639_030_000, aumMonthlyAsOfDate: '2026-08-31',
      totalHoldings: 40, netExpenseRatio: 0.12, grossExpenseRatio: 0.14, marketPrice: 99.99, premiumDiscount: 0.01, pricingAsOfDate: '2026-09-17', bidAsk: 99.99,
      premiumDays: 14, atNavDays: 32, discountDays: 16, distRate12M: 3.67, secYieldSubsidized: 3.69, secYieldUnsubsidized: 3.67, yieldsAsOfDate: '2026-08-31',
      navTicker: 'GBIL.NV', iopvTicker: 'GBILIV', loadedFully: true,
    });
    expect(detail.distributions).toEqual([{ epoch: Date.UTC(2025, 11, 31) / 1000, amount: 0.3382 }, { epoch: Date.UTC(2026, 8, 1) / 1000, amount: 0.3047 }]);
    expect(detail.topHoldings).toEqual({ asOfDate: '2026-09-17', top10Pct: 14.35, rows: [{ name: 'US GOVT T-BILL 08 OCT 2026', weight: 7.2 }, { name: 'US GOVT T-BILL 27 NOV 2026', weight: 7.15 }] });
    // the same official returns the rendered page gives (see the proxied markdown sample above)
    expect(detail.officialReturns).toEqual(parseProductPage(FUND_PAGE_MARKDOWN, 'GBIL').officialReturns);

    // a fund without distributions, holdings, fees or yields (AAAU-like): honest nulls, never 0
    const bare = parseProductPage(JSON.stringify({ data: { fundsDetail: { ticker: 'AAAU', fundName: 'Goldman Sachs Physical Gold ETF', intradayNavTicker: 'N/A', quickStats: [{ label: 'lbmaGoldPrice', asAtDate: '2026-10-14', value: '4089.25' }], distributions: null, topHoldings: null, yield: [], annualizedReturns: [{ id: 'nav', oneYr: '8.98', tenYr: 'N/A' }] } } }), 'AAAU');
    expect(bare).toMatchObject({ nav: null, aumDaily: null, totalHoldings: null, netExpenseRatio: null, grossExpenseRatio: null, marketPrice: null, premiumDays: null, distRate12M: null, secYieldSubsidized: null, yieldsAsOfDate: null, distributions: [], topHoldings: null, iopvTicker: '', lbmaGoldPrice: 4089.25, lbmaGoldPriceAsOfDate: '2026-10-14' });
    expect(bare.officialReturns.monthEnd.nav).toMatchObject({ yr1: 8.98, cagr10y: null, mo1: null });
    expect(bare.officialReturns.quarterEnd.nav).toBeNull();
    // a partial answer (month-end tables missing, quarterly present, no pricing table) is not a loaded page: published sections are kept
    const partial = JSON.parse(FUND_DETAIL_JSON);
    partial.data.fundsDetail.cumulativeReturns = null;
    partial.data.fundsDetail.annualizedReturns = [];
    expect(parseProductPage(JSON.stringify(partial), 'GBIL')).toMatchObject({ loadedFully: false, sections: { pricing: true, returns: false } });
    expect(bare).toMatchObject({ loadedFully: false, sections: { pricing: false, returns: false } });
    // a fund under one year has no Annualized table: still complete
    const underOneYear = JSON.parse(FUND_DETAIL_JSON);
    underOneYear.data.fundsDetail.annualizedReturns = null;
    expect(parseProductPage(JSON.stringify(underOneYear), 'GBIL')).toMatchObject({ loadedFully: true, officialReturns: { monthEnd: { nav: { mo1: 0.31, yr1: null, siAnn: 2.31 } } } });
    // a fund too young for returns has no returns table at all: that is a complete answer with honest nulls
    const young2 = JSON.parse(FUND_DETAIL_JSON);
    for (const key of ['cumulativeReturns', 'annualizedReturns', 'averageAnnualizedReturns', 'quarterlyAnnualizedReturns']) young2.data.fundsDetail[key] = null;
    expect(parseProductPage(JSON.stringify(young2), 'GBIL')).toMatchObject({ loadedFully: true, officialReturns: { monthEnd: { nav: null }, quarterEnd: { nav: null } } });

    // allHoldings -> holdings sheet: shared columns plus ISIN/SEDOL, issuer order, bond tickers '-', missing values '' (never 0)
    const sheet = parseProductPage(detailWithHoldings(ALL_HOLDINGS), 'GBIL').allHoldings;
    expect(sheet?.asOfDate).toBe('2026-10-15');
    expect(sheet?.headers).toEqual(['Name', 'Ticker', 'Identifier', 'Weight', 'Market Value', 'Shares Held', 'Asset Category', 'Coupon', 'Maturity', 'ISIN', 'SEDOL']);
    expect(sheet?.rows.map((row) => row.Name)).toEqual(['US GOVT T-BILL 08 OCT 2026', 'JOHNSON & JOHNSON', 'CMRC/EMINI S&P 500 12/2026', 'US DOLLAR', 'GOLDMAN SACHS FS TREASURY OBLIGATIONS INSTL']);
    expect(sheet?.rows[1]).toEqual({ Name: 'JOHNSON & JOHNSON', Ticker: '-', Identifier: '478160AV6', Weight: '0.04', 'Market Value': '305166.61', 'Shares Held': '340000', 'Asset Category': '', Coupon: '4.5', Maturity: '2040-09-01', ISIN: 'US478160AV64', SEDOL: 'BBMT8C9' });
    expect(sheet?.rows[2]).toMatchObject({ Ticker: 'ESZ6', Identifier: 'ESZ6', Coupon: '', Maturity: '' });
    expect(sheet?.rows[3]).toMatchObject({ Weight: '', 'Shares Held': '-87293699.35', 'Market Value': '-87293699.35' });
    expect(parseProductPage(detailWithHoldings({ asAtDate: '2026-10-15', holdings: [] }), 'GBIL').allHoldings).toBeNull();
    expect(parseProductPage(FUND_DETAIL_JSON, 'GBIL').allHoldings).toBeNull();
    expect(parseProductPage(FUND_PAGE_HTML, 'GSLC').allHoldings).toBeNull();

    // the direct answer must be this fund's (identity) and error-free
    expect(isGsFundDetail(FUND_DETAIL_JSON, 'GBIL')).toBe(true);
    expect(isGsFundDetail(FUND_DETAIL_JSON, 'GSLC')).toBe(false);
    expect(isGsFundDetail('{"data":{"fundsDetail":null}}', 'GBIL')).toBe(false);
    expect(isGsFundDetail(FUND_PAGE_HTML, 'GSLC')).toBe(false);
    expect(gsDetailVariables('https://am.gs.com/en-us/individual/funds/detail/PV102645/381430529/goldman-sachs-access-treasury-0-1-year-etf')).toEqual({ fundDetailRequest: { country: 'us', language: 'en', audience: 'individual', pvNumber: 'PV102645', shareClassId: '381430529' } });
    expect(gsDetailVariables('https://am.gs.com/en-us/individual/funds')).toBeNull();
  });

  test('holdings tickers: a bare ticker only for a U.S. listing; local codes, futures, contra lines and cash get -', () => {
    const line = (Name: string, Ticker: string, ISIN: string, Identifier = ISIN) => ({ Name, Ticker, Identifier, ISIN });
    const names = parseSecCompanyNames({ 0: { ticker: 'MRK', title: 'Merck & Co., Inc.' }, 1: { ticker: 'ACN', title: 'Accenture plc' }, 2: { ticker: 'III', title: 'Information Services Group Inc.' }, 3: { ticker: 'AON', title: 'Aon plc' }, 4: { ticker: 'STX', title: 'Seagate Technology Holdings plc' }, 5: { ticker: 'AER', title: 'AerCap Holdings N.V.' } });
    const rows = [
      line('MERCK KGAA', 'MRK', 'DE0006599905'), line('MERCK & CO INC', 'MRK', 'US58933Y1055', '58933Y105'), line('ACCENTURE PLC CL A', 'ACN', 'IE00B4BNMY34'),
      line('3I GROUP PLC', 'III', 'GB00B1YW4409'), line('ASML HOLDING N.V.-ADR', 'ASML', 'USN070592100'), line('POPULAR, INC.', 'BPOP', 'PR7331747001'),
      line('CMRC/EMINI S&P 500 12/2026', 'ESZ6', '', 'ESZ6'), line('CONTRA CYBERARK SOFTWARE LTD.', 'CYBR', '000M26CNT069'), line('US DOLLAR', 'USD', 'USD018400003'),
      line('APPLE INC', 'AAPL', '', '037833100'), line('BOND LINE', '-', 'US91282CJL68'),
    ];
    // Nasdaq Trader directories (Q33): the U.S. listing of the same company; SHEL is the ADR of Shell, not its London line
    const listings = parseUsListings(['Symbol|Security Name|Test Issue|ETF\nSTX|Seagate Technology Holdings PLC - Ordinary Shares (Ireland)|N|N\nFile Creation Time: 1026202614:01|||',
      'ACT Symbol|Security Name|Exchange|ETF|Test Issue\nACN|Accenture plc Class A Ordinary Shares (Ireland)|N|N|N\nAON|Aon plc Class A Ordinary Shares (Ireland)|N|N|N\nAER|AerCap Holdings N.V. Ordinary Shares|N|N|N\nSHEL|Shell PLC American Depositary Shares (each representing two (2) Ordinary Shares)|N|N|N\nFile Creation Time: 1026202614:01||||']);
    expect(gsListedTickers(rows, names, listings).map((row) => row.Ticker)).toEqual(['-', 'MRK', 'ACN', '-', 'ASML', 'BPOP', '-', '-', '-', 'AAPL', '-']);
    // issuer spellings: PUBLIC LIMITED COMPANY is plc, a name cut short still matches the SEC title it starts
    const irish = [line('AON PUBLIC LIMITED COMPANY', 'AON', 'IE00BLP1HW54'), line('SEAGATE TECHNOLOGY HOLDIN PLC', 'STX', 'IE00BKVD2N49'), line('AERCAP HOLDINGS NV', 'AER', 'NL0000687663'), line('MERCK KGAA', 'MRK', 'DE0006599905')];
    expect(gsListedTickers(irish, names, listings).map((row) => row.Ticker)).toEqual(['AON', 'STX', 'AER', '-']);
    const shell = [line('SHELL PLC', 'SHEL', 'GB00BP6MXD84')];
    expect([gsListedTickers(shell, parseSecCompanyNames({ 0: { ticker: 'SHEL', title: 'Shell plc' } }), listings)[0].Ticker, gsListedTickers(irish, names)[0].Ticker]).toEqual(['-', '-']);
    // without SEC's company table no foreign line keeps its ticker
    expect(gsListedTickers(rows, null).map((row) => row.Ticker).slice(0, 4)).toEqual(['-', 'MRK', '-', '-']);
  });

  test('page-loaded check: the pricing table and the performance tables must both be present', () => {
    const cut = (html: string, from: string, to: string) => html.slice(0, html.indexOf(from)) + html.slice(html.indexOf(to));
    const partial = cut(FUND_PAGE_HTML, '<h2>Performance</h2>', '<div>Top 10 Holdings');
    expect(parseProductPage(FUND_PAGE_HTML, 'GSLC')).toMatchObject({ loadedFully: true, sections: { pricing: true, yields: true, returns: true, distributions: true, topHoldings: true } });
    expect(parseProductPage(FUND_PAGE_MARKDOWN, 'GBIL')).toMatchObject({ loadedFully: true });
    expect(parseProductPage(partial, 'GSLC')).toMatchObject({ nav: 145.45, loadedFully: false, sections: { pricing: false, yields: false, returns: false, distributions: false, topHoldings: true } });
    // pricing without the performance tables (and the reverse) is still partial; a missing yields block alone is not
    expect(parseProductPage(cut(FUND_PAGE_HTML, '<div><a href="#">Cumulative', '<div>Top 10 Holdings'), 'GSLC').loadedFully).toBe(false);
    expect(parseProductPage(cut(FUND_PAGE_HTML, '<div>Market Price as of', '<div><a href="#">Cumulative'), 'GSLC').loadedFully).toBe(false);
    expect(parseProductPage(cut(FUND_PAGE_HTML, '<div>12 Month Trailing', '<table><tr><th>Ex-Date'), 'GSLC')).toMatchObject({ loadedFully: true, sections: { yields: false } });
  });

  test('missing values become null, never 0: young funds, absent sections, future-dated yields', () => {
    const lines = toTextLines(['- [**Annualized Returns (%)** as of Aug 31, 2026](https://am.gs.com/x#)', '| label | 1Yr | 3Yr | 5Yr | 10Yr |', '| NAV | 4.30 | -- | N/A | - |'].join('\n'));
    const returns = parseOfficialReturns(lines, 'GEMQ');
    expect(returns.monthEnd.nav).toEqual({ asOfDate: '2026-08-31', mo1: null, mo3: null, ytd: null, yr1: 4.3, cagr3y: null, cagr5y: null, cagr10y: null, siAnn: null });
    expect(returns.monthEnd.marketPrice).toBeNull();
    expect(returns.quarterEnd.nav).toBeNull();

    // real zeros and negatives survive, reordered headers map by label
    const zero = parseOfficialReturns(toTextLines(['- [**Annualized Returns (%)** as of Aug 31, 2026](https://am.gs.com/x#)', '| label | 10Yr | 3Yr | 1Yr |', '| NAV | 6.00 | -1.50 | 0.00 |'].join('\n')), 'X');
    expect(zero.monthEnd.nav).toEqual({ asOfDate: '2026-08-31', mo1: null, mo3: null, ytd: null, yr1: 0, cagr3y: -1.5, cagr5y: null, cagr10y: 6, siAnn: null });

    const empty = parseProductPage('<html><body>Access denied</body></html>', 'GBIL');
    expect(empty).toMatchObject({ nav: null, cusip: '', distributions: [], topHoldings: null });
    expect(empty.officialReturns.monthEnd.nav).toBeNull();

    const page = ['# Goldman Sachs Core Bond ETF', '', '12 Month Trailing Distribution Rateas of Dec 29, 2026', '', '4.17', '', 'Standardized 30-Day Subsidized Yieldsas of Dec 29, 2026', '', '100.00', '', 'Standardized 30-Day Unsubsidized Yieldsas of Dec 29, 2026', '', '99.00'].join('\n');
    expect(parseProductPage(page, 'GCOR', new Date('2026-09-20T00:00:00Z'))).toMatchObject({ distRate12M: null, secYieldSubsidized: null, secYieldUnsubsidized: null, yieldsAsOfDate: null });
    expect(parseProductPage(page, 'GCOR', new Date('2027-01-15T00:00:00Z'))).toMatchObject({ distRate12M: 4.17, secYieldSubsidized: 100, secYieldUnsubsidized: 99, yieldsAsOfDate: '2026-12-29' });
  });

  test('distribution frequency: inferred from payments, official labels, selection order', () => {
    const at = (iso: string) => ({ epoch: Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 1000, amount: 0.1 });
    const day = 86_400;
    const monthly = ['2025-08-01', '2025-09-02', '2025-10-01', '2025-11-03', '2025-12-01', '2025-12-19', '2026-02-02', '2026-03-02', '2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-03', '2026-09-01'];
    const inferred: Array<[Array<{ epoch: number; amount: number }>, string, number | null]> = [
      [monthly.map(at), 'Monthly', 12],
      [['2025-03-26', '2025-06-25', '2025-09-24', '2025-12-10', '2026-03-25', '2026-06-24'].map(at), 'Quarterly', 4],
      [['2024-06-20', '2024-12-18', '2025-06-24', '2025-12-17', '2026-06-23'].map(at), 'Semi-Annual', 2],
      [['2023-12-20', '2024-12-18', '2025-12-17'].map(at), 'Annual', 1],
      [[{ epoch: 0, amount: 1 }, { epoch: 900 * day, amount: 1 }], 'Irregular', null],
      [[{ epoch: 0, amount: 1 }], 'Unknown', null],
      [[], 'None', null],
    ];
    for (const [dividends, frequency, paymentsPerYear] of inferred) expect(inferDistributionFrequency(dividends)).toEqual({ frequency, paymentsPerYear });

    const labels: Array<[string, string]> = [['Monthly', '01 - Monthly'], ['Quarterly', '04 - Quarterly'], ['Semi-Annual', '06 - Semi-annually'], ['Annual', '12 - Annually'], ['Annually', '12 - Annually'], ['Irregular', '99 - Irregular'], ['None', '00 - None'], ['Unknown', '00 - Unknown'], ['—', '00 - None'], ['', '00 - None']];
    for (const [input, label] of labels) expect(frequencyCodeLabel(input)).toBe(label);
    const perYear: Array<[string, number | null]> = [['Monthly', 12], ['Quarterly', 4], ['Annually', 1], ['Annual', 1], ['None', null], ['—', null]];
    for (const [input, payments] of perYear) expect(paymentsPerYearForFrequency(input)).toBe(payments);
    expect(selectDistributionFrequency('Monthly', 'Quarterly', 12, 'Quarterly')).toBe('Monthly');
    expect(selectDistributionFrequency('', 'Monthly', 12, 'Quarterly')).toBe('Monthly');
    expect(selectDistributionFrequency('', 'Unknown', 1, 'Monthly')).toBe('Monthly');
    expect(selectDistributionFrequency('', 'None', 0, 'Annually')).toBe('Annually');
    expect(selectDistributionFrequency('—', 'Unknown', 1, null)).toBe('—');
  });
});

describe('parsing 3', () => {
  test('Yahoo chart: null closes are dropped, dividends sorted, no result throws', () => {
    const chart = parseChart({
      chart: { result: [{
        meta: { exchangeName: 'PCX', regularMarketPrice: 145.5, regularMarketTime: 1_789_000_000, firstTradeDate: 1_442_000_000 },
        timestamp: [1_600_000_000, 1_600_086_400, 1_600_172_800],
        indicators: { quote: [{ close: [10, null, 12], volume: [100, 200, 300] }], adjclose: [{ adjclose: [9, null, 11.5] }] },
        events: { dividends: { '1600086400': { amount: 0.25, date: 1_600_086_400 } } },
      }] },
    });
    expect(chart.days.length).toBe(2);
    expect(chart.days[0]).toEqual({ date: '2020-09-13', close: 10, adjClose: 9, volume: 100 });
    expect(chart.dividends).toEqual([{ epoch: 1_600_086_400, amount: 0.25 }]);
    expect(chart.exchangeName).toBe('PCX');
    expect(() => parseChart({})).toThrow(/no result/);
  });

  test('SEC EDGAR fallback (shared nport-reader): ticker map, N-PORT sheet with empty missing numbers, no derivative identifiers, tickers only for U.S. equities', () => {
    const map = parseSecFundTickers({ fields: ['cik', 'seriesId', 'classId', 'symbol'], data: [[1479026, 'S000045678', 'C000123456', 'GSLC'], [1479026, 'S000045679', 'C000123457', 'GBIL']] });
    expect(map.get('GSLC')).toEqual({ cik: '0001479026', seriesId: 'S000045678', classId: 'C000123456' });
    const xml = `<edgarSubmission><genInfo><seriesName>Goldman Sachs ActiveBeta U.S. Large Cap Equity ETF</seriesName><seriesId>S000045678</seriesId><repPdDate>2026-06-30</repPdDate></genInfo><fundInfo><netAssets>15182530000.00</netAssets></fundInfo>
<invstOrSecs><invstOrSec><name>NVIDIA CORP</name><cusip>67066G104</cusip><identifiers><isin value="US67066G1040"/></identifiers><balance>9500000.00000000</balance><curCd>USD</curCd><valUSD>1214772000.00</valUSD><pctVal>8.01</pctVal><assetCat>EC</assetCat></invstOrSec>
<invstOrSec><name>UNITED STATES TREASURY NOTE</name><cusip>91282CJL6</cusip><identifiers><ticker value="T"/></identifiers><balance>1000000</balance><curCd>USD</curCd><valUSD>990000</valUSD><assetCat>DBT</assetCat><debtSec><maturityDt>2028-01-31</maturityDt><annualizedRt>3.5</annualizedRt></debtSec></invstOrSec>
<invstOrSec><name>S&amp;P500 EMINI FUT</name><cusip>000000000</cusip><identifiers><other otherDesc="Bloomberg Identifier" value="BBG01VKPGXL9"/></identifiers><curCd>USD</curCd><valUSD>4913771.74</valUSD><pctVal>0.005</pctVal><assetCat>DE</assetCat><derivativeInfo><futrDeriv derivCat="FUT"><descRefInstrmnt><otherRefInst><identifiers><cusip value="78462F103"/><ticker value="SPY"/></identifiers></otherRefInst></descRefInstrmnt></futrDeriv></derivativeInfo></invstOrSec></invstOrSecs></edgarSubmission>`;
    const filing = parseNportFiling(xml);
    expect([filing.seriesId, filing.repPdDate, filing.netAssets, filing.positions.length]).toEqual(['S000045678', '2026-06-30', 15_182_530_000, 3]);
    const sheet = nportHoldingsSheet(filing, nportTickers(filing.positions, parseSecCompanyNames({ 0: { ticker: 'NVDA', title: 'NVIDIA CORP' }, 1: { ticker: 'T', title: 'AT&T INC.' } })));
    expect(sheet.headers).toEqual(['Name', 'Ticker', 'Identifier', 'Weight', 'Market Value', 'Shares Held', 'Asset Category', 'Coupon', 'Maturity']);
    expect(sheet.rows[0]).toEqual({ Name: 'NVIDIA CORP', Ticker: 'NVDA', Identifier: '67066G104', Weight: '8.01', 'Market Value': '1214772000', 'Shares Held': '9500000', 'Asset Category': 'EC', Coupon: '', Maturity: '-' });
    // the Treasury note keeps no ticker (a bond is no "T" for AT&T) and an empty weight, never 0; the future keeps its own id, not SPY's
    expect(sheet.rows.slice(1).map((row) => [row.Ticker, row.Identifier, row.Weight, row.Coupon, row.Maturity])).toEqual([['-', '91282CJL6', '', '3.5', '2028-01-31'], ['-', 'BBG01VKPGXL9', '0.005', '', '-']]);
  });

  test('N-PORT freshness: a report replaces published holdings only when strictly newer; nothing published accepts any report', () => {
    expect(nportIsFresh('2026-06-30', '2026-10-15', 505)).toBe(false); // daily fund data API holdings are newer than any filing
    expect(nportIsFresh('2026-06-30', '2026-06-30', 505)).toBe(false);
    expect(nportIsFresh('2026-06-30', '2026-03-31', 100)).toBe(true);
    expect(nportIsFresh('', '2026-03-31', 100)).toBe(false);
    expect(nportIsFresh('2026-06-30', null, 0)).toBe(true); // AAAU: the offline seed published no holdings
    expect(nportIsFresh('2026-06-30', null, 100)).toBe(false); // published rows without a date cannot be compared: keep them
  });

  test('holdings guard: header-only, renamed weight column, broken weights, a bad weight sum and a halved sheet are rejected', () => {
    const headers = ['Name', 'Ticker', 'Weight'];
    const rows = [{ Name: 'A', Ticker: 'A', Weight: '60%' }, { Name: 'B', Ticker: 'B', Weight: '40%' }];
    expect(holdingsGuard(headers, rows, 2)).toBeNull();
    expect(holdingsGuard(headers, [['A', 'A', '60'], ['B', 'B', '40']], null)).toBeNull();
    expect(holdingsGuard([], [], 0)).toBeNull(); // nothing published before: an empty sheet is honest
    expect(holdingsGuard(headers, [], 505)).toContain('no holdings rows');
    expect(holdingsGuard(['Name', 'Ticker', 'Wt'], rows, 2)).toContain('no weight column');
    expect(holdingsGuard(headers, rows.map((row) => ({ ...row, Weight: '6\u200B0' })), 2)).toContain('numeric weight');
    const allocation = [{ Name: 'Cash&Collateral', Ticker: '-', Weight: '100' }, { Name: 'Equities', Ticker: '-', Weight: '476' }];
    expect(holdingsGuard(headers, allocation, 2)).toContain('outside 50..150');
    expect(holdingsGuard(headers, allocation, 2, ['sum'])).toBeNull();
    expect(holdingsGuard(headers, rows, 5)).toContain('less than half');
  });

  test('the 48-ETF universe seed is complete and consistent', () => {
    const tickers = GOLDMAN_SACHS_FUNDS.map((fund) => fund.ticker);
    expect(tickers.length).toBe(48);
    expect(new Set(tickers).size).toBe(48);
    const count = (category: string) => GOLDMAN_SACHS_FUNDS.filter((fund) => fund.category === category).length;
    expect([count('EQUITY'), count('FIXED INCOME'), count('COMMODITIES')]).toEqual([31, 16, 1]);
    for (const fund of GOLDMAN_SACHS_FUNDS) {
      expect(/\/funds\/detail\/(PV\d+)\/([A-Za-z0-9]{9})\//.exec(fund.fundPage)?.[2]).toBe(fund.cusip);
      expect(monthDateToIso(fund.inceptionDate)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const seeds = seedCatalogFunds();
    expect(seeds.length).toBe(48);
    expect(seeds.every((fund) => fund.source === 'seed')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// metrics: null for unknown horizons, one key set, one basis
// ---------------------------------------------------------------------------

describe('metrics', () => {
  test('the closing price carries the date of its own source; a premium needs one day for both (ACEI, review B-28)', () => {
    const chart = { regularMarketPrice: 22.75, regularMarketTime: Date.UTC(2026, 11, 24, 21) / 1000 }, days = [{ date: '2026-12-22' }];
    expect(closePriceDate({ price: 22.6, date: '2026-12-23' }, chart, days, null)).toBe('2026-12-23');
    // the page printed no price: the pricing date of the page is not the date of the Yahoo price
    expect(closePriceDate({ price: null, date: '2026-12-23' }, chart, days, null)).toBe('2026-12-24');
    expect(closePriceDate({ price: 22.6, date: null }, chart, days, 'Dec 20 2026')).toBeNull();
    expect(closePriceDate(null, null, days, 'Dec 20 2026')).toBe('2026-12-22');
    expect([closePriceDate(null, null, [], 'Dec 20 2026'), closePriceDate(null, null, [], undefined)]).toEqual(['2026-12-20', null]);
    expect(sameDayPremium(20, '2026-12-24', 20.1, '2026-12-24')).toBe(0.5);
    expect([sameDayPremium(20, '2026-12-23', 20.1, '2026-12-24'), sameDayPremium(20, null, 20.1, null)]).toEqual([null, null]);
  });

  const day = (date: string, close: number) => ({ date, close, adjClose: close, volume: 0 });

  test('horizons the fund is too young for are null, never 0', () => {
    const returns = priceReturns([day('2025-09-10', 100), day('2025-12-31', 110), day('2026-06-30', 115), day('2026-09-17', 121)]);
    expect(returns).toMatchObject({ asOfDate: '2026-09-17', ytd: 10, qtd: 5.22, yr1: 21, cagr3y: null, cagr5y: null, cagr10y: null });
    expect(priceReturns([day('2026-05-19', 40), day('2026-09-18', 44)]).siAnn).toBeNull();
    expect(priceReturns([day('2025-09-17', 40), day('2026-09-18', 44)]).siAnn).not.toBeNull();
    expect(priceReturns([]).yr1).toBeNull();
  });

  test('official figures never mix with market-price estimates (one basis per row)', () => {
    const derived = { asOfDate: '2026-09-18', mo1: 1, qtd: 2, ytd: 3, yr1: 4, cagr3y: 5, cagr5y: 6, cagr10y: 7, siAnn: 8 };
    const merged = mergeOfficialReturns(derived, { asOfDate: '2026-08-31', mo1: 0.31, mo3: 0.89, ytd: 2.3, yr1: 3.7, cagr3y: 4.52, cagr5y: null, cagr10y: null, siAnn: 2.31 });
    expect(merged).toEqual({ asOfDate: '2026-08-31', mo1: 0.31, qtd: 2, ytd: 2.3, yr1: 3.7, cagr3y: 4.52, cagr5y: null, cagr10y: null, siAnn: 2.31 });
    expect(mergeOfficialReturns(derived, null)).toBe(derived);
  });

  test('returnsBasis and performanceAsOf travel together as the last two keys', () => {
    const fund = { dividendYield: 3.67, secYield: null } as Parameters<typeof deriveMetrics>[1];
    const derived = priceReturns([day('2025-09-10', 100), day('2026-09-17', 121)]);
    const yahoo = deriveMetrics(derived, fund, [], { paymentsPerYear: null }, 100, false);
    expect(yahoo).toMatchObject({ returnsBasis: DERIVED_RETURNS_BASIS, performanceAsOf: '2026-09-17' });
    const official = deriveMetrics(mergeOfficialReturns(derived, { asOfDate: '2026-08-31', mo1: null, mo3: null, ytd: 2.3, yr1: 3.7, cagr3y: null, cagr5y: null, cagr10y: null, siAnn: null }), fund, [], { paymentsPerYear: null }, 100, true);
    expect(official).toMatchObject({ returnsBasis: OFFICIAL_RETURNS_BASIS, performanceAsOf: '2026-08-31' });
    expect(Object.keys(official).slice(-2)).toEqual(['returnsBasis', 'performanceAsOf']);
    const unknown = deriveMetrics(priceReturns([]), fund, [], { paymentsPerYear: null }, null, false);
    expect(unknown.performanceAsOf).toBeNull();
    expect(unknown.returnsBasis).toBeTruthy();
    for (const [input, expected] of [['', null], ['—', null], ['Aug 31 2026', '2026-08-31'], ['2026-8-5', '2026-08-05']] as const) expect(performanceAsOf(input)).toBe(expected);
  });
});

describe('metrics 2', () => {
  const day = (date: string, close: number) => ({ date, close, adjClose: close, volume: 0 });

  test('a fund younger than one year publishes no 1y, 3y or since-inception return, official or derived', async () => {
    const young = FUND_DETAIL_JSON.replace('"fundInceptionDate":"2016-09-06"', '"fundInceptionDate":"2026-01-15"');
    expect(young).not.toBe(FUND_DETAIL_JSON);
    const world = mockWorld({ handler: (url) => (url.includes('/services/funds/detail/PV102645/') ? new Response(young) : undefined) });
    await run({ TICKERS: 'GBIL' });
    const metrics = rowFor(readJson(world, 'index.json'), 'GBIL').metrics;
    expect([metrics.ytd, metrics.tr1y, metrics.cagr3y, metrics.cagr5y, metrics.siAnn, metrics.performanceAsOf]).toEqual([2.3, null, null, null, null, '2026-08-31']);
  });

  test('every index row has the same metrics key set; official returns and TER net/gross are mapped', async () => {
    const world = mockWorld();
    await run({ TICKERS: 'GSLC' });
    const index = readJson(world, 'index.json');
    expect(index.funds.length).toBeGreaterThan(40);
    const keys = ['ytd', 'tr1y', 'tr3y', 'tr5y', 'tr10y', 'cagr3y', 'cagr5y', 'cagr10y', 'siAnn', 'dividendYield', 'dividendYieldText', 'dividendYieldBasis', 'secYield', 'secYieldText', ...RANGE_KEYS, ...SWING_KEYS, ...DIVIDEND_KEYS, ...BENCHMARK_KEYS, 'returnsBasis', 'performanceAsOf'];
    for (const row of index.funds) {
      expect(Object.keys(row.metrics).slice(0, keys.length)).toEqual(keys);
      expect(row.metrics.returnsBasis.length).toBeGreaterThan(5);
    }
    const gslc = rowFor(index, 'GSLC');
    expect(gslc.metrics).toMatchObject({ ytd: 11.11, tr1y: 16.62, cagr3y: 19.58, cagr5y: 11.38, cagr10y: 14.48, returnsBasis: OFFICIAL_RETURNS_BASIS, performanceAsOf: '2026-08-31' });
    expect(gslc).toMatchObject({ terValue: 0.09, terGrossValue: 0.09 });
    expect(rowFor(index, 'AAAU').metrics).toMatchObject({ ytd: null, tr10y: null, dividendYield: null, secYield: null, returnsBasis: NO_DATA_BASIS, performanceAsOf: null });
    expect(withMetricsContract({ metrics: { 'null': null, ytd: 0 } }).metrics).not.toHaveProperty('null');
  });

  test('dividendYieldBasis names the source of each yield and is null exactly when the yield is null', async () => {
    const effective = priceReturns([day('2025-09-10', 100), day('2026-09-17', 121)]);
    const monthly = [{ epoch: Date.UTC(2026, 7, 1) / 1000, amount: 0.3 }];
    const derive = (dividendYield: number | null, dividends = monthly) => deriveMetrics(effective, { dividendYield, secYield: null } as Parameters<typeof deriveMetrics>[1], dividends, { paymentsPerYear: 12 }, 100, true);
    // fund-page 12 Month Trailing Distribution Rate (fresh, retained or carried)
    expect(derive(0.92)).toMatchObject({ dividendYield: 0.92, dividendYieldBasis: 'official-trailing-12m' });
    expect(derive(0)).toMatchObject({ dividendYield: 0, dividendYieldBasis: 'official-trailing-12m' });
    // updater estimate: latest distribution x payments per year / price
    expect(derive(null)).toMatchObject({ dividendYield: 3.6, dividendYieldBasis: 'indicated' });
    expect(derive(null, [])).toMatchObject({ dividendYield: null, dividendYieldBasis: null });
    // published meta.json texts map exhaustively; an unknown text is never claimed as official
    expect(yieldBasisFromKind('12 Month Trailing Distribution Rate published on the official fund page as of Aug 31 2026', 1)).toBe('official-trailing-12m');
    expect(yieldBasisFromKind('carried from the previous run (official fund page)', 1)).toBe('official-trailing-12m');
    expect(yieldBasisFromKind('indicated (latest distribution x inferred payments per year / NAV)', 1)).toBe('indicated');
    expect(yieldBasisFromKind('something new', 1)).toBe('indicated');
    expect(yieldBasisFromKind('12 Month Trailing Distribution Rate', null)).toBeNull();
    expect(yieldBasisFromYields({ dividendYield: 2, dividendYieldBasis: 'official-other', dividendYieldKind: 'x' })).toBe('official-other');
    expect(yieldBasisFromYields({ dividendYield: null, dividendYieldBasis: 'indicated' })).toBeNull();
    // the contract never lets a code outlive its yield or a yield go without one
    expect(withMetricsContract({ metrics: { dividendYield: null, dividendYieldBasis: 'indicated' } }).metrics.dividendYieldBasis).toBeNull();
    expect(withMetricsContract({ metrics: { dividendYield: 1, dividendYieldBasis: 'bogus' } }).metrics.dividendYieldBasis).toBe('indicated');
  });

  test('fresh, rebuilt and placeholder rows carry the same metrics keys, and the code follows the yield', async () => {
    const world = mockWorld();
    await run({ TICKERS: 'GSLC' });
    const index = readJson(world, 'index.json');
    const fresh = rowFor(index, 'GSLC').metrics;
    expect(fresh).toMatchObject({ dividendYield: 0.92, dividendYieldBasis: 'official-trailing-12m' });
    expect(readJson(world, 'funds/GSLC/meta.json').yields).toMatchObject({ dividendYield: 0.92, dividendYieldBasis: 'official-trailing-12m' });
    const meta = readJson(world, 'funds/GSLC/meta.json');
    const rebuilt = indexRowFromMeta(meta)!.metrics;
    const placeholder = placeholderRow({ ticker: 'X', name: 'X', category: 'ETF', fundPage: '', cusip: '', isin: '' }).metrics;
    // the index row also has the 52-week and swing keys, added from the history pages right before index.json is written
    expect([...Object.keys(rebuilt), ...RANGE_KEYS, ...SWING_KEYS, ...DIVIDEND_KEYS, ...BENCHMARK_KEYS].sort()).toEqual(Object.keys(fresh).sort());
    expect([...Object.keys(placeholder), ...RANGE_KEYS, ...SWING_KEYS, ...DIVIDEND_KEYS, ...BENCHMARK_KEYS].sort()).toEqual(Object.keys(fresh).sort());
    expect(rebuilt.dividendYieldBasis).toBe('official-trailing-12m');
    expect(placeholder).toMatchObject({ dividendYield: null, dividendYieldBasis: null });
    // a row published before the key existed: the code is taken from its meta.json
    delete meta.yields.dividendYieldBasis;
    expect(indexRowFromMeta(meta)!.metrics.dividendYieldBasis).toBe('official-trailing-12m');
    for (const row of index.funds) expect(row.metrics.dividendYieldBasis === null).toBe(row.metrics.dividendYield === null);
  });
});

// ---------------------------------------------------------------------------
// pipeline: whole runs against a mocked network in a throwaway output dir
// ---------------------------------------------------------------------------

describe('pipeline', () => {
  const metaFor = (ticker: string) => ({
    ticker, name: `${ticker} ETF`, category: 'Fixed Income', source: { fundPage: `https://am.gs.com/${ticker}` },
    identifiers: { cusip: '123456789', isin: 'US1234567890', exchange: 'NYSE Arca' },
    expenseRatio: { display: '0.12%', value: 0.12 }, nav: { display: '$100.00', value: 100, asOfDate: 'Sep 30 2026' },
    marketPrice: { display: '$100.01', value: 100.01 }, premiumDiscount: { display: '0.01%', value: 0.01 }, aum: { display: '$1.00 B', value: 1e9 },
    yields: { dividendYield: 3.5, dividendYieldText: '3.50%', secYield: null, secYieldText: '—' },
    returns: { derivedFrom: 'official test basis', monthEnd: { asOfDate: 'Aug 31 2026', ytd: 2.3, yr3: 4.5, yr5: null, yr10: null, sinceInception: 2.1 } },
    distributions: { frequency: 'Monthly', frequencyCode: '01 - Monthly' }, holdings: { totalRows: 10 }, history: { totalRows: 20 },
  });

  test('index rows rebuild from meta.json with the metrics contract, merging only adds or refreshes', () => {
    const row = indexRowFromMeta(metaFor('GBIL'))!;
    expect(row).toMatchObject({ ticker: 'GBIL', dataFile: './funds/GBIL/meta.json', metrics: { ytd: 2.3, cagr3y: 4.5, cagr5y: null, tr1y: null, returnsBasis: 'official test basis', performanceAsOf: '2026-08-31' } });
    expect(indexRowFromMeta({ name: 'no ticker' })).toBeNull();
    const known = new Map<string, Record<string, any>>([['AAAU', { ticker: 'AAAU', nav: 'old' }], ['GBIL', { ticker: 'GBIL', nav: 'old' }]]);
    const merged = mergePublishedRows(known, [{ ticker: 'GBIL', nav: 'new' }, { ticker: 'GBND', nav: 'new' }]);
    expect(merged.map((r) => `${r.ticker}:${r.nav}`)).toEqual(['AAAU:old', 'GBIL:new', 'GBND:new']);
    expect(mergePublishedRows(known, []).length).toBe(2);
  });

  // Runs the real updater in a child process against a throwaway copy of the repo (its API_ROOT is relative to the script),
  // with fetch preloaded to a dead network and sleeps shortened, so no real data is touched and no request leaves the machine.
  async function runUpdater(env: Record<string, string>): Promise<{ before: string[]; after: string[] }> {
    const root = mkdtempSync(join(tmpdir(), 'gs-no-shrink-'));
    try {
      mkdirSync(join(root, 'scripts'), { recursive: true });
      for (const file of ['update-data.ts', 'update-data.config.json']) cpSync(new URL(file, pathToFileURL(__filename).href), join(root, 'scripts', file));
      const api = join(root, 'api', 'goldmansachs');
      const indexed = ['AAAU', 'GBIL', 'GSLC', 'ZZIDX'];
      for (const ticker of [...indexed, 'ZZMETA']) {
        mkdirSync(join(api, 'funds', ticker), { recursive: true });
        writeFileSync(join(api, 'funds', ticker, 'meta.json'), JSON.stringify(metaFor(ticker)));
      }
      const rows = indexed.map((ticker) => indexRowFromMeta(metaFor(ticker)));
      writeFileSync(join(api, 'index.json'), JSON.stringify({ generatedAt: '2026-01-01T00:00:00Z', counts: { funds: rows.length }, funds: rows }));
      writeFileSync(join(root, 'dead-fetch.ts'), [
        "globalThis.fetch = (async () => { throw new TypeError('network down'); }) as typeof fetch;",
        'const realSetTimeout = globalThis.setTimeout; // proxy pacing and backoff sleeps only delay the offline run',
        'globalThis.setTimeout = ((fn: () => void, _ms?: number, ...args: unknown[]) => realSetTimeout(fn, 0, ...args)) as unknown as typeof setTimeout;',
        '',
      ].join('\n'));
      const read = () => JSON.parse(readFileSync(join(api, 'index.json'), 'utf8')).funds.map((row: { ticker: string }) => row.ticker) as string[];
      const before = read();
      const child = Bun.spawn([process.execPath, '--preload', join(root, 'dead-fetch.ts'), join(root, 'scripts', 'update-data.ts')], {
        cwd: root, stdout: 'ignore', stderr: 'ignore',
        env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', REQUEST_SLEEP: '0', MAX_RETRIES: '1', USE_SYSTEM_CA: 'false', ...env },
      });
      await child.exited;
      return { before, after: read() };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test('filtered, bounded and dead-network runs never shrink the feed (rows known only from meta.json stay)', async () => {
    const all = ['AAAU', 'GBIL', 'GSLC', 'ZZIDX', 'ZZMETA'];
    for (const env of <Record<string, string>[]>[{ TICKERS: 'GBIL' }, { MAX_FETCHES: '1' }, { SKIP_YAHOO: 'true', EDGAR_FALLBACK: 'false' }]) {
      const { before, after } = await runUpdater(env);
      expect(before).toEqual(['AAAU', 'GBIL', 'GSLC', 'ZZIDX']);
      expect(after).toEqual(expect.arrayContaining(all));
    }
    // an unknown ticker is an error before anything is written
    expect((await runUpdater({ TICKERS: 'NOSUCH' })).after).toEqual(['AAAU', 'GBIL', 'GSLC', 'ZZIDX']);
  }, 120_000);

  test('a one-ticker run keeps every row and file of the other funds', async () => {
    const world = mockWorld();
    await run({ TICKERS: THREE });
    const rows = readJson(world, 'index.json').funds.length;
    const others = snapshot(join(world.api, 'funds', 'AAAU'));
    world.hits.length = 0;
    await run({ TICKERS: 'GBIL', HISTORY_PAGE_SIZE: '500' });
    expect(readJson(world, 'index.json').funds.length).toBe(rows);
    // ranges.json (shared price-ranges block) from the same chart request: nine windows, the mock's 400 daily bars cover 1W to 1Y (2Y to 10Y null), the highest close of every covered window is the last
    const ranges = readJson(world, 'ranges.json');
    expect([ranges.windows, ranges.counts, Object.keys(ranges.ranges)]).toEqual([['1W', '1M', '1Q', '6M', '1Y', '2Y', '3Y', '5Y', '10Y'], { symbols: 3 }, ['AAAU', 'GBIL', 'GSLC']]);
    expect(ranges.ranges.GBIL).toEqual({ asOf: '2026-09-17', close: 119.95, since: '2025-08-14', low: [119.6, 118.4, 115.35, 110.75, 101.7, null, null, null, null], high: [119.95, 119.95, 119.95, 119.95, 119.95, null, null, null, null] });
    // candles.json (shared candles block) from the same chart: GBIL rises 0.05 a calendar day from 100 on 2025-08-14 to 119.95 on 2026-09-17 (a Thursday), so every candle low is its first bar, every high and close its last, the weeks start on Mondays, the first Y has no bars and ath is the close of 07-31 and 08-31
    const candles = readJson(world, 'candles.json');
    expect([candles.timeframes, candles.counts, Object.keys(candles.candles)]).toEqual([['D', 'W', 'M', 'Q', 'Y'], { symbols: 3 }, ['AAAU', 'GBIL', 'GSLC']]);
    expect(candles.candles.GBIL).toEqual({ asOf: '2026-09-17', close: 119.95, since: '2025-08-14', D: [['2026-09-15', 119.85, 119.85, 119.85], ['2026-09-16', 119.9, 119.9, 119.9], ['2026-09-17', 119.95, 119.95, 119.95]], W: [['2026-08-31', 119.1, 119.4, 119.4], ['2026-09-07', 119.45, 119.75, 119.75], ['2026-09-14', 119.8, 119.95, 119.95]], M: [['2026-07-01', 116.05, 117.55, 117.55], ['2026-08-01', 117.6, 119.1, 119.1], ['2026-09-01', 119.15, 119.95, 119.95]], Q: [['2026-01-01', 107, 111.45, 111.45], ['2026-04-01', 111.5, 116, 116], ['2026-07-01', 116.05, 119.95, 119.95]], Y: [null, ['2025-01-01', 100, 106.95, 106.95], ['2026-01-01', 107, 119.95, 119.95]], ath: [[117.55, '2026-07-31'], [119.1, '2026-08-31']] });
    for (const row of readJson(world, 'index.json').funds) expect(Object.keys(row.metrics)).toEqual(expect.arrayContaining(RANGE_KEYS));
    // the swing keys from the Close column of the same pages (shared swing block), in front of returnsBasis and performanceAsOf
    for (const row of readJson(world, 'index.json').funds) expect(Object.keys(row.metrics).slice(-51, -42)).toEqual(SWING_KEYS);
    // the dividend keys from one Yahoo daily chart request per updated fund (dividends block): 0.25 in the last year, the rest null (one payment over the mock's 400 daily bars is annual)
    for (const row of readJson(world, 'index.json').funds) expect(Object.keys(row.metrics).slice(-42, -34)).toEqual(DIVIDEND_KEYS);
    // the 32 benchmark keys against SPY and QQQ from the same request (benchmark block), in front of returnsBasis and performanceAsOf
    for (const row of readJson(world, 'index.json').funds) expect(Object.keys(row.metrics).slice(-34, -2)).toEqual(BENCHMARK_KEYS);
    const gbilDividends = rowFor(readJson(world, 'index.json'), 'GBIL').metrics;
    expect([gbilDividends.dividendRate, gbilDividends.dividendGrowth, gbilDividends.dividendGrowth3y, gbilDividends.dividendGrowth5y, gbilDividends.dividendStreak, gbilDividends.dividendCut10y, gbilDividends.paymentsPerYear, gbilDividends.payFrequency]).toEqual([0.25, null, null, null, null, null, 1, 'annual']);
    const dividendUrls = world.hits.filter((hit) => /chart\/[^?]+\?period1=0&.*includePrePost=false/.test(hit.url)).map((hit) => /chart\/([^?]+)/.exec(hit.url)?.[1]);
    // one request per updated fund feeds dividends and benchmark; SPY and QQQ are read once as the benchmarks
    expect([...dividendUrls].sort()).toEqual(['GBIL', 'QQQ', 'SPY']);
    expect(dividendUrls.filter((ticker) => ticker === 'GBIL')).toHaveLength(1);
    const gbilBenchmark = rowFor(readJson(world, 'index.json'), 'GBIL').metrics;
    expect([gbilBenchmark.perf1y, gbilBenchmark.vsSpy1y, gbilBenchmark.beta1ySpy, gbilBenchmark.corr1ySpy, gbilBenchmark.relStrength3mQqq, gbilBenchmark.stressReturnSpy, gbilBenchmark.benchmarkAsOf]).toEqual([17.94, 0, 1, 1, 0, null, '2026-09-17']);
    const gbil = rowFor(readJson(world, 'index.json'), 'GBIL').metrics;
    expect([typeof gbil.athPrice, gbil.athBasis]).toEqual(['number', expect.stringMatching(/^daily closes since \d{4}-\d{2}-\d{2}$/)]);
    expect(snapshot(join(world.api, 'funds', 'AAAU'))).toEqual(others);
    expect(readdirSync(join(world.api, 'funds')).sort()).toEqual(['AAAU', 'GBIL', 'GSLC']);
  });

  test('a second identical run writes nothing, not even generatedAt', async () => {
    const world = mockWorld();
    await run({ TICKERS: THREE });
    const first = snapshot(world.api);
    expect(Object.keys(first).length).toBeGreaterThanOrEqual(7); // index + meta and history page for each of the three funds
    expect(readJson(world, 'funds/GBIL/history/001.json').rows[0].Date).toMatch(/^[A-Z][a-z]{2} \d{2} \d{4}$/);
    await new Promise((resolve) => setTimeout(resolve, 1100)); // a stamp that moved would differ
    await run({ TICKERS: THREE });
    expect(snapshot(world.api)).toEqual(first);
  }, 30_000);

  test('two runs on the same source data write zero changes even when Yahoo adjusted closes jitter across a cent boundary', async () => {
    // Yahoo float32 noise seen live: BAB came back as 16.41 and 16.42, SPDV 2024-11-12 as 31.544998 and 31.545001
    // 25.90816 sits on a derived-return boundary instead: from the raw value qtd flips -77.68 <-> -77.67
    let tail = [23.915001, 24.984999, 25.908157];
    const jittered = () => {
      const payload = JSON.parse(chartJson());
      const adjclose: number[] = payload.chart.result[0].indicators.adjclose[0].adjclose;
      adjclose.splice(adjclose.length - tail.length, tail.length, ...tail);
      return new Response(JSON.stringify(payload));
    };
    const world = mockWorld({ handler: (url) => (url.includes('query1.finance.yahoo.com') ? jittered() : undefined) });
    const lastAdj = () => readJson(world, 'funds/GBIL/history/001.json').rows.slice(-3).map((row: Record<string, string>) => row['Adj Close']);
    const storedReturns = () => JSON.stringify([readJson(world, 'funds/GBIL/meta.json').returns, readJson(world, 'index.json').funds.find((row: { ticker: string }) => row.ticker === 'GBIL').metrics]);
    await run({ TICKERS: 'GBIL', HISTORY_PAGE_SIZE: '500' });
    const first = snapshot(world.api);
    const firstReturns = storedReturns();
    expect(lastAdj()).toEqual(['23.92', '24.98', '25.91']);
    tail = [23.914998, 24.985002, 25.908163];
    await run({ TICKERS: 'GBIL', HISTORY_PAGE_SIZE: '500' });
    expect(storedReturns()).toBe(firstReturns); // returns derive from the kept cents, not Yahoo's raw float
    expect(snapshot(world.api)).toEqual(first);
    // a real change beyond the noise is still written
    tail = [23.9, 24.97, 25.98];
    await run({ TICKERS: 'GBIL', HISTORY_PAGE_SIZE: '500' });
    expect(lastAdj()).toEqual(['23.9', '24.97', '25.98']);
  }, 30_000);
});

describe('pipeline 2', () => {
  test('a failed source keeps the fund exactly as published; other funds still update; all failed -> exit 1', async () => {
    let outage = false;
    const world = mockWorld({
      handler: (url) => {
        if (!outage) return undefined;
        if (url.includes('yahoo') && url.includes('GSLC')) return new Response('down', { status: 503 });
        if (url.includes('/detail/')) return new Response(FUND_PAGE_HTML.replace('145.45USD', '150.00USD'));
        return undefined;
      },
    });
    await run({ TICKERS: THREE });
    const gslc = snapshot(join(world.api, 'funds', 'GSLC'));
    const gbil = snapshot(join(world.api, 'funds', 'GBIL'));
    outage = true;
    await run({ TICKERS: 'GSLC,GBIL' });
    expect(snapshot(join(world.api, 'funds', 'GSLC'))).toEqual(gslc);
    expect(snapshot(join(world.api, 'funds', 'GBIL'))).not.toEqual(gbil); // GBIL still updated
    expect(process.exitCode ?? 0).toBe(0);
    await run({ TICKERS: 'GSLC' });
    expect(snapshot(join(world.api, 'funds', 'GSLC'))).toEqual(gslc);
    expect(process.exitCode).toBe(1);
  }, 30_000);

  test('a partial fund page keeps the published official sections byte for byte; a full page lacking a field is an honest null', async () => {
    const cut = (html: string, from: string, to: string) => html.slice(0, html.indexOf(from)) + html.slice(html.indexOf(to));
    let page = FUND_PAGE_HTML;
    const world = mockWorld({ handler: (url) => (url.includes('/detail/') ? new Response(page) : undefined) });
    await run({ TICKERS: THREE });
    const published = snapshot(world.api);
    const meta = readJson(world, 'funds/GSLC/meta.json');
    expect(meta).toMatchObject({ marketPrice: { value: 145.41, source: 'official fund page Pricing Table' }, yields: { distributionRate: 0.92, secYield: 0.97 }, returns: { derivedFrom: OFFICIAL_RETURNS_BASIS } });

    // run 2: the pricing, yields, returns and distributions sections are missing (proxy rendering came back partial)
    page = cut(FUND_PAGE_HTML, '<h2>Performance</h2>', '<div>Top 10 Holdings');
    const log: string[] = [];
    await run({ TICKERS: THREE }, { log });
    expect(snapshot(world.api)).toEqual(published); // meta.json, history, index.json: zero diff
    expect(log.filter((line) => line.startsWith('[ kept'))).toHaveLength(3); // one notice per fund
    expect(log.find((line) => line.includes('GSLC') && line.startsWith('[ kept'))).toContain('pricing table, yields, month-end returns, distributions');
    expect(rowFor(readJson(world, 'index.json'), 'GSLC').metrics).toMatchObject({ dividendYield: 0.92, dividendYieldBasis: 'official-trailing-12m', secYield: 0.97, returnsBasis: OFFICIAL_RETURNS_BASIS, performanceAsOf: '2026-08-31' });

    // run 3: a page that loaded fully but really has no SEC yield and no bid/ask: honest nulls, everything else fresh
    log.length = 0;
    page = cut(cut(FUND_PAGE_HTML.replace('145.41USD', '146.00USD'), '<div>Standardized 30-Day Subsidized', '<table><tr><th>Ex-Date'), '<div>Bid/Ask', '<div><a href="#">Cumulative');
    await run({ TICKERS: THREE }, { log });
    const fresh = readJson(world, 'funds/GSLC/meta.json');
    expect(fresh.marketPrice.value).toBe(146);
    expect(fresh.fundFacts.bidAskMidpoint).toBeNull();
    expect(fresh.yields).toMatchObject({ distributionRate: 0.92, secYield: null, secYieldText: '—' });
    expect(fresh.yields.secYieldKind).toContain('not published');
    expect(log.filter((line) => line.startsWith('[ kept'))).toHaveLength(0);
  }, 30_000);

  test('holdings come from the fund data API list; a missing or older list keeps the published sheet; a rerun writes nothing', async () => {
    let answer = detailWithHoldings(ALL_HOLDINGS);
    const world = mockWorld({ handler: (url) => (url.includes('/services/funds/detail/PV102645/') ? new Response(answer) : undefined) });
    await run({ TICKERS: THREE });
    const meta = readJson(world, 'funds/GBIL/meta.json');
    expect(meta.holdings).toMatchObject({ totalRows: 5, asOfDate: '2026-10-15', marketValueBasis: 'Goldman Sachs fund data API market value (USD)' });
    expect(meta.holdings.source).toContain('fund data API All Holdings');
    expect(meta.holdings.publishedTotalHoldings).toBe(40); // the page's own count, not the row count
    expect(readJson(world, 'funds/GBIL/holdings/001.json').rows[1]).toMatchObject({ Ticker: '-', Identifier: '478160AV6', Weight: '0.04' });
    expect(rowFor(readJson(world, 'index.json'), 'GBIL').holdings).toBe(5);
    const published = snapshot(world.api);
    await run({ TICKERS: THREE });
    expect(snapshot(world.api)).toEqual(published); // same data: zero diff

    // the list is missing (failed or empty), or older than the published one: the published sheet stays (EDGAR_FALLBACK off here)
    const holdingsDir = () => snapshot(join(world.api, 'funds', 'GBIL', 'holdings'));
    const sheet = holdingsDir();
    for (const next of [FUND_DETAIL_JSON, detailWithHoldings({ asAtDate: '2026-10-15', holdings: [] }), detailWithHoldings({ ...ALL_HOLDINGS, asAtDate: '2026-10-14', holdings: ALL_HOLDINGS.holdings.slice(0, 1) })]) {
      answer = next;
      await run({ TICKERS: 'GBIL' });
      expect(holdingsDir()).toEqual(sheet);
      expect(readJson(world, 'funds/GBIL/meta.json').holdings).toMatchObject({ totalRows: 5, asOfDate: '2026-10-15' });
    }
  }, 30_000);

  test('holdings that fail the guard keep the fund exactly as published and report it failed', async () => {
    let answer = detailWithHoldings(ALL_HOLDINGS);
    const world = mockWorld({ handler: (url) => (url.includes('/services/funds/detail/PV102645/') ? new Response(answer) : undefined) });
    await run({ TICKERS: THREE });
    const published = snapshot(world.api);
    // the fund data API renames its weight field: every Weight cell of the fresh list comes back empty
    answer = detailWithHoldings({ ...ALL_HOLDINGS, holdings: ALL_HOLDINGS.holdings.map(({ portfolio, ...row }) => ({ ...row, portfolioWeight: portfolio })) });
    // a fund the post-fetch filters skip (AUM is judged after the fetch) is skipped, never failed by the guard
    await run({ TICKERS: 'GBIL', AUM: '1T:' });
    expect([snapshot(world.api), process.exitCode ?? 0]).toEqual([published, 0]);
    await run({ TICKERS: 'GBIL' });
    expect(snapshot(world.api)).toEqual(published);
    expect(process.exitCode).toBe(1);
  }, 30_000);

  test('a closed fund is never fetched or reported failed: its files stay as published, its index row says closed, a rerun writes nothing', async () => {
    const entry = { ticker: 'GBIL', closed: '2026-10-01', source: 'https://www.sec.gov/Archives/edgar/data/1/notice.htm' };
    expect(() => closedFund([{ ...entry, closed: 'soon' }], 'GBIL')).toThrow('CLOSED_FUNDS');
    expect(closedFund([entry], 'gbil')).toEqual(entry);
    let answer = detailWithHoldings(ALL_HOLDINGS);
    const world = mockWorld({ handler: (url) => (url.includes('/services/funds/detail/PV102645/') ? new Response(answer) : undefined) });
    await run({ TICKERS: THREE });
    const first = snapshot(world.api);
    const rows = readJson(world, 'index.json').funds.length;
    // the guard would reject these holdings: every Weight cell comes back empty
    answer = detailWithHoldings({ ...ALL_HOLDINGS, holdings: ALL_HOLDINGS.holdings.map(({ portfolio, ...row }) => ({ ...row, portfolioWeight: portfolio })) });
    CLOSED_FUNDS.push(entry);
    try {
      world.hits.length = 0;
      await run({ TICKERS: 'GBIL' });
      expect(world.hits.filter((hit) => /GBIL|PV102645/i.test(hit.url))).toEqual([]);
      expect(process.exitCode ?? 0).not.toBe(1);
      const closed = snapshot(world.api);
      for (const path of Object.keys(first)) if (path !== 'index.json') expect([path, closed[path]]).toEqual([path, first[path]]);
      const index = readJson(world, 'index.json');
      expect(index.funds).toHaveLength(rows);
      expect(rowFor(index, 'GBIL')).toMatchObject({ status: 'closed', closedDate: '2026-10-01', closedSource: entry.source, dataFile: './funds/GBIL/meta.json' });
      expect(index.funds.filter((row: { status?: string }) => row.status === 'closed')).toHaveLength(1);
      await run({ TICKERS: THREE });
      expect(snapshot(world.api)).toEqual(closed);
    } finally {
      CLOSED_FUNDS.splice(CLOSED_FUNDS.indexOf(entry), 1);
    }
  }, 30_000);
});

describe('pipeline 3', () => {
  test('a new fund whose first refresh fails (guard rejection, failed source, no source answered) is failed with a catalog-only row', async () => {
    const broken = detailWithHoldings({ ...ALL_HOLDINGS, holdings: ALL_HOLDINGS.holdings.map(({ portfolio, ...row }) => ({ ...row, portfolioWeight: portfolio })) });
    let mode = 'guard';
    const world = mockWorld({
      handler: (url) => {
        if (mode === 'guard' && url.includes('/services/funds/detail/PV102645/')) return new Response(broken);
        if (mode === 'down' && url.includes('yahoo')) return new Response('down', { status: 503 });
        if (mode === 'none' && url.includes('yahoo')) return new Response('{"chart":{"result":null}}', { status: 404 });
        return undefined;
      },
    });
    const keys = Object.keys(placeholderRow({ ticker: 'X', name: 'X', category: 'ETF', fundPage: '', cusip: '', isin: '' }).metrics).flatMap((key) => (key === 'returnsBasis' ? [...RANGE_KEYS, ...SWING_KEYS, ...DIVIDEND_KEYS, ...BENCHMARK_KEYS, key] : [key]));
    for (const [next, env] of <Array<[string, Record<string, string>]>>[['guard', {}], ['down', {}], ['none', { SKIP_GOLDMANSACHS: 'true' }], ['none', { SKIP_GOLDMANSACHS: 'true', SKIP_YAHOO: 'true' }]]) {
      mode = next;
      const log: string[] = [];
      await run({ TICKERS: 'GBIL', ...env }, { log });
      expect([next, existsSync(join(world.api, 'funds')), process.exitCode]).toEqual([next, false, 1]);
      expect(log.find((line) => line.includes('GBIL') && /\bfailed\b/.test(line))).toBeDefined();
      const row = rowFor(readJson(world, 'index.json'), 'GBIL');
      expect(row).toMatchObject({ dataFile: null, holdings: 0 });
      expect(Object.keys(row.metrics)).toEqual(keys);
      expect(row.metrics.returnsBasis).toBeTruthy();
      process.exitCode = 0;
    }
    // the catalog-only row is not the published state: the next good refresh writes what a first run on an empty feed writes
    mode = 'ok';
    await run({ TICKERS: 'GBIL', SKIP_GOLDMANSACHS: 'true' });
    const after = snapshot(join(world.api, 'funds'));
    const fresh = mockWorld();
    await run({ TICKERS: 'GBIL', SKIP_GOLDMANSACHS: 'true' });
    expect(after).toEqual(snapshot(join(fresh.api, 'funds')));
  }, 30_000);

  test('the dividend chart requests go oldest refresh first: no ranges entry, then the oldest asOf (review EB3)', async () => {
    const world = mockWorld();
    const dividendOrder = () => world.hits.map((hit) => /chart\/([^?]+)\?period1=0&.*includePrePost=false/.exec(hit.url)?.[1]).filter((ticker) => ticker && ticker !== 'SPY' && ticker !== 'QQQ');
    await run({ TICKERS: THREE, CONCURRENCY: '1' });
    expect(dividendOrder()).toEqual(['AAAU', 'GBIL', 'GSLC']); // every fund on the same asOf (none published yet): row order
    // GBIL was never refreshed, GSLC on 2026-11-20, AAAU on 2026-12-08 (candles.json gone: ranges.json alone decides)
    const ranges = readJson(world, 'ranges.json');
    delete ranges.ranges.GBIL;
    ranges.ranges.GSLC.asOf = '2026-11-20';
    ranges.ranges.AAAU.asOf = '2026-12-08';
    writeFileSync(join(world.api, 'ranges.json'), JSON.stringify(ranges));
    rmSync(join(world.api, 'candles.json'));
    world.hits.length = 0;
    await run({ TICKERS: THREE, CONCURRENCY: '1' });
    expect(dividendOrder()).toEqual(['GBIL', 'GSLC', 'AAAU']);
  }, 30_000);

  test('a Yahoo 404 is an honest empty history, not a failed fund', async () => {
    const world = mockWorld({ handler: (url) => (url.includes('yahoo') ? new Response('{"chart":{"result":null}}', { status: 404 }) : undefined) });
    await run({ TICKERS: 'GBIL' });
    expect(readJson(world, 'funds/GBIL/meta.json').history.totalRows).toBe(0);
    expect(process.exitCode ?? 0).toBe(0);
  });

  test('rows without published data are placeholders: dataFile null', async () => {
    const world = mockWorld();
    await run({ TICKERS: 'GBIL' });
    for (const row of readJson(world, 'index.json').funds) expect(row.dataFile).toBe(row.ticker === 'GBIL' ? './funds/GBIL/meta.json' : null);
    expect(placeholderRow({ ticker: 'X', name: 'X', category: 'ETF', fundPage: '', cusip: '', isin: '' }).dataFile).toBeNull();
  });

  test('an unknown ticker is an error and a filtered-out fund leaves no files', async () => {
    const world = mockWorld();
    await expect(run({ TICKERS: 'GSLC,NOSUCH' })).rejects.toThrow('NOSUCH');
    expect(existsSync(join(world.api, 'index.json'))).toBe(false);
    await run({ TICKERS: 'GBIL,GSLC', AUM: '1T:' });
    expect(existsSync(join(world.api, 'funds'))).toBe(false);
  });
});

describe('pipeline 4', () => {
  test('MAX_FETCHES walks the filtered set with a cursor and wraps; a TICKERS run never touches it', async () => {
    const world = mockWorld();
    const state = () => readJson(world, 'update-state.json').cursor;
    await run({ SKIP_YAHOO: 'true', MAX_FETCHES: '2' });
    expect(readdirSync(join(world.api, 'funds')).sort()).toEqual(['AAAU', 'GBIL']);
    expect(state()).toBe('GBIL');
    await run({ SKIP_YAHOO: 'true', MAX_FETCHES: '2' });
    expect(readdirSync(join(world.api, 'funds')).sort()).toEqual(['AAAU', 'GBIL', 'GBND', 'GCAL']);
    expect(state()).toBe('GCAL');
    const bytes = readFileSync(join(world.api, 'update-state.json'), 'utf8');
    await run({ SKIP_YAHOO: 'true', TICKERS: 'GSLC' });
    expect(readFileSync(join(world.api, 'update-state.json'), 'utf8')).toBe(bytes);
    writeFileSync(join(world.api, 'update-state.json'), JSON.stringify({ cursor: 'JUST' }));
    await run({ SKIP_YAHOO: 'true', MAX_FETCHES: '1' });
    expect(state()).toBe('AAAU');
    const tickers = (funds: Array<{ ticker: string }>) => funds.map((fund) => fund.ticker);
    expect(tickers(rotateAfterCursor([{ ticker: 'A' }, { ticker: 'C' }, { ticker: 'E' }], 'B'))).toEqual(['C', 'E', 'A']);
    expect(tickers(rotateAfterCursor([{ ticker: 'A' }, { ticker: 'C' }], 'C'))).toEqual(['A', 'C']);
  }, 60_000);

  test('the soft deadline takes no new fund but still writes the index', async () => {
    const world = mockWorld();
    await run({ SKIP_YAHOO: 'true' }, { deadlineMs: -1 });
    expect(readJson(world, 'index.json').funds.length).toBeGreaterThan(40);
    expect(existsSync(join(world.api, 'funds'))).toBe(false);
    expect(process.exitCode ?? 0).toBe(0);
  });

  test('NEW FUNDS announces a fund on its first successful publish, a new catalog-only fund as not published yet (Q28)', async () => {
    const world = mockWorld();
    await run({ TICKERS: 'GBIL' });
    const index = readJson(world, 'index.json');
    index.funds = index.funds.filter((row: { ticker: string }) => !['AAAU', 'JUST'].includes(row.ticker));
    writeFileSync(join(world.api, 'index.json'), JSON.stringify(index));
    const summary = join(world.dir, 'summary.md');
    const announced = async (env: Record<string, string>): Promise<string[]> => {
      const log: string[] = [];
      await run(env, { log });
      return log.filter((line) => /^NEW FUNDS/.test(line));
    };
    expect(await announced({ TICKERS: 'GBIL,AAAU', GITHUB_STEP_SUMMARY: summary })).toEqual(['NEW FUNDS: AAAU', 'NEW FUNDS (not published yet): JUST']);
    expect(readFileSync(summary, 'utf8')).toContain('### NEW FUNDS\n\nNEW FUNDS: AAAU\nNEW FUNDS (not published yet): JUST\n');
    expect(await announced({ TICKERS: 'GBIL,AAAU' })).toEqual([]);
    // a catalog-only fund (its first read failed or was not selected) is announced when it is first published
    expect(await announced({ TICKERS: 'JUST' })).toEqual(['NEW FUNDS: JUST']);
  });

  test('stale history pages are removed after the new meta.json is written, no temp files are left', async () => {
    const world = mockWorld();
    await run({ TICKERS: 'GBIL', HISTORY_PAGE_SIZE: '100' });
    expect(readdirSync(join(world.api, 'funds', 'GBIL', 'history')).length).toBe(4);
    await run({ TICKERS: 'GBIL', HISTORY_PAGE_SIZE: '1000' });
    expect(readdirSync(join(world.api, 'funds', 'GBIL', 'history'))).toEqual(['001.json']);
    expect(readJson(world, 'funds/GBIL/meta.json').history.pages).toEqual(['history/001.json']);
    for (const name of Object.keys(snapshot(world.api))) expect(name).not.toContain('.tmp-');
  });
});

describe('pipeline 5', () => {
  test('a HISTORY_RANGE run after a full run keeps the older history and writes nothing (Q25)', async () => {
    let days = 0;
    let lone = false;
    const windowed = () => {
      const payload = JSON.parse(chartJson());
      const result = payload.chart.result[0];
      result.timestamp = result.timestamp.slice(-days);
      result.indicators.quote[0].close = result.indicators.quote[0].close.slice(-days);
      result.indicators.quote[0].volume = result.indicators.quote[0].volume.slice(-days);
      result.indicators.adjclose[0].adjclose = result.indicators.adjclose[0].adjclose.slice(-days);
      if (lone) {
        result.timestamp = [Date.UTC(2026, 8, 30) / 1000];
        for (const list of [result.indicators.quote[0].close, result.indicators.quote[0].volume, result.indicators.adjclose[0].adjclose]) list.splice(0, list.length, list[0]);
      }
      return new Response(JSON.stringify(payload));
    };
    const world = mockWorld({ handler: (url) => (days && url.includes('query1.finance.yahoo.com') ? windowed() : undefined) });
    await run({ TICKERS: 'GBIL' });
    const first = snapshot(world.api);
    days = 300;
    await run({ TICKERS: 'GBIL', HISTORY_RANGE: '1y' });
    expect(snapshot(world.api)).toEqual(first);
    expect(readJson(world, 'funds/GBIL/meta.json').history.totalRows).toBe(400);
    // a truncated `max` answer (Yahoo served 2 bars for some funds on 2026-10-29) never shrinks the history either:
    // one that joins the published days keeps them all, one that does not join keeps the fund as published
    days = 3;
    await run({ TICKERS: 'GBIL' });
    expect(snapshot(world.api)).toEqual(first);
    lone = true;
    await run({ TICKERS: 'GBIL' });
    expect(readJson(world, 'funds/GBIL/meta.json').history.totalRows).toBe(400);
  }, 30_000);

  test('a chart that does not join is asked once more from the last published day minus 10 days: joined it publishes, not joined twice keeps the history and updates the fund, a listing chart replaces a short stub', async () => {
    const end = Date.UTC(2026, 8, 17) / 1000; // last day of the default 400-day chart
    const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 1000;
    // one close per day in every answer, the same as the default chart's (100 + i * 0.05)
    const chart = (timestamps: number[], firstTradeDate: number) => {
      const close = timestamps.map((ts) => Math.round((100 + (399 - (end - ts) / 86_400) * 0.05) * 100) / 100);
      return new Response(JSON.stringify({ chart: { result: [{ meta: { exchangeName: 'PCX', dataGranularity: '1d', regularMarketPrice: close[close.length - 1], regularMarketTime: timestamps[timestamps.length - 1], firstTradeDate }, timestamp: timestamps, indicators: { quote: [{ close, volume: close.map(() => 1000) }], adjclose: [{ adjclose: close }] }, events: {} }] } }));
    };
    let gbil: number[] | null = null;
    let retry: number[] | null = null;
    let gslc: number[] | null = null;
    let page = FUND_PAGE_HTML;
    const chartUrls: string[] = [];
    const world = mockWorld({
      handler: (url) => {
        if (url.includes('/detail/')) return new Response(page);
        if (!url.includes('query1.finance.yahoo.com')) return undefined;
        chartUrls.push(url);
        if (url.includes('/GSLC?') && gslc) return chart(gslc, gslc[0]);
        if (url.includes('/GBIL?') && gbil) return chart(url.includes('period1=0&') ? gbil : retry ?? gbil, end - 399 * 86_400);
        return undefined;
      },
    });
    const warned: string[] = [];
    const log: string[] = [];
    const realWarn = console.warn;
    console.warn = (...args: unknown[]) => { warned.push(args.join(' ')); };
    try {
      await run({ TICKERS: 'GBIL' });
      const history = () => snapshot(join(world.api, 'funds', 'GBIL', 'history'));
      const published = history();
      const meta = readFileSync(join(world.api, 'funds', 'GBIL', 'meta.json'), 'utf8');

      // no overlap twice (Yahoo serves one bar of Sep 30): the history stays byte for byte, the new NAV is published, not failed
      gbil = [day('2026-09-30')];
      page = FUND_PAGE_HTML.replace('145.45USD', '150.00USD');
      chartUrls.length = 0;
      await run({ TICKERS: 'GBIL' }, { log });
      expect(history()).toEqual(published);
      expect(readFileSync(join(world.api, 'funds', 'GBIL', 'meta.json'), 'utf8')).not.toBe(meta);
      expect(chartUrls.some((url) => url.includes(`period1=${day('2026-09-07')}&`))).toBe(true); // Sep 17 minus 10 days
      expect(warned.filter((line) => line.startsWith('[ chart     ] GBIL:'))).toHaveLength(1);
      expect(warned[warned.length - 1]).toContain('kept the published history');
      expect(process.exitCode ?? 0).toBe(0);

      // the request from Sep 7 overlaps the published days: joined, the history grows
      retry = [day('2026-09-16'), day('2026-09-17'), day('2026-09-30')];
      await run({ TICKERS: 'GBIL' });
      expect(readJson(world, 'funds/GBIL/meta.json').history.totalRows).toBe(401);
      expect(warned[warned.length - 1]).toContain('joined it');

      // GSCZ shape: two published bars, then Yahoo lists the fund from a later day: the listing chart replaces the stub
      gslc = [day('2026-10-01'), day('2026-10-02')];
      await run({ TICKERS: 'GSLC' });
      gslc = [day('2026-10-08'), day('2026-10-09'), day('2026-10-12')];
      await run({ TICKERS: 'GSLC' });
      expect(readJson(world, 'funds/GSLC/meta.json').history.totalRows).toBe(3);
      expect(warned[warned.length - 1]).toBe('[ chart     ] GSLC: Yahoo lists the fund from 2026-10-08: the chart (3 days 2026-10-08..2026-10-12) replaces the 2 published days 2026-10-01..2026-10-02');
    } finally {
      console.warn = realWarn;
    }
  }, 30_000);

  test('a relaxed guard still keeps numeric published weights from an all-blank sheet (Q24)', async () => {
    let answer = detailWithHoldings(ALL_HOLDINGS);
    const world = mockWorld({ handler: (url) => (url.includes('/services/funds/detail/PV102645/') ? new Response(answer) : undefined) });
    await run({ TICKERS: 'GBIL' });
    const first = snapshot(world.api);
    answer = detailWithHoldings({ ...ALL_HOLDINGS, holdings: ALL_HOLDINGS.holdings.map((row) => ({ ...row, portfolio: null })) });
    HOLDINGS_GUARD_RELAX.GBIL = ['numeric', 'sum'];
    try {
      await run({ TICKERS: 'GBIL' });
    } finally {
      delete HOLDINGS_GUARD_RELAX.GBIL;
    }
    expect(snapshot(world.api)).toEqual(first);
    expect(process.exitCode).toBe(1);
    expect(holdingsWeightCount(['Name', 'Weight'], [['A', '-'], ['B', '2']])).toBe(1);
  }, 30_000);

  test('a foreign line keeps its ticker only when SEC lists it for the same company; without SEC the published sheet stays', async () => {
    const merck = { order: '5', holding: 'MERCK KGAA', ticker: 'MRK', cusip: null, isin: 'DE0006599905', sedol: '4741844', coupon: null, maturityDate: null, marketValue: '1', numberOfShares: '1', portfolio: '0.01' };
    let answer = detailWithHoldings({ ...ALL_HOLDINGS, holdings: [...ALL_HOLDINGS.holdings, merck] });
    let sec = true;
    const world = mockWorld({ handler: (url) => (url.includes('/services/funds/detail/PV102645/') ? new Response(answer) : sec && url.endsWith('/files/company_tickers.json') ? Response.json({ 0: { ticker: 'MRK', title: 'Merck & Co., Inc.' } }) : undefined) });
    await run({ TICKERS: 'GBIL' });
    const sheet = () => snapshot(join(world.api, 'funds', 'GBIL', 'holdings'));
    const rows = readJson(world, 'funds/GBIL/holdings/001.json').rows;
    expect(rows.map((row: Record<string, string>) => row.Ticker)).toEqual(['-', '-', '-', '-', 'FTOXX', '-']);
    const published = sheet();
    sec = false;
    answer = detailWithHoldings({ ...ALL_HOLDINGS, asAtDate: '2026-10-16', holdings: [...ALL_HOLDINGS.holdings, merck] });
    await run({ TICKERS: 'GBIL' });
    expect(sheet()).toEqual(published);
    expect(process.exitCode ?? 0).toBe(0); // the rest of the fund still updates
  }, 30_000);

  test('TICKERS outside the live catalog stops the run before any fund request; a stale catalog-only row is dropped (Q27)', async () => {
    const world = mockWorld();
    await run({ TICKERS: 'GBIL' });
    const index = readJson(world, 'index.json');
    index.funds.push(placeholderRow({ ticker: 'NOPE', name: 'NOPE', category: 'ETF', fundPage: '', cusip: '', isin: '' }));
    writeFileSync(join(world.api, 'index.json'), JSON.stringify(index));
    const before = snapshot(world.api);
    const hits = world.hits.length;
    await expect(run({ TICKERS: 'NOPE' })).rejects.toThrow('TICKERS: NOPE not in the Goldman Sachs ETF catalog or published feed; nothing was fetched or written');
    expect(world.hits.slice(hits).map((hit) => hit.url).filter((url) => !url.endsWith('/services/funds/finder'))).toEqual([]);
    expect(snapshot(world.api)).toEqual(before);
    await run({ TICKERS: 'GBIL' });
    expect(readJson(world, 'index.json').funds.some((row: { ticker: string }) => row.ticker === 'NOPE')).toBe(false);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// network: concurrency, pacing, timeouts, retries, request URLs
// ---------------------------------------------------------------------------

describe('pipeline 6', () => {
  test('a fund listed off the valid exchanges leaves the feed with every file in a run without TICKERS, a TICKERS run keeps it, it does not come back', async () => {
    expect(['NYSE Arca', 'NASDAQ - XNAS', 'Cboe BZX', 'NGM', 'PCX', 'BTS'].map(onValidExchange)).toEqual([true, true, true, true, true, true]);
    expect(['TXSE', 'TEX', 'OTC Markets OTCQB', 'NYSE Texas', 'LSE', '', '—', null].map(onValidExchange)).toEqual([false, false, false, false, false, null, null, null]);
    const many = Array.from({ length: 5 }, (_, i) => ({ ticker: `F${i}`, exchange: 'TXSE' }));
    expect(takeOffExchange(many.slice(), many, { full: true })).toEqual([]); // most of the feed at once: a broken source
    const blank = [{ ticker: 'AAA', exchange: '' }, { ticker: 'NEW', exchange: '' }];
    expect([takeOffExchange(blank, [], { full: false, known: ['NEW'] }), blank.map((row) => row.ticker)]).toEqual([['NEW'], ['AAA']]);
    let answer = detailWithHoldings(ALL_HOLDINGS);
    const world = mockWorld({ handler: (url) => (url.includes('/services/funds/detail/PV102645/') ? new Response(answer) : undefined) });
    await run({ TICKERS: THREE });
    const rows = readJson(world, 'index.json').funds.length;
    expect(rowFor(readJson(world, 'index.json'), 'GGUS')).toBeUndefined(); // of OFF_EXCHANGE_FUNDS, the seed names no exchange
    answer = answer.replaceAll('NYSE Arca', 'TXSE');
    await run({ TICKERS: 'GBIL' });
    expect(rowFor(readJson(world, 'index.json'), 'GBIL')).toMatchObject({ exchange: 'TXSE' });
    for (const controls of [{ MAX_FETCHES: '1' }, { TICKERS: 'GBIL' }] as Array<Record<string, string>>) {
      await run(controls);
      expect(readJson(world, 'index.json').funds).toHaveLength(rows - 1);
      expect(Object.keys(snapshot(world.api)).filter((path) => path.includes('GBIL/'))).toEqual([]);
      for (const file of ['ranges', 'candles']) expect(readJson(world, `${file}.json`)[file].GBIL).toBeUndefined();
    }
  }, 30_000);
});

describe('network', () => {
  test('in-flight requests peak at 1 with CONCURRENCY=1 and at N with CONCURRENCY=N', async () => {
    const wide = mockWorld({ latency: 60 });
    await run({ TICKERS: THREE, CONCURRENCY: '3', SKIP_YAHOO: 'true' });
    expect(wide.peak).toBe(3);
    const narrow = mockWorld({ latency: 20 });
    await run({ TICKERS: THREE, CONCURRENCY: '1', SKIP_YAHOO: 'true' });
    expect(narrow.peak).toBe(1);
  }, 30_000);

  test('pacing: lanes are independent, one lane spaces its own requests, the proxy keeps one global gate', async () => {
    resetPacing(0.25);
    const started = Date.now();
    const lane0 = runOnLane(0, async () => { await paceRequests(); await paceRequests(); return Date.now() - started; });
    const lane1 = runOnLane(1, async () => { await paceRequests(); return Date.now() - started; });
    const [second, otherFirst] = await Promise.all([lane0, lane1]);
    expect(second).toBeGreaterThanOrEqual(230); // the lane's second request waits out REQUEST_SLEEP
    expect(otherFirst).toBeLessThan(second); // another lane's first request does not queue behind it

    // two requests made in the same tick on one lane claim two different slots
    resetPacing(0.2);
    const t = Date.now();
    const times = await runOnLane(2, () => Promise.all([paceRequests().then(() => Date.now() - t), paceRequests().then(() => Date.now() - t)]));
    expect(Math.abs(times[1] - times[0])).toBeGreaterThanOrEqual(180);

    // r.jina.ai traffic is spaced >= 3.2 s apart across all lanes
    resetPacing(0);
    const t2 = Date.now();
    const proxied = await Promise.all([runOnLane(0, () => paceRequests(true).then(() => Date.now() - t2)), runOnLane(1, () => paceRequests(true).then(() => Date.now() - t2))]);
    expect(Math.abs(proxied[1] - proxied[0])).toBeGreaterThanOrEqual(3150);
  }, 20_000);

  test('a page the issuer denies directly costs at most one proxy request plus one retry, and the denial latch holds', async () => {
    setFetchTuningForTests(45_000, 5);
    const world = mockWorld({
      handler: (url) => {
        if (url.startsWith('https://r.jina.ai/')) return new Response('down', { status: 503 });
        if (url.includes('/detail/')) return new Response('Access Denied', { status: 403 });
        return undefined;
      },
    });
    await run({ TICKERS: 'GBIL', MAX_RETRIES: '5', SKIP_YAHOO: 'true' });
    expect(world.hits.filter((hit) => hit.url.startsWith('https://r.jina.ai/') && hit.url.includes('/detail/')).length).toBeLessThanOrEqual(2);
    expect(process.exitCode).toBe(1); // the only selected fund failed

    resetIssuerDirectState();
    expect(recordIssuerDirectResult(true)).toBe(false);
    expect(recordIssuerDirectResult(true)).toBe(true);
    expect(recordIssuerDirectResult(false)).toBe(true); // a late success cannot re-enable direct requests
    resetIssuerDirectState();
    recordIssuerDirectResult(true);
    expect(recordIssuerDirectResult(false)).toBe(false); // a success before the limit resets the count
    expect(recordIssuerDirectResult(true)).toBe(false);
  }, 20_000);

  test('every request has a timeout that also covers the body, and retries are bounded by MAX_RETRIES', async () => {
    setFetchTuningForTests(60, 1);
    let calls = 0;
    const config = readConfig({ MAX_RETRIES: '2', REQUEST_SLEEP: '0' });
    resetPacing(0);
    const never = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    // headers never arrive
    globalThis.fetch = ((_url: unknown, init: { signal: AbortSignal }) => { calls += 1; return never(init.signal); }) as unknown as typeof fetch;
    await expect(fetchText('https://example.test/a', 'hang', config)).rejects.toThrow(/no complete response within/);
    expect(calls).toBe(3);
    // headers arrive, the body stalls
    calls = 0;
    globalThis.fetch = ((_url: unknown, init: { signal: AbortSignal }) => { calls += 1; return Promise.resolve({ ok: true, status: 200, text: () => never(init.signal) }); }) as unknown as typeof fetch;
    await expect(fetchText('https://example.test/b', 'stall', config)).rejects.toThrow(/no complete response within/);
    expect(calls).toBe(3);
    // 404 is final, 403 is retried (the issuer CDN answers it while throttling)
    calls = 0;
    globalThis.fetch = (async () => { calls += 1; return new Response('x', { status: 404 }); }) as unknown as typeof fetch;
    await expect(fetchText('https://example.test/c', 'gone', config)).rejects.toThrow(/404/);
    expect(calls).toBe(1);
    calls = 0;
    globalThis.fetch = (async () => { calls += 1; return calls < 3 ? new Response('x', { status: 403 }) : new Response('ok'); }) as unknown as typeof fetch;
    expect(await fetchText('https://example.test/d', 'flaky', config)).toBe('ok');
    expect(calls).toBe(3);
  });

  test('HISTORY_RANGE is max or Ny and the Yahoo request carries an explicit period1/period2 (no range)', async () => {
    for (const bad of ['1mo', 'ytd', '5d', '0y', 'forever', '5Y5', '-1y']) expect(() => parseHistoryRange(bad)).toThrow('HISTORY_RANGE');
    expect(parseHistoryRange('5Y')).toBe('5y');
    expect(parseHistoryRange('')).toBe('max');
    const now = Date.UTC(2026, 8, 17, 12);
    const five = yahooChartQuery('5y', now);
    expect(five.get('period1')).toBe(String(Date.UTC(2021, 8, 17) / 1000));
    expect(five.get('period2')).toBe(String(now / 1000 + 86_400));
    expect(five.has('range')).toBe(false);
    expect(yahooChartQuery('max', now).get('period1')).toBe('0');

    const world = mockWorld();
    await run({ TICKERS: 'GSLC', HISTORY_RANGE: '5y' });
    const url = new URL(world.hits.find((hit) => hit.url.includes('yahoo'))!.url);
    expect(url.searchParams.has('range')).toBe(false);
    expect(url.searchParams.has('period2')).toBe(true);
    const fiveYearsAgo = Date.now() / 1000 - 5 * 365.25 * 86_400;
    expect(Math.abs(Number(url.searchParams.get('period1')) - fiveYearsAgo)).toBeLessThan(3 * 86_400);
  });
});
