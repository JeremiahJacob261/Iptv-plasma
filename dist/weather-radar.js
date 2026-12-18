(() => {
  const mapEl = document.getElementById('weather-radar-map');
  const viewportEl = document.getElementById('wx-map-viewport');
  const statusEl = document.getElementById('weather-radar-status');
  const locationLabel = document.getElementById('weather-radar-location');
  const playBtn = document.getElementById('wx-radar-play');
  const playIcon = playBtn?.querySelector('.wx-icon-play');
  const pauseIcon = playBtn?.querySelector('.wx-icon-pause');
  const slider = document.getElementById('wx-radar-slider');
  const timestampEl = document.getElementById('wx-radar-timestamp');
  const badgeEl = document.getElementById('wx-radar-badge');
  const speedBtn = document.getElementById('wx-radar-speed');
  const opacitySlider = document.getElementById('wx-radar-opacity');
  const toggleRadarBtn = document.getElementById('wx-toggle-radar');
  const toggleWindBtn = document.getElementById('wx-toggle-wind');
  const togglePinsBtn = document.getElementById('wx-toggle-pins');
  const fullscreenBtn = document.getElementById('wx-map-fullscreen');
  const windCanvas = document.getElementById('wx-wind-canvas');

  if (!mapEl || !window.L) {
    if (statusEl) statusEl.textContent = 'Interactive map could not load. Forecast charts and 7-day data remain available below.';
    if (playBtn) playBtn.disabled = true;
    if (slider) slider.disabled = true;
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

  // Tuned Leaflet instance for low-end mobile & desktop GPUs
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

  // OpenStreetMap tiles styled into dark purple via lightweight 2-op CSS class
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    updateWhenIdle: true,
    updateWhenZooming: false,
    keepBuffer: 1,
    className: 'wx-basemap-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).addTo(map);

  // State
  let radarFrames = [];
  let radarLayers = [];
  let radarHost = '';
  let radarMode = 'rainviewer';
  let activeFrame = 0;
  let radarEnabled = true;
  // Wind flow defaults OFF on low-end/mobile devices (1-tap toggle anytime)
  let windEnabled = !isLowPower;
  let pinsEnabled = true;
  let playing = false;
  let fastSpeed = false;
  let playTimer = null;
  let mapInView = true;
  let mapInteracting = false;
  let radarOpacity = Number(opacitySlider?.value || 72) / 100;

  let activeMarker = null;
  const cityPinsLayer = L.layerGroup().addTo(map);
  let lastPinsKey = '';

  // Wind flow canvas state (1x resolution, batched single-path rendering, 24fps cap)
  let windState = { speed: 5.5, dirDeg: 245 };
  let windParticles = [];
  let windRaf = null;
  let lastWindTick = 0;
  let windW = 0;
  let windH = 0;
  const windCtx = windCanvas ? windCanvas.getContext('2d', { alpha: true }) : null;

  if (toggleWindBtn) toggleWindBtn.setAttribute('aria-pressed', String(windEnabled));
  if (windCanvas) windCanvas.hidden = !windEnabled;

  function formatFrameTime(unixSeconds) {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(unixSeconds * 1000));
  }

  function updatePlayIcons() {
    if (!playBtn) return;
    playBtn.setAttribute('aria-pressed', String(playing));
    playBtn.setAttribute('aria-label', playing ? 'Pause radar animation' : 'Play radar animation');
    if (playIcon) playIcon.hidden = playing;
    if (pauseIcon) pauseIcon.hidden = !playing;
  }

  function clearRadarLayers() {
    radarLayers.forEach(layer => {
      if (layer && map.hasLayer(layer)) map.removeLayer(layer);
    });
    radarLayers = [];
  }

  function ensureLayer(index) {
    if (radarLayers[index]) return radarLayers[index];
    const frame = radarFrames[index];
    if (!frame) return null;

    const commonOpts = {
      opacity: 0,
      zIndex: 20,
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 0
    };

    const layer = radarMode === 'rainviewer'
      ? L.tileLayer(`${radarHost}${frame.path}/256/{z}/{x}/{y}/6/1_1.png`, {
          ...commonOpts,
          maxNativeZoom: 7,
          maxZoom: 11,
          attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>'
        })
      : L.tileLayer.wms('https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi', {
          ...commonOpts,
          layers: frame.layer,
          format: 'image/png',
          transparent: true,
          maxNativeZoom: 8,
          attribution: '<a href="https://mesonet.agron.iastate.edu/ogc/">IEM NEXRAD</a>'
        });

    layer.addTo(map);
    radarLayers[index] = layer;
    return layer;
  }

  function showFrame(index, preloadNext = false) {
    if (!radarFrames.length) return;
    const clamped = ((index % radarFrames.length) + radarFrames.length) % radarFrames.length;
    activeFrame = clamped;

    if (slider) slider.value = String(clamped);
    const frame = radarFrames[clamped];

    if (timestampEl) timestampEl.textContent = frame.label || formatFrameTime(frame.time);
    if (badgeEl) {
      if (frame.kind === 'forecast') {
        badgeEl.textContent = 'Forecast';
        badgeEl.dataset.kind = 'forecast';
        badgeEl.hidden = false;
      } else if (clamped === radarFrames.length - 1 || (radarMode === 'rainviewer' && radarFrames[clamped + 1]?.kind === 'forecast')) {
        badgeEl.textContent = 'Live';
        badgeEl.dataset.kind = 'live';
        badgeEl.hidden = false;
      } else {
        badgeEl.hidden = true;
      }
    }

    if (!radarEnabled) {
      radarLayers.forEach(l => l?.setOpacity(0));
      return;
    }

    const currentLayer = ensureLayer(clamped);
    for (let i = 0; i < radarLayers.length; i++) {
      const layer = radarLayers[i];
      if (layer) layer.setOpacity(i === clamped ? radarOpacity : 0);
    }
    if (currentLayer) currentLayer.setOpacity(radarOpacity);

    // Only preload next frame when actively animating
    if (preloadNext) {
      ensureLayer((clamped + 1) % radarFrames.length);
    }
  }

  function stopPlayback() {
    playing = false;
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
    updatePlayIcons();
  }

  function startPlayback() {
    if (!radarFrames.length || !radarEnabled) return;
    stopPlayback();
    playing = true;
    updatePlayIcons();
    const intervalMs = fastSpeed ? 450 : 800;
    playTimer = setInterval(() => {
      if (document.hidden || !mapInView || mapInteracting) return;
      showFrame(activeFrame + 1, true);
    }, intervalMs);
  }

  async function loadRadarTimeline() {
    try {
      const response = await fetch('/api/weather?radar=1');
      const data = await response.json();
      clearRadarLayers();

      if (data.provider === 'rainviewer' && Array.isArray(data.frames) && data.frames.length) {
        radarMode = 'rainviewer';
        radarHost = data.host;
        radarFrames = data.frames;
        if (statusEl) statusEl.textContent = '';
      } else {
        throw new Error('Fallback to NEXRAD');
      }
    } catch {
      radarMode = 'nexrad';
      const now = Math.floor(Date.now() / 1000);
      radarFrames = [
        { time: now - 2700, layer: 'nexrad-n0q-900913-m45m', label: '45 min ago', kind: 'past' },
        { time: now - 1800, layer: 'nexrad-n0q-900913-m30m', label: '30 min ago', kind: 'past' },
        { time: now - 900, layer: 'nexrad-n0q-900913-m15m', label: '15 min ago', kind: 'past' },
        { time: now, layer: 'nexrad-n0q-900913', label: 'Latest U.S. radar', kind: 'live' }
      ];
      if (statusEl) statusEl.textContent = 'Using U.S. NEXRAD fallback radar while global radar reconnects.';
    }

    if (slider) {
      slider.min = '0';
      slider.max = String(Math.max(0, radarFrames.length - 1));
    }

    // Show single latest live radar frame on load (no background tile storm; press Play to animate)
    const lastPastIdx = radarFrames.reduce((acc, f, idx) => (f.kind !== 'forecast' ? idx : acc), 0);
    showFrame(lastPastIdx, false);
    updatePlayIcons();
  }

  // Controls
  playBtn?.addEventListener('click', () => {
    if (playing) stopPlayback();
    else startPlayback();
  });

  slider?.addEventListener('input', () => {
    stopPlayback();
    showFrame(Number(slider.value), false);
  });

  speedBtn?.addEventListener('click', () => {
    fastSpeed = !fastSpeed;
    speedBtn.textContent = fastSpeed ? '2x' : '1x';
    speedBtn.setAttribute('aria-pressed', String(fastSpeed));
    if (playing) startPlayback();
  });

  opacitySlider?.addEventListener('input', () => {
    radarOpacity = Number(opacitySlider.value) / 100;
    if (radarEnabled && radarLayers[activeFrame]) {
      radarLayers[activeFrame].setOpacity(radarOpacity);
    }
  });

  toggleRadarBtn?.addEventListener('click', () => {
    radarEnabled = !radarEnabled;
    toggleRadarBtn.setAttribute('aria-pressed', String(radarEnabled));
    if (!radarEnabled) {
      stopPlayback();
      radarLayers.forEach(l => l?.setOpacity(0));
    } else {
      showFrame(activeFrame, false);
    }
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

  // Fullscreen map expand (also unlocks wheel zoom while fullscreen)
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

  // Active location marker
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

  // Render clickable live temperature pins only when data actually changes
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

  // Lightweight 1x-res, 24fps, single-draw-call Wind Flow Canvas (zero destination-in compositing)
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
      if (now - lastWindTick < 42) return; // ~24fps cap for low CPU/GPU overhead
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

  // Pause wind during map drag/zoom so pan stays 60fps
  map.on('movestart zoomstart', () => {
    mapInteracting = true;
    if (windCtx && windCanvas) windCtx.clearRect(0, 0, windCanvas.width, windCanvas.height);
  });
  map.on('moveend zoomend', () => {
    mapInteracting = false;
  });

  // Pause radar playback & wind canvas automatically whenever map scrolls out of viewport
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
      if (reducedMotion.matches) {
        stopPlayback();
        stopWindLoop();
      } else if (windEnabled) {
        startWindLoop();
      }
    });
  }

  loadRadarTimeline();
  if (windEnabled) startWindLoop();
  setInterval(() => {
    if (!document.hidden && mapInView) loadRadarTimeline();
  }, 300000);
})();
