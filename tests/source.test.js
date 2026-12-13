/*
 * Integration checks for the source package, using only Node.js built-ins.
 * These check HTML/JavaScript wiring and packaging; they do not replace
 * interactive testing in a browser.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const project = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(project, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(project, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(project, 'styles.css'), 'utf8');

// This project uses quoted HTML attributes, so no HTML parsing dependency is
// needed to check references in the authored markup.
function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*(["'])(.*?)\2/g)].map(match => [match[1], match[3]]));
}
function tags(source, name) {
  return [...source.matchAll(new RegExp('<' + name + '\\b[^>]*>', 'gi'))].map(match => attributes(match[0]));
}
function allIds(source) {
  return [...source.matchAll(/\bid\s*=\s*(["'])(.*?)\1/g)].map(match => match[2]);
}
function scripts(source) {
  return [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map(match => ({ attributes: attributes(match[1]), code: match[2] }));
}

const ids = new Set(allIds(html));

test('HTML IDs are unique and explicit labels point to existing controls', () => {
  const list = allIds(html);
  assert.equal(ids.size, list.length, 'Duplicate IDs would break form and navigation targets.');
  const controls = new Set(['input', 'select', 'textarea'].flatMap(name => tags(html, name)).map(tag => tag.id).filter(Boolean));
  for (const label of tags(html, 'label').filter(tag => tag.for)) {
    assert.ok(controls.has(label.for), `Label points to a missing control: ${label.for}`);
  }
  for (const element of [...tags(html, 'dialog'), ...tags(html, 'section')]) {
    for (const id of (element['aria-labelledby'] || '').split(/\s+/).filter(Boolean)) {
      assert.ok(ids.has(id), `Accessible name target is missing: ${id}`);
    }
  }
});

test('JavaScript direct element references and local SVG icons resolve', () => {
  for (const match of app.matchAll(/\$\(\s*(["'])([a-z][a-z0-9-]*)\1\s*\)/g)) {
    assert.ok(ids.has(match[2]), `JavaScript references a missing element: ${match[2]}`);
  }
  for (const use of tags(html, 'use')) {
    assert.ok(use.href?.startsWith('#'), 'SVG icons must be local to the document.');
    assert.ok(ids.has(use.href.slice(1)), `Missing SVG symbol: ${use.href}`);
  }
});

test('Navigation destinations exist and authored action buttons have handlers', () => {
  const navigation = tags(html, 'a').filter(tag => tag['data-view']);
  assert.ok(navigation.length > 0, 'The website must expose its page navigation.');
  for (const link of navigation) {
    assert.equal(link.href, '#' + link['data-view']);
    assert.ok(ids.has('view-' + link['data-view']), `Missing page section: ${link['data-view']}`);
  }
  const handlers = new Set([...app.matchAll(/case\s+(["'])([a-z-]+)\1\s*:/g)].map(match => match[2]));
  const actions = tags(html, 'button').map(tag => tag['data-action']).filter(Boolean);
  for (const action of actions) assert.ok(handlers.has(action), `Button action has no handler: ${action}`);
});

test('The source website uses existing local assets in dependency order', () => {
  const scriptList = scripts(html);
  const scriptPaths = scriptList.map(script => script.attributes.src).filter(Boolean);
  assert.ok(scriptPaths.indexOf('ledger.js') >= 0, 'The accounting engine must be loaded.');
  assert.ok(scriptPaths.indexOf('app.js') > scriptPaths.indexOf('ledger.js'), 'The accounting engine must load before the interface.');
  const assets = [...scriptPaths, ...tags(html, 'link').filter(tag => tag.rel === 'stylesheet').map(tag => tag.href)];
  for (const asset of assets) {
    assert.ok(!/^(?:[a-z]+:)?\/\//i.test(asset), `Unexpected network asset: ${asset}`);
    assert.ok(fs.existsSync(path.join(project, asset)), `Missing local asset: ${asset}`);
  }
  assert.ok(!/@import\b/i.test(css), 'The stylesheet must not require an external stylesheet.');
  assert.ok(!/url\(\s*["']?https?:/i.test(css), 'The stylesheet must not depend on network assets.');
});

test('Both JavaScript source files are syntactically valid', () => {
  for (const filename of ['ledger.js', 'app.js']) {
    assert.doesNotThrow(() => new vm.Script(fs.readFileSync(path.join(project, filename), 'utf8'), { filename }));
  }
});

test('The standalone website includes its own styles and valid scripts', () => {
  const standalonePath = path.join(project, 'Hostel-Khata.html');
  assert.ok(fs.existsSync(standalonePath), 'Generate the standalone HTML before running the complete package checks.');
  const standalone = fs.readFileSync(standalonePath, 'utf8');
  assert.equal((standalone.match(/<!doctype\s+html>/gi) || []).length, 1, 'The standalone file must contain one complete document.');
  assert.ok(/<style\b[^>]*>[\s\S]+?<\/style>/i.test(standalone), 'Inline CSS is missing.');
  assert.equal(tags(standalone, 'link').filter(tag => tag.rel === 'stylesheet').length, 0, 'Standalone CSS must not reference another file.');
  const inlineScripts = scripts(standalone);
  assert.ok(inlineScripts.length > 0, 'The standalone app needs its inline JavaScript.');
  for (const [index, script] of inlineScripts.entries()) {
    assert.equal(script.attributes.src, undefined, 'Standalone JavaScript must not reference another file.');
    assert.doesNotThrow(() => new vm.Script(script.code, { filename: `standalone-script-${index + 1}.js` }));
  }
  const standaloneIds = new Set(allIds(standalone));
  for (const view of tags(html, 'a').filter(tag => tag['data-view'])) {
    assert.ok(standaloneIds.has('view-' + view['data-view']), `Standalone page is missing: ${view['data-view']}`);
  }
});
