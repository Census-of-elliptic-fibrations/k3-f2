// build_ns_data.mjs
//
// Adds the Neron-Severi lattices NS(X/F_2) to the website's data.  Run from the website folder,
// after the other data files have been built:
//
//     cd tools && npm install && cd ..
//     node --max-old-space-size=8192 tools/build_ns_data.mjs <folder of the NS tables>
//
// Input: the folder with scalars.jsonl.gz, exact.jsonl.gz, without-exact-gram.jsonl.gz and
// collection.json (their README describes the fields), and this site's data/rows/.
//
// Output, in data/:
//     ns/NNNNN.json.gz   the lattices of the surfaces of data/rows/NNNNN.csv; what a surface page loads
//     surfaces.parquet   rewritten with the columns sha_order, ns_disc and ns_known
//     stats.json         with the Sha orders and the lattice counts added
//     manifest.json      with the entry "ns": release, engines and counts
//
// It checks every row and stops if one fails:
//   - the keys are the keys of the site, and the rank is the site's rho(X/F_2);
//   - |disc NS| times the Sha order is the site's #Br |disc NS|;
//   - the Gram matrix is integral and even with the stated rank, and its determinant, computed
//     here, is (-1)^(rank-1) |disc NS|;
//   - the reducible fibres are those of the site, and the basis labels are O, F, the component
//     orbits of those fibres in order, then the sections;
//   - every section and torsion point lies on the Weierstrass model that the key decodes to;
//   - every reducible fibre lies over a zero of the discriminant of that model.
//
// The NS tables write places and sections in the coordinate u = s/t.  The site uses T = t/s, so
// they are converted here: a section (x, y) becomes (T^4 x(1/T), T^6 y(1/T)).

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DuckDBInstance } from '@duckdb/node-api';
import { decodeKey, parseFibres, isReducible } from '../js/census_math.mjs';

const [nsDir] = process.argv.slice(2);
if (!nsDir) throw new Error('usage: node tools/build_ns_data.mjs <folder of the NS tables>');
const site = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataDir = path.join(site, 'data');
const rowsDir = path.join(dataDir, 'rows');

let problems = 0;
const fail = (key, why) => { if (problems++ < 20) console.log('PROBLEM', key, why); };
const lines = (file) => readline.createInterface({ input: fs.createReadStream(path.join(nsDir, file)).pipe(zlib.createGunzip()), crlfDelay: Infinity });

// ---------------------------------------------------------------------------------------
// Arithmetic
// ---------------------------------------------------------------------------------------

function mul(a, b) {
  // The product in F_2[T].  Input: two BigInt, bit i the coefficient of T^i.  Output: a BigInt.
  let out = 0n;
  for (let i = 0n; b >> i; i++) if ((b >> i) & 1n) out ^= a << i;
  return out;
}

function formCode(monomials) {
  // A form of the model at s = 1.  Input: a list of [s exponent, t exponent].  Output: a BigInt.
  return monomials.reduce((n, [, e]) => n | (1n << BigInt(e)), 0n);
}

function onCurve(model, point) {
  // Whether a point lies on y^2 + a1 x y + a3 y = x^3 + a4 x + a6 over F_2(T).
  //   Input:  model, { a1, a3, a4, a6 } as BigInt; point, [x_num, x_den, y_num, y_den] as BigInt
  //   Output: a boolean
  const [xn, xd, yn, yd] = point;
  if (!xd || !yd) return false;
  const xd2 = mul(xd, xd), xd3 = mul(xd2, xd), yd2 = mul(yd, yd);
  const left = mul(mul(yn, yn), xd3) ^ mul(mul(model.a1, mul(xn, yn)), mul(xd2, yd)) ^ mul(mul(model.a3, yn), mul(xd3, yd));
  const right = mul(mul(mul(xn, xn), xn), yd2) ^ mul(mul(model.a4, xn), mul(xd2, yd2)) ^ mul(model.a6, mul(xd3, yd2));
  return left === right;
}

const degree = (a) => a.toString(2).length - 1;
function reverse(a) {
  // T^deg(a) a(1/T).  Input: a non-zero BigInt polynomial.  Output: a BigInt with constant term 1.
  let out = 0n;
  for (let i = 0n; a >> i; i++) out = (out << 1n) | ((a >> i) & 1n);
  return out;
}
function coordinateInT(num, den, weight) {
  // T^weight f(1/T) for f = num/den in u = s/t, in lowest terms.
  //   Input:  num, den, BigInt polynomials in u with den non-zero; weight, 4 for x and 6 for y
  //   Output: [numerator, denominator] as BigInt polynomials in T
  if (!num) return [0n, 1n];
  const e = BigInt(weight + degree(den) - degree(num));
  return e >= 0n ? [reverse(num) << e, reverse(den)] : [reverse(num), reverse(den) << -e];
}
function pointInT(point) {
  // A section in the coordinate T.  Input and output: [x_num, x_den, y_num, y_den] as BigInt.
  return [...coordinateInT(point[0], point[1], 4), ...coordinateInT(point[2], point[3], 6)];
}
function placeInT(place) {
  // A place of F_2(u) as a place of F_2(T), T = 1/u.
  //   Input:  'inf' (t = 0) or the code of an irreducible polynomial in u, as a string
  //   Output: 'inf' (s = 0) or the code of the polynomial in T, as a string
  if (place === 'inf') return '2';
  return place === '2' ? 'inf' : String(reverse(BigInt(place)));
}
function remainder(a, b) {
  // a modulo b in F_2[T].  Input: BigInt polynomials, b non-zero.  Output: a BigInt.
  const db = degree(b);
  while (a && degree(a) >= db) a ^= b << BigInt(degree(a) - db);
  return a;
}
function discriminant(m) {
  // The discriminant a1^4 (a1^2 a6 + a1 a3 a4 + a4^2) + a3^4 + a1^3 a3^3 of a model with a2 = 0
  // in characteristic 2.  Input: { a1, a3, a4, a6 } as BigInt.  Output: a BigInt.
  const sq = (a) => mul(a, a), a1c = mul(sq(m.a1), m.a1), a3c = mul(sq(m.a3), m.a3);
  const b8 = mul(sq(m.a1), m.a6) ^ mul(mul(m.a1, m.a3), m.a4) ^ sq(m.a4);
  return mul(sq(sq(m.a1)), b8) ^ sq(sq(m.a3)) ^ mul(a1c, a3c);
}

function determinant(n, upper) {
  // The determinant of a symmetric integer matrix, by fraction-free elimination.
  //   Input:  n, its size; upper, its upper triangle row by row as BigInt
  //   Output: a BigInt
  const m = Array.from({ length: n }, () => new Array(n));
  let p = 0;
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) m[i][j] = m[j][i] = upper[p++];
  let sign = 1n, prev = 1n;
  for (let k = 0; k < n - 1; k++) {
    if (m[k][k] === 0n) {
      const swap = m.findIndex((row, i) => i > k && row[k] !== 0n);
      if (swap < 0) return 0n;
      [m[k], m[swap]] = [m[swap], m[k]]; sign = -sign;
    }
    for (let i = k + 1; i < n; i++) for (let j = k + 1; j < n; j++) m[i][j] = (m[i][j] * m[k][k] - m[i][k] * m[k][j]) / prev;
    prev = m[k][k];
  }
  return n ? sign * m[n - 1][n - 1] : 1n;
}

// ---------------------------------------------------------------------------------------
// The scalar table: rank, Sha order and discriminant of every surface
// ---------------------------------------------------------------------------------------

const collection = JSON.parse(fs.readFileSync(path.join(nsDir, 'collection.json'), 'utf8'));
const scalars = new Map();      // key -> { rho, sha, disc, candidates }
for await (const line of lines('scalars.jsonl.gz')) {
  if (!line) continue;
  const r = JSON.parse(line);
  scalars.set(Number(r.key), { rho: r.rho, sha: r.sha_order === null ? null : Number(r.sha_order),
    disc: r.abs_discriminant === null ? null : Number(r.abs_discriminant), candidates: r.discriminants.map(Number) });
}
console.log('scalar rows:', scalars.size);

const reasons = new Map();      // key -> why there is no lattice
for await (const line of lines('without-exact-gram.jsonl.gz')) {
  if (!line) continue;
  const r = JSON.parse(line);
  reasons.set(Number(r.key), r.reason);
}

// ---------------------------------------------------------------------------------------
// The lattices: one compact record per surface, checked
// ---------------------------------------------------------------------------------------

const engines = collection.engine_commits;
const lattices = new Map();     // key -> { text, fibres }; fibres is checked against the site below
const certified = new Map();    // how the Mordell-Weil basis was certified -> surfaces
let sections = 0, glued = 0;
for await (const line of lines('exact.jsonl.gz')) {
  if (!line) continue;
  const r = JSON.parse(line);
  const key = Number(r.key), sc = scalars.get(key);
  if (!sc) { fail(r.key, 'has a lattice but no scalar row'); continue; }
  if (lattices.has(key)) fail(r.key, 'has two lattices');
  const n = r.gram.dimension, upper = r.gram.upper.map(BigInt);
  if (n !== r.rank || n !== sc.rho || upper.length !== n * (n + 1) / 2) fail(r.key, 'rank or size of the Gram matrix');
  let p = 0;
  for (let i = 0; i < n; i++) { if (upper[p] % 2n) fail(r.key, 'odd diagonal entry'); p += n - i; }
  const det = determinant(n, upper);
  if (sc.disc === null || det !== BigInt(n % 2 ? sc.disc : -sc.disc) || String(det) !== r.determinant) fail(r.key, `determinant ${det} against discriminant ${sc.disc}`);

  const labels = ['O', 'F'];
  r.fibres.forEach((f, i) => f.orbits.forEach((_, j) => labels.push(`Theta(${i + 1},${j + 1})`)));
  r.release_basis.basis.forEach((_, i) => labels.push(`P${i + 1}`));
  if (labels.join() !== r.basis_labels.join()) fail(r.key, 'unexpected basis labels');

  const d = decodeKey(key);
  const model = { a1: formCode(d.a1), a3: formCode(d.a3), a4: formCode(d.a4), a6: formCode(d.a6) };
  const torsion = r.release_basis.torsion_points.filter(pt => pt.length);
  const inT = (pts) => pts.map(pt => {
    const q = pt.length === 4 ? pointInT(pt.map(BigInt)) : [0n, 0n, 0n, 0n];
    if (!onCurve(model, q)) fail(r.key, 'a section is not on the model of the key');
    sections++;
    return q.map(String);
  });
  const basis = inT(r.release_basis.basis), torsionT = inT(torsion);
  const delta = discriminant(model);
  const places = r.fibres.map(f => placeInT(f.place));
  r.fibres.forEach((f, i) => {
    const at = places[i] === 'inf' ? degree(delta) < 24 : degree(BigInt(places[i])) === f.degree && remainder(delta, BigInt(places[i])) === 0n;
    if (!at) fail(r.key, 'a reducible fibre is not over a zero of the discriminant');
  });
  if (Number(r.gluing_index) !== torsion.length + 1) fail(r.key, 'the index is not the order of the torsion');

  const identity = r.basis_change.every((row, i) => row.every((x, j) => x === (i === j ? '1' : '0')));
  if (identity !== (r.gluing_index === '1')) fail(r.key, 'basis change against the index');
  if (!identity) glued++;
  const engine = engines.indexOf(r.engine_commit);
  if (engine < 0) fail(r.key, 'unknown engine');
  const method = r.release_basis.certification_method;
  certified.set(method, (certified.get(method) || 0) + 1);

  // g: upper triangle of the Gram matrix.  f: [place, degree, Kodaira type, orbit sizes] of each
  // reducible fibre.  P, t: the sections and the non-zero torsion points, in T.  B: the basis in the
  // divisors, when it is not the divisors themselves.  c: certification of the sections.  e: engine.
  const rec = { g: upper.map(Number), f: r.fibres.map((f, i) => [places[i], f.degree, f.kodaira, f.orbits.map(o => o.filter(x => x === '1').length)]),
                P: basis, c: method, e: engine };
  if (torsion.length) rec.t = torsionT;
  if (!identity) rec.B = r.basis_change;
  lattices.set(key, { text: JSON.stringify(rec), fibres: r.fibres.map(f => `${f.degree}:${f.kodaira}`).sort().join() });
  if (lattices.size % 200000 === 0) console.log(lattices.size, 'lattices');
}
console.log('lattices:', lattices.size, ' sections checked on their curves:', sections, ' with a glued basis:', glued);

// ---------------------------------------------------------------------------------------
// One file per row file of the site, and the columns for the search
// ---------------------------------------------------------------------------------------

async function stage(tmpDir) {
  const outDir = path.join(tmpDir, 'ns');
  fs.mkdirSync(outDir);
  const firstKeys = JSON.parse(fs.readFileSync(path.join(rowsDir, 'index.json'), 'utf8'));
  const tsv = path.join(tmpDir, 'ns.tsv');
  const sha = new Map();
  const counts = { exact: 0, open_basis: 0, component_not_identified: 0, sha_open: 0 };
  let seen = 0, bytes = 0;
  for (let i = 0; i < firstKeys.length; i++) {
    const name = String(i).padStart(5, '0');
    const out = {};
    let searchRows = '';
    for (const line of fs.readFileSync(path.join(rowsDir, name + '.csv'), 'utf8').trim().split('\n')) {
      const c = line.split(',');
      const key = Number(c[0]), sc = scalars.get(key);
      if (!sc) { fail(c[0], 'is on the site but has no scalar row'); continue; }
      seen++;
      if (sc.rho !== Number(c[8])) fail(c[0], 'rank differs from rho(X/F_2) of the site');
      const brDisc = Number(c[11]);
      if (sc.sha !== null ? sc.sha * sc.disc !== brDisc : !sc.candidates.every(x => brDisc % x === 0)) fail(c[0], 'discriminant times Sha order differs from the site');
      const lattice = lattices.get(key), why = reasons.get(key);
      if (!lattice === !why) fail(c[0], 'must have either a lattice or a reason for its absence');
      const head = `"s":${sc.sha},"d":${sc.disc}`;
      if (lattice) {
        const fibres = parseFibres(c[3]).filter(f => isReducible(f.type)).map(f => `${f.deg}:${f.type}`).sort().join();
        if (fibres !== lattice.fibres) fail(c[0], `reducible fibres ${lattice.fibres} against ${fibres} on the site`);
        out[key] = `{${head},${lattice.text.slice(1)}`;
        counts.exact++;
      } else {
        out[key] = `{${head},"why":"${why}"${sc.disc === null ? `,"dc":${JSON.stringify(sc.candidates)}` : ''}}`;
        counts[why]++;
      }
      if (sc.sha === null) counts.sha_open++; else sha.set(sc.sha, (sha.get(sc.sha) || 0) + 1);
      searchRows += [key, sc.sha ?? '', sc.disc ?? '', lattice ? 'true' : 'false'].join('\t') + '\n';
    }
    fs.appendFileSync(tsv, searchRows);
    const body = '{' + Object.entries(out).map(([k, v]) => `"${k}":${v}`).join(',') + '}';
    const packed = zlib.gzipSync(body, { level: 9 });
    bytes += packed.length;
    fs.writeFileSync(path.join(outDir, name + '.json.gz'), packed);
  }
  if (seen !== scalars.size) fail('-', `${seen} surfaces on the site against ${scalars.size} scalar rows`);
  for (const [name, n] of [['exact', collection.counts.exact], ['open_basis', collection.counts['reason:open_basis']],
                           ['component_not_identified', collection.counts['reason:component_not_identified']], ['sha_open', collection.counts.sha_open_candidates]]) {
    if (counts[name] !== n) fail('-', `${counts[name]} rows of kind ${name}, where collection.json has ${n}`);
  }
  console.log('surfaces:', seen, counts, ' problems:', problems);
  if (problems) throw new Error('stopping: fix the problems above before publishing');

  // ---------------------------------------------------------------------------------------
  // The search table, statistics and manifest
  // ---------------------------------------------------------------------------------------

  const db = await DuckDBInstance.create(':memory:');
  const con = await db.connect();
  const slash = (f) => f.replace(/\\/g, '/');
  const surfaces = slash(path.join(dataDir, 'surfaces.parquet')), next = slash(path.join(tmpDir, 'surfaces.parquet'));
  const added = ['sha_order', 'ns_disc', 'ns_known'];
  const have = (await (await con.runAndReadAll(`DESCRIBE SELECT * FROM '${surfaces}'`)).getRowObjects()).map(r => r.column_name);
  const old = added.filter(c => have.includes(c));
  await con.run(`COPY (SELECT s.* ${old.length ? `EXCLUDE (${old.join(', ')})` : ''}, n.sha_order, n.ns_disc, n.ns_known
    FROM '${surfaces}' s JOIN read_csv('${slash(tsv)}', delim='\t', header=false, quote='', auto_detect=false, columns={
      'key':'UINTEGER','sha_order':'USMALLINT','ns_disc':'UINTEGER','ns_known':'BOOLEAN'}) n USING (key)
    ORDER BY key) TO '${next}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 50000)`);
  const written = Number((await (await con.runAndReadAll(`SELECT COUNT(*) AS n FROM '${next}'`)).getRowObjects())[0].n);
  if (written !== seen) throw new Error(`the new search table has ${written} rows, not ${seen}`);

  const stats = JSON.parse(fs.readFileSync(path.join(dataDir, 'stats.json'), 'utf8'));
  stats.sha = [...sha].sort((x, y) => x[0] - y[0]);
  fs.writeFileSync(path.join(tmpDir, 'stats.json'), JSON.stringify(stats));

  const manifest = JSON.parse(fs.readFileSync(path.join(dataDir, 'manifest.json'), 'utf8'));
  const mb = (n) => Math.round(n / 1e5) / 10;
  manifest.sizesMB.surfaces = mb(fs.statSync(next).size);
  manifest.ns = { release: collection.release.release_commit, engines, ...counts,
    certified: Object.fromEntries([...certified].sort()), sizeMB: mb(bytes), built: new Date().toISOString().slice(0, 10) };
  fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(manifest, null, 1));
  return { files: firstKeys.length, size: mb(bytes), surfaces: manifest.sizesMB.surfaces };
}

// Keep the old outputs until all four replacements are in place. Reverse the moves
// on failure, retaining the backups for manual recovery if a restore itself fails.
const buildDir = path.join(site, '.build');
fs.mkdirSync(buildDir, { recursive: true });
const tmpDir = fs.mkdtempSync(path.join(buildDir, 'ns-'));
const moves = [];
function move(from, to) {
  fs.renameSync(from, to);
  moves.push([from, to]);
}

let keepBackups = false;
try {
  const result = await stage(tmpDir);
  const previous = path.join(tmpDir, 'previous');
  fs.mkdirSync(previous);
  const ns = path.join(dataDir, 'ns');
  if (fs.existsSync(ns) && fs.readdirSync(ns, { withFileTypes: true }).some(f => !f.isFile() || !/^\d{5}\.json\.gz$/.test(f.name))) {
    throw new Error('refusing to replace data/ns because it contains files other than lattice shards');
  }
  for (const name of ['ns', 'surfaces.parquet', 'stats.json', 'manifest.json']) {
    const dest = path.join(dataDir, name);
    if (fs.existsSync(dest)) move(dest, path.join(previous, name));
    move(path.join(tmpDir, name), dest);
  }
  console.log('lattice files:', result.files, `(${result.size} MB)`, ' surfaces.parquet:', result.surfaces, 'MB');
} catch (error) {
  for (const [from, to] of moves.reverse()) {
    try {
      fs.renameSync(to, from);
    } catch (restoreError) {
      keepBackups = true;
      console.error('Could not restore', from, 'from', to, restoreError);
    }
  }
  throw error;
} finally {
  if (!keepBackups) fs.rmSync(tmpDir, { recursive: true });
}
