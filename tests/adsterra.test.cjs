const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const config = JSON.parse(readFileSync('data/site-config.json', 'utf8'));
const runtime = readFileSync('dist/adsterra.js', 'utf8');
const html = (route) => readFileSync(`dist/${route ? route + '/' : ''}index.html`, 'utf8');

test('generated pages only load the configured provider on eligible routes', () => {
  for (const route of ['', 'iptv-player', 'x', 'twitch', 'how-to-get-iptv']) {
    const page = html(route);
    assert.equal((page.match(/src="\/adsterra\.js"/g) || []).length, 1);
    assert.equal((page.match(/https:\/\/abscloud\.org\/1\//g) || []).length, route ? 0 : 1);
    assert.doesNotMatch(page, /hilltop\.js|admired-raise\.com/);
  }
  assert.doesNotMatch(html('privacy-policy'), /adsterra\.js|abscloud\.org/);
});

test('the banner waits for the viewport and initializes one isolated 320×50 unit', () => {
  const dom = new JSDOM('<section id="section-70-529"></section><script id="plasma-config" type="application/json"></script>', {
    url: 'https://example.com/',
    runScripts: 'outside-only',
  });
  const { window } = dom;
  try {
    window.document.querySelector('#plasma-config').textContent = JSON.stringify(config);
    Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 390 });
    let update;
    window.IntersectionObserver = class {
      constructor(callback) { update = callback; }
      observe() {}
    };
    window.eval(runtime);
    const slot = window.document.querySelector('.adsterra-slot');
    assert.equal(slot.getAttribute('aria-label'), 'Advertisement');
    assert.equal(slot.querySelector('iframe'), null);
    assert.equal(slot.querySelector('a').href, config.advertising.smartLink);
    assert.match(slot.querySelector('a').rel, /sponsored/);
    update([{ isIntersecting: true }]);
    const frame = slot.querySelector('iframe');
    assert.ok(frame.srcdoc.includes(config.advertising.bannerKeys['320x50']));
    assert.ok(frame.srcdoc.includes('data-cfasync="false"'));
    assert.equal(frame.getAttribute('width'), '320');
    assert.equal(frame.getAttribute('height'), '50');
    update([{ isIntersecting: false }]);
    update([{ isIntersecting: true }]);
    assert.deepEqual([...slot.querySelectorAll('iframe')], [frame]);
  } finally {
    window.close();
  }
});
