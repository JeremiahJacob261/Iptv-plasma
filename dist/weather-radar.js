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

  const map = L.map(mapEl, {
    scrollWheelZoom: true,
    minZoom: 2,
    maxZoom: 12,
    worldCopyJump: true,
    attributionControl: true
  }).setView([36, -42], 3);
  map.attributionControl.setPrefix(false);

  // OpenStreetMap tiles styled into dark purple via CSS class (zero API keys, zero watermarks)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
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
  let windEnabled = true;
  let pinsEnabled = true;
  let playing = false;
  let fastSpeed = false;
  let playTimer = null;
  let radarOpacity = Number(opacitySlider?.value || 72) / 100;

  let activeMarker = null;
  const cityPinsLayer = L.layerGroup().addTo(map);

  // Wind simulation state (driven by live wind speed m/s & meteorological direction deg)
  let windState = { speed: 5.5, dirDeg: 245 };
  let windParticles = [];
  let windRaf = null;
  let windCtx = windCanvas ? windCanvas.getContext('2d') : null;

  function formatFrameTime(unixSeconds) {
    const d = new Date(unixSeconds * 1000);
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit'
    }).format(d);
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

    let layer;
    if (radarMode === 'rainviewer') {
      // RainViewer color scheme 6 (NEXRAD-inspired purple/blue/cyan/yellow/red), smooth=1, snow=1
      layer = L.tileLayer(`${radarHost}${frame.path}/256/{z}/{x}/{y}/6/1_1.png`, {
        opacity: 0,
        zIndex: 20,
        maxNativeZoom: 7,
        maxZoom: 12,
        attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>'
      });
    } else {
      layer = L.tileLayer.wms('https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi', {
        layers: frame.layer,
        format: 'image/png',
        transparent: true,
        opacity: 0,
        zIndex: 20,
        maxNativeZoom: 8,
        attribution: '<a href="https://mesonet.agron.iastate.edu/ogc/">IEM NEXRAD</a>'
      });
    }
    layer.addTo(map);
    radarLayers[index] = layer;
    return layer;
  }

  function showFrame(index) {
    if (!radarFrames.length) return;
    const clamped = ((index % radarFrames.length) + radarFrames.length) % radarFrames.length;
    activeFrame = clamped;

    if (slider) slider.value = String(clamped);
    const frame = radarFrames[clamped];

    if (timestampEl) {
      timestampEl.textContent = frame.label || formatFrameTime(frame.time);
    }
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
    radarLayers.forEach((layer, idx) => {
      if (!layer) return;
      layer.setOpacity(idx === clamped ? radarOpacity : 0);
    });
    if (currentLayer) currentLayer.setOpacity(radarOpacity);

    // Preload next frame gently for smooth looping
    const nextIdx = (clamped + 1) % radarFrames.length;
    ensureLayer(nextIdx);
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
    const intervalMs = fastSpeed ? 340 : 680;
    playTimer = setInterval(() => {
      if (document.hidden) return;
      showFrame(activeFrame + 1);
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

    // Start on the most recent live frame
    const lastPastIdx = radarFrames.reduce((acc, f, idx) => (f.kind !== 'forecast' ? idx : acc), 0);
    showFrame(lastPastIdx);
    updatePlayIcons();

    if (!reducedMotion.matches && radarFrames.length > 1) {
      startPlayback();
    }
  }

  // Controls wiring
  playBtn?.addEventListener('click', () => {
    if (playing) stopPlayback();
    else startPlayback();
  });

  slider?.addEventListener('input', () => {
    stopPlayback();
    showFrame(Number(slider.value));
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
      showFrame(activeFrame);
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

  // Fullscreen map expand
  function syncFullscreenUi() {
    const isFs = Boolean(document.fullscreenElement === viewportEl) || viewportEl?.classList.contains('wx-is-expanded');
    fullscreenBtn?.setAttribute('aria-pressed', String(isFs));
    setTimeout(() => {
      map.invalidateSize();
      resizeWindCanvas();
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

  // Active location pulse marker
  function setFocusMarker(lat, lon, name, fly = true) {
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

    if (fly && !reducedMotion.matches) {
      map.flyTo(pos, Math.max(map.getZoom(), 6), { duration: 0.75 });
    } else {
      map.setView(pos, Math.max(map.getZoom(), 6), { animate: false });
    }

    if (locationLabel && name) {
      locationLabel.textContent = `${name} · Click anywhere on the map to inspect another spot`;
    }
  }

  // Click anywhere on map to inspect weather there
  map.on('click', event => {
    const lat = Number(event.latlng.lat.toFixed(4));
    const lon = Number((((event.latlng.lng + 540) % 360) - 180).toFixed(4));
    setFocusMarker(lat, lon, 'Inspecting selected coordinates…', false);
    document.dispatchEvent(new CustomEvent('weather:map-pick', {
      detail: { lat, lon }
    }));
  });

  // Listen to location + wind updates from weather.js
  document.addEventListener('weather:location', ({ detail }) => {
    if (!detail) return;
    const { name, lat, lon, windSpeed, windDir, skipFly } = detail;
    if (Number.isFinite(windSpeed)) windState.speed = Math.max(1.2, Math.min(30, windSpeed));
    if (Number.isFinite(windDir)) windState.dirDeg = windDir;
    setFocusMarker(lat, lon, name, !skipFly);
  });

  // Render live temperature pins for quick cities
  document.addEventListener('weather:cities-sync', ({ detail }) => {
    if (!Array.isArray(detail)) return;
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

  // Live animated wind flow streamlines on HTML5 Canvas
  function resizeWindCanvas() {
    if (!windCanvas || !viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    windCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
    windCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
    windCanvas.style.width = rect.width + 'px';
    windCanvas.style.height = rect.height + 'px';
    if (windCtx) windCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seedWindParticles(rect.width, rect.height);
  }

  function seedWindParticles(w, h) {
    const count = Math.min(130, Math.max(55, Math.floor((w * h) / 4200)));
    windParticles = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      age: Math.floor(Math.random() * 70),
      maxAge: 55 + Math.floor(Math.random() * 55)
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

    const tick = () => {
      if (!windEnabled || reducedMotion.matches) {
        stopWindLoop();
        return;
      }
      if (!document.hidden && viewportEl) {
        const w = viewportEl.clientWidth;
        const h = viewportEl.clientHeight;
        // Fade previous frame gently for silky trails
        windCtx.globalCompositeOperation = 'destination-in';
        windCtx.fillStyle = 'rgba(0, 0, 0, 0.88)';
        windCtx.fillRect(0, 0, w, h);
        windCtx.globalCompositeOperation = 'source-over';

        // Wind direction is meteorological "blowing FROM" degrees; flow goes +180°
        const baseRad = ((windState.dirDeg + 180 - 90) * Math.PI) / 180;
        const speedPx = 0.65 + Math.min(windState.speed, 22) * 0.14;

        windCtx.lineWidth = 1.25;
        windCtx.lineCap = 'round';

        for (let i = 0; i < windParticles.length; i++) {
          const p = windParticles[i];
          const curl = Math.sin(p.x * 0.009 + p.y * 0.006) * 0.24;
          const angle = baseRad + curl;
          const nx = p.x + Math.cos(angle) * speedPx;
          const ny = p.y + Math.sin(angle) * speedPx;

          const lifeRatio = Math.sin((p.age / p.maxAge) * Math.PI);
          windCtx.strokeStyle = `rgba(207, 176, 237, ${(lifeRatio * 0.42).toFixed(3)})`;
          windCtx.beginPath();
          windCtx.moveTo(p.x, p.y);
          windCtx.lineTo(nx, ny);
          windCtx.stroke();

          p.x = nx;
          p.y = ny;
          p.age++;

          if (p.age >= p.maxAge || p.x < -10 || p.x > w + 10 || p.y < -10 || p.y > h + 10) {
            p.x = Math.random() * w;
            p.y = Math.random() * h;
            p.age = 0;
            p.maxAge = 55 + Math.floor(Math.random() * 55);
          }
        }
      }
      windRaf = requestAnimationFrame(tick);
    };

    windRaf = requestAnimationFrame(tick);
  }

  // Clear trails during drag/zoom so wind lines stay crisp
  map.on('movestart zoomstart', () => {
    if (windCtx && viewportEl) {
      windCtx.clearRect(0, 0, viewportEl.clientWidth, viewportEl.clientHeight);
    }
  });

  window.addEventListener('resize', () => {
    map.invalidateSize();
    resizeWindCanvas();
  });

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

  // Boot radar & wind flow
  loadRadarTimeline();
  startWindLoop();
  // Refresh radar frames every 5 minutes
  setInterval(() => {
    if (!document.hidden) loadRadarTimeline();
  }, 300000);
})();
