import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import katex from '../vendor/katex/katex.min.js';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url));

test('surface pages with delayed and failed lattice requests', { timeout: 15000 }, async t => {
  const { window } = new JSDOM(read('index.html'), { url: 'http://localhost/#/cite' });
  t.after(() => window.close());
  await once(window, 'load');
  const { document, location } = window;
  const find = selector => document.querySelector(selector);
  // Capture the hashchange handler so we can await individual navigations in any order.
  let route;
  const started = Promise.withResolvers();
  window.addEventListener = (type, fn) => { if (type === 'hashchange') route = fn; };
  window.scrollTo = () => started.resolve();
  const visit = key => {
    window.history.replaceState(null, '', '#/surface/' + key);
    return route();
  };

  const requested = Promise.withResolvers(), release = Promise.withResolvers();
  let attempts = 0;
  const fetch = async path => {
    if (path === 'data/ns/00000.json.gz') {
      requested.resolve();
      await release.promise;
    }
    if (path === 'data/ns/00001.json.gz' && ++attempts === 1) return new Response(null, { status: 503 });
    return new Response(read(path));
  };
  Object.assign(globalThis, { document, window, location, katex, fetch });
  // Load the browser module without starting the unrelated Tree-sitter WASM runtime.
  const hooks = registerHooks({
    load(url, context, next) {
      if (url === new URL('../js/magma-highlight.mjs', import.meta.url).href) {
        return { format: 'module', shortCircuit: true, source: 'export function highlightMagma() {}' };
      }
      if (url === new URL('../js/app.js', import.meta.url).href) return next(url, { ...context, format: 'module' });
      return next(url, context);
    },
  });
  t.after(() => hooks.deregister());
  await import('../js/app.js');
  await started.promise;

  await t.test('a late response cannot overwrite the current surface', async () => {
    const first = visit(4194816);
    await requested.promise;
    await visit(1073750272);
    assert.equal(find('#surface-title').textContent, 'Surface 1073750272');
    release.resolve();
    await first;
    assert.equal(find('#surface-title').textContent, 'Surface 1073750272');
    assert.match(find('#ns-magma').textContent, /^Q1 := E !/);
  });

  await t.test('the second free section leaves the polynomial P2 available', async () => {
    await visit(4194816);
    assert.match(find('#magma').textContent, /^P2 := /m);
    assert.match(find('#ns-magma').textContent, /^MW2 := E !/m);
    assert.doesNotMatch(find('#ns-magma').textContent, /^P2 := /m);
  });

  await t.test('the degree-two place distinguishes local and global Frobenius orbits', async () => {
    await visit(29368450);
    const fibres = find('#fibre-table');
    const row = [...fibres.tBodies[0].rows].find(r => r.cells[1].textContent === '2');
    assert.equal(row.cells[5].textContent, '1');
    assert.match(fibres.parentElement.nextElementSibling.textContent, /residue field/);
    assert.match(find('#ns-basis').textContent, /one Frobenius orbit of size 2/);
    assert.equal(find('.katex-error'), null);
  });

  await t.test('a transient error is visible and a second visit retries the shard', async () => {
    await visit(4548608);
    assert.ok(find('[role=alert]'));
    assert.equal(find('#ns-gram'), null);
    await visit(4548609);
    assert.ok(find('#ns-gram'));
    await visit(4548608);
    assert.ok(find('#ns-gram'));
    assert.equal(find('[role=alert]'), null);
    assert.equal(attempts, 2);
  });
});
