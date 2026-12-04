const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM}=require('../exchange/node_modules/jsdom');
const code=fs.readFileSync('dist/brand.js','utf8');
const tick=()=>new Promise(r=>setImmediate(r));
function setup(config={advertising:{enabled:false}}){const dom=new JSDOM('<body><main><nav class="plasma-platforms"></nav><aside class="plasma-ad" hidden><p>Advertisement</p></aside></main><script type="application/json" id="plasma-config"></script></body>',{url:'https://player.example',runScripts:'outside-only'});dom.window.document.querySelector('#plasma-config').textContent=JSON.stringify(config);dom.window.eval(code);return dom;}
test('branding covers newly mounted IPTV/social players without replacing the media element or obstructing controls',async()=>{const dom=setup(),d=dom.window.document;try{const video=d.createElement('video');video.controls=true;d.querySelector('main').append(video);await tick();assert.equal(d.querySelector('video'),video);assert(video.closest('[data-plasma-player]'));assert.equal(d.querySelectorAll('.plasma-watermark').length,1);assert.equal(d.querySelector('.plasma-watermark img').getAttribute('src'),'/assets/plasmax-mark.svg');const frame=d.createElement('div');frame.className='x-media-frame';const social=d.createElement('video');frame.append(social);d.querySelector('main').append(frame);await tick();assert.equal(social.parentElement,frame);assert.equal(d.querySelectorAll('.plasma-watermark').length,2);const css=fs.readFileSync('dist/brand.css','utf8');assert.match(css,/pointer-events:none/);assert.match(css,/:fullscreen/);assert.doesNotMatch(css.match(/\.plasma-watermark\s*\{[^}]+\}/)[0],/font-size\s*:/);}finally{dom.window.close();}});
test('branding mounts one shared ad loader and ignores legacy AdSense settings',()=>{
 const dom=setup({advertising:{enabled:true,provider:'adsense',publisherId:'ca-pub-1234567890123456',slotId:'1234567890'}});
 try{
  const d=dom.window.document;
  dom.window.eval(code);
  assert.deepEqual([...d.querySelectorAll('script[src]')].map(script=>script.getAttribute('src')),['/navigation-ad.js']);
  assert(d.querySelector('.plasma-ad').hidden);
  assert(!d.querySelector('ins'));
 }finally{dom.window.close();}
});
test('rejected profile URLs are never added to platform links',()=>{
 const dom=setup({xProfile:'javascript:alert(1)',twitchURL:'https://evil.example/twitch'});
 try{assert(!dom.window.document.querySelector('.plasma-platforms a'));}finally{dom.window.close();}
});
test('all primary surfaces use PlasmaX identity and working local routes before planned domain purchase',()=>{for(const path of ['index.html','iptv-player/index.html','x/index.html','twitch/index.html']){const html=fs.readFileSync('dist/'+path,'utf8');assert(!/Free IPTV Player|freeiptvplayer\.net|@freeiptvplayer/.test(html));assert.match(html,/<title>[^<]*PlasmaX/);assert.match(html,/\/assets\/plasmax-logo.svg/);assert(!/href="https:\/\/plasmax.io/.test(html));assert.match(html,/\/brand.js/);}const html=fs.readFileSync('dist/index.html','utf8');for(const route of ['/iptv-player/','/x/','/twitch/'])assert(html.includes('href="'+route+'"'));});
test('purple theme changes colours without introducing layout or font-size rules',()=>{const css=fs.readFileSync('dist/theme.css','utf8');assert.match(css,/--plasma-primary:#693695/);assert.match(css,/--plasma-link:#cfb0ed/);assert(!/(?:^|[;{])\s*(?:font(?:-size)?|display|position|width|height|padding|margin|gap|grid[^:]*|flex[^:]*|order)\s*:/m.test(css));assert(!/#00ff24|#66ff6a|#009b1a/i.test(css));for(const path of ['index.html','iptv-player/index.html','x/index.html','twitch/index.html'])assert.match(fs.readFileSync('dist/'+path,'utf8'),/href="\/theme.css"/);for(const logo of ['plasmax-logo.svg','plasmax-mark.svg']){const s=fs.readFileSync('dist/assets/'+logo,'utf8');assert.match(s,/data:image\/webp;base64,/);assert(!s.includes('#00ff24'));}});
