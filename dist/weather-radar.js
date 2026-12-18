(() => {
  const mapEl = document.getElementById('weather-radar-map');
  const viewportEl = document.getElementById('wx-map-viewport');
  const statusEl = document.getElementById('weather-radar-status');
  const locationLabel = document.getElementById('weather-radar-location');
  const toggleRadarBtn = document.getElementById('wx-toggle-radar');
  const toggleWindBtn = document.getElementById('wx-toggle-wind');
  const togglePinsBtn = document.getElementById('wx-toggle-pins');
  const fullscreenBtn = document.getElementById('wx-map-fullscreen');
  const windCanvas = document.getElementById('wx-wind-canvas');

  if (!mapEl || !window.L) {
    if (statusEl) statusEl.textContent = 'Interactive map could not load. Forecast charts and 7-day data remain available below.';
    return;
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const isLowPower = reducedMotion.matches
    || Boolean(navigator.connection?.saveData)
    || (Number.isFinite(navigator.hardwareConcurrency) && navigator.hardwareConcurrency <= 4)
    || (Number.isFinite(navigator.deviceMemory) && navigator.deviceMemory <= 4)
    || window.innerWidth < 760;

  if (isLowPower) {
    document.documentElement.classList.add('wx-low-power');
  }

  const map = L.map(mapEl, {
    scrollWheelZoom: false,
    preferCanvas: true,
    zoomAnimation: !isLowPower,
    fadeAnimation: false,
    markerZoomAnimation: !isLowPower,
    minZoom: 2,
    maxZoom: 11,
    worldCopyJump: true,
    attributionControl: true
  }).setView([36, -42], 3);
  map.attributionControl.setPrefix(false);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    updateWhenIdle: true,
    updateWhenZooming: false,
    keepBuffer: 1,
    className: 'wx-basemap-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).addTo(map);

  let radarLayer = null;
  let radarEnabled = true;
  let windEnabled = !isLowPower;
  let pinsEnabled = true;
  let mapInView = true;
  let mapInteracting = false;
  const radarOpacity = 0.72;

  let activeMarker = null;
  const cityPinsLayer = L.layerGroup().addTo(map);
  let lastPinsKey = '';

  let windState = { speed: 5.5, dirDeg: 245 };
  let windParticles = [];
  let windRaf = null;
  let lastWindTick = 0;
  let windW = 0;
  let windH = 0;
  const windCtx = windCanvas ? windCanvas.getContext('2d', { alpha: true }) : null;

  if (toggleWindBtn) toggleWindBtn.setAttribute('aria-pressed', String(windEnabled));
  if (windCanvas) windCanvas.hidden = !windEnabled;

  async function loadLatestRadar() {
    if (radarLayer && map.hasLayer(radarLayer)) {
      map.removeLayer(radarLayer);
      radarLayer = null;
    }

    const commonOpts = {
      opacity: radarEnabled ? radarOpacity : 0,
      zIndex: 20,
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 0
    };

    try {
      const response = await fetch('/api/weather?radar=1');
      const data = await response.json();
      if (data.provider === 'rainviewer' && Array.isArray(data.frames) && data.frames.length) {
        const latest = [...data.frames].reverse().find(f => f.kind !== 'forecast') || data.frames[data.frames.length - 1];
        radarLayer = L.tileLayer(`${data.host}${latest.path}/256/{z}/{x}/{y}/6/1_1.png`, {
          ...commonOpts,
          maxNativeZoom: 7,
          maxZoom: 11,
          attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>'
        }).addTo(map);
        if (statusEl) statusEl.textContent = '';
        return;
      }
      throw new Error('Fallback to NEXRAD');
    } catch {
      radarLayer = L.tileLayer.wms('https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi', {
        ...commonOpts,
        layers: 'nexrad-n0q-900913',
        format: 'image/png',
        transparent: true,
        maxNativeZoom: 8,
        attribution: '<a href="https://mesonet.agron.iastate.edu/ogc/">IEM NEXRAD</a>'
      }).addTo(map);
      if (statusEl) statusEl.textContent = 'Using U.S. NEXRAD fallback radar while global radar reconnects.';
    }
  }

  toggleRadarBtn?.addEventListener('click', () => {
    radarEnabled = !radarEnabled;
    toggleRadarBtn.setAttribute('aria-pressed', String(radarEnabled));
    if (radarLayer) radarLayer.setOpacity(radarEnabled ? radarOpacity : 0);
  });

  toggleWindBtn?.addEventListener('click', () => {
    windEnabled = !windEnabled;
    toggleWindBtn.setAttribute('aria-pressed', String(windEnabled));
    if (windCanvas) windCanvas.hidden = !windEnabled;
    if (windEnabled) startWindLoop();
    else stopWindLoop();
  });

  togglePinsBtn?.addEventListener('click', () => {
    pinsEnabled = !pinsEnabled;
    togglePinsBtn.setAttribute('aria-pressed', String(pinsEnabled));
    if (pinsEnabled) cityPinsLayer.addTo(map);
    else map.removeLayer(cityPinsLayer);
  });

  function syncFullscreenUi() {
    const isFs = Boolean(document.fullscreenElement === viewportEl) || viewportEl?.classList.contains('wx-is-expanded');
    fullscreenBtn?.setAttribute('aria-pressed', String(isFs));
    if (isFs) map.scrollWheelZoom.enable();
    else map.scrollWheelZoom.disable();
    setTimeout(() => {
      map.invalidateSize();
      if (windEnabled) resizeWindCanvas();
    }, 120);
  }

  fullscreenBtn?.addEventListener('click', async () => {
    if (!viewportEl) return;
    if (document.fullscreenElement === viewportEl) {
      await document.exitFullscreen().catch(() => {});
    } else if (viewportEl.requestFullscreen && !viewportEl.classList.contains('wx-is-expanded')) {
      try {
        await viewportEl.requestFullscreen();
      } catch {
        viewportEl.classList.toggle('wx-is-expanded');
        syncFullscreenUi();
      }
    } else {
      viewportEl.classList.toggle('wx-is-expanded');
      syncFullscreenUi();
    }
  });
  document.addEventListener('fullscreenchange', syncFullscreenUi);

  function setFocusMarker(lat, lon, name, animate = true) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const pos = [Math.max(-84, Math.min(84, lat)), lon];

    const pinIcon = L.divIcon({
      className: 'wx-active-pin',
      html: '<span class="wx-pin-pulse"></span><span class="wx-pin-core"></span>',
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });

    if (activeMarker) activeMarker.setLatLng(pos);
    else activeMarker = L.marker(pos, { icon: pinIcon, zIndexOffset: 500, interactive: false }).addTo(map);

    const targetZoom = Math.max(map.getZoom(), 6);
    if (animate && !isLowPower) {
      map.setView(pos, targetZoom, { animate: true, duration: 0.45 });
    } else {
      map.setView(pos, targetZoom, { animate: false });
    }

    if (locationLabel && name) {
      locationLabel.textContent = `${name} · Click anywhere on the map to inspect another spot`;
    }
  }

  map.on('click', event => {
    const lat = Number(event.latlng.lat.toFixed(4));
    const lon = Number((((event.latlng.lng + 540) % 360) - 180).toFixed(4));
    setFocusMarker(lat, lon, 'Inspecting selected coordinates…', false);
    document.dispatchEvent(new CustomEvent('weather:map-pick', { detail: { lat, lon } }));
  });

  document.addEventListener('weather:location', ({ detail }) => {
    if (!detail) return;
    const { name, lat, lon, windSpeed, windDir, skipFly } = detail;
    if (Number.isFinite(windSpeed)) windState.speed = Math.max(1.2, Math.min(28, windSpeed));
    if (Number.isFinite(windDir)) windState.dirDeg = windDir;
    setFocusMarker(lat, lon, name, !skipFly);
  });

  document.addEventListener('weather:cities-sync', ({ detail }) => {
    if (!Array.isArray(detail)) return;
    const key = detail.map(c => `${c.city}:${c.tempText}`).join('|');
    if (key === lastPinsKey) return;
    lastPinsKey = key;

    cityPinsLayer.clearLayers();
    detail.forEach(city => {
      if (!Number.isFinite(city.lat) || !Number.isFinite(city.lon)) return;
      const icon = L.divIcon({
        className: 'wx-city-map-pin-wrap',
        html: `<button type="button" class="wx-city-map-pin" aria-label="Show weather for ${city.city}"><span>${city.city}</span><strong>${city.tempText}</strong></button>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      const m = L.marker([city.lat, city.lon], { icon });
      m.on('click', e => {
        L.DomEvent.stopPropagation(e);
        document.dispatchEvent(new CustomEvent('weather:city-select', {
          detail: { name: city.name, lat: city.lat, lon: city.lon }
        }));
      });
      m.addTo(cityPinsLayer);
    });
  });

  function resizeWindCanvas() {
    if (!windCanvas || !viewportEl) return;
    windW = Math.max(1, viewportEl.clientWidth);
    windH = Math.max(1, viewportEl.clientHeight);
    windCanvas.width = windW;
    windCanvas.height = windH;
    const count = Math.min(64, Math.max(28, Math.floor((windW * windH) / 7000)));
    windParticles = Array.from({ length: count }, () => ({
      x: Math.random() * windW,
      y: Math.random() * windH,
      age: Math.floor(Math.random() * 50),
      maxAge: 42 + Math.floor(Math.random() * 34)
    }));
  }

  function stopWindLoop() {
    if (windRaf) {
      cancelAnimationFrame(windRaf);
      windRaf = null;
    }
    if (windCtx && windCanvas) {
      windCtx.clearRect(0, 0, windCanvas.width, windCanvas.height);
    }
  }

  function startWindLoop() {
    if (!windCtx || !windCanvas || !windEnabled || reducedMotion.matches) return;
    if (windRaf) return;
    resizeWindCanvas();
    lastWindTick = 0;

    const tick = now => {
      if (!windEnabled || reducedMotion.matches) {
        stopWindLoop();
        return;
      }
      windRaf = requestAnimationFrame(tick);
      if (document.hidden || !mapInView || mapInteracting) return;
      if (now - lastWindTick < 42) return;
      lastWindTick = now;

      windCtx.clearRect(0, 0, windW, windH);
      const baseRad = ((windState.dirDeg + 180 - 90) * Math.PI) / 180;
      const speedPx = 1.1 + Math.min(windState.speed, 22) * 0.2;
      const tailLen = 14 + Math.min(windState.speed, 20) * 0.85;

      windCtx.lineWidth = 1.25;
      windCtx.lineCap = 'round';
      windCtx.strokeStyle = 'rgba(207, 176, 237, 0.36)';
      windCtx.beginPath();

      for (let i = 0; i < windParticles.length; i++) {
        const p = windParticles[i];
        const curl = Math.sin(p.x * 0.008 + p.y * 0.006) * 0.22;
        const angle = baseRad + curl;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        p.x += cos * speedPx;
        p.y += sin * speedPx;
        p.age++;

        if (p.age >= p.maxAge || p.x < -20 || p.x > windW + 20 || p.y < -20 || p.y > windH + 20) {
          p.x = Math.random() * windW;
          p.y = Math.random() * windH;
          p.age = 0;
        } else {
          const lifeScale = Math.sin((p.age / p.maxAge) * Math.PI);
          const len = tailLen * lifeScale;
          windCtx.moveTo(p.x - cos * len, p.y - sin * len);
          windCtx.lineTo(p.x, p.y);
        }
      }
      windCtx.stroke();
    };

    windRaf = requestAnimationFrame(tick);
  }

  map.on('movestart zoomstart', () => {
    mapInteracting = true;
    if (windCtx && windCanvas) windCtx.clearRect(0, 0, windCanvas.width, windCanvas.height);
  });
  map.on('moveend zoomend', () => {
    mapInteracting = false;
  });

  if ('IntersectionObserver' in window && viewportEl) {
    new IntersectionObserver(entries => {
      mapInView = entries.some(e => e.isIntersecting);
    }, { rootMargin: '80px' }).observe(viewportEl);
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      map.invalidateSize();
      if (windEnabled) resizeWindCanvas();
    }, 150);
  }, { passive: true });

  if (reducedMotion.addEventListener) {
    reducedMotion.addEventListener('change', () => {
      if (reducedMotion.matches) stopWindLoop();
      else if (windEnabled) startWindLoop();
    });
  }

  loadLatestRadar();
  if (windEnabled) startWindLoop();
  setInterval(() => {
    if (!document.hidden && mapInView) loadLatestRadar();
  }, 300000);
})();
