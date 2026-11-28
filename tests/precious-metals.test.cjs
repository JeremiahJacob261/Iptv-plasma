const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('../exchange/node_modules/jsdom');

const brandScript = fs.readFileSync(path.join(__dirname, '../dist/brand.js'), 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('public insights render article text safely and link to a dedicated article route', async () => {
  const html = '<!doctype html><body><div id="pm-post-list" class="pm-post-grid"></div></body>';
  const dom = new JSDOM(html, { url: 'https://plasmax.test/precious-metals/', runScripts: 'outside-only' });
  dom.window.fetch = async () => ({ ok: true, json: async () => ({ posts: [{ slug: 'gold-basics', title: '<img src=x onerror=alert(1)> Gold guide', content: 'First paragraph.\n\nSecond paragraph.', publishedAt: '2026-11-27T00:00:00Z' }] }) });
  try {
    dom.window.eval(fs.readFileSync(path.join(__dirname, '../dist/precious-blog.js'), 'utf8'));
    await tick();
    assert.equal(dom.window.document.querySelectorAll('#pm-post-list img').length, 0);
    assert.equal(dom.window.document.querySelector('#pm-post-list a').getAttribute('href'), '/market-blog/gold-basics');
    assert.match(dom.window.document.querySelector('#pm-post-list h3').textContent, /<img/);
  } finally { dom.window.close(); }
});


test('shared navigation links to Market and Market Blog alongside Exchange', () => {
  const html = '<!doctype html><html><head></head><body class="pm-page"><header class="pm-header"></header><main></main></body></html>';
  const dom = new JSDOM(html, { url: 'https://plasmax.test/market-blog/', runScripts: 'outside-only' });
  try {
    dom.window.eval(brandScript);
    const nav = dom.window.document.querySelector('#plasma-public-header nav[aria-label="Main navigation"]');
    const links = [...nav.querySelectorAll('a')].map(link => link.textContent.trim()).filter(Boolean);
    assert.ok(links.includes('Exchange'));
    assert.deepEqual(links.slice(0, 3), ['Exchange', 'Market', 'Market Blog']);
    assert.equal(nav.querySelector('a[href="/market-blog/"]')?.getAttribute('aria-current'), 'page');
    assert.equal(dom.window.document.querySelectorAll('.pm-header').length, 0);
  } finally { dom.window.close(); }
});
