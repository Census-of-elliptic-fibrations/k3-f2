// The census website: routing, search, surface pages, statistics and the two text pages.
// Unfiltered browsing and surface pages read small row files; filters and sorting use DuckDB
// in the browser, which is only loaded when first needed.

import { decodeKey, parseFibres, componentCycles, normaliseConfiguration, typeOrder,
         fibreFactors, polyMul, p2FromData, splitP2, rowFromCsv, zetaLabel, lmfdbPoly,
         cyclotomicPart, parseCyclotomic, cyclotomicCoefficients, transcendentalPoly, parseTranscendental, transcendentalId, cyclotomicDegree } from './census_math.mjs';
import { highlightMagma } from './magma-highlight.mjs';

const REPO = 'https://github.com/Census-of-elliptic-fibrations/Census-of-elliptic-and-quasi-elliptic-K3-surfaces-over-F2';
const DUCKDB = 'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.32.0/+esm';
const PAGE_SIZE = 50;
const ROWS_PER_FILE = 1000;
const DOWNLOAD_CAP = 100000;

const view = document.getElementById('view');
let manifest = null;

// ---------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------

function h(tag, attrs = {}, ...kids) {
  // Builds a DOM element.  Input: tag name, attributes ('html' sets innerHTML, on* adds a
  // listener), children (strings or elements).  Output: the element.
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined) el.append(c);
  return el;
}
const tex = (s, display = false) => katex.renderToString(s, { displayMode: display, throwOnError: false });
const T = (s, display = false) => h('span', { html: tex(s, display) });
const fmt = (n) => Number(n).toLocaleString('en');

const a1Tex = (a) => a.replace(/\*/g, '').replace(/\^(\d+)/g, '^{$1}');
function typeTex(t) {
  const m = t.match(/^I(\d+)(\*?)$/);
  if (m) return `\\mathrm{I}_{${m[1]}}${m[2] ? '^{*}' : ''}`;
  return `\\mathrm{${t.replace('*', '')}}${t.endsWith('*') ? '^{*}' : ''}`;
}
const configTex = (c) => c.split(', ').map(p => {
  const m = p.match(/^(\d+) (.+)$/);
  return m ? `${m[1]}\\,${typeTex(m[2])}` : typeTex(p);
}).join(',\\ ');
const torsionTex = (g) => g === 'trivial' ? '0' : g.replace(/Z\//g, '\\mathbf{Z}/').replace(/ x /g, ' \\times ');
function torsionOrder(g) {
  // The order of a torsion group.  Input: a label such as "trivial" or "Z/2 x Z/4".  Output: an integer.
  return g === 'trivial' ? 1 : g.split(' x ').reduce((n, part) => n * Number(part.slice(2)), 1);
}
const byTorsionOrder = (a, b) => torsionOrder(a) - torsionOrder(b) || a.localeCompare(b);
function polyTex(c, v = 'u') {
  let out = '';
  c.forEach((a, i) => {
    if (!a) return;
    const abs = Math.abs(a), mon = i === 0 ? '' : i === 1 ? v : `${v}^{${i}}`;
    const body = mon && abs === 1 ? mon : `${abs}${mon}`;
    out += out ? (a < 0 ? ' - ' : ' + ') + body : (a < 0 ? '-' : '') + body;
  });
  return out || '0';
}
function polyTerms(c, v = 'u') {
  // The terms of a polynomial, each with its sign.
  //   Input:  c, a coefficient list, constant term first
  //   Output: a list of LaTeX strings, such as ['1', '- 22u', '+ 220u^{2}']
  const out = [];
  c.forEach((a, i) => {
    if (!a) return;
    const abs = Math.abs(a), mon = i === 0 ? '' : i === 1 ? v : `${v}^{${i}}`;
    const body = mon && abs === 1 ? mon : `${abs}${mon}`;
    out.push(out.length ? (a < 0 ? '- ' : '+ ') + body : (a < 0 ? '-' : '') + body);
  });
  return out.length ? out : ['0'];
}
const phiTex = (n, e, x = '2u') => `\\Phi_{${n}}(${x})${e > 1 ? `^{${e}}` : ''}`;
function factorPieces({ algebraic, rest }, x = '2u', v = 'u') {
  // A factored polynomial as pieces that can be broken across lines: the cyclotomic factors as
  // Phi_n(x)^e, then the remaining factor written out.
  //   Input:  the result of splitP2; x, the argument of the Phi_n; v, the variable of the rest
  //   Output: a list of LaTeX strings; ['1'] when there are no factors
  const pieces = algebraic.map(a => phiTex(a.n, a.mult, x));
  if (rest.length > 1) {
    const t = polyTerms(rest, v);
    t[0] = (pieces.length ? '\\cdot (' : '(') + t[0];
    t[t.length - 1] += ')';
    pieces.push(...t);
  }
  return pieces.length ? pieces : ['1'];
}
const trcTex = (id) => polyTex(transcendentalPoly(id) || [2], 'T');
const trcLink = (id, base = '#/zeta') => h('a', { href: `${base}?trc=${encodeURIComponent(id)}` }, id);
const cycTex = (text) => text ? text.split(' ').map(f => { const [n, e] = f.split('^'); return phiTex(n, Number(e || 1), '').replace('()', ''); }).join('') : '1';
function phiList(ns, x = 'x') {
  // A <details> listing the cyclotomic polynomials Phi_n for the given n.
  const sorted = [...new Set(ns)].sort((a, b) => a - b);
  return h('details', { class: 'phi-list' }, h('summary', {}, 'The cyclotomic polynomials used here'),
    h('div', { class: 'formula' }, T(String.raw`\begin{aligned} ${sorted.map(n => `\\Phi_{${n}}(${x}) &= ${polyTex(cyclotomicCoefficients(n), x)}`).join(' \\\\ ')} \end{aligned}`, true)));
}
const phiHint = () => h('p', { class: 'hint' }, labelNode('Here \\(\\Phi_n\\) is the \\(n\\)-th cyclotomic polynomial, normalised to have constant term 1, so \\(\\Phi_1(x) = 1 - x\\). The inverse roots of \\(\\Phi_n(2u)\\) are \\(2\\zeta\\) with \\(\\zeta\\) a primitive \\(n\\)-th root of unity.'));
const nsHint = () => h('p', { class: 'hint' }, labelNode('\\(d_{\\mathrm{NS}}\\) is the degree of the smallest extension \\(\\mathbf F_{2^d}\\) over which \\(\\mathrm{NS}(X_{\\overline{\\mathbf F}_2})\\) is defined: the order of Frobenius on it, the least common multiple of the \\(n\\) with \\(\\Phi_n\\) in the cyclotomic part.'));
function brokenLines(pieces, width = 90) {
  // Joins pieces into lines of an aligned display.
  //   Input:  pieces, LaTeX strings; width, the longest line in characters of LaTeX
  //   Output: a LaTeX string, with each later line indented under the first
  const lines = [];
  let line = '';
  for (const p of pieces) {
    if (line && line.length + p.length + 1 > width) { lines.push(line); line = p; }
    else line = line ? line + ' ' + p : p;
  }
  lines.push(line);
  return lines.join(String.raw`\\ &\quad `);
}
const heightText = (x) => x === null || x === undefined ? '∞' : String(x);

async function fetchJson(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`could not load ${path} (${r.status})`);
  return r.json();
}
async function fetchText(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`could not load ${path} (${r.status})`);
  return r.text();
}
const getManifest = async () => manifest ||= await fetchJson('data/manifest.json');

// ---------------------------------------------------------------------------------------
// Row files: reading surfaces without the search engine
// ---------------------------------------------------------------------------------------

let firstKeysPromise = null;
const firstKeys = () => firstKeysPromise ||= fetchJson('data/rows/index.json');
const shardCache = new Map();
function loadShard(i) {
  // The surfaces of one row file.  Input: its number.  Output: a promise of row objects.
  if (!shardCache.has(i)) {
    shardCache.set(i, fetchText(`data/rows/${String(i).padStart(5, '0')}.csv`).then(text =>
      text.trim().split('\n').map(line => {
        const r = rowFromCsv(line.split(','));
        const cyc = cyclotomicPart(p2FromData(r.L, r.records));
        return Object.assign(r, { cyc: cyc.text, ns_degree: cyc.nsDegree });
      })));
  }
  return shardCache.get(i);
}
async function shardOf(key) {
  // The number of the row file that would hold a key.  Input: an integer.  Output: an integer, or -1.
  const first = await firstKeys();
  let lo = 0, hi = first.length - 1;
  if (key < first[0]) return -1;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (first[mid] <= key) lo = mid; else hi = mid - 1; }
  return lo;
}
async function findSurface(key) {
  // One surface by key.  Input: an integer.  Output: its row object, or null if it has no row.
  const i = await shardOf(key);
  return i < 0 ? null : (await loadShard(i)).find(r => r.key === key) || null;
}

// The Néron–Severi data, in files that match the row files.
const latticeCache = new Map();
function loadLattices(i) {
  // The Néron–Severi records of the surfaces of one row file.
  //   Input:  the number of the row file
  //   Output: a promise of an object from key to record; build_ns_data.mjs describes the fields
  if (!latticeCache.has(i)) {
    latticeCache.set(i, (async () => {
      const path = `data/ns/${String(i).padStart(5, '0')}.json.gz`;
      const r = await fetch(path);
      if (!r.ok) throw new Error(`could not load ${path} (${r.status})`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      // Some servers unpack .gz files themselves, so look at the first two bytes.
      if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
      return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
    })().catch(err => {
      latticeCache.delete(i);
      throw err;
    }));
  }
  return latticeCache.get(i);
}
async function findLattice(key) {
  // The Néron–Severi record of one surface.  Input: an integer.  Output: the record, or null.
  const i = await shardOf(key);
  return i < 0 ? null : (await loadLattices(i))[key] || null;
}

// ---------------------------------------------------------------------------------------
// The search engine
// ---------------------------------------------------------------------------------------

let enginePromise = null;
function engine() {
  // DuckDB in the browser, with the views surfaces and fibres.  Output: a promise of a connection.
  return enginePromise ||= (async () => {
    const duckdb = await import(DUCKDB);
    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
    const workerUrl = URL.createObjectURL(new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' }));
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(workerUrl));
    await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
    URL.revokeObjectURL(workerUrl);
    const conn = await db.connect();
    const attach = async (name) => {
      await db.registerFileURL(name + '.parquet', new URL('data/' + name + '.parquet', location.href).href, duckdb.DuckDBDataProtocol.HTTP, false);
      await conn.query(`CREATE VIEW ${name} AS SELECT * FROM '${name}.parquet'`);
    };
    await attach('surfaces');
    conn.useFibres = () => fibresReady ||= attach('fibres');
    conn.useZeta = () => zetaReady ||= attach('zeta');
    conn.useCyclotomic = () => cyclotomicReady ||= attach('cyclotomic');
    window.__censusEngineReady = true;
    return conn;
  })();
}
let fibresReady = null;       // the fibre file is only downloaded when a fibre filter is used
let zetaReady = null;         // and the zeta functions when they are first asked for
let cyclotomicReady = null;   // and the cyclotomic factors when a cyclotomic filter is used
async function attachFor(conn, where) {
  // Loads the extra files that a search condition reads.  Input: a connection, a SQL condition.
  if (where.includes('FROM fibres')) await conn.useFibres();
  if (where.includes('FROM zeta')) await conn.useZeta();
  if (where.includes('FROM cyclotomic')) await conn.useCyclotomic();
}

function cyclotomicConditions(p) {
  // SQL conditions for the cyclotomic part, on a table with columns zid and cyc.
  //   Input:  URLSearchParams with cyc_exact (a cyclotomic part) and cyc rows "n|min|max"
  //   Output: a list of SQL strings
  const out = [];
  const exact = p.get('cyc_exact') ? parseCyclotomic(p.get('cyc_exact')) : null;
  if (exact) out.push(`cyc = '${exact}'`);
  else if (p.get('cyc_exact')) out.push('FALSE');
  const trc = p.get('trc') ? parseTranscendental(p.get('trc')) : null;
  if (trc) out.push(`zid IN (SELECT zid FROM zeta WHERE trc = '${trc}')`);
  else if (p.get('trc')) out.push('FALSE');
  for (const raw of p.getAll('cyc')) {
    const [nText, minText, maxText] = raw.split('|');
    const n = parseInt(nText, 10);
    if (!Number.isFinite(n) || n < 1 || n > 66) continue;
    const lo = Math.max(parseInt(minText, 10) || 0, 0), hi = parseInt(maxText, 10);
    if (lo > 0) out.push(`zid IN (SELECT zid FROM cyclotomic WHERE n = ${n} AND e >= ${lo}${Number.isFinite(hi) ? ` AND e <= ${hi}` : ''})`);
    else if (Number.isFinite(hi)) out.push(`zid NOT IN (SELECT zid FROM cyclotomic WHERE n = ${n} AND e > ${Math.max(hi, 0)})`);
  }
  return out;
}

function cyclotomicFieldset(p, orders) {
  // The form controls for the cyclotomic part.  Input: URLSearchParams; the n that occur.
  const host = h('div', { class: 'cyc-rows' });
  const addRow = (raw = '||') => {
    const [n, lo, hi] = raw.split('|');
    const row = h('div', { class: 'cyc-row' },
      h('label', {}, labelNode('\\(\\Phi_n\\), \\(n =\\)'), h('select', { name: 'cyc_n' }, h('option', { value: '' }, 'Any'),
        orders.map(m => h('option', { value: String(m), ...(String(m) === n ? { selected: true } : {}) }, String(m))))),
      h('label', {}, 'exponent from', h('input', { type: 'number', min: 0, name: 'cyc_min', value: lo })),
      h('label', {}, 'to', h('input', { type: 'number', min: 0, name: 'cyc_max', value: hi })),
      h('button', { type: 'button', 'aria-label': 'Remove this condition', onclick: () => row.remove() }, '×'));
    host.append(row);
  };
  p.getAll('cyc').forEach(addRow);
  return h('fieldset', {}, h('legend', {}, labelNode('Cyclotomic part of \\(P_2\\)')),
    h('p', { class: 'hint' }, labelNode('Each row asks for \\(\\Phi_n(2u)\\) to divide \\(P_2\\) with an exponent in the range; “to 0” asks for it not to divide.')),
    host,
    h('div', { class: 'actions', style: 'margin-top:4px' }, h('button', { type: 'button', class: 'add-cyc', onclick: () => addRow() }, 'Add a cyclotomic condition')),
    h('label', { style: 'display:grid;gap:2px;font-size:.92rem;margin-top:8px' }, 'Exact cyclotomic part',
      h('input', { type: 'text', name: 'cyc_exact', class: 'f-cyc-exact', placeholder: 'e.g. 1^4 3^2 6', value: p.get('cyc_exact') || '' })),
    p.get('cyc_exact') && !parseCyclotomic(p.get('cyc_exact'))
      ? h('p', { class: 'error' }, 'This is not a cyclotomic part, so nothing matches.') : '');
}

function transcendentalFieldset(p) {
  // The form control for the transcendental part.  Input: URLSearchParams.
  const bad = p.get('trc') && !parseTranscendental(p.get('trc'));
  return h('fieldset', {}, h('legend', {}, labelNode('Transcendental part of \\(P_2\\)')),
    h('input', { type: 'text', name: 'trc', class: 'f-trc', 'aria-label': 'Transcendental part', placeholder: 'e.g. 20.nlnonmnonm or 2.2.a.nlnonmnonm', value: p.get('trc') || '' }),
    bad ? h('p', { class: 'error' }, 'This is not a transcendental part, so nothing matches.') : '',
    h('p', { class: 'hint' }, labelNode('Its name \\(d\\).code (degree, then the last part of an LMFDB label), an LMFDB label, or its coefficients, constant term first, of \\(Q(u)\\) or of \\(2Q(T/2)\\).')));
}

function readCyclotomic(f, q) {
  // Copies the cyclotomic and transcendental controls of a form into URLSearchParams.
  const exact = (f.get('cyc_exact') || '').trim();
  if (exact) q.set('cyc_exact', exact);
  const trc = (f.get('trc') || '').trim();
  if (trc) q.set('trc', trc);
  const [ns, los, his] = ['cyc_n', 'cyc_min', 'cyc_max'].map(n => f.getAll(n));
  ns.forEach((n, i) => { if (n && (los[i] !== '' || his[i] !== '')) q.append('cyc', [n, los[i], his[i]].join('|')); });
}
const ZETA_LABEL = /^2\.\d+\.[a-z]+(\.[a-z]+)?$/;
const sqlRows = async (conn, sql) => (await conn.query(sql)).toArray().map(r => r.toJSON());

// ---------------------------------------------------------------------------------------
// Search: what can be filtered and shown
// ---------------------------------------------------------------------------------------

const A1 = [['zero', '0'], ['s2', 's^2'], ['st', 's*t'], ['irr', 's^2 + s*t + t^2']];
const RANGES = [
  ['analytic_rank', 'Rank of \\(E(\\mathbf F_2(T))\\)'], ['rank_geom', 'Rank of \\(E(\\overline{\\mathbf F}_2(T))\\)'], ['n_singular', 'Singular fibres'], ['n_reducible', 'Reducible fibres'],
  ['n_places', 'Bad places'], ['L_degree', 'Degree of \\(L\\)'], ['rho_f2', '\\(\\rho(X_{\\mathbf F_2})\\)'],
  ['rho_geom', '\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)'], ['height', 'Height (finite)'],
  ['br_disc', '\\(\\#\\mathrm{Br}\\cdot|\\mathrm{disc}\\,\\mathrm{NS}|\\)'], ['sha_order', '\\(\\#\\mathrm{Br}(X)\\)'], ['ns_disc', '\\(|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\)'],
  ['ns_degree', '\\(d_{\\mathrm{NS}}\\)'],
  ['pts_f2', '\\(\\#X(\\mathbf F_2)\\)'], ['pts_f4', '\\(\\#X(\\mathbf F_4)\\)'], ['pts_f8', '\\(\\#X(\\mathbf F_8)\\)'],
  ['pts_f16', '\\(\\#X(\\mathbf F_{16})\\)'], ['pts_f32', '\\(\\#X(\\mathbf F_{32})\\)'],
];
const COLUMNS = [
  ['key', 'Key', r => h('a', { href: `#/surface/${r.key}` }, String(r.key)), true],
  ['equation', 'Equation', r => T(equationTex(r.key)), false, false],
  ['a1', '\\(a_1\\)', r => T(a1Tex(r.a1)), true],
  ['config', 'Singular fibres', r => T(configTex(r.config)), true],
  ['torsion', 'Torsion', r => T(torsionTex(r.torsion)), true],
  ['analytic_rank', 'Rank of \\(E(\\mathbf F_2(T))\\)', r => r.analytic_rank, true],
  ['rank_geom', 'Rank of \\(E(\\overline{\\mathbf F}_2(T))\\)', r => r.rank_geom, true],
  ['rho_f2', '\\(\\rho(X_{\\mathbf F_2})\\)', r => r.rho_f2, true],
  ['rho_geom', '\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)', r => r.rho_geom, true],
  ['height', 'Height', r => heightText(r.height), true],
  ['br_disc', '\\(\\#\\mathrm{Br}\\cdot|\\mathrm{disc}\\,\\mathrm{NS}|\\)', r => fmt(r.br_disc), true],
  ['sha_order', '\\(\\#\\mathrm{Br}(X)\\)', r => r.sha_order ?? '?', false],
  ['ns_disc', '\\(|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\)', r => r.ns_disc === null || r.ns_disc === undefined ? '?' : fmt(r.ns_disc), false],
  ['cyc', 'Cyclotomic part', r => T(cycTex(r.cyc)), false, false],
  ['ns_degree', '\\(d_{\\mathrm{NS}}\\)', r => r.ns_degree, false],
  ['n_singular', 'Singular', r => r.n_singular, false],
  ['n_reducible', 'Reducible', r => r.n_reducible, false],
  ['n_places', 'Bad places', r => r.n_places, false],
  ['L_degree', '\\(\\deg L\\)', r => r.L_degree, false],
  ['L_sign', 'Sign of \\(L\\)', r => r.L_sign > 0 ? '+1' : '−1', false],
  ['zeta_sign', 'Sign of \\(P_2\\)', r => r.zeta_sign > 0 ? '+1' : '−1', false],
  ['pts_f2', '\\(\\#X(\\mathbf F_2)\\)', r => fmt(r.pts_f2), false],
  ['pts_f4', '\\(\\#X(\\mathbf F_4)\\)', r => fmt(r.pts_f4), false],
  ['pts_f8', '\\(\\#X(\\mathbf F_8)\\)', r => fmt(r.pts_f8), false],
  ['pts_f16', '\\(\\#X(\\mathbf F_{16})\\)', r => fmt(r.pts_f16), false],
  ['pts_f32', '\\(\\#X(\\mathbf F_{32})\\)', r => fmt(r.pts_f32), false],
];
const LEFT = new Set(['key', 'equation', 'a1', 'config', 'torsion', 'cyc']);
const sortable = (id) => COLUMNS.some(c => c[0] === id && c[4] !== false);
const defaultCols = COLUMNS.filter(c => c[3]).map(c => c[0]);
const NS_COLUMNS = ['sha_order', 'ns_disc'];      // read from the lattice files when browsing without the search engine

function labelNode(text) {
  // A label that may contain \( ... \) mathematics.  Output: a span.
  const s = h('span');
  text.split(/\\\((.*?)\\\)/).forEach((part, i) => s.append(i % 2 ? T(part) : part));
  return s;
}

function buildWhere(p) {
  // The SQL condition of a search.  Every value is checked or converted first, because searches
  // come from links.  Input: URLSearchParams.  Output: a SQL string, or '' when unfiltered.
  const out = [];
  const keys = (p.get('keys') || '').match(/\d+/g);
  if (keys) out.push(`key IN (${[...new Set(keys.slice(0, 1000).map(Number).filter(k => k < 2 ** 32))].join(',') || -1})`);
  out.push(...cyclotomicConditions(p));
  const a1 = (p.get('a1') || '').split(',').map(x => A1.find(a => a[0] === x)).filter(Boolean);
  if (a1.length && a1.length < A1.length) out.push(`a1 IN (${a1.map(a => `'${a[1]}'`).join(',')})`);
  for (const [col] of RANGES) {
    const lo = parseInt(p.get(col + '_min'), 10), hi = parseInt(p.get(col + '_max'), 10);
    if (Number.isFinite(lo)) out.push(`${col} >= ${lo}`);
    if (Number.isFinite(hi)) out.push(`${col} <= ${hi}`);
  }
  const torsion = p.get('torsion');
  if (torsion && /^(trivial|Z\/\d+( x Z\/\d+)?)$/.test(torsion)) out.push(`torsion = '${torsion}'`);
  for (const col of ['L_sign', 'zeta_sign']) { const v = p.get(col); if (v === '1' || v === '-1') out.push(`${col} = ${v}`); }
  if (p.get('ss') === '1') out.push('height IS NULL');
  if (p.get('ss') === '0') out.push('height IS NOT NULL');
  if (p.get('ord') === '1') out.push('height = 1');
  if (p.get('ord') === '0') out.push('(height IS NULL OR height > 1)');
  if (p.get('ns') === '1') out.push('ns_known');
  if (p.get('ns') === '0') out.push('NOT ns_known');
  if (p.get('ns') === 'sha') out.push('sha_order IS NULL');
  const config = p.get('config') && normaliseConfiguration(p.get('config'));
  if (config) out.push(`config = '${config}'`);
  const zeta = (p.get('zeta') || '').trim();
  if (ZETA_LABEL.test(zeta)) out.push(`zid IN (SELECT zid FROM zeta WHERE label = '${zeta}')`);
  const agg = p.get('count') === 'places' ? 'COUNT(*)' : 'SUM(deg)';
  for (const raw of p.getAll('fib')) {
    const [type, deg, f, c, min] = raw.split('|');
    const conds = [];
    if (type && /^(I\d+\*?|II|III|IV)\*?$/.test(type)) conds.push(`type = '${type}'`);
    for (const [name, v] of [['deg', deg], ['f', f], ['c', c]]) {
      const n = parseInt(v, 10); if (Number.isFinite(n)) conds.push(`${name} = ${n}`);
    }
    const m = Math.max(parseInt(min, 10) || 1, 1);
    if (conds.length) out.push(`key IN (SELECT key FROM fibres WHERE ${conds.join(' AND ')} GROUP BY key HAVING ${agg} >= ${m})`);
  }
  return out.join(' AND ');
}

const parseHashParams = (qs) => new URLSearchParams(qs || '');
const goSearch = (p) => { location.hash = '#/search?' + p.toString(); };

// ---------------------------------------------------------------------------------------
// Search: the page
// ---------------------------------------------------------------------------------------

let searchToken = 0;

function filterForm(p, types, torsions, orders) {
  const form = h('form', { id: 'filters-form', onsubmit: (e) => { e.preventDefault(); goSearch(readForm(form, p)); } });

  form.append(h('fieldset', {}, h('legend', {}, 'Key'),
    h('input', { type: 'text', name: 'keys', id: 'f-keys', 'aria-label': 'Keys', placeholder: 'e.g. 4194432, 4475010', value: p.get('keys') || '' }),
    h('p', { class: 'hint' }, 'One or more census keys, separated by commas or spaces.')));

  form.append(h('fieldset', {}, h('legend', {}, labelNode('\\(a_1\\) class')),
    h('div', { class: 'checks' }, A1.map(([id, form_]) => {
      const sel = (p.get('a1') || '').split(',');
      return h('label', {}, h('input', { type: 'checkbox', name: 'a1', value: id, id: 'f-a1-' + id, checked: sel.includes(id) }), T(a1Tex(form_)));
    }))));

  const select = (name, label, options) => h('label', { class: 'field field-select' }, labelNode(label),
    h('select', { name, id: 'f-' + name, value: null },
      options.map(([v, t]) => h('option', { value: v, ...(p.get(name) === v ? { selected: true } : {}) }, t))));

  form.append(h('fieldset', {}, h('legend', {}, 'Mordell–Weil and special classes'),
    select('torsion', 'Torsion', [['', 'Any'], ...torsions.map(t => [t, t.replace(/ x /g, ' × ')])]),
    select('ss', 'Supersingular', [['', 'Any'], ['1', 'Yes'], ['0', 'No']]),
    select('ord', 'Ordinary', [['', 'Any'], ['1', 'Yes'], ['0', 'No']]),
    select('L_sign', 'Sign of \\(L\\)', [['', 'Any'], ['1', '+1'], ['-1', '−1']]),
    select('zeta_sign', 'Sign of \\(P_2\\)', [['', 'Any'], ['1', '+1'], ['-1', '−1']])));

  form.append(h('fieldset', {}, h('legend', {}, 'Néron–Severi lattice'),
    select('ns', 'Lattice over \\(\\mathbf F_2\\)', [['', 'Any'], ['1', 'Given'], ['0', 'Not given yet'], ['sha', 'Br not settled']]),
    h('p', { class: 'hint' }, labelNode('\\(\\#\\mathrm{Br}(X)\\) and \\(|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\) can be filtered under Ranges; a surface whose Brauer group order is not settled has neither.'))));

  form.append(h('fieldset', {}, h('legend', {}, 'Ranges (from, to)'),
    RANGES.map(([col, label]) => h('div', { class: 'field' }, labelNode(label),
      h('input', { type: 'number', min: 0, name: col + '_min', id: `f-${col}-min`, 'aria-label': 'minimum', value: p.get(col + '_min') || '' }),
      h('input', { type: 'number', min: 0, name: col + '_max', id: `f-${col}-max`, 'aria-label': 'maximum', value: p.get(col + '_max') || '' })))));

  // Per-fibre rows
  const rowsHost = h('div', { id: 'fibre-rows' });
  const addRow = (raw = '||||') => {
    const [type, deg, f, c, min] = raw.split('|');
    const row = h('div', { class: 'fibre-row' },
      h('label', {}, 'Type', h('select', { name: 'fib_type' }, h('option', { value: '' }, 'Any'),
        types.map(t => h('option', { value: t, ...(t === type ? { selected: true } : {}) }, t)))),
      h('label', {}, 'deg', h('input', { type: 'number', min: 1, name: 'fib_deg', value: deg })),
      h('label', {}, 'f', h('input', { type: 'number', min: 0, name: 'fib_f', value: f })),
      h('label', {}, 'c', h('input', { type: 'number', min: 1, name: 'fib_c', value: c })),
      h('label', {}, 'at least', h('input', { type: 'number', min: 1, name: 'fib_min', value: min })),
      h('button', { type: 'button', 'aria-label': 'Remove this fibre condition', onclick: () => row.remove() }, '×'));
    rowsHost.append(row);
  };
  p.getAll('fib').forEach(addRow);
  form.append(h('fieldset', {}, h('legend', {}, 'Singular fibres'),
    h('p', { class: 'hint' }, 'Each row asks for fibres that meet all of its conditions at once. A surface must satisfy every row.'),
    rowsHost,
    h('div', { class: 'actions', style: 'margin-top:4px' }, h('button', { type: 'button', id: 'add-fibre', onclick: () => addRow() }, 'Add a fibre condition')),
    h('label', { class: 'field field-select', style: 'margin-top:8px' }, 'Count fibres',
      h('select', { name: 'count', id: 'f-count' },
        h('option', { value: '' }, 'Over the closure'),
        h('option', { value: 'places', ...(p.get('count') === 'places' ? { selected: true } : {}) }, 'As places of F2(T)'))),
    h('label', { style: 'display:grid;gap:2px;font-size:.92rem;margin-top:4px' }, 'Exact configuration',
      h('input', { type: 'text', name: 'config', id: 'f-config', placeholder: 'e.g. 16 I1, I4, IV', value: p.get('config') || '' }))));

  form.append(h('fieldset', {}, h('legend', {}, 'Zeta function'),
    h('label', { style: 'display:grid;gap:2px;font-size:.92rem' }, 'LMFDB label',
      h('input', { type: 'text', name: 'zeta', id: 'f-zeta', placeholder: 'e.g. 2.20.a.o', value: p.get('zeta') || '' })),
    h('p', { class: 'hint' }, 'The surfaces with one zeta function. The ', h('a', { href: '#/zeta' }, 'zeta functions tab'), ' lists the labels.')));

  form.append(cyclotomicFieldset(p, orders), transcendentalFieldset(p));

  form.append(h('div', { class: 'actions' },
    h('button', { class: 'primary', type: 'submit', id: 'run-search' }, 'Search'),
    h('button', { type: 'button', id: 'reset-search', onclick: () => goSearch(new URLSearchParams()) }, 'Clear')));
  return form;
}

function readForm(form, old) {
  const f = new FormData(form), p = new URLSearchParams();
  const a1 = f.getAll('a1');
  if (a1.length) p.set('a1', a1.join(','));
  readCyclotomic(f, p);
  for (const name of ['keys', 'torsion', 'ss', 'ord', 'ns', 'L_sign', 'zeta_sign', 'count', 'config', 'zeta']) { const v = f.get(name); if (v) p.set(name, v.trim()); }
  for (const [col] of RANGES) for (const s of ['_min', '_max']) { const v = f.get(col + s); if (v !== '' && v !== null) p.set(col + s, v); }
  const [ty, de, ff, cc, mi] = ['fib_type', 'fib_deg', 'fib_f', 'fib_c', 'fib_min'].map(n => f.getAll(n));
  ty.forEach((t, i) => { const raw = [t, de[i], ff[i], cc[i], mi[i]].join('|'); if (raw.replace(/\|/g, '')) p.append('fib', raw); });
  for (const k of ['sort', 'dir', 'cols']) if (old.get(k)) p.set(k, old.get(k));
  return p;
}

async function renderSearch(p) {
  const m = await getManifest();
  const types = [...m.kodairaTypes].sort((a, b) => typeOrder(a) - typeOrder(b));
  const results = h('section', { id: 'results', 'aria-live': 'polite' });
  const wide = window.matchMedia('(min-width: 901px)').matches;
  view.replaceChildren(
    h('h1', {}, 'Search the census'),
    h('div', { class: 'search-layout' },
      h('details', { class: 'filters', ...(wide || p.toString() ? { open: true } : {}) }, h('summary', {}, 'Filters'), filterForm(p, types, [...m.torsionGroups].sort(byTorsionOrder), m.cyclotomicOrders || [])),
      results));
  runSearch(p, results, m);
}

async function runSearch(p, host, m) {
  const token = ++searchToken;
  const where = buildWhere(p);
  const sortCol = sortable(p.get('sort')) ? p.get('sort') : 'key';
  const dir = p.get('dir') === 'desc' ? 'DESC' : 'ASC';
  const page = Math.max(parseInt(p.get('page'), 10) || 1, 1);
  const cols = (p.get('cols') || '').split(',').filter(c => COLUMNS.some(d => d[0] === c));
  const shown = COLUMNS.filter(c => (cols.length ? cols : defaultCols).includes(c[0]));
  const offset = (page - 1) * PAGE_SIZE;
  const t0 = performance.now();
  const mbs = m.sizesMB || {};
  host.replaceChildren(h('p', { class: 'status', id: 'search-status' }, enginePromise || !(where || sortCol !== 'key' || dir === 'DESC')
    ? 'Searching…' : `Downloading the search engine and the data (about ${Math.round(mbs.surfaces)} MB, or ${Math.round(mbs.surfaces + mbs.fibres)} MB with fibre filters). This happens once per visit; later searches are quick.`));
  try {
    let rows, total;
    if (!where && sortCol === 'key' && dir === 'ASC') {
      total = m.rows;
      rows = [];
      const start = offset, end = Math.min(offset + PAGE_SIZE, total);
      for (let s = Math.floor(start / ROWS_PER_FILE); s * ROWS_PER_FILE < end; s++) {
        const part = await loadShard(s);
        for (let i = 0; i < part.length; i++) {
          const pos = s * ROWS_PER_FILE + i;
          if (pos >= start && pos < end) rows.push(part[i]);
        }
        if (shown.some(c => NS_COLUMNS.includes(c[0]))) {
          const lattices = await loadLattices(s);
          for (const r of part) { const l = lattices[r.key]; if (l) Object.assign(r, { sha_order: l.s, ns_disc: l.d }); }
        }
      }
    } else {
      const conn = await engine();
      await attachFor(conn, where);
      if (token !== searchToken) return;
      const w = where ? 'WHERE ' + where : '';
      total = where ? Number((await sqlRows(conn, `SELECT COUNT(*) AS n FROM surfaces ${w}`))[0].n) : m.rows;
      if (token !== searchToken) return;
      const nulls = dir === 'DESC' ? 'NULLS FIRST' : 'NULLS LAST';
      const keys = (await sqlRows(conn, `SELECT key FROM surfaces ${w} ORDER BY ${sortCol} ${dir} ${nulls}, key LIMIT ${PAGE_SIZE} OFFSET ${offset}`)).map(r => r.key);
      if (token !== searchToken) return;
      rows = [];
      if (keys.length) {
        const got = await sqlRows(conn, `SELECT * FROM surfaces WHERE key IN (${keys.join(',')})`);
        const byKey = new Map(got.map(r => [r.key, r]));
        rows = keys.map(k => byKey.get(k));
      }
    }
    if (token !== searchToken) return;
    const seconds = (performance.now() - t0) / 1000;
    window.__censusLastSearch = { total, seconds, where };
    drawResults(host, p, { rows, total, page, shown, sortCol, dir, seconds, where, m });
  } catch (err) {
    if (token !== searchToken) return;
    window.__censusLastError = String(err);
    host.replaceChildren(h('p', { class: 'error', role: 'alert' }, 'The search could not run: ' + (err.message || err) +
      '. Check your connection and try again. If it persists, try another browser.'));
  }
}

function drawResults(host, p, { rows, total, page, shown, sortCol, dir, seconds, where, m }) {
  const setParam = (changes) => {
    const q = new URLSearchParams(p);
    for (const [k, v] of Object.entries(changes)) { if (v === null) q.delete(k); else q.set(k, v); }
    goSearch(q);
  };
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const showing = total ? `${fmt((page - 1) * PAGE_SIZE + 1)}–${fmt(Math.min(page * PAGE_SIZE, total))}` : '0';

  const bar = h('div', { class: 'result-bar' },
    h('span', { class: 'count', id: 'result-count' }, `${fmt(total)} surface${total === 1 ? '' : 's'}`),
    h('span', { class: 'muted' }, `showing ${showing}`, where ? `, found in ${seconds < 0.1 ? 'under 0.1' : seconds.toFixed(1)} s` : ''),
    h('button', { type: 'button', id: 'copy-link', onclick: async (e) => {
      try { await navigator.clipboard.writeText(location.href); e.target.textContent = 'Link copied'; }
      catch { e.target.textContent = 'Copy the address bar instead'; }
    } }, 'Copy link to this search'),
    h('button', { type: 'button', id: 'download-csv', onclick: (e) => downloadCsv(e.target, where, sortCol, dir, total) }, 'Download CSV'));

  const colsPanel = h('details', { class: 'cols-panel' }, h('summary', {}, 'Columns'),
    h('div', { class: 'checks' }, COLUMNS.map(([id, label]) => h('label', {},
      h('input', { type: 'checkbox', id: 'col-' + id, checked: shown.some(s => s[0] === id), onchange: () => {
        const on = COLUMNS.filter(c => document.getElementById('col-' + c[0]).checked).map(c => c[0]);
        setParam({ cols: on.length ? on.join(',') : null, page: null });
      } }), labelNode(label)))));

  const thead = h('tr', {}, shown.map(([id, label]) => h('th', {
    class: LEFT.has(id) ? 'left' : null,
    'aria-sort': sortable(id) ? (sortCol === id ? (dir === 'ASC' ? 'ascending' : 'descending') : 'none') : null,
  }, !sortable(id) ? labelNode(label) : h('button', { type: 'button', 'data-sort': id, onclick: () => setParam({ sort: id, dir: sortCol === id && dir === 'ASC' ? 'desc' : 'asc', page: null }) },
    labelNode(label), sortCol === id ? (dir === 'ASC' ? ' ▲' : ' ▼') : ''))));
  const tbody = h('tbody', {}, rows.map(r => h('tr', {}, shown.map(([id, , cell]) => {
    const v = cell(r);
    return h('td', { class: LEFT.has(id) ? 'left' : null }, typeof v === 'number' ? String(v) : v);
  }))));

  const pager = h('div', { class: 'pager' },
    h('button', { type: 'button', id: 'prev-page', disabled: page <= 1, onclick: () => setParam({ page: page - 1 }) }, 'Previous'),
    h('span', { class: 'muted' }, `Page ${fmt(page)} of ${fmt(pages)}`),
    h('button', { type: 'button', id: 'next-page', disabled: page >= pages, onclick: () => setParam({ page: page + 1 }) }, 'Next'));

  const nodes = [bar, colsPanel];
  if (!rows.length) nodes.push(h('p', { class: 'status' }, 'No surface in the census matches these filters.'));
  else nodes.push(h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'results-table' }, h('thead', {}, thead), tbody)), pager);
  if (m.missing) nodes.push(h('p', { class: 'hint' }, `${fmt(m.missing)} of the ${fmt(m.models)} surfaces have not been computed yet, so counts are incomplete.`));
  host.replaceChildren(...nodes);
}

async function downloadCsv(btn, where, sortCol, dir, total) {
  if (total > DOWNLOAD_CAP) {
    btn.textContent = `Too many rows: narrow to ${fmt(DOWNLOAD_CAP)} or fewer`;
    return;
  }
  const label = btn.textContent;
  btn.textContent = 'Preparing…'; btn.disabled = true;
  try {
    const conn = await engine();
    await attachFor(conn, where);
    const rows = await sqlRows(conn, `SELECT * EXCLUDE (zid) FROM surfaces ${where ? 'WHERE ' + where : ''} ORDER BY ${sortCol} ${dir}, key`);
    const names = rows.length ? Object.keys(rows[0]) : [];
    // An empty height means supersingular; an empty Brauer order or discriminant means not settled.
    const quote = (v, n) => { const s = v === null || v === undefined ? (v === null && n === 'height' ? 'inf' : '') : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = [names.join(','), ...rows.map(r => names.map(n => quote(r[n], n)).join(','))].join('\n') + '\n';
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: 'census_search.csv' });
    document.body.append(a); a.click(); a.remove();
    btn.textContent = label;
  } catch (err) {
    btn.textContent = 'Download failed: ' + (err.message || err);
  } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------------------------------
// A surface's page
// ---------------------------------------------------------------------------------------

function equationTex(key) {
  const d = decodeKey(key);
  const form = (ms) => ms.map(([a, b]) => {
    const s = a === 0 ? '' : a === 1 ? 's' : `s^{${a}}`, t = b === 0 ? '' : b === 1 ? 't' : `t^{${b}}`;
    return s + t || '1';
  }).join(' + ');
  const term = (ms, mon) => {
    if (!ms.length) return null;
    return ms.length > 1 ? `(${form(ms)})\\,${mon}` : `${form(ms)}\\,${mon}`;
  };
  const left = ['y^2', term(d.a1, 'xy'), term(d.a3, 'y')].filter(Boolean).join(' + ');
  const right = ['x^3', term(d.a4, 'x'), d.a6.length ? form(d.a6) : null].filter(Boolean).join(' + ');
  return `${left} = ${right}`;
}

function magmaSnippet(key, p2) {
  // Magma code for a surface that uses only built-in functions, so nothing has to be loaded.
  //   Input:  key, the surface's key; p2, the coefficients of its P2
  //   Output: a string of Magma code
  const d = decodeKey(key);
  const form = (ms) => ms.length ? ms.map(([, e]) => e === 0 ? '1' : e === 1 ? 'T' : `T^${e}`).join(' + ') : '0';
  const p2Text = polyTerms(p2).map(t => t.replace(/^([+-] )?(-?\d+)u/, '$1$2*u').replace(/\^\{(\d+)\}/, '^$1')).join(' ');
  return `// Surface ${key}: built-in Magma functions only, nothing to load.
K<T> := RationalFunctionField(GF(2));    // T = t/s
E := EllipticCurve([ K | ${form(d.a1)}, 0, ${form(d.a3)}, ${form(d.a4)}, ${form(d.a6)} ]);

LocalInformation(E);       // <place, ord(Delta_min), f, c, Kodaira type> at each bad place
TorsionSubgroup(E);        // torsion of E(K)
LFunction(E);              // L(E/K, u)
AnalyticInformation(E);    // its first entry is the rank of E(K)

// P2 as shown on this page
Zu<u> := PolynomialRing(Integers());
P2 := ${p2Text};
Factorization(P2);         // its factors, irreducible over Z
Slopes(NewtonPolygon(ChangeRing(P2, pAdicRing(2, 500))));    // the 2-adic slopes give the height
ArtinTateFormula(Parent(P2) ! (u^22 * Evaluate(P2, 1/u)), 2, 1);    // rho(X/F_2) and #Br(X)*|disc NS(X)|`;
}

const CERTIFIED = {
  rank_zero: 'the rank is zero',
  rank_one_height_and_index: 'rank one, by the height of the generator and the index',
  complete_search_covering_and_saturation: 'a complete search up to a covering bound, then saturation',
  'external-f2-magma-audit-v1': 'an audit in Magma (heights, torsion and division points)',
};
function codeTex(code) {
  // A polynomial over F_2 in T.  Input: a decimal string, bit i the coefficient of T^i.  Output: LaTeX.
  const n = BigInt(code), terms = [];
  for (let i = 0; n >> BigInt(i); i++) if ((n >> BigInt(i)) & 1n) terms.push(i === 0 ? '1' : i === 1 ? 'T' : `T^{${i}}`);
  return terms.join(' + ') || '0';
}
function codeMagma(code) {
  // The same polynomial as Magma code.  Input: a decimal string.  Output: a string.
  return codeTex(code).replace(/\^\{(\d+)\}/g, '^$1');
}
const quotientTex = (num, den) => den === '1' ? codeTex(num) : `\\dfrac{${codeTex(num)}}{${codeTex(den)}}`;
const quotientMagma = (num, den) => den === '1' ? codeMagma(num) : `(${codeMagma(num)})/(${codeMagma(den)})`;
const pointTex = ([xn, xd, yn, yd]) => `\\Bigl(${quotientTex(xn, xd)},\\ ${quotientTex(yn, yd)}\\Bigr)`;
const placeTex = (place) => place === 'inf' ? '\\infty' : codeTex(place);
function matrixTex(rows) {
  // A matrix.  Input: a list of rows of numbers or strings "a/b".  Output: LaTeX.
  const entry = (x) => { const [a, b] = String(x).split('/'); return b ? `${a.startsWith('-') ? '-' : ''}\\tfrac{${a.replace('-', '')}}{${b}}` : a; };
  return `\\left(\\begin{array}{${'r'.repeat(rows.length)}} ${rows.map(r => r.map(entry).join(' & ')).join(' \\\\ ')} \\end{array}\\right)`;
}

function latticeSection(r, ns, m) {
  // The part of a surface's page on NS(X/F_2).
  //   Input:  r, the surface's row; ns, its Néron–Severi record or null; m, the manifest
  //   Output: a list of DOM nodes, empty when the site has no Néron–Severi data
  if (!ns) return [];
  const out = [h('h2', {}, labelNode('Néron–Severi lattice over \\(\\mathbf F_2\\)'))];
  if (!ns.g) {
    out.push(h('p', { id: 'ns-open' }, ns.why === 'component_not_identified'
      ? 'No lattice is given for this surface: the components that its sections meet could not be identified.'
      : 'No lattice is given for this surface: its Mordell–Weil basis is not yet certified to be complete.',
      labelNode(` Its rank is \\(\\rho(X_{\\mathbf F_2}) = ${r.rho_f2}\\)`),
      ns.d === null ? `, and its discriminant is one of ${ns.dc.map(fmt).join(', ')} in absolute value.` : `, and its discriminant is ${fmt(ns.d)} in absolute value.`));
    return out;
  }
  const n = r.rho_f2, gram = Array.from({ length: n }, () => new Array(n));
  let p = 0;
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) gram[i][j] = gram[j][i] = ns.g[p++];
  out.push(h('p', {}, labelNode(`The lattice has rank ${n} and discriminant ${n % 2 ? '' : '−'}${fmt(ns.d)}. Its Gram matrix, in the basis described below:`)),
    h('div', { class: 'formula', id: 'ns-gram' }, T(matrixTex(gram), true)));

  const rows = [[T('O'), 'the zero section'], [T('F'), 'a fibre']];
  ns.f.forEach(([place, deg, type, orbits], i) => {
    const names = orbits.length === 1 ? `\\Theta_{${i + 1},1}` : `\\Theta_{${i + 1},1}, \\dots, \\Theta_{${i + 1},${orbits.length}}`;
    rows.push([T(names), h('span', {}, 'components of the fibre', deg > 1 ? 's' : '', ' of type ', T(typeTex(type)), ' over ', T(place === 'inf' ? 'T = \\infty' : `${codeTex(place)} = 0`),
      `, in ${orbits.length === 1 ? 'one Frobenius orbit' : 'Frobenius orbits'} of size ${orbits.map(o => o * deg).join(', ')}`)]);
  });
  ns.P.forEach((pt, i) => rows.push([T(`P_{${i + 1}}`), h('div', { class: 'formula' }, T(pointTex(pt)))]));
  out.push(h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'ns-basis' },
    h('thead', {}, h('tr', {}, h('th', { class: 'left' }, 'Divisor'), h('th', { class: 'left' }, 'What it is'))),
    h('tbody', {}, rows.map(([a, b]) => h('tr', {}, h('td', { class: 'left' }, a), h('td', { class: 'left' }, b)))))),
    h('p', { class: 'hint' }, labelNode('Each \\(\\Theta_{i,j}\\) is the sum of the components in one orbit under Frobenius over \\(\\mathbf F_2\\). Only components disjoint from \\(O\\) occur in these sums. The sections \\(P_k\\) are points \\((x, y)\\) of \\(E\\) over \\(\\mathbf F_2(T)\\), and they form a basis of \\(E(\\mathbf F_2(T))\\) modulo torsion.')));
  if (ns.t) {
    out.push(h('p', {}, `The non-zero torsion section${ns.t.length === 1 ? ' is' : 's are'}:`),
      ...ns.t.map(pt => h('div', { class: 'formula' }, T(pointTex(pt)))),
      h('p', {}, labelNode(`The divisors above span a sublattice of index ${ns.t.length + 1}, and the torsion sections give the rest. The rows of this matrix write the basis used for the Gram matrix in terms of the divisors above:`)),
      h('div', { class: 'formula', id: 'ns-basis-change' }, T(matrixTex(ns.B), true)));
  } else {
    out.push(h('p', { class: 'hint' }, 'The divisors above, in this order, are the basis used for the Gram matrix.'));
  }
  out.push(h('p', { class: 'hint', id: 'ns-certified' }, `That the sections generate the Mordell–Weil group was certified by: ${CERTIFIED[ns.c] || ns.c}.`,
    m.ns ? ` Lattice computed by engine ${m.ns.engines[ns.e].slice(0, 7)} from release ${m.ns.release.slice(0, 7)}.` : ''));
  // The main snippet already uses P2 for the characteristic polynomial.
  const points = [...ns.P.map((pt, i) => [`MW${i + 1}`, pt]), ...(ns.t || []).map((pt, i) => [`Q${i + 1}`, pt])];
  if (points.length) {
    out.push(h('details', {}, h('summary', {}, 'These sections in Magma'),
      h('pre', { id: 'ns-magma' }, points.map(([name, pt]) => `${name} := E ! [ ${quotientMagma(pt[0], pt[1])}, ${quotientMagma(pt[2], pt[3])} ];`).join('\n')),
      h('p', { class: 'hint' }, 'Run this after the code at the end of this page, which defines E.')));
  }
  return out;
}

async function renderSurface(keyText, token) {
  const key = Number(keyText);
  if (!/^\d+$/.test(keyText) || key >= 2 ** 32) {
    view.replaceChildren(h('h1', {}, 'Not a census key'), h('p', {}, `“${keyText}” is not a census key. Keys are whole numbers below 2^32.`));
    return;
  }
  view.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  const m = await getManifest();
  const r = await findSurface(key);
  if (token !== routeToken) return;
  const back = h('p', {}, h('a', { href: '#/search' }, 'Back to search'));
  if (!r) {
    const missing = (await fetchText('data/missing_keys.txt')).split('\n').includes(String(key));
    if (token !== routeToken) return;
    view.replaceChildren(back, h('h1', {}, `Surface ${key}`),
      missing
        ? h('div', {}, h('p', { id: 'not-computed' }, 'This surface is in the census, but its invariants have not been computed yet.'),
            h('h2', {}, 'Weierstrass model'), h('div', { class: 'formula' }, T(equationTex(key), true)))
        : h('p', { id: 'not-in-census' }, 'This key is not in the census. A census key is the representative of an isomorphism class of elliptic K3 surfaces, so most integers are not keys.'));
    return;
  }
  const ns = m.ns ? await findLattice(key).catch(() => null) : null;
  if (token !== routeToken) return;
  const p2 = p2FromData(r.L, r.records);
  const split = splitP2(p2);
  const splitL = splitP2(r.L);
  let fibrePoly = [1];
  for (const e of fibreFactors(r.records)) {
    const g = new Array(e + 1).fill(0); g[0] = 1; g[e] = -(2 ** e);
    fibrePoly = polyMul(fibrePoly, g);
  }
  const splitB = splitP2(fibrePoly);
  const p2Tex = String.raw`\begin{aligned} P_2(u) &= ${brokenLines(polyTerms(p2))} \\ &= ${brokenLines(factorPieces(split))} \\ &= (1-2u)^{2} \Bigl(\prod_{v} B_v(u)\Bigr) L(E/K,u) \end{aligned}`;
  const partsTex = String.raw`\begin{aligned} \prod_{v} B_v(u) &= ${brokenLines(factorPieces(splitB))} \\ L(E/K,u) &= ${brokenLines(factorPieces(splitL))} \end{aligned}`;
  const code = magmaSnippet(r.key, p2);
  const codeElement = h('code', { class: 'language-magma' }, code);
  const label = zetaLabel(p2);
  const cycPart = cyclotomicPart(p2);
  const trcId = transcendentalId(p2);
  const fact = (label, value) => h('div', {}, h('dt', {}, labelNode(label)), h('dd', {}, value));

  view.replaceChildren(back,
    h('h1', { id: 'surface-title' }, `Surface ${r.key}`),
    h('h2', {}, 'Weierstrass model'),
    h('div', { class: 'formula', id: 'equation' }, T(equationTex(r.key), true)),
    h('p', { class: 'hint' }, labelNode('In \\(\\mathbf P(1,1,4,6)\\) over \\(\\mathbf F_2\\); the generic fibre \\(E\\) over \\(\\mathbf F_2(T)\\), \\(T = t/s\\), is obtained by setting \\(s = 1\\).')),

    h('h2', {}, 'Invariants'),
    h('dl', { class: 'facts', id: 'invariants' },
      fact('\\(a_1\\) class', T(a1Tex(r.a1))),
      fact('Torsion of \\(E(\\mathbf F_2(T))\\)', T(torsionTex(r.torsion))),
      fact('Rank of \\(E(\\mathbf F_2(T))\\)', r.analytic_rank),
      fact('Rank of \\(E(\\overline{\\mathbf F}_2(T))\\)', r.rank_geom),
      fact('\\(\\rho(X_{\\mathbf F_2})\\)', r.rho_f2),
      fact('\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)', r.rho_geom),
      fact('Height', heightText(r.height)),
      fact('\\(\\#\\mathrm{Br}(X)\\cdot|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\)', fmt(r.br_disc)),
      ns ? fact('\\(\\#\\mathrm{Br}(X)\\)', ns.s === null ? 'not settled' : fmt(ns.s)) : null,
      ns ? fact('\\(|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\)', ns.d === null ? ns.dc.map(fmt).join(' or ') : fmt(ns.d)) : null,
      fact('\\(d_{\\mathrm{NS}}\\)', String(cycPart.nsDegree)),
      fact('Sign of \\(L\\)', r.L_sign > 0 ? '+1' : '−1'),
      fact('Sign of \\(P_2\\)', r.zeta_sign > 0 ? '+1' : '−1')),
    nsHint(),

    h('h2', {}, 'Singular fibres'),
    h('p', {}, T(configTex(r.config)), ` — ${r.n_singular} over the closure, at ${r.n_places} place${r.n_places === 1 ? '' : 's'} of `, T('\\mathbf F_2(T)'), '.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'fibre-table' },
      h('thead', {}, h('tr', {}, ['Type', '\\(\\deg P\\)', '\\(f_P\\)', '\\(c_P\\)', 'Components', 'Orbits of \\(\\mathrm{Frob}_P\\)'].map((t, i) => h('th', { class: i === 0 ? 'left' : null }, labelNode(t))))),
      h('tbody', {}, r.records.map(f => {
        const cyc = componentCycles(f.type, f.c);
        return h('tr', {}, h('td', { class: 'left' }, T(typeTex(f.type))), h('td', {}, String(f.deg)), h('td', {}, String(f.f)), h('td', {}, String(f.c)),
          h('td', {}, String(1 + cyc.reduce((a, b) => a + b, 0))), h('td', {}, cyc.length ? cyc.join(', ') : '–'));
      })))),
    h('p', { class: 'hint' }, labelNode('\\(f_P\\) is the conductor exponent and \\(c_P\\) the Tamagawa number. The last column gives orbit sizes on one geometric fibre, excluding the component that meets the zero section. Here \\(\\mathrm{Frob}_P\\) is Frobenius over the residue field of \\(P\\). For Frobenius over \\(\\mathbf F_2\\), multiply each size by \\(\\deg P\\) to account for all conjugate fibres.')),

    m.ns && !ns ? h('p', { class: 'error', role: 'alert' }, 'The Néron–Severi data could not load. Revisit this surface to try again.') : null,
    ...latticeSection(r, ns, m),

    h('h2', {}, 'Zeta function'),
    h('div', { class: 'formula' }, T('Z(X,u) = \\frac{1}{(1-u)\\,P_2(u)\\,(1-4u)}', true)),
    h('div', { class: 'formula', id: 'p2' }, T(p2Tex, true)),
    h('p', { class: 'hint' }, labelNode('The factor \\((1-2u)^2\\) comes from the zero section and a fibre.')),
    phiHint(),
    h('p', { class: 'hint' }, split.rest.length > 1
      ? labelNode(`The cyclotomic factors have degrees adding up to \\(\\rho(X_{\\overline{\\mathbf F}_2})\\), and the exponent of \\(\\Phi_1\\) is \\(\\rho(X_{\\mathbf F_2})\\). The last factor, of degree ${split.rest.length - 1}, has no inverse root of the form \\(2\\zeta\\) and is not necessarily irreducible.`)
      : labelNode('All inverse roots have the form \\(2\\zeta\\), \\(\\zeta\\) a root of unity, so the surface is supersingular.')),
    h('p', { id: 'zeta-link' }, 'LMFDB label of this zeta function: ', h('a', { href: `#/zeta/${label}` }, label),
      '. Its page lists the other surfaces of the census that share it.'),
    h('p', { id: 'trc-link' }, 'Transcendental part: ', h('code', {}, trcId), '. ',
      h('a', { href: `#/search?trc=${encodeURIComponent(trcId)}` }, 'Surfaces with the same transcendental part'), '.'),
    h('h3', {}, 'The contributions'),
    h('div', { class: 'formula', id: 'p2-parts' }, T(partsTex, true)),
    h('p', { class: 'hint' }, labelNode('Here \\(v\\) runs over the singular fibres, and \\(B_v(u) = \\det\\bigl(1 - (2u)^{\\deg v}\\,\\mathrm{Frob}_v\\bigr)\\) on the components of the fibre that do not meet the zero section.')),
    h('h3', {}, 'The L-function'),
    h('div', { class: 'wrapping', id: 'l-function' }, T(`L(E/K,u) = ${polyTex(r.L)}`)),
    h('p', { class: 'hint' }, labelNode(`Here \\(K = \\mathbf F_2(T)\\) and \\(u = 2^{-s}\\); the degree is ${r.L_degree}.`)),
    phiList([...split.algebraic, ...splitB.algebraic, ...splitL.algebraic].map(a => a.n)),

    h('h2', {}, 'Points'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'points-table' },
      h('thead', {}, h('tr', {}, ['2', '4', '8', '16', '32'].map(q => h('th', {}, T(`\\#X(\\mathbf F_{${q}})`))))),
      h('tbody', {}, h('tr', {}, [r.pts_f2, r.pts_f4, r.pts_f8, r.pts_f16, r.pts_f32].map(v => h('td', {}, fmt(v))))))),

    h('h2', {}, 'Reproduce it in Magma'),
    h('div', { class: 'code-wrap' },
      h('button', { type: 'button', id: 'copy-magma', onclick: async (e) => {
        try { await navigator.clipboard.writeText(code); e.target.textContent = 'Copied'; }
        catch { e.target.textContent = 'Select the text to copy'; }
      } }, 'Copy'),
      h('pre', { id: 'magma' }, codeElement)),
    h('p', { class: 'hint' }, 'Paste this into Magma; it uses only built-in functions. The census code computes P2 from the L-function and the fibres, in functions_census.m in the ', h('a', { href: REPO }, 'census repository'), '.'));
  void highlightMagma(codeElement);
}

// ---------------------------------------------------------------------------------------
// Zeta functions: the ones that occur in the census, and the page of one of them
// ---------------------------------------------------------------------------------------

const Z_RANGES = [
  ['n_surfaces', 'Surfaces in the census'], ['rho_f2', '\\(\\rho(X_{\\mathbf F_2})\\)'], ['rho_geom', '\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)'],
  ['height', 'Height (finite)'], ['br_disc', '\\(\\#\\mathrm{Br}\\cdot|\\mathrm{disc}\\,\\mathrm{NS}|\\)'], ['ns_degree', '\\(d_{\\mathrm{NS}}\\)'],
  ['pts_f2', '\\(\\#X(\\mathbf F_2)\\)'], ['pts_f4', '\\(\\#X(\\mathbf F_4)\\)'], ['pts_f8', '\\(\\#X(\\mathbf F_8)\\)'],
  ['pts_f16', '\\(\\#X(\\mathbf F_{16})\\)'], ['pts_f32', '\\(\\#X(\\mathbf F_{32})\\)'],
];
const Z_COLUMNS = [
  ['label', 'LMFDB label', r => h('a', { href: `#/zeta/${r.label}` }, r.label)],
  ['cyc', 'Cyclotomic part', r => T(cycTex(r.cyc)), false],
  ['trc', 'Transcendental part', r => trcLink(r.trc), false],
  ['n_surfaces', 'Surfaces', r => h('a', { href: `#/search?zeta=${r.label}` }, fmt(r.n_surfaces))],
  ['ns_degree', '\\(d_{\\mathrm{NS}}\\)', r => r.ns_degree],
  ['rho_f2', '\\(\\rho(X_{\\mathbf F_2})\\)', r => r.rho_f2],
  ['rho_geom', '\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)', r => r.rho_geom],
  ['height', 'Height', r => heightText(r.height)],
  ['br_disc', '\\(\\#\\mathrm{Br}\\cdot|\\mathrm{disc}\\,\\mathrm{NS}|\\)', r => fmt(r.br_disc)],
  ['zeta_sign', 'Sign of \\(P_2\\)', r => r.zeta_sign > 0 ? '+1' : '−1'],
  ['pts_f2', '\\(\\#X(\\mathbf F_2)\\)', r => fmt(r.pts_f2)],
  ['pts_f4', '\\(\\#X(\\mathbf F_4)\\)', r => fmt(r.pts_f4)],
  ['pts_f8', '\\(\\#X(\\mathbf F_8)\\)', r => fmt(r.pts_f8)],
];
const goZeta = (p) => { location.hash = '#/zeta?' + p.toString(); };

function zetaWhere(p) {
  // The SQL condition of a search for zeta functions.  Input: URLSearchParams.  Output: a SQL string.
  const out = cyclotomicConditions(p);
  for (const [col] of Z_RANGES) {
    const lo = parseInt(p.get(col + '_min'), 10), hi = parseInt(p.get(col + '_max'), 10);
    if (Number.isFinite(lo)) out.push(`${col} >= ${lo}`);
    if (Number.isFinite(hi)) out.push(`${col} <= ${hi}`);
  }
  const sign = p.get('zeta_sign');
  if (sign === '1' || sign === '-1') out.push(`zeta_sign = ${sign}`);
  if (p.get('ss') === '1') out.push('height IS NULL');
  if (p.get('ss') === '0') out.push('height IS NOT NULL');
  if (p.get('ord') === '1') out.push('height = 1');
  if (p.get('ord') === '0') out.push('(height IS NULL OR height > 1)');
  return out.join(' AND ');
}

async function renderZetaList(p) {
  const m = await getManifest();
  const selects = [['ss', 'Supersingular', [['', 'Any'], ['1', 'Yes'], ['0', 'No']]], ['ord', 'Ordinary', [['', 'Any'], ['1', 'Yes'], ['0', 'No']]],
                   ['zeta_sign', 'Sign of \\(P_2\\)', [['', 'Any'], ['1', '+1'], ['-1', '−1']]]];
  const form = h('form', { id: 'zeta-form', onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(form), q = new URLSearchParams();
    for (const [name] of selects) if (f.get(name)) q.set(name, f.get(name));
    for (const [col] of Z_RANGES) for (const s of ['_min', '_max']) if (f.get(col + s)) q.set(col + s, f.get(col + s));
    readCyclotomic(f, q);
    for (const k of ['sort', 'dir']) if (p.get(k)) q.set(k, p.get(k));
    goZeta(q);
  } },
    h('fieldset', {}, h('legend', {}, 'Special classes'),
      selects.map(([name, label, options]) => h('label', { class: 'field field-select' }, labelNode(label),
        h('select', { name, id: 'z-' + name }, options.map(([v, t]) => h('option', { value: v, ...(p.get(name) === v ? { selected: true } : {}) }, t)))))),
    h('fieldset', {}, h('legend', {}, 'Ranges (from, to)'),
      Z_RANGES.map(([col, label]) => h('div', { class: 'field' }, labelNode(label),
        h('input', { type: 'number', min: 0, name: col + '_min', id: `z-${col}-min`, 'aria-label': 'minimum', value: p.get(col + '_min') || '' }),
        h('input', { type: 'number', min: 0, name: col + '_max', id: `z-${col}-max`, 'aria-label': 'maximum', value: p.get(col + '_max') || '' })))),
    cyclotomicFieldset(p, m.cyclotomicOrders || []),
    transcendentalFieldset(p),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', type: 'submit', id: 'run-zeta' }, 'Search'),
      h('button', { type: 'button', onclick: () => goZeta(new URLSearchParams()) }, 'Clear')));
  const results = h('section', { id: 'zeta-results', 'aria-live': 'polite' });
  const wide = window.matchMedia('(min-width: 901px)').matches;
  view.replaceChildren(
    h('h1', {}, 'Zeta functions in the census'),
    h('p', { class: 'prose', id: 'zeta-intro' }, `The ${fmt(m.rows)} surfaces of this release have ${fmt(m.zetas)} different zeta functions. Each is named by the label that the LMFDB gives it in its table of motives of K3 type over finite fields.`,
      m.missing ? ' More will appear as the census is completed.' : ''),
    h('div', { class: 'search-layout' },
      h('details', { class: 'filters', ...(wide || p.toString() ? { open: true } : {}) }, h('summary', {}, 'Filters'), form),
      results));

  const token = ++searchToken;
  const where = zetaWhere(p), w = where ? 'WHERE ' + where : '';
  const zSortable = (id) => Z_COLUMNS.some(c => c[0] === id && c[3] !== false);
  const sortCol = zSortable(p.get('sort')) ? p.get('sort') : 'n_surfaces';
  const dir = p.has('sort') ? (p.get('dir') === 'desc' ? 'DESC' : 'ASC') : 'DESC';
  const page = Math.max(parseInt(p.get('page'), 10) || 1, 1);
  results.replaceChildren(h('p', { class: 'status' }, zetaReady ? 'Searching…' : `Downloading the search engine and the zeta functions (about ${Math.round((m.sizesMB || {}).zeta || 8)} MB). This happens once per visit.`));
  try {
    const conn = await engine();
    await conn.useZeta();
    await attachFor(conn, where);
    const total = where ? Number((await sqlRows(conn, `SELECT COUNT(*) AS n FROM zeta ${w}`))[0].n) : m.zetas;
    const rows = await sqlRows(conn, `SELECT * FROM zeta ${w} ORDER BY ${sortCol} ${dir} ${dir === 'DESC' ? 'NULLS FIRST' : 'NULLS LAST'}, zid LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`);
    if (token !== searchToken) return;
    window.__censusLastSearch = { total, where };
    const setParam = (changes) => {
      const q = new URLSearchParams(p);
      for (const [k, v] of Object.entries(changes)) { if (v === null) q.delete(k); else q.set(k, v); }
      goZeta(q);
    };
    const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
    const showing = total ? `${fmt((page - 1) * PAGE_SIZE + 1)}–${fmt(Math.min(page * PAGE_SIZE, total))}` : '0';
    const nodes = [h('div', { class: 'result-bar' },
      h('span', { class: 'count', id: 'zeta-count' }, `${fmt(total)} zeta function${total === 1 ? '' : 's'}`),
      h('span', { class: 'muted' }, `showing ${showing}`))];
    if (!rows.length) nodes.push(h('p', { class: 'status' }, 'No zeta function in the census matches these filters.'));
    else nodes.push(
      h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'zeta-table' },
        h('thead', {}, h('tr', {}, Z_COLUMNS.map(([id, label], i) => h('th', {
          class: i <= 2 ? 'left' : null, 'aria-sort': zSortable(id) ? (sortCol === id ? (dir === 'ASC' ? 'ascending' : 'descending') : 'none') : null,
        }, !zSortable(id) ? labelNode(label) : h('button', { type: 'button', 'data-sort': id, onclick: () => setParam({ sort: id, dir: sortCol === id && dir === 'ASC' ? 'desc' : 'asc', page: null }) },
          labelNode(label), sortCol === id ? (dir === 'ASC' ? ' ▲' : ' ▼') : ''))))),
        h('tbody', {}, rows.map(r => h('tr', {}, Z_COLUMNS.map(([, , cell], i) => {
          const v = cell(r);
          return h('td', { class: i <= 2 ? 'left' : null }, typeof v === 'number' ? String(v) : v);
        })))))),
      h('div', { class: 'pager' },
        h('button', { type: 'button', disabled: page <= 1, onclick: () => setParam({ page: page - 1 }) }, 'Previous'),
        h('span', { class: 'muted' }, `Page ${fmt(page)} of ${fmt(pages)}`),
        h('button', { type: 'button', disabled: page >= pages, onclick: () => setParam({ page: page + 1 }) }, 'Next')));
    results.replaceChildren(...nodes);
  } catch (err) {
    if (token !== searchToken) return;
    window.__censusLastError = String(err);
    results.replaceChildren(h('p', { class: 'error', role: 'alert' }, 'The search could not run: ' + (err.message || err) +
      '. Check your connection and try again. If it persists, try another browser.'));
  }
}

async function renderZeta(label) {
  const back = h('p', {}, h('a', { href: '#/zeta' }, 'Back to zeta functions'));
  if (!ZETA_LABEL.test(label)) {
    view.replaceChildren(back, h('h1', {}, 'Not a label'), h('p', {}, `“${label}” is not the label of a zeta function. Labels look like 2.20.a.o.`));
    return;
  }
  view.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  const conn = await engine();
  await conn.useZeta();
  const [r] = await sqlRows(conn, `SELECT * FROM zeta WHERE label = '${label}'`);
  if (!r) {
    view.replaceChildren(back, h('h1', {}, `Zeta function ${label}`),
      h('p', { id: 'zeta-absent' }, 'No surface of this release has this zeta function. It may still be the zeta function of a K3 surface outside the census, or of a surface that has not been computed yet.'));
    return;
  }
  const p2 = r.p2.split(' ').map(Number);
  const split = splitP2(p2);
  // 2 P2(T/2) = prod Phi_n(T)^e * 2 Q(T/2), with 2 Q(T/2) integral
  const splitT = { algebraic: split.algebraic, rest: split.rest.map((c, i) => c * 2 / 2 ** i) };
  const p2Tex = String.raw`\begin{aligned} P_2(u) &= ${brokenLines(polyTerms(p2))} \\ &= ${brokenLines(factorPieces(split))} \end{aligned}`;
  const lmfdbTex = String.raw`\begin{aligned} P(T) = 2\,P_2(T/2) &= ${brokenLines(polyTerms(lmfdbPoly(p2), 'T'))} \\ &= ${brokenLines(factorPieces(splitT, 'T', 'T'))} \end{aligned}`;
  const fact = (name, value) => h('div', {}, h('dt', {}, labelNode(name)), h('dd', {}, value));
  view.replaceChildren(back,
    h('h1', { id: 'zeta-title' }, `Zeta function ${label}`),
    h('div', { class: 'formula' }, T('Z(X,u) = \\frac{1}{(1-u)\\,P_2(u)\\,(1-4u)}', true)),
    h('div', { class: 'formula', id: 'zeta-p2' }, T(p2Tex, true)),
    phiHint(),
    h('p', {}, 'Cyclotomic part: ', T(cycTex(r.cyc)), '. ', h('a', { href: `#/zeta?cyc_exact=${encodeURIComponent(r.cyc)}` }, 'Zeta functions with the same cyclotomic part'), '.'),
    h('p', { id: 'zeta-trc' }, 'Transcendental part: ', h('code', {}, r.trc), '. ', h('a', { href: `#/zeta?trc=${encodeURIComponent(r.trc)}` }, 'Zeta functions with the same transcendental part'),
      ', ', h('a', { href: `#/search?trc=${encodeURIComponent(r.trc)}` }, 'surfaces with it'), '.'),
    phiList(split.algebraic.map(a => a.n)),

    h('h2', {}, 'Surfaces in the census'),
    h('p', { id: 'zeta-surfaces' }, r.n_surfaces === 1 ? 'One surface of this release has this zeta function: ' : `${fmt(r.n_surfaces)} surfaces of this release have this zeta function. `,
      r.n_surfaces === 1 ? h('a', { href: `#/surface/${r.first_key}` }, `surface ${r.first_key}`) : h('a', { href: `#/search?zeta=${label}` }, 'Show them'), '.'),

    h('h2', {}, 'Invariants'),
    h('dl', { class: 'facts', id: 'zeta-invariants' },
      fact('\\(\\rho(X_{\\mathbf F_2})\\)', r.rho_f2),
      fact('\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)', r.rho_geom),
      fact('Height', heightText(r.height)),
      fact('\\(\\#\\mathrm{Br}(X)\\cdot|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\)', fmt(r.br_disc)),
      fact('\\(d_{\\mathrm{NS}}\\)', String(r.ns_degree)),
      fact('Sign of \\(P_2\\)', r.zeta_sign > 0 ? '+1' : '−1')),
    h('p', { class: 'hint' }, 'These depend only on the zeta function, so every surface with it has the same values.'),
    nsHint(),

    h('h2', {}, 'Points'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', {}, h('tr', {}, ['2', '4', '8', '16', '32'].map(q => h('th', {}, T(`\\#X(\\mathbf F_{${q}})`))))),
      h('tbody', {}, h('tr', {}, [r.pts_f2, r.pts_f4, r.pts_f8, r.pts_f16, r.pts_f32].map(v => h('td', {}, fmt(v))))))),

    h('h2', {}, 'In the LMFDB'),
    h('div', { class: 'formula', id: 'zeta-lmfdb' }, T(lmfdbTex, true)),
    h('p', { class: 'hint' }, labelNode(`The LMFDB stores this polynomial, whose roots lie on the unit circle, in its table of motives of K3 type over finite fields. The label ${label} has the form 2.\\(\\rho\\).c.t, where \\(\\rho\\) is the geometric Picard number, c numbers the cyclotomic factors of \\(P\\) and t encodes the coefficients of the remaining factor.`)));
}

// ---------------------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------------------

function barChart(rows, { series = 1, labels = null, xTitle = '', log = false }) {
  // A bar chart with a tooltip.
  //   Input:  rows, a list of [x, count] or [x, [count1, count2]]; series, 1 or 2;
  //           labels, the names of the two series; xTitle, a caption for the axis;
  //           log, a logarithmic vertical scale (for one series), with gridlines at powers of 10
  //   Output: an element holding the chart
  const W = 520, H = 210, m = { t: 8, r: 6, b: 38, l: 48 };
  const vals = rows.map(([, v]) => Array.isArray(v) ? v : [v, 0]);
  const top = Math.max(...vals.map(v => v[0] + v[1]), 1);
  const nice = log ? 10 ** Math.ceil(Math.log10(top))
    : (() => { const p = 10 ** Math.floor(Math.log10(top)); for (const k of [1, 2, 4, 8, 10]) if (k * p >= top) return k * p; return top; })();
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, text) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
  // On the log scale the baseline is 1/2, so that a bar of 1 still shows, reaching the gridline at 1.
  const lo = Math.log10(0.5), hiLog = Math.log10(nice);
  const y = log
    ? (v) => H - m.b - (v > 0 ? (Math.log10(v) - lo) / (hiLog - lo) : 0) * (H - m.t - m.b)
    : (v) => H - m.b - (v / nice) * (H - m.t - m.b);
  const ticks = log ? Array.from({ length: hiLog + 1 }, (_, i) => 10 ** i) : [0, 1, 2, 3, 4].map(i => nice * i / 4);
  for (const v of ticks) {
    svg.append(el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': 1 }));
    svg.append(el('text', { class: 'tick', x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, v >= 1e6 ? (v / 1e6) + 'M' : v >= 1000 ? (v / 1000) + 'k' : String(v)));
  }
  const step = (W - m.l - m.r) / rows.length, bw = Math.max(step * 0.82, 1);
  const every = Math.max(1, Math.ceil(Math.max(...rows.map(r => String(r[0]).length)) * 6.6 / step));
  const box = h('div', { class: 'chart-box' });
  const tip = h('div', { class: 'tip', hidden: true });
  rows.forEach(([x, raw], i) => {
    const [a, b] = vals[i], cx = m.l + i * step + (step - bw) / 2;
    if (a) svg.append(el('rect', { x: cx, y: y(a), width: bw, height: y(0) - y(a), fill: 'var(--series1)' }));
    if (b) svg.append(el('rect', { x: cx, y: y(a + b), width: bw, height: Math.max(y(a) - y(a + b) - (a ? 1 : 0), 0.5), fill: 'var(--series2)' }));
    if (i % every === 0) svg.append(el('text', { class: 'tick', x: cx + bw / 2, y: H - m.b + 14, 'text-anchor': 'middle' }, String(x).replace('inf', '∞')));
    const hit = el('rect', { x: m.l + i * step, y: m.t, width: step, height: H - m.t - m.b, fill: 'transparent', tabindex: 0 });
    const show = (ev) => {
      tip.textContent = series === 2 ? `${String(x).replace('inf', '∞')}: ${labels[0]} ${fmt(a)}, ${labels[1]} ${fmt(b)}` : `${String(x).replace('inf', '∞')}: ${fmt(a)} surfaces`;
      tip.hidden = false;
      const rect = box.getBoundingClientRect();
      const px = (ev.clientX ?? hit.getBoundingClientRect().left) - rect.left;
      tip.style.top = '0';
      tip.style.left = Math.max(0, Math.min(px + 10, rect.width - tip.offsetWidth)) + 'px';
    };
    hit.addEventListener('pointermove', show); hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', () => { tip.hidden = true; }); hit.addEventListener('blur', () => { tip.hidden = true; });
    svg.append(hit);
  });
  svg.append(el('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), stroke: 'var(--muted)', 'stroke-width': 1 }));
  svg.append(el('text', { class: 'tick', x: (m.l + W - m.r) / 2, y: H - 6, 'text-anchor': 'middle' }, xTitle));
  box.append(svg, tip);
  return box;
}

function pieChart(rows) {
  // A pie chart with a legend that carries the values, and a tooltip.
  //   Input:  rows, a list of [label, count] with at most two entries (series1, series2)
  //   Output: an element holding the chart
  const total = rows.reduce((s, [, v]) => s + v, 0) || 1;
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const svg = el('svg', { viewBox: '0 0 200 200', role: 'img', class: 'pie' });
  const box = h('div', { class: 'chart-box pie-box' });
  const tip = h('div', { class: 'tip', hidden: true });
  const pct = (v) => `${(100 * v / total).toFixed(1)}%`;
  let angle = -Math.PI / 2;
  rows.forEach(([label, v], i) => {
    const a = 2 * Math.PI * v / total, end = angle + a;
    const pt = (t) => `${100 + 92 * Math.cos(t)} ${100 + 92 * Math.sin(t)}`;
    const d = a >= 2 * Math.PI - 1e-9
      ? 'M 8 100 A 92 92 0 1 1 192 100 A 92 92 0 1 1 8 100 Z'
      : `M 100 100 L ${pt(angle)} A 92 92 0 ${a > Math.PI ? 1 : 0} 1 ${pt(end)} Z`;
    // A 2px surface-coloured edge separates the slices.
    const slice = el('path', { d, fill: `var(--series${i + 1})`, stroke: 'var(--bg)', 'stroke-width': 2, 'stroke-linejoin': 'round', tabindex: 0 });
    const show = (ev) => {
      tip.textContent = `${label}: ${fmt(v)} surfaces (${pct(v)})`;
      tip.hidden = false;
      const rect = box.getBoundingClientRect();
      const px = (ev.clientX ?? slice.getBoundingClientRect().left) - rect.left;
      tip.style.top = '0';
      tip.style.left = Math.max(0, Math.min(px + 10, rect.width - tip.offsetWidth)) + 'px';
    };
    slice.addEventListener('pointermove', show); slice.addEventListener('focus', show);
    slice.addEventListener('pointerleave', () => { tip.hidden = true; }); slice.addEventListener('blur', () => { tip.hidden = true; });
    svg.append(slice);
    angle = end;
  });
  const legend = h('ul', { class: 'pie-legend' }, rows.map(([label, v], i) => h('li', {},
    h('i', { style: `background:var(--series${i + 1})` }), h('span', { class: 'pie-label' }, label),
    h('span', { class: 'pie-value' }, fmt(v)), h('span', { class: 'pie-share' }, pct(v)))));
  box.append(svg, legend, tip);
  return box;
}

async function renderStats() {
  view.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  const [s, m] = await Promise.all([fetchJson('data/stats.json'), getManifest()]);
  const card = (title, note, chart, legend) => h('article', { class: 'chart' }, h('h3', {}, labelNode(title)), h('p', {}, labelNode(note)),
    legend ? h('div', { class: 'legend' }, legend.map((l, i) => h('span', {}, h('i', { style: `background:var(--series${i + 1})` }), labelNode(l)))) : null, chart);
  const j0Names = ['a1 ≠ 0', 'a1 = 0'], ordNames = ['a1 = 0 or s²', 'a1 = st or s²+st+t²'];
  const binned = (rows, w) => rows.map(([x, v]) => [w === 1 ? x : `${x}`, v]);
  const brRows = s.br.map(([k, v]) => [k === 0 ? '1' : `2^${k}`, v]);
  // +1 first, then −1, so that each sign keeps its colour.
  const signRows = (rows) => ['1', '-1'].map(x => [x === '1' ? '+1' : '−1', (rows.find(r => String(r[0]) === x) || [0, 0])[1]]);

  view.replaceChildren(
    h('h1', {}, 'Statistics'),
    m.missing
      ? h('p', { class: 'prose', id: 'stats-warning' }, h('strong', {}, 'These charts describe incomplete data. '),
          `They cover ${fmt(m.rows)} of the ${fmt(m.models)} surfaces, so the proportions will change when the census is complete. Counts are not weighted by automorphisms.`)
      : h('p', { class: 'prose', id: 'stats-warning' }, `These charts cover all ${fmt(m.models)} elliptic K3 surfaces of the census, counted once each: counts are not weighted by automorphisms.`),

    m.missing ? h('h2', {}, 'Completeness') : '',
    m.missing ? h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'completeness' },
      h('thead', {}, h('tr', {}, ['\\(a_1\\)', 'In this release', 'In the census', 'Share'].map((t, i) => h('th', { class: i === 0 ? 'left' : null }, labelNode(t))))),
      h('tbody', {}, Object.keys(m.expectedByA1).map(a => h('tr', {}, h('td', { class: 'left' }, T(a1Tex(a))), h('td', {}, fmt(m.rowsByA1[a] || 0)), h('td', {}, fmt(m.expectedByA1[a])),
        h('td', {}, `${(100 * (m.rowsByA1[a] || 0) / m.expectedByA1[a]).toFixed(1)}%`)))))) : '',

    h('h2', {}, 'Mordell–Weil and L-function'),
    h('div', { class: 'charts' },
      card('Rank of \\(E(\\overline{\\mathbf F}_2(T))\\)', String.raw`\(\rho(X_{\overline{\mathbf F}_2}) - 2 - \sum_v \deg v\,(m_v - 1)\), where \(m_v\) is the number of components of the fibre at \(v\) (Shioda–Tate).`, barChart(s.rank_geom, { xTitle: 'rank' })),
      card('Rank of \\(E(\\mathbf F_2(T))\\)', 'Computed as the order of vanishing of \\(L(E,s)\\) at \\(s=1\\), which equals the rank for these surfaces.', barChart(s.rank, { xTitle: 'rank' })),
      card('Torsion of \\(E(\\mathbf F_2(T))\\)', 'Subgroup of the Mordell–Weil group. Logarithmic scale.', barChart([...s.torsion].sort((a, b) => byTorsionOrder(a[0], b[0])), { xTitle: 'torsion group', log: true })),
      card('Degree of \\(L\\)', 'Equal to 20 minus the rank of the root lattices of the fibres.', barChart(s.L_degree, { xTitle: 'degree' })),
      card('Sign of \\(L\\)', 'In \\(L(E,u) = \\varepsilon\\,(2u)^n L(E,1/(4u))\\).', pieChart(signRows(s.L_sign))),
      card('Sign of \\(P_2\\)', 'In \\(P_2(u) = \\varepsilon_Z\\,(2u)^{22} P_2(1/(4u))\\).', pieChart(signRows(s.zeta_sign)))),

    h('h2', {}, 'Singular fibres'),
    h('div', { class: 'charts' },
      card('Singular fibres', 'Over \\(\\overline{\\mathbf F}_2\\).', barChart(s.singular, { series: 2, labels: j0Names, xTitle: 'number of singular fibres' }), ['\\(a_1 \\ne 0\\)', '\\(a_1 = 0\\)']),
      card('Reducible fibres', 'Over \\(\\overline{\\mathbf F}_2\\): every type except \\(\\mathrm{I}_1\\) and \\(\\mathrm{II}\\).', barChart(s.reducible, { series: 2, labels: j0Names, xTitle: 'number of reducible fibres' }), ['\\(a_1 \\ne 0\\)', '\\(a_1 = 0\\)']),
      card('Bad places', 'Places of \\(\\mathbf F_2(T)\\), counted once each.', barChart(s.n_places, { xTitle: 'number of bad places' }))),

    h('h2', {}, 'Picard numbers, height and Artin–Tate'),
    h('div', { class: 'charts' },
      card('\\(\\rho(X_{\\mathbf F_2})\\)', 'Picard number over \\(\\mathbf F_2\\).', barChart(s.rho_f2, { xTitle: 'Picard number' })),
      card('\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)', 'Picard number over the closure.', barChart(s.rho_geom, { xTitle: 'geometric Picard number' })),
      card('Height of the formal Brauer group', '1 is ordinary and \\(\\infty\\) is supersingular.', barChart(s.height, { series: 2, labels: ordNames, xTitle: 'height' }), ['\\(a_1 = 0\\) or \\(s^2\\)', '\\(a_1 = st\\) or \\(s^2+st+t^2\\)']),
      card('\\(\\#\\mathrm{Br}(X)\\cdot|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\)', 'Over \\(\\mathbf F_2\\), grouped by powers of 2: the bar \\(2^k\\) covers \\([2^k, 2^{k+1})\\).', barChart(brRows, { xTitle: 'lower end of the range' })),
      s.sha ? card('\\(\\#\\mathrm{Br}(X)\\)', `Over \\(\\mathbf F_2\\); it equals the order of the Tate–Shafarevich group of \\(E\\) and is always a square. Logarithmic scale.${m.ns && m.ns.sha_open ? ` Not settled for ${fmt(m.ns.sha_open)} surfaces, which are left out.` : ''}`, barChart(s.sha, { xTitle: 'order', log: true })) : null,
      s.ns_degree ? card('\\(d_{\\mathrm{NS}}\\)', 'The degree of the smallest extension of \\(\\mathbf F_2\\) over which \\(\\mathrm{NS}(X_{\\overline{\\mathbf F}_2})\\) is defined. Only the degrees that occur are shown.', barChart(s.ns_degree, { xTitle: 'degree' })) : null),

    h('h2', {}, 'Points'),
    h('div', { class: 'charts' }, ['2', '4', '8', '16', '32'].map(q => {
      const w = s.widths['pts_f' + q];
      return card(`\\(\\#X(\\mathbf F_{${q}})\\)`, w === 1 ? 'Number of points.' : `Number of points, in bins of ${w}.`, barChart(binned(s['pts_f' + q], w), { xTitle: w === 1 ? 'points' : 'start of the bin' }));
    })),

    h('h2', {}, 'Most common fibre configurations'),
    h('p', { class: 'hint' }, `${fmt(s.configurations.distinct)} configurations occur. The 30 most common:`),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'top-configs' },
      h('thead', {}, h('tr', {}, h('th', { class: 'left' }, 'Configuration'), h('th', {}, 'Surfaces'))),
      h('tbody', {}, s.configurations.top.map(([c, n]) => h('tr', {}, h('td', { class: 'left' },
        h('a', { href: '#/search?config=' + encodeURIComponent(c) }, T(configTex(c)))), h('td', {}, fmt(n))))))),

    s.cycParts ? h('h2', {}, 'Most common cyclotomic parts') : '',
    s.cycParts ? h('p', { class: 'hint' }, labelNode(`${fmt(s.cycParts.distinct)} cyclotomic parts \\(\\prod_n \\Phi_n(2u)^{e_n}\\) of \\(P_2\\) occur. The 30 most common, by the number of surfaces:`)) : '',
    s.cycParts ? h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'top-cyc' },
      h('thead', {}, h('tr', {}, h('th', { class: 'left' }, 'Cyclotomic part'), h('th', {}, labelNode('\\(\\rho(X_{\\overline{\\mathbf F}_2})\\)')), h('th', {}, 'Surfaces'), h('th', {}, 'Zeta functions'))),
      h('tbody', {}, s.cycParts.top.map(([c, ns, nz]) => h('tr', {},
        h('td', { class: 'left' }, h('a', { href: '#/search?cyc_exact=' + encodeURIComponent(c) }, T(cycTex(c)))),
        h('td', {}, String(c.split(' ').reduce((s, f) => { const [n, e] = f.split('^'); return s + cyclotomicDegree(Number(n)) * Number(e || 1); }, 0))),
        h('td', {}, fmt(ns)), h('td', {}, h('a', { href: '#/zeta?cyc_exact=' + encodeURIComponent(c) }, fmt(nz)))))))) : '',

    s.trcParts ? h('h2', {}, 'Most common transcendental parts') : '',
    s.trcParts ? h('p', { class: 'hint' }, labelNode(`${fmt(s.trcParts.distinct)} transcendental parts occur, written here in the LMFDB’s normalisation \\(2\\,Q(T/2)\\), whose roots lie on the unit circle; the name is the degree followed by the last part of the LMFDB label. The 30 most common, by the number of surfaces:`)) : '',
    s.trcParts ? h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'top-trc' },
      h('thead', {}, h('tr', {}, h('th', { class: 'left' }, 'Name'), h('th', { class: 'left' }, labelNode('\\(2\\,Q(T/2)\\)')), h('th', {}, 'Surfaces'), h('th', {}, 'Zeta functions'))),
      h('tbody', {}, s.trcParts.top.map(([t, ns, nz]) => h('tr', {},
        h('td', { class: 'left' }, h('a', { href: '#/search?trc=' + encodeURIComponent(t) }, t)),
        h('td', { class: 'left poly-cell' }, T(trcTex(t))),
        h('td', {}, fmt(ns)), h('td', {}, h('a', { href: '#/zeta?trc=' + encodeURIComponent(t) }, fmt(nz)))))))) : '',

    h('h2', {}, 'By class of a₁'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data', id: 'by-a1' },
      h('thead', {}, h('tr', {}, ['\\(a_1\\)', 'Surfaces', 'Mean rank', 'Mean geometric rank', 'Mean singular', 'Max singular', 'Mean reducible', 'Max reducible', 'Mean \\(\\rho(X_{\\overline{\\mathbf F}_2})\\)', 'Supersingular', 'Ordinary', 'Non-trivial torsion'].map((t, i) => h('th', { class: i === 0 ? 'left' : null }, labelNode(t))))),
      h('tbody', {}, Object.keys(m.expectedByA1).filter(a => s.byA1[a]).map(a => { const v = s.byA1[a]; return h('tr', {},
        h('td', { class: 'left' }, T(a1Tex(a))), h('td', {}, fmt(v.models)), h('td', {}, (v.rank / v.models).toFixed(3)), h('td', {}, (v.rankGeom / v.models).toFixed(3)), h('td', {}, (v.singular / v.models).toFixed(2)), h('td', {}, v.maxSingular),
        h('td', {}, (v.reducible / v.models).toFixed(2)), h('td', {}, v.maxReducible), h('td', {}, (v.rho / v.models).toFixed(2)), h('td', {}, fmt(v.supersingular)), h('td', {}, fmt(v.ordinary)), h('td', {}, fmt(v.torsion))); })))));
}

// ---------------------------------------------------------------------------------------
// How it was made, and how to reference
// ---------------------------------------------------------------------------------------

async function renderMethod() {
  const m = await getManifest();
  const para = (text) => h('p', {}, labelNode(text));
  view.replaceChildren(h('div', { class: 'prose' },
    h('h1', {}, 'How the census was made'),
    para('Each surface has a Weierstrass model \\(y^2 + a_1xy + a_3y = x^3 + a_2x^2 + a_4x + a_6\\) in \\(\\mathbf P(1,1,4,6)\\), where \\(a_i\\) is a binary form of degree \\(2i\\) in \\(s,t\\) over \\(\\mathbf F_2\\). Models are identified under \\(\\mathrm{GL}_2(\\mathbf F_2)\\) acting on \\((s,t)\\) and the changes \\(x \\mapsto x+q\\), \\(y \\mapsto y+px+r\\). A model with \\(\\Delta \\ne 0\\) that is minimal at every place is an elliptic K3 surface with a section.'),
    para('In characteristic 2 the change \\(x \\mapsto x + a_2\\) removes \\(a_2\\), which leaves 32 coefficient bits. The enumeration then follows the staged quotient and stabilizer method of Auel, Kulkarni, Petok and Weinbaum:'),
    h('p', {}, h('a', { href: 'https://arxiv.org/abs/2306.09908' }, 'A census of cubic fourfolds over F2, arXiv:2306.09908'), '. It finds the orbits of pairs ', T('(a_1,a_3)'), ', then the orbits of the affine action of each stabilizer on the remaining coordinates.'),
    para(`This gives ${fmt(m.models)} surfaces. The key of a surface is the 32 bits of its canonical representative: \\(a_1\\), \\(a_3\\), \\(a_4\\), \\(a_6\\), most significant first, each from \\(s^d\\) down to \\(t^d\\).`),
    h('h2', {}, 'What is computed'),
    para('For each surface, with generic fibre \\(E\\) over \\(\\mathbf F_2(T)\\), Magma computes the local data by Tate’s algorithm (LocalInformation), the L-function (LFunction) and the torsion (TorsionSubgroup). The rest follows from those:'),
    h('ul', {},
      h('li', {}, labelNode('\\(P_2(u) = (1-2u)^2 \\prod_v F_v(u)\\,L(E,u)\\), where \\(F_v\\) comes from the Frobenius action on the fibre components.')),
      h('li', {}, labelNode('The Picard numbers, read off from the inverse roots of \\(P_2\\) using the Tate conjecture.')),
      h('li', {}, labelNode('The cyclotomic part \\(\\prod_n \\Phi_n(2u)^{e_n}\\) of \\(P_2\\), and \\(d_{\\mathrm{NS}}\\), the least common multiple of the \\(n\\) that occur: Frobenius acts on \\(\\mathrm{NS}(X_{\\overline{\\mathbf F}_2})\\) with finite order, and its eigenvalues are the roots of unity \\(\\zeta\\) with \\(2\\zeta\\) an inverse root of \\(P_2\\), so \\(\\mathrm{NS}(X_{\\overline{\\mathbf F}_2})\\) is defined over \\(\\mathbf F_{2^d}\\) exactly when \\(d_{\\mathrm{NS}}\\) divides \\(d\\).')),
      h('li', {}, labelNode('The LMFDB label of the zeta function, as in the LMFDB’s table of motives of K3 type over finite fields.')),
      h('li', {}, labelNode('The height, from the 2-adic Newton polygon of \\(P_2\\), and \\(\\#\\mathrm{Br}(X)\\cdot|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\), from the Artin–Tate formula.')),
      h('li', {}, labelNode('The point counts \\(\\#X(\\mathbf F_{2^r})\\), from the zeta function.'))),
    ...(m.ns ? [
      h('h2', {}, labelNode('Néron–Severi lattices over \\(\\mathbf F_2\\)')),
      para('The lattice \\(\\mathrm{NS}(X_{\\mathbf F_2})\\) is generated by the zero section, a fibre, the Frobenius orbits of the fibre components that do not meet the zero section, and the sections. So it follows from a basis of the Mordell–Weil group \\(E(\\mathbf F_2(T))\\) together with the component that each section meets on each reducible fibre. The order of \\(\\mathrm{Br}(X)\\) then comes from the Artin–Tate formula.'),
      h('p', { id: 'ns-status' }, `A lattice is given for ${fmt(m.ns.exact)} of the ${fmt(m.models)} surfaces. For ${fmt(m.ns.open_basis)} the Mordell–Weil basis is not yet certified to be complete, and for ${fmt(m.ns.component_not_identified)} the components met by the sections could not be identified; these have a rank and a discriminant but no lattice. For ${fmt(m.ns.sha_open)} of them the order of the Brauer group is not settled, so only candidates for the discriminant are shown.`),
      para('Every lattice shown rests on the certificate that its sections generate the Mordell–Weil group; each surface’s page says which kind of certificate it has. When the site’s data is built, every Gram matrix is checked to be even, of rank \\(\\rho(X_{\\mathbf F_2})\\) and of determinant \\(\\pm|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\), with \\(\\#\\mathrm{Br}(X)\\cdot|\\mathrm{disc}\\,\\mathrm{NS}(X)|\\) equal to the Artin–Tate value above; every section is checked to lie on its curve, and every reducible fibre to lie over a zero of the discriminant. These checks do not repeat the proof that the sections generate.'),
      h('p', { id: 'ns-release' }, `Lattice data: release ${m.ns.release.slice(0, 7)}, engines ${m.ns.engines.map(e => e.slice(0, 7)).join(' and ')}, added ${m.ns.built}.`)] : []),
    h('h2', {}, 'Checks'),
    h('ul', {},
      h('li', {}, labelNode('The orbit counts agree with an independent Burnside count over all \\(2^{37}\\) models.')),
      h('li', {}, 'The minimality filter agrees with Magma’s Tate algorithm on all census representatives with a high discriminant valuation at a candidate place, and on 20,000 random others.'),
      h('li', {}, labelNode('Every row of this release has Euler number 24 by Ogg’s formula, and its stored \\(P_2\\) agrees with the one recomputed from \\(L\\) and the fibres when the site’s data is built. The Picard numbers are re-derived from \\(P_2\\) for every row, and surfaces with the same \\(P_2\\) agree on every invariant that \\(P_2\\) determines.'))),
    para('Not yet done: a comparison with an outside count, and the automorphism groups needed for a mass formula check.'),
    h('h2', {}, 'Status of this release'),
    h('p', { id: 'release-status' }, `${m.missing ? `${fmt(m.rows)} of ${fmt(m.models)} surfaces are present.` : `All ${fmt(m.models)} elliptic surfaces are present.`} Quasi-elliptic surfaces are not included yet. Data file: ${m.source}${m.release ? ` (release ${m.release})` : ''}, built ${m.built} from census commit ${m.censusCommit}.`),
    h('h2', {}, 'Code'),
    h('p', {}, h('a', { href: REPO }, 'The census repository'), ' has the enumeration (elliptic_fibration_orbits_f2.m), the minimality test (k3_minimality_f2.m), the invariants (functions_census.m) and the driver (run_census.m). Each surface’s page has a Magma snippet that reproduces it.')));
}

async function renderCite() {
  const m = await getManifest();
  const cite = `Elise Alvarez-Salazar, Asher Auel, Edgar Costa, Håvard Damm-Johnsen and Alvaro Gonzalez-Hernandez, Census of elliptic and quasielliptic K3 surfaces over F2, preview, ${m.built.slice(0, 4)}. ${location.origin}${location.pathname}`;
  view.replaceChildren(h('div', { class: 'prose' },
    h('h1', {}, 'How to reference'),
    h('p', { id: 'cite-warning' }, h('strong', {}, 'Please don’t cite this preview yet. '), m.missing ? 'The data is incomplete and may change. A release' : 'The data may still change. A release with a Zenodo DOI, and a paper, will follow.'),
    h('h2', {}, 'Draft citation'),
    h('pre', { id: 'citation', style: 'white-space:pre-wrap' }, cite),
    h('h2', {}, 'Referring to a surface'),
    h('p', {}, 'Each surface has a permanent key. Refer to it by key, together with the release, and link to its page. The key decodes to the equation with FibrationFromKeyF2 in the census code.'),
    h('h2', {}, 'Code and data'),
    h('p', {}, h('a', { href: REPO }, 'Census repository on GitHub'), '. Data file of this release: ', m.source, '.')));
}

// ---------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------

let routeToken = 0;
async function route() {
  const token = ++routeToken;
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, qs] = hash.split('?');
  const parts = path.split('/').filter(Boolean);
  const section = parts[0] || 'search';
  document.querySelectorAll('nav a').forEach(a => {
    if (a.dataset.nav === section || (section === 'surface' && a.dataset.nav === 'search')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  try {
    if (section === 'search') await renderSearch(parseHashParams(qs));
    else if (section === 'surface') await renderSurface(parts[1] || '', token);
    else if (section === 'zeta') await (parts[1] ? renderZeta(decodeURIComponent(parts[1])) : renderZetaList(parseHashParams(qs)));
    else if (section === 'stats') await renderStats();
    else if (section === 'method') await renderMethod();
    else if (section === 'cite') await renderCite();
    else view.replaceChildren(h('h1', {}, 'Page not found'), h('p', {}, h('a', { href: '#/search' }, 'Go to search')));
  } catch (err) {
    if (token !== routeToken) return;
    window.__censusLastError = String(err);
    view.replaceChildren(h('p', { class: 'error', role: 'alert' }, 'This page could not load: ' + (err.message || err)));
  }
  if (token === routeToken) window.scrollTo(0, 0);
}

async function start() {
  const m = await getManifest().catch(() => null);
  if (m && m.missing) document.getElementById('banner').textContent = `Preview: incomplete data, do not cite. ${fmt(m.rows)} of ${fmt(m.models)} surfaces are present.`;
  else if (m) document.getElementById('banner').textContent = 'Preview: do not cite yet.';
  document.getElementById('site-name').innerHTML = 'Census of elliptic and quasielliptic K3 surfaces over ' + tex('\\mathbf{F}_2');
  window.addEventListener('hashchange', route);
  route();
}
if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
