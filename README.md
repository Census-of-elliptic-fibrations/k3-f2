# Census website

The website of the [census of elliptic and quasielliptic K3 surfaces over F2](https://github.com/Census-of-elliptic-fibrations/Census-of-elliptic-and-quasi-elliptic-K3-surfaces-over-F2). This is a preview, so please do not cite it yet.

It is a static site. Searches run in the visitor's browser with [DuckDB-WASM](https://github.com/duckdb/duckdb-wasm), reading the Parquet files in `data/`.

## Try it locally

```
node tools/serve.mjs
```

Then open <http://localhost:8080/>. It needs an internet connection the first time, to fetch the search engine.

## Updating the data

The files in `data/` and `js/census_math.mjs` are generated. To rebuild them, run this in the census repository:

```
cd tools && npm install && cd ..
node tools/build_site_data.mjs <census.csv> <path to this folder>
```

The build stops if a row fails its checks.

The Néron–Severi lattices are added afterwards, by a script in this repository. It needs the folder of the NS tables (`scalars.jsonl.gz`, `exact.jsonl.gz`, `without-exact-gram.jsonl.gz`, `collection.json`):

```
cd tools && npm install && cd ..
node --max-old-space-size=8192 tools/build_ns_data.mjs <folder of the NS tables>
```

It takes about two minutes. It writes `data/ns/`, adds three columns to `data/surfaces.parquet`, and adds the Sha orders to `data/stats.json` and an `ns` entry to `data/manifest.json`. Run it again whenever the first build has been run, because that build rewrites those files without the lattice data.

The script prepares all four outputs in a fresh directory under `.build/`. If a row fails the checks listed at the top of the script, the previous outputs stay in place. Keep only generated lattice shards in `data/ns/`. The script replaces that directory as a whole.

## Tests

With Node.js 22.15 or later and the dependencies installed in `tools/`, run `npm test --prefix tools`. The build tests use a temporary one-row site. The surface tests use the checked-in census data.

## Layout

- `index.html`, `css/site.css`, `js/app.js`: the site.
- `js/census_math.mjs`: keys, fibres and the factors of P2; a copy from the census repository.
- `data/surfaces.parquet`, `data/fibres.parquet`: what the search reads.
- `data/zeta.parquet`: one row per zeta function that occurs, with its LMFDB label; what the zeta functions tab reads.
- `data/cyclotomic.parquet`: one row per cyclotomic factor of each zeta function, for the cyclotomic filters.
- `data/rows/`: 1000 surfaces per file, with the L-function, for browsing and surface pages.
- `data/ns/`: the Néron–Severi lattices over F2 of the same 1000 surfaces per file, gzipped JSON; a surface page loads one file. Places and sections are in the coordinate T = t/s of the site.
- `tools/build_ns_data.mjs`: builds `data/ns/` and the lattice columns of the search.
- `vendor/katex/`: KaTeX 0.16.11, for the mathematics.
- `js/magma-highlight.mjs`, `vendor/tree-sitter/`: Magma syntax highlighting, loaded on surface pages. Parser versions and rebuild instructions are in `vendor/tree-sitter/README.md`.
