'use strict';

(() => {
  if (document.documentElement.dataset.plasmaAdsMounted === 'true') return;
  document.documentElement.dataset.plasmaAdsMounted = 'true';
  const ads = {
    "bannerKeys": {
      "300x250": "dadf20c9f4bdd3f534ad6d79b3f0ce31",
      "160x300": "b014e0d324909e26c6ea10597c832d3a",
      "160x600": "ad28678d93716f4ec1cf5adfe98e2419",
      "728x90": "5283d8af51181cc781c046e13d5dd4d5",
      "320x50": "4e7c9d4879937b51d6b888783ff7ae59"
    },
    "smartLink": "https://araplhn.org/4/20541159ee7e07f2994363afd757b1a9"
  };

  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/ads.css';
  document.head.append(style);

  const path = location.pathname.replace(/\/+$/, '') || '/';
  const player = document.querySelector('#watch-player');
  const videoPane = player?.querySelector('.video-pane');
  const isWatch = (path === '/' || path === '/iptv-player') && videoPane;
  const isSocial = path === '/x' || path === '/twitch';
  const isGuide = document.querySelector('meta[property="article:published_time"]');
  const intro = isGuide && [...document.querySelectorAll('.ct-inner-content > p')]
    .find(paragraph => paragraph.textContent.trim().length >= 60);
  const anchor = path === '/' ? document.querySelector('#section-70-529')
    : isSocial ? document.querySelector('.social-actions') : intro;
  if (!isWatch && !anchor) return;

  const slot = document.createElement('aside');
  slot.className = 'adsterra-slot';
  slot.setAttribute('aria-label', 'Advertisement');

  const label = document.createElement('span');
  label.className = 'adsterra-label';
  label.textContent = 'Advertisement';

  if (isWatch) {
    slot.classList.add('adsterra-watch');
    videoPane.append(slot);
  } else {
    if (isSocial) slot.classList.add('adsterra-social');
    anchor.after(slot);
  }

  let sponsor;
  if (path === '/' && /^https:\/\/araplhn\.org\/4\/[a-f0-9]{32}$/.test(ads.smartLink)) {
    sponsor = document.createElement('a');
    sponsor.className = 'adsterra-sponsor';
    sponsor.href = ads.smartLink;
    sponsor.textContent = 'Visit sponsor';
    sponsor.target = '_blank';
    sponsor.rel = 'sponsored noopener noreferrer';
    slot.append(label, sponsor);
  }

  function selectFormat() {
    const width = slot.clientWidth;
    if (!isGuide && width >= 728) return '728x90';
    if (!isGuide && width >= 320) return '320x50';
    if (width >= 300) return '300x250';
    return '';
  }

  let nearViewport = false;
  let activeFormat;
  let frame;

  function renderBanner() {
    if (!nearViewport) return;
    const format = selectFormat();
    if (format === activeFormat) return;
    activeFormat = format;
    frame?.remove();
    frame = null;
    const key = ads.bannerKeys?.[format];
    if (!/^[a-f0-9]{32}$/.test(key ?? '')) {
      if (!sponsor) label.remove();
      return;
    }

    const [width, height] = format.split('x').map(Number);
    const options = { key, format: 'iframe', height, width, params: {} };
    frame = document.createElement('iframe');
    frame.className = 'adsterra-frame';
    frame.title = 'Advertisement';
    frame.width = width;
    frame.height = height;
    frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');

    // Each frame has its own atOptions global and parser for the vendor tag.
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}</style>
</head><body><script>window.atOptions = ${JSON.stringify(options)};</script>
<script data-cfasync="false" src="https://bauval.org/22/${key}" onerror="parent.postMessage('plasmax-banner-error','*')"></script>
</body></html>`;
    slot.replaceChildren(...(sponsor ? [label, frame, sponsor] : [label, frame]));
  }

  window.addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow || event.data !== 'plasmax-banner-error') return;
    frame.remove();
    frame = null;
    if (!sponsor) label.remove();
  });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      nearViewport = entries.some(entry => entry.isIntersecting);
      renderBanner();
    }, { rootMargin: '180px' });
    observer.observe(slot);
    window.addEventListener('resize', renderBanner);
  } else {
    nearViewport = true;
    renderBanner();
    window.addEventListener('resize', renderBanner);
  }
})();
