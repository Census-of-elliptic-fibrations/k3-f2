import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { DuckDBInstance } from '@duckdb/node-api';

// Run the actual CLI on a one-row site. Keep it under tools so it can resolve DuckDB.
async function fixture(t) {
  const root = fs.mkdtempSync(path.join(import.meta.dirname, 'test-ns-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const file = name => path.join(root, name);
  for (const dir of ['tools', 'js', 'data/rows', 'data/ns', '.build/input', '.build/highlighting']) {
    fs.mkdirSync(file(dir), { recursive: true });
  }
  for (const name of ['tools/build_ns_data.mjs', 'js/census_math.mjs']) {
    fs.copyFileSync(new URL('../' + name, import.meta.url), file(name));
  }
  fs.writeFileSync(file('data/rows/index.json'), '[4194432]');
  fs.writeFileSync(file('data/rows/00000.csv'), fs.readFileSync(new URL('../data/rows/00000.csv', import.meta.url), 'utf8').split('\n')[0]);
  fs.writeFileSync(file('data/ns/00000.json.gz'), gzipSync('{}'));
  fs.writeFileSync(file('data/stats.json'), '{}');
  fs.writeFileSync(file('data/manifest.json'), '{"sizesMB":{}}');
  fs.writeFileSync(file('.build/highlighting/keep'), 'unrelated');
  const db = await DuckDBInstance.create(':memory:');
  const con = await db.connect();
  const parquet = file('data/surfaces.parquet').replaceAll("'", "''");
  await con.run(`COPY (SELECT 4194432::UINTEGER AS key) TO '${parquet}' (FORMAT PARQUET)`);
  t.after(() => { con.closeSync(); db.closeSync(); });

  fs.writeFileSync(file('.build/input/collection.json'), JSON.stringify({
    engine_commits: [], release: { release_commit: 'test' },
    counts: { exact: 0, 'reason:open_basis': 1, 'reason:component_not_identified': 0, sha_open_candidates: 0 },
  }));
  const table = (name, row) => fs.writeFileSync(file(`.build/input/${name}.jsonl.gz`), gzipSync(row ? JSON.stringify(row) + '\n' : ''));
  table('exact');
  table('without-exact-gram', { key: 4194432, reason: 'open_basis' });
  const scalar = disc => table('scalars', { key: 4194432, rho: 10, sha_order: 1, abs_discriminant: disc, discriminants: [disc] });
  scalar(1);
  const run = (input = '.build/input', args = []) => spawnSync(process.execPath, [...args, 'tools/build_ns_data.mjs', input], { cwd: root, encoding: 'utf8' });
  const outputs = () => ['ns/00000.json.gz', 'surfaces.parquet', 'stats.json', 'manifest.json'].map(name => fs.readFileSync(file('data/' + name)));
  return { file, scalar, run, outputs, con, parquet };
}

test('missing inputs and rejected rows leave the previous release intact', async t => {
  const { file, scalar, run, outputs } = await fixture(t);
  const before = outputs();
  assert.match(run('missing').stderr, /ENOENT/);
  assert.deepEqual(outputs(), before);
  scalar(4);
  assert.match(run().stderr, /fix the problems above/);
  assert.deepEqual(outputs(), before);
  assert.deepEqual(fs.readdirSync(file('.build')).sort(), ['highlighting', 'input']);
});

test('a failure during publication rolls back earlier moves', async t => {
  const { file, run, outputs } = await fixture(t);
  const before = outputs();
  fs.writeFileSync(file('fail.mjs'), `
    import fs from 'node:fs';
    import path from 'node:path';
    const rename = fs.renameSync;
    fs.renameSync = (src, dest) => {
      if (dest === path.resolve('data/stats.json') && path.basename(path.dirname(src)) !== 'previous') throw Error('simulated failure');
      rename(src, dest);
    };
  `);
  assert.match(run('.build/input', ['--import', './fail.mjs']).stderr, /simulated failure/);
  assert.deepEqual(outputs(), before);
});

test('replacing the shard directory cannot discard unrelated files', async t => {
  const { file, run, outputs } = await fixture(t);
  const before = outputs();
  fs.writeFileSync(file('data/ns/notes.txt'), 'keep');
  assert.match(run().stderr, /refusing to replace data\/ns/);
  assert.equal(fs.readFileSync(file('data/ns/notes.txt'), 'utf8'), 'keep');
  assert.deepEqual(outputs(), before);
});

test('a successful rebuild replaces all outputs and preserves shared build files', async t => {
  const { file, run, outputs, con, parquet } = await fixture(t);
  for (let i = 0; i < 2; i++) {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const [shard, , stats, manifest] = outputs();
    assert.deepEqual(JSON.parse(gunzipSync(shard))[4194432], { s: 1, d: 1, why: 'open_basis' });
    assert.deepEqual(JSON.parse(stats).sha, [[1, 1]]);
    assert.equal(JSON.parse(manifest).ns.open_basis, 1);
    assert.equal(fs.readFileSync(file('.build/highlighting/keep'), 'utf8'), 'unrelated');
    assert.deepEqual(fs.readdirSync(file('.build')).sort(), ['highlighting', 'input']);
  }
  const rows = (await con.runAndReadAll(`SELECT * FROM '${parquet}'`)).getRowObjects();
  assert.deepEqual(rows, [{ key: 4194432, sha_order: 1, ns_disc: 1, ns_known: false }]);
});
