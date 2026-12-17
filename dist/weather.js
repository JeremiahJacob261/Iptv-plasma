(() => {
  const byId = id => document.getElementById(id);

  const DEFAULT_CITIES = [
    { city: 'New York', name: 'New York, United States', lat: 40.7128, lon: -74.006 },
    { city: 'Los Angeles', name: 'Los Angeles, United States', lat: 34.0522, lon: -118.2437 },
    { city: 'Chicago', name: 'Chicago, United States', lat: 41.8781, lon: -87.6298 },
    { city: 'Miami', name: 'Miami, United States', lat: 25.7617, lon: -80.1918 },
    { city: 'London', name: 'London, United Kingdom', lat: 51.5072, lon: -0.1276 },
    { city: 'Lagos', name: 'Lagos, Nigeria', lat: 6.5244, lon: 3.3792 },
    { city: 'Tokyo', name: 'Tokyo, Japan', lat: 35.6762, lon: 139.6503 }
  ];

  const STORAGE_FAVS = 'plasmax_wx_favorites_v1';
  const STORAGE_LAST = 'plasmax_wx_last_v1';
  const STORAGE_UNIT = 'plasmax_wx_unit_v1';

  const statusEl = byId('weather-status');
  const resultsEl = byId('weather-results');
  const searchInput = byId('weather-city');
  const popularList = byId('weather-popular');
  const favToggleBtn = byId('wx-fav-toggle');
  const localClockEl = byId('wx-local-clock');
  const chartSvg = byId('wx-chart-svg');
  const chartFrame = byId('wx-chart-frame');
  const chartTooltip = byId('wx-chart-tooltip');
  const chartReadout = byId('wx-chart-readout');
  const hoursStrip = byId('weather-hours');
  const dailyList = byId('wx-daily-list');
  const skyCanvas = byId('wx-sky-canvas');

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const snapshots = new Map();

  let favorites = loadJson(STORAGE_FAVS, []);
  let currentPlace = null;
  let currentData = null;
  let activeMetric = 'temperature';
  let activeHourIndex = 0;
  let expandedDayDate = null;
  let requestId = 0;
  let activeController = null;
  let searchTimer = null;
  let searchResults = [];
  let activeResultIndex = -1;
  let clockInterval = null;

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  // Restore saved unit preference
  try {
    const savedUnit = localStorage.getItem(STORAGE_UNIT);
    if (savedUnit === 'c' || savedUnit === 'f') {
      const radio = document.querySelector(`[name="weather-unit"][value="${savedUnit}"]`);
      if (radio) radio.checked = true;
    }
  } catch {}

  const useFahrenheit = () => document.querySelector('[name="weather-unit"]:checked')?.value !== 'c';
  const toTempNum = c => (useFahrenheit() ? c * 1.8 + 32 : c);
  const fmtTemp = c => (Number.isFinite(c) ? Math.round(toTempNum(c)) + '°' : '--');
  const fmtTempUnit = c => (Number.isFinite(c) ? Math.round(toTempNum(c)) + (useFahrenheit() ? '°F' : '°C') : '--');
  const toWindNum = ms => (useFahrenheit() ? ms * 2.23694 : ms * 3.6);
  const fmtWind = ms => (Number.isFinite(ms) ? Math.round(toWindNum(ms)) + (useFahrenheit() ? ' mph' : ' km/h') : '--');
  const fmtPrecip = mm => {
    if (!Number.isFinite(mm)) return '--';
    return useFahrenheit() ? (mm / 25.4).toFixed(2) + ' in' : mm.toFixed(1) + ' mm';
  };
  const fmtVisibility = meters => {
    if (!Number.isFinite(meters)) return '--';
    return useFahrenheit() ? (meters / 1609.34).toFixed(1) + ' mi' : (meters / 1000).toFixed(1) + ' km';
  };

  function cardinalDir(deg) {
    if (!Number.isFinite(deg)) return '--';
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return dirs[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  }

  function windBeaufortNote(ms) {
    if (!Number.isFinite(ms)) return '';
    if (ms < 1.5) return 'Calm air';
    if (ms < 5.5) return 'Light breeze';
    if (ms < 10.8) return 'Moderate breeze';
    if (ms < 17.2) return 'Fresh to strong wind';
    return 'High wind advisory';
  }

  function aqiMeta(aqi) {
    if (!Number.isFinite(aqi)) return { label: 'Unavailable', pct: 0, tone: 'neutral' };
    const pct = Math.min(100, Math.round((aqi / 200) * 100));
    if (aqi <= 50) return { label: 'Good', pct, tone: 'good' };
    if (aqi <= 100) return { label: 'Moderate', pct, tone: 'fair' };
    if (aqi <= 150) return { label: 'Sensitive groups', pct, tone: 'warn' };
    return { label: 'Unhealthy', pct, tone: 'alert' };
  }

  function uvMeta(uv) {
    if (!Number.isFinite(uv)) return { label: 'Unavailable', pct: 0, tone: 'neutral' };
    const pct = Math.min(100, Math.round((uv / 11) * 100));
    if (uv < 3) return { label: 'Low', pct, tone: 'good' };
    if (uv < 6) return { label: 'Moderate', pct, tone: 'fair' };
    if (uv < 8) return { label: 'High', pct, tone: 'warn' };
    if (uv < 11) return { label: 'Very high', pct, tone: 'alert' };
    return { label: 'Extreme', pct, tone: 'alert' };
  }

  function dewPointNote(dewC) {
    if (!Number.isFinite(dewC)) return '';
    if (dewC < 10) return 'Crisp and dry';
    if (dewC < 16) return 'Comfortable air';
    if (dewC < 20) return 'Noticeably humid';
    return 'Muggy and oppressive';
  }

  function pressureNote(hpa) {
    if (!Number.isFinite(hpa)) return '';
    if (hpa >= 1020) return 'High · Settled';
    if (hpa <= 1006) return 'Low · Unsettled';
    return 'Steady · Normal';
  }

  function visibilityNote(meters) {
    if (!Number.isFinite(meters)) return '';
    if (meters >= 10000) return 'Clear sightlines';
    if (meters >= 4000) return 'Light haze';
    return 'Reduced visibility';
  }

  function cloudNote(pct) {
    if (!Number.isFinite(pct)) return '';
    if (pct < 20) return 'Mostly clear sky';
    if (pct < 60) return 'Scattered clouds';
    if (pct < 85) return 'Broken cloud deck';
    return 'Full overcast';
  }

  // Authored consistent-stroke SVG weather icons (zero emojis)
  function weatherIconSvg(key, size = 24) {
    const base = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
    switch (key) {
      case 'clear-day':
      case 'mostly-clear-day':
        return `<svg ${base} class="wx-svg wx-svg-sun"><circle cx="12" cy="12" r="4.2"></circle><path d="M12 2.5v2.2M12 19.3v2.2M4.7 4.7l1.6 1.6M17.7 17.7l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.7 19.3l1.6-1.6M17.7 6.3l1.6-1.6"></path></svg>`;
      case 'clear-night':
      case 'mostly-clear-night':
        return `<svg ${base} class="wx-svg wx-svg-moon"><path d="M20.2 14.5A8.2 8.2 0 0 1 9.5 3.8a8.4 8.4 0 1 0 10.7 10.7Z"></path></svg>`;
      case 'partly-cloudy-day':
        return `<svg ${base} class="wx-svg wx-svg-partly"><circle cx="9.2" cy="8.2" r="3"></circle><path d="M9.2 3v1.3M4.2 8.2H3M5.6 4.6l.9.9M12.8 4.6l-.9.9"></path><path d="M8.5 18.5h8.2a3.6 3.6 0 0 0 .5-7.16A5.2 5.2 0 0 0 7.1 10.4a3.3 3.3 0 0 0 1.4 8.1Z"></path></svg>`;
      case 'partly-cloudy-night':
        return `<svg ${base} class="wx-svg wx-svg-partly"><path d="M10.4 4.4A4.6 4.6 0 0 0 6.5 9.8"></path><path d="M8.2 18.5h8.5a3.6 3.6 0 0 0 .4-7.18A5.2 5.2 0 0 0 7 10.6a3.2 3.2 0 0 0 1.2 7.9Z"></path></svg>`;
      case 'fog':
        return `<svg ${base} class="wx-svg wx-svg-fog"><path d="M5 13h14a3.5 3.5 0 0 0-.4-6.98A5.2 5.2 0 0 0 8.5 7.5a3 3 0 0 0-3.5 5.5Z"></path><path d="M4 16.5h16M6 20h12"></path></svg>`;
      case 'drizzle':
      case 'rain':
      case 'heavy-rain':
        return `<svg ${base} class="wx-svg wx-svg-rain"><path d="M6.8 14.5h10.4a3.5 3.5 0 0 0 .5-6.96A5.2 5.2 0 0 0 7.6 6.8a3.2 3.2 0 0 0-.8 7.7Z"></path><path d="M8.5 17.5 7.5 20.5M12.5 17.5l-1 3M16.5 17.5l-1 3"></path></svg>`;
      case 'sleet':
      case 'snow':
        return `<svg ${base} class="wx-svg wx-svg-snow"><path d="M6.8 14.2h10.4a3.5 3.5 0 0 0 .5-6.96A5.2 5.2 0 0 0 7.6 6.5a3.2 3.2 0 0 0-.8 7.7Z"></path><circle cx="8.5" cy="18.2" r="1" fill="currentColor"></circle><circle cx="12.2" cy="20" r="1" fill="currentColor"></circle><circle cx="15.8" cy="18.2" r="1" fill="currentColor"></circle></svg>`;
      case 'storm':
        return `<svg ${base} class="wx-svg wx-svg-storm"><path d="M6.8 13.8h10.4a3.5 3.5 0 0 0 .5-6.96A5.2 5.2 0 0 0 7.6 6.1a3.2 3.2 0 0 0-.8 7.7Z"></path><path d="m12.8 13.8-2.3 4.2h2.7l-1.5 3.5"></path></svg>`;
      default:
        return `<svg ${base} class="wx-svg wx-svg-cloud"><path d="M6.8 17.5h10.4a3.8 3.8 0 0 0 .5-7.56A5.5 5.5 0 0 0 7.1 9.1a3.5 3.5 0 0 0-.3 8.4Z"></path></svg>`;
    }
  }

  function parseLocalHourLabel(isoStr) {
    if (!isoStr) return '';
    // Open-Meteo returns local ISO strings like "2026-12-17T15:00"
    const match = /T(\d{2}):(\d{2})/.exec(isoStr);
    if (match) {
      const h = Number(match[1]);
      const suffix = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      return `${h12} ${suffix}`;
    }
    const d = new Date(isoStr);
    return Number.isFinite(d.getTime())
      ? new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(d)
      : '';
  }

  function parseLocalTimeHM(isoStr) {
    if (!isoStr) return '--';
    const match = /T(\d{2}):(\d{2})/.exec(isoStr);
    if (match) {
      const h = Number(match[1]);
      const m = match[2];
      const suffix = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      return `${h12}:${m} ${suffix}`;
    }
    const d = new Date(isoStr);
    return Number.isFinite(d.getTime())
      ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(d)
      : '--';
  }

  function parseLocalDayName(dateStr, index) {
    if (index === 0) return 'Today';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12));
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(dt);
  }

  function parseMinutesOfDay(isoStr) {
    const match = /T(\d{2}):(\d{2})/.exec(isoStr || '');
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function startLocalClock(utcOffsetSeconds) {
    if (clockInterval) clearInterval(clockInterval);
    const renderClock = () => {
      if (!localClockEl) return;
      if (!Number.isFinite(utcOffsetSeconds)) {
        localClockEl.textContent = '';
        return;
      }
      const nowMs = Date.now() + utcOffsetSeconds * 1000;
      const d = new Date(nowMs);
      const formatted = new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'UTC'
      }).format(d);
      localClockEl.textContent = `Local time · ${formatted}`;
    };
    renderClock();
    clockInterval = setInterval(renderClock, 30000);
  }

  async function apiGet(params, signal) {
    const response = await fetch('/api/weather?' + new URLSearchParams(params), { signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Weather is temporarily unavailable.');
    return data;
  }

  function allQuickCities() {
    const list = [];
    const seen = new Set();
    favorites.forEach(fav => {
      const key = fav.name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ ...fav, isFav: true, city: fav.city || fav.name.split(',')[0] });
    });
    DEFAULT_CITIES.forEach(item => {
      const key = item.name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ ...item, isFav: false });
    });
    return list;
  }

  function isCurrentFavorite() {
    if (!currentPlace) return false;
    return favorites.some(f => f.name.toLowerCase() === currentPlace.name.toLowerCase());
  }

  function syncFavButton() {
    if (!favToggleBtn) return;
    const pinned = isCurrentFavorite();
    favToggleBtn.setAttribute('aria-pressed', String(pinned));
    favToggleBtn.setAttribute('aria-label', pinned ? 'Remove city from saved quick bar' : 'Pin city to quick bar');
    favToggleBtn.title = pinned ? 'Saved city' : 'Save city';
  }

  function renderQuickStrip() {
    if (!popularList) return;
    const cities = allQuickCities();
    const mapPinPayload = [];

    popularList.replaceChildren(...cities.map(item => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wx-city-chip';
      const active = currentPlace && item.name.toLowerCase() === currentPlace.name.toLowerCase();
      if (active) btn.setAttribute('aria-current', 'true');

      const snap = snapshots.get(item.name);
      const cur = snap?.current || snap?.forecast?.[0];
      const tempText = cur && Number.isFinite(cur.temperature) ? fmtTemp(cur.temperature) : '…';

      if (cur && Number.isFinite(cur.temperature)) {
        mapPinPayload.push({
          city: item.city,
          name: item.name,
          lat: item.lat,
          lon: item.lon,
          tempText
        });
      }

      const starMarkup = item.isFav
        ? '<svg class="wx-chip-star" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3.2 2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17.1 6.6 20l1-6.1-4.4-4.3 6.1-.9L12 3.2Z"></path></svg>'
        : '';
      const iconMarkup = cur ? weatherIconSvg(cur.conditionKey || cur.symbol || 'cloudy', 16) : '';

      btn.innerHTML = `${starMarkup}<span class="wx-chip-name"></span>${iconMarkup}<strong class="wx-chip-temp">${tempText}</strong>`;
      btn.querySelector('.wx-chip-name').textContent = item.city;
      btn.addEventListener('click', () => loadPlace(item));
      li.append(btn);
      return li;
    }));

    document.dispatchEvent(new CustomEvent('weather:cities-sync', { detail: mapPinPayload }));
  }

  function buildSummarySentence(data) {
    const cur = data.current;
    const next12 = (data.hourly || []).slice(0, 12);
    const maxPrecipHour = next12.reduce((best, h) => ((h.precipProb || 0) > (best?.precipProb || 0) ? h : best), null);
    const feelsDiff = Number.isFinite(cur.feelsLike) && Number.isFinite(cur.temperature)
      ? Math.round(toTempNum(cur.feelsLike) - toTempNum(cur.temperature))
      : 0;

    const parts = [];
    if (Math.abs(feelsDiff) >= 3) {
      parts.push(feelsDiff < 0 ? `Feels noticeably cooler with ${windBeaufortNote(cur.wind).toLowerCase()}.` : 'Feels warmer due to humidity.');
    } else if (Number.isFinite(cur.wind)) {
      parts.push(`${windBeaufortNote(cur.wind)} from the ${cardinalDir(cur.windDir)}.`);
    }

    if (maxPrecipHour && maxPrecipHour.precipProb >= 35) {
      parts.push(`Rain chances peak near ${parseLocalHourLabel(maxPrecipHour.time)} (${Math.round(maxPrecipHour.precipProb)}%).`);
    } else {
      parts.push('Low precipitation risk over the next 12 hours.');
    }
    return parts.join(' ');
  }

  // Living Atmospheric Hero Canvas
  let skyRaf = null;
  let skyParticles = [];
  let skyTheme = { mode: 'clear-day', isDay: true };

  function updateSkyCanvas(conditionKey, isDay) {
    if (!skyCanvas) return;
    let mode = 'cloudy';
    if (conditionKey.includes('storm')) mode = 'storm';
    else if (conditionKey.includes('rain') || conditionKey.includes('drizzle')) mode = 'rain';
    else if (conditionKey.includes('snow') || conditionKey.includes('sleet')) mode = 'snow';
    else if (conditionKey.includes('clear') && !isDay) mode = 'stars';
    else if (conditionKey.includes('clear') && isDay) mode = 'sun';

    skyTheme = { mode, isDay };
    const panel = byId('weather-panel');
    if (panel) panel.dataset.atmosphere = mode;

    const rect = skyCanvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, rect.width);
    const h = Math.max(240, rect.height);
    skyCanvas.width = Math.floor(w * dpr);
    skyCanvas.height = Math.floor(h * dpr);
    const ctx = skyCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = mode === 'rain' || mode === 'storm' ? 46 : mode === 'snow' ? 38 : mode === 'stars' ? 48 : 14;
    skyParticles = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.9 + Math.random() * (mode === 'cloudy' ? 42 : 2),
      vx: mode === 'rain' || mode === 'storm' ? -1.4 : (Math.random() - 0.5) * 0.4,
      vy: mode === 'rain' || mode === 'storm' ? 6.5 + Math.random() * 4 : mode === 'snow' ? 0.6 + Math.random() * 1 : 0.08,
      phase: Math.random() * Math.PI * 2
    }));

    if (skyRaf) cancelAnimationFrame(skyRaf);

    let flashAlpha = 0;
    const draw = () => {
      ctx.clearRect(0, 0, w, h);

      if (skyTheme.mode === 'sun') {
        const g = ctx.createRadialGradient(w * 0.85, h * 0.12, 8, w * 0.85, h * 0.12, w * 0.65);
        g.addColorStop(0, 'rgba(207, 176, 237, 0.22)');
        g.addColorStop(0.5, 'rgba(105, 54, 149, 0.12)');
        g.addColorStop(1, 'rgba(25, 17, 32, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      } else if (skyTheme.mode === 'stars') {
        skyParticles.forEach(p => {
          p.phase += 0.025;
          const a = 0.16 + 0.34 * Math.abs(Math.sin(p.phase));
          ctx.fillStyle = `rgba(245, 240, 250, ${a.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 0.65, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (skyTheme.mode === 'rain' || skyTheme.mode === 'storm') {
        ctx.strokeStyle = 'rgba(207, 176, 237, 0.28)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        skyParticles.forEach(p => {
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + p.vx * 1.8, p.y + p.vy * 1.8);
          p.x += p.vx;
          p.y += p.vy;
          if (p.y > h + 16) { p.y = -16; p.x = Math.random() * (w + 40); }
        });
        ctx.stroke();

        if (skyTheme.mode === 'storm') {
          if (flashAlpha <= 0 && Math.random() < 0.004) flashAlpha = 0.22;
          if (flashAlpha > 0) {
            ctx.fillStyle = `rgba(225, 206, 248, ${flashAlpha.toFixed(3)})`;
            ctx.fillRect(0, 0, w, h);
            flashAlpha = Math.max(0, flashAlpha - 0.018);
          }
        }
      } else if (skyTheme.mode === 'snow') {
        ctx.fillStyle = 'rgba(245, 240, 250, 0.36)';
        skyParticles.forEach(p => {
          p.phase += 0.02;
          p.x += Math.sin(p.phase) * 0.45;
          p.y += p.vy;
          if (p.y > h + 8) { p.y = -8; p.x = Math.random() * w; }
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        });
      } else {
        skyParticles.forEach(p => {
          p.x += 0.14;
          if (p.x > w + p.r * 2) p.x = -p.r * 2;
          const g = ctx.createRadialGradient(p.x, p.y * 0.6, 2, p.x, p.y * 0.6, p.r * 1.6);
          g.addColorStop(0, 'rgba(207, 176, 237, 0.075)');
          g.addColorStop(1, 'rgba(207, 176, 237, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y * 0.6, p.r * 1.6, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      if (!reducedMotion.matches && !document.hidden) {
        skyRaf = requestAnimationFrame(draw);
      }
    };

    draw();
  }

  // Interactive 48-Hour Scrubbable SVG Meteogram
  const METRIC_CONFIG = {
    temperature: {
      label: 'Temperature',
      getValue: h => (Number.isFinite(h.temperature) ? toTempNum(h.temperature) : null),
      format: v => `${Math.round(v)}${useFahrenheit() ? '°F' : '°C'}`,
      stroke: '#cfb0ed',
      fill: 'rgba(169, 105, 220, 0.24)'
    },
    rain: {
      label: 'Precipitation Chance',
      getValue: h => (Number.isFinite(h.precipProb) ? h.precipProb : 0),
      format: v => `${Math.round(v)}%`,
      stroke: '#7cc4fa',
      fill: 'rgba(124, 196, 250, 0.22)',
      fixedDomain: [0, 100]
    },
    wind: {
      label: 'Wind Speed',
      getValue: h => (Number.isFinite(h.wind) ? toWindNum(h.wind) : null),
      format: v => `${Math.round(v)} ${useFahrenheit() ? 'mph' : 'km/h'}`,
      stroke: '#9cdda9',
      fill: 'rgba(156, 221, 169, 0.20)',
      minZero: true
    },
    humidity: {
      label: 'Relative Humidity',
      getValue: h => (Number.isFinite(h.humidity) ? h.humidity : null),
      format: v => `${Math.round(v)}%`,
      stroke: '#b9a2f7',
      fill: 'rgba(185, 162, 247, 0.20)',
      fixedDomain: [0, 100]
    },
    uv: {
      label: 'UV Index',
      getValue: h => (Number.isFinite(h.uv) ? h.uv : 0),
      format: v => `${v.toFixed(1)} UV`,
      stroke: '#f4c77b',
      fill: 'rgba(244, 199, 123, 0.20)',
      minZero: true
    }
  };

  let chartPoints = [];
  let chartWidth = 960;

  function renderMeteogram() {
    if (!chartSvg || !currentData?.hourly?.length) return;
    const hours = currentData.hourly.slice(0, 48);
    const cfg = METRIC_CONFIG[activeMetric] || METRIC_CONFIG.temperature;
    const W = Math.max(340, Math.round(chartFrame?.clientWidth || 960));
    const H = 245;
    chartWidth = W;
    chartSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const pad = { top: 24, right: 16, bottom: 32, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const rawVals = hours.map(cfg.getValue);
    const valid = rawVals.filter(Number.isFinite);
    if (!valid.length) return;

    let minV = cfg.fixedDomain ? cfg.fixedDomain[0] : (cfg.minZero ? 0 : Math.min(...valid));
    let maxV = cfg.fixedDomain ? cfg.fixedDomain[1] : Math.max(...valid);
    if (maxV - minV < 4) {
      maxV += 2;
      if (!cfg.minZero && !cfg.fixedDomain) minV -= 2;
    } else if (!cfg.fixedDomain) {
      const margin = (maxV - minV) * 0.14;
      maxV += margin;
      if (!cfg.minZero) minV -= margin;
    }

    const xAt = i => pad.left + (hours.length > 1 ? (i / (hours.length - 1)) * plotW : 0);
    const yAt = v => pad.top + plotH - ((v - minV) / (maxV - minV)) * plotH;

    chartPoints = hours.map((h, i) => {
      const val = Number.isFinite(rawVals[i]) ? rawVals[i] : minV;
      return { x: xAt(i), y: yAt(val), val, hour: h, index: i };
    });

    // Smooth SVG path
    let lineD = `M ${chartPoints[0].x.toFixed(1)} ${chartPoints[0].y.toFixed(1)}`;
    for (let i = 1; i < chartPoints.length; i++) {
      const prev = chartPoints[i - 1];
      const curr = chartPoints[i];
      const cx = ((prev.x + curr.x) / 2).toFixed(1);
      lineD += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
    const areaD = `${lineD} L ${chartPoints[chartPoints.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${chartPoints[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;

    // Horizontal gridlines (4 steps)
    const gridSvg = [0, 0.33, 0.66, 1].map(t => {
      const y = pad.top + plotH * (1 - t);
      const v = minV + (maxV - minV) * t;
      const lbl = activeMetric === 'temperature' ? Math.round(v) + '°'
        : activeMetric === 'rain' || activeMetric === 'humidity' ? Math.round(v) + '%'
        : activeMetric === 'uv' ? v.toFixed(0)
        : Math.round(v);
      return `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" class="wx-grid-line"></line>
              <text x="${pad.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="wx-axis-label">${lbl}</text>`;
    }).join('');

    // X-axis time labels (fewer on narrow mobile screens to stay crisp and uncrowded)
    const labelStep = W < 520 ? 12 : 6;
    const xTicksSvg = chartPoints.map((pt, i) => {
      const isMidnight = /T00:00/.test(pt.hour.time) && i > 0;
      const divider = isMidnight
        ? `<line x1="${pt.x.toFixed(1)}" y1="${pad.top}" x2="${pt.x.toFixed(1)}" y2="${pad.top + plotH}" class="wx-day-divider"></line>`
        : '';
      const label = i % labelStep === 0
        ? `<text x="${pt.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" class="wx-axis-label">${i === 0 ? 'Now' : parseLocalHourLabel(pt.hour.time)}</text>`
        : '';
      return divider + label;
    }).join('');

    // Subtle rain bars when on Rain tab
    const barsSvg = activeMetric === 'rain'
      ? chartPoints.map(pt => {
          const barW = Math.max(4, plotW / hours.length - 3);
          const barH = Math.max(0, pad.top + plotH - pt.y);
          return `<rect x="${(pt.x - barW / 2).toFixed(1)}" y="${pt.y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="rgba(124, 196, 250, 0.34)"></rect>`;
        }).join('')
      : '';

    const activePt = chartPoints[Math.min(activeHourIndex, chartPoints.length - 1)] || chartPoints[0];

    chartSvg.innerHTML = `
      <defs>
        <linearGradient id="wxAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${cfg.stroke}" stop-opacity="0.32"></stop>
          <stop offset="100%" stop-color="${cfg.stroke}" stop-opacity="0.01"></stop>
        </linearGradient>
      </defs>
      ${gridSvg}
      ${xTicksSvg}
      ${barsSvg}
      <path d="${areaD}" fill="url(#wxAreaGrad)"></path>
      <path d="${lineD}" fill="none" stroke="${cfg.stroke}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></path>
      <line id="wx-crosshair" x1="${activePt.x.toFixed(1)}" y1="${pad.top}" x2="${activePt.x.toFixed(1)}" y2="${pad.top + plotH}" class="wx-crosshair"></line>
      <circle id="wx-active-dot" cx="${activePt.x.toFixed(1)}" cy="${activePt.y.toFixed(1)}" r="5.5" fill="#191120" stroke="${cfg.stroke}" stroke-width="2.5"></circle>
    `;

    selectChartHour(activeHourIndex, false);
  }

  function selectChartHour(index, showTip = true) {
    if (!chartPoints.length) return;
    const clamped = Math.max(0, Math.min(chartPoints.length - 1, index));
    activeHourIndex = clamped;
    const pt = chartPoints[clamped];
    const h = pt.hour;
    const cfg = METRIC_CONFIG[activeMetric] || METRIC_CONFIG.temperature;

    const crosshair = byId('wx-crosshair');
    const dot = byId('wx-active-dot');
    if (crosshair) {
      crosshair.setAttribute('x1', pt.x.toFixed(1));
      crosshair.setAttribute('x2', pt.x.toFixed(1));
    }
    if (dot) {
      dot.setAttribute('cx', pt.x.toFixed(1));
      dot.setAttribute('cy', pt.y.toFixed(1));
    }

    const dayTag = h.time?.slice(0, 10) === currentData.hourly[0]?.time?.slice(0, 10)
      ? (clamped === 0 ? 'Now' : `Today ${parseLocalHourLabel(h.time)}`)
      : `${parseLocalDayName(h.time.slice(0, 10), 1).split(',')[0]} ${parseLocalHourLabel(h.time)}`;

    if (chartReadout) {
      chartReadout.textContent = `${dayTag} · ${cfg.label}: ${cfg.format(pt.val)} · ${h.conditionLabel} · Rain ${Math.round(h.precipProb || 0)}% · Wind ${fmtWind(h.wind)} ${cardinalDir(h.windDir)}`;
    }

    // Highlight matching hour chip in strip
    if (hoursStrip) {
      hoursStrip.querySelectorAll('button[data-hour-idx]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(Number(btn.dataset.hourIdx) === clamped));
      });
    }

    if (chartTooltip && showTip && chartFrame) {
      const pctX = (pt.x / chartWidth) * 100;
      chartTooltip.hidden = false;
      chartTooltip.style.left = `${Math.max(14, Math.min(86, pctX))}%`;
      chartTooltip.innerHTML = `
        <strong>${dayTag}</strong>
        <span>${cfg.format(pt.val)} · ${h.conditionLabel}</span>
        <small>Rain ${Math.round(h.precipProb || 0)}% · Wind ${fmtWind(h.wind)}</small>
      `;
    }
  }

  function scrubFromClientX(clientX) {
    if (!chartFrame || !chartPoints.length) return;
    const rect = chartFrame.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * chartWidth;
    let nearest = 0;
    let bestDist = Infinity;
    for (let i = 0; i < chartPoints.length; i++) {
      const d = Math.abs(chartPoints[i].x - relX);
      if (d < bestDist) {
        bestDist = d;
        nearest = i;
      }
    }
    selectChartHour(nearest, true);
  }

  if (chartFrame) {
    let dragging = false;
    chartFrame.addEventListener('pointerdown', e => {
      dragging = true;
      chartFrame.setPointerCapture?.(e.pointerId);
      scrubFromClientX(e.clientX);
    });
    chartFrame.addEventListener('pointermove', e => {
      if (dragging || e.pointerType === 'mouse') scrubFromClientX(e.clientX);
    });
    chartFrame.addEventListener('pointerup', () => { dragging = false; });
    chartFrame.addEventListener('pointerleave', () => {
      dragging = false;
      if (chartTooltip) chartTooltip.hidden = true;
    });
    chartFrame.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') { e.preventDefault(); selectChartHour(activeHourIndex + 1, true); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); selectChartHour(activeHourIndex - 1, true); }
    });
  }

  // Metric tab switching
  document.querySelectorAll('.wx-metric-tabs button[data-metric]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeMetric = btn.dataset.metric;
      document.querySelectorAll('.wx-metric-tabs button[data-metric]').forEach(other => {
        other.setAttribute('aria-selected', String(other === btn));
      });
      renderMeteogram();
    });
  });

  function renderHoursStrip() {
    if (!hoursStrip || !currentData?.hourly?.length) return;
    const subset = currentData.hourly.slice(0, 12);
    hoursStrip.replaceChildren(...subset.map((h, i) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wx-hour-item';
      btn.dataset.hourIdx = String(i);
      btn.setAttribute('aria-pressed', String(i === activeHourIndex));
      const rainTag = (h.precipProb || 0) >= 15 ? `<span class="wx-hour-rain">${Math.round(h.precipProb)}%</span>` : '<span class="wx-hour-rain wx-muted-rain">0%</span>';
      btn.innerHTML = `
        <time>${i === 0 ? 'Now' : parseLocalHourLabel(h.time)}</time>
        ${weatherIconSvg(h.conditionKey, 20)}
        <strong>${fmtTemp(h.temperature)}</strong>
        ${rainTag}
      `;
      btn.addEventListener('click', () => selectChartHour(i, true));
      li.append(btn);
      return li;
    }));
  }

  function renderInstruments() {
    if (!currentData) return;
    const cur = currentData.current;
    const today = currentData.daily?.[0];

    // Wind Compass
    const deg = Number.isFinite(cur.windDir) ? cur.windDir : 0;
    const needle = byId('wx-compass-needle');
    if (needle) needle.setAttribute('transform', `rotate(${Math.round(deg)} 60 60)`);
    byId('wx-wind-cardinal').textContent = `${cardinalDir(deg)} · ${Math.round(deg)}°`;
    byId('wx-wind-speed-big').textContent = fmtWind(cur.wind);
    byId('wx-wind-gusts').textContent = Number.isFinite(cur.windGusts) ? `Gusts up to ${fmtWind(cur.windGusts)}` : 'Steady flow';
    byId('wx-wind-desc').textContent = windBeaufortNote(cur.wind);

    // Solar Arc
    const srMins = parseMinutesOfDay(today?.sunrise);
    const ssMins = parseMinutesOfDay(today?.sunset);
    const nowMins = parseMinutesOfDay(cur.time);
    byId('wx-sunrise-val').textContent = parseLocalTimeHM(today?.sunrise);
    byId('wx-sunset-val').textContent = parseLocalTimeHM(today?.sunset);

    const progressArc = byId('wx-solar-progress');
    const solarDot = byId('wx-solar-dot');
    if (srMins !== null && ssMins !== null && ssMins > srMins) {
      const daylightMins = ssMins - srMins;
      const hrs = Math.floor(daylightMins / 60);
      const mins = daylightMins % 60;
      byId('wx-daylight-length').textContent = `${hrs}h ${mins}m daylight`;

      const ratio = nowMins === null ? 0.5 : Math.max(0, Math.min(1, (nowMins - srMins) / daylightMins));
      // Ellipse arc from (24, 84) to (216, 84) with rx=96, ry=68 centered at (120, 84)
      const angle = Math.PI * (1 - ratio);
      const cx = 120 + 96 * Math.cos(angle);
      const cy = 84 - 68 * Math.sin(angle);
      if (solarDot) {
        solarDot.setAttribute('cx', cx.toFixed(1));
        solarDot.setAttribute('cy', cy.toFixed(1));
        solarDot.classList.toggle('wx-is-night', nowMins !== null && (nowMins < srMins || nowMins > ssMins));
      }
      if (progressArc) {
        const len = progressArc.getTotalLength ? progressArc.getTotalLength() : 260;
        progressArc.style.strokeDasharray = String(len);
        progressArc.style.strokeDashoffset = String(len * (1 - ratio));
      }
    } else {
      byId('wx-daylight-length').textContent = '--';
    }

    // Air Quality
    const aqi = currentData.airQuality?.usAqi ?? null;
    const aqiInfo = aqiMeta(aqi);
    byId('wx-aqi-val').textContent = Number.isFinite(aqi) ? String(aqi) : 'N/A';
    byId('wx-aqi-label').textContent = currentData.airQuality?.pm25 !== null && currentData.airQuality?.pm25 !== undefined
      ? `${aqiInfo.label} · PM2.5 ${currentData.airQuality.pm25} µg/m³`
      : aqiInfo.label;
    const aqiBar = byId('wx-aqi-bar');
    if (aqiBar) {
      aqiBar.style.width = `${aqiInfo.pct}%`;
      aqiBar.dataset.tone = aqiInfo.tone;
    }

    // UV Index
    const uvVal = Number.isFinite(cur.uv) ? cur.uv : null;
    const uvInfo = uvMeta(uvVal);
    byId('wx-uv-val').textContent = uvVal !== null ? uvVal.toFixed(1) : 'N/A';
    byId('wx-uv-label').textContent = uvInfo.label;
    const uvBar = byId('wx-uv-bar');
    if (uvBar) {
      uvBar.style.width = `${uvInfo.pct}%`;
      uvBar.dataset.tone = uvInfo.tone;
    }

    // Pressure, Dew point, Visibility, Cloud cover
    byId('wx-pressure-val').textContent = Number.isFinite(cur.pressure) ? `${Math.round(cur.pressure)} hPa` : '--';
    byId('wx-pressure-label').textContent = pressureNote(cur.pressure);

    byId('wx-dewpoint-val').textContent = Number.isFinite(cur.dewPoint) ? fmtTempUnit(cur.dewPoint) : '--';
    byId('wx-dewpoint-label').textContent = dewPointNote(cur.dewPoint);

    byId('wx-visibility-val').textContent = fmtVisibility(cur.visibility);
    byId('wx-visibility-label').textContent = visibilityNote(cur.visibility);

    byId('wx-clouds-val').textContent = Number.isFinite(cur.cloudCover) ? `${Math.round(cur.cloudCover)}%` : '--';
    byId('wx-clouds-label').textContent = cloudNote(cur.cloudCover);
  }

  function renderDailyForecast() {
    if (!dailyList) return;
    const days = currentData?.daily || [];
    if (!days.length) {
      dailyList.innerHTML = '<li class="wx-daily-empty">7-day outlook is temporarily unavailable for this provider.</li>';
      return;
    }

    const allMin = Math.min(...days.map(d => d.tempMin).filter(Number.isFinite));
    const allMax = Math.max(...days.map(d => d.tempMax).filter(Number.isFinite));
    const span = Math.max(1, allMax - allMin);

    dailyList.replaceChildren(...days.map((day, idx) => {
      const li = document.createElement('li');
      li.className = 'wx-day-row';
      const isExpanded = expandedDayDate === day.date;

      const leftPct = Number.isFinite(day.tempMin) ? ((day.tempMin - allMin) / span) * 100 : 0;
      const widthPct = Number.isFinite(day.tempMin) && Number.isFinite(day.tempMax)
        ? Math.max(8, ((day.tempMax - day.tempMin) / span) * 100)
        : 20;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wx-day-trigger';
      btn.setAttribute('aria-expanded', String(isExpanded));

      const rainMarkup = (day.precipProbMax || 0) >= 15
        ? `<span class="wx-day-rain">${Math.round(day.precipProbMax)}%</span>`
        : '<span class="wx-day-rain wx-muted-rain">--</span>';

      btn.innerHTML = `
        <span class="wx-day-name">${parseLocalDayName(day.date, idx)}</span>
        <span class="wx-day-cond">${weatherIconSvg(day.conditionKey, 20)}<span>${day.conditionLabel}</span></span>
        ${rainMarkup}
        <span class="wx-day-range">
          <span class="wx-day-low">${fmtTemp(day.tempMin)}</span>
          <span class="wx-range-track" aria-hidden="true"><span class="wx-range-fill" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></span></span>
          <span class="wx-day-high">${fmtTemp(day.tempMax)}</span>
        </span>
        <svg class="wx-day-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
      `;

      const detail = document.createElement('div');
      detail.className = 'wx-day-detail';
      detail.hidden = !isExpanded;
      detail.innerHTML = `
        <dl class="wx-day-stats">
          <div><dt>Precipitation</dt><dd>${Math.round(day.precipProbMax || 0)}% (${fmtPrecip(day.precipSum || 0)})</dd></div>
          <div><dt>Max Wind</dt><dd>${fmtWind(day.windMax)}</dd></div>
          <div><dt>Peak UV</dt><dd>${Number.isFinite(day.uvMax) ? `${day.uvMax.toFixed(1)} · ${uvMeta(day.uvMax).label}` : '--'}</dd></div>
          <div><dt>Sunrise / Sunset</dt><dd>${parseLocalTimeHM(day.sunrise)} · ${parseLocalTimeHM(day.sunset)}</dd></div>
        </dl>
      `;

      btn.addEventListener('click', () => {
        expandedDayDate = expandedDayDate === day.date ? null : day.date;
        renderDailyForecast();
      });

      li.append(btn, detail);
      return li;
    }));
  }

  function renderAll() {
    if (!currentData || !currentPlace) return;
    const cur = currentData.current;
    const today = currentData.daily?.[0];

    byId('weather-place').textContent = currentPlace.name;
    byId('wx-place-coords').textContent = `${Math.abs(currentPlace.lat).toFixed(2)}°${currentPlace.lat >= 0 ? 'N' : 'S'}, ${Math.abs(currentPlace.lon).toFixed(2)}°${currentPlace.lon >= 0 ? 'E' : 'W'}`;
    byId('wx-hero-icon').innerHTML = weatherIconSvg(cur.conditionKey, 52);
    byId('weather-temp').textContent = fmtTempUnit(cur.temperature);
    byId('weather-conditions').textContent = cur.conditionLabel;
    byId('wx-feels-like').textContent = `Feels like ${fmtTempUnit(cur.feelsLike)}`;
    byId('wx-high-low').textContent = today
      ? `H ${fmtTemp(today.tempMax)} / L ${fmtTemp(today.tempMin)}`
      : '';
    byId('wx-summary-line').textContent = buildSummarySentence(currentData);

    byId('weather-wind').textContent = `${fmtWind(cur.wind)} ${cardinalDir(cur.windDir)}`;
    byId('weather-humidity').textContent = Number.isFinite(cur.humidity) ? `${Math.round(cur.humidity)}%` : '--';
    byId('weather-rain').textContent = `${Math.round(cur.precipProb || 0)}%`;
    byId('wx-uv-quick').textContent = Number.isFinite(cur.uv) ? `${cur.uv.toFixed(1)} (${uvMeta(cur.uv).label})` : '--';

    const updated = currentData.updatedAt ? new Date(currentData.updatedAt) : null;
    byId('weather-time').textContent = updated && Number.isFinite(updated.getTime())
      ? `Updated ${updated.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
      : '';

    startLocalClock(currentData.utcOffsetSeconds);
    syncFavButton();
    updateSkyCanvas(cur.conditionKey, cur.isDay);
    renderMeteogram();
    renderHoursStrip();
    renderInstruments();
    renderDailyForecast();
    renderQuickStrip();
  }

  async function loadPlace(place, { skipFly = false, focusHeading = false } = {}) {
    activeController?.abort();
    activeController = new AbortController();
    const id = ++requestId;
    const lat = Number(Number(place.lat).toFixed(4));
    const lon = Number(Number(place.lon).toFixed(4));
    const name = place.name || `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;

    closeAutocomplete();
    statusEl.textContent = `Loading telemetry for ${name}…`;
    byId('weather-panel')?.classList.add('wx-loading');

    try {
      const cached = snapshots.get(name);
      const data = cached && (Date.now() - cached._fetchedAt < 300000)
        ? cached
        : { ...(await apiGet({ lat: lat.toFixed(3), lon: lon.toFixed(3) }, activeController.signal)), _fetchedAt: Date.now() };
      if (id !== requestId) return;

      snapshots.set(name, data);
      currentPlace = { name, city: place.city || name.split(',')[0], lat, lon };
      currentData = data;
      activeHourIndex = 0;
      expandedDayDate = null;
      saveJson(STORAGE_LAST, currentPlace);

      statusEl.textContent = '';
      byId('weather-panel')?.classList.remove('wx-loading');
      renderAll();

      document.dispatchEvent(new CustomEvent('weather:location', {
        detail: {
          name,
          lat,
          lon,
          windSpeed: data.current?.wind,
          windDir: data.current?.windDir,
          skipFly
        }
      }));

      if (focusHeading) byId('weather-place')?.focus();
    } catch (error) {
      if (id !== requestId || error.name === 'AbortError') return;
      byId('weather-panel')?.classList.remove('wx-loading');
      statusEl.textContent = (error.message || 'Weather is unavailable right now.') + ' Select another city or try again.';
    }
  }

  // Search autocomplete
  function closeAutocomplete() {
    if (!resultsEl || !searchInput) return;
    resultsEl.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    activeResultIndex = -1;
  }

  function renderAutocomplete(places) {
    if (!resultsEl || !searchInput) return;
    searchResults = places;
    activeResultIndex = -1;
    if (!places.length) {
      resultsEl.innerHTML = '<li class="wx-autocomplete-empty">No matching cities found. Try a broader city name.</li>';
      resultsEl.hidden = false;
      searchInput.setAttribute('aria-expanded', 'true');
      return;
    }

    resultsEl.replaceChildren(...places.map((place, idx) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = `wx-opt-${idx}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `<strong></strong><small></small>`;
      btn.querySelector('strong').textContent = place.city || place.name.split(',')[0];
      btn.querySelector('small').textContent = place.region || place.name;
      btn.addEventListener('click', () => {
        searchInput.value = place.city || place.name;
        loadPlace(place, { focusHeading: true });
      });
      li.append(btn);
      return li;
    }));
    resultsEl.hidden = false;
    searchInput.setAttribute('aria-expanded', 'true');
  }

  async function runCitySearch(query) {
    if (query.length < 2) {
      closeAutocomplete();
      return;
    }
    try {
      const { places } = await apiGet({ city: query });
      if (searchInput.value.trim() !== query) return;
      renderAutocomplete(places || []);
    } catch {
      statusEl.textContent = 'City search is temporarily unavailable. Try clicking on the map instead.';
    }
  }

  searchInput?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (q.length < 2) {
      closeAutocomplete();
      return;
    }
    searchTimer = setTimeout(() => runCitySearch(q), 240);
  });

  searchInput?.addEventListener('keydown', e => {
    if (resultsEl.hidden || !searchResults.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeResultIndex = (activeResultIndex + 1) % searchResults.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeResultIndex = (activeResultIndex - 1 + searchResults.length) % searchResults.length;
    } else if (e.key === 'Enter' && activeResultIndex >= 0) {
      e.preventDefault();
      const chosen = searchResults[activeResultIndex];
      searchInput.value = chosen.city || chosen.name;
      loadPlace(chosen, { focusHeading: true });
      return;
    } else if (e.key === 'Escape') {
      closeAutocomplete();
      return;
    } else {
      return;
    }
    resultsEl.querySelectorAll('li[role="option"]').forEach((li, i) => {
      li.classList.toggle('wx-is-highlighted', i === activeResultIndex);
    });
  });

  byId('weather-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const q = searchInput.value.trim();
    if (q.length < 2) {
      statusEl.textContent = 'Enter at least two characters to search.';
      return;
    }
    statusEl.textContent = 'Searching cities…';
    try {
      const { places } = await apiGet({ city: q });
      statusEl.textContent = '';
      if (places?.length === 1) {
        loadPlace(places[0], { focusHeading: true });
      } else {
        renderAutocomplete(places || []);
      }
    } catch (err) {
      statusEl.textContent = err.message || 'City search is unavailable.';
    }
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('#weather-form')) closeAutocomplete();
  });

  // GPS locate me
  byId('weather-location')?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      statusEl.textContent = 'Location access is unavailable in this browser. Search a city or click the map instead.';
      return;
    }
    statusEl.textContent = 'Detecting your coordinates…';
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const lat = Number(coords.latitude.toFixed(4));
      const lon = Number(coords.longitude.toFixed(4));
      let name = 'Your location';
      try {
        const rev = await apiGet({ reverse: '1', lat: lat.toFixed(4), lon: lon.toFixed(4) });
        if (rev?.name) name = rev.name;
      } catch {}
      loadPlace({ name, lat, lon }, { focusHeading: true });
    }, err => {
      statusEl.textContent = err.code === 1
        ? 'Location permission was blocked. Search for a city or click anywhere on the radar map.'
        : 'Could not determine your location. Search for a city or click the map.';
    }, { timeout: 10000, maximumAge: 300000 });
  });

  // Save / unsave favorite city
  favToggleBtn?.addEventListener('click', () => {
    if (!currentPlace) return;
    const key = currentPlace.name.toLowerCase();
    const exists = favorites.some(f => f.name.toLowerCase() === key);
    if (exists) {
      favorites = favorites.filter(f => f.name.toLowerCase() !== key);
    } else {
      favorites = [{ ...currentPlace }, ...favorites].slice(0, 8);
    }
    saveJson(STORAGE_FAVS, favorites);
    syncFavButton();
    renderQuickStrip();
  });

  // Unit switch
  document.querySelectorAll('[name="weather-unit"]').forEach(radio => {
    radio.addEventListener('change', () => {
      try { localStorage.setItem(STORAGE_UNIT, radio.value); } catch {}
      renderAll();
    });
  });

  // Map click reverse-geocode & load
  document.addEventListener('weather:map-pick', async ({ detail: { lat, lon } }) => {
    statusEl.textContent = 'Loading weather for selected map point…';
    let name = `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
    try {
      const rev = await apiGet({ reverse: '1', lat: lat.toFixed(4), lon: lon.toFixed(4) });
      if (rev?.name) name = rev.name;
    } catch {}
    loadPlace({ name, lat, lon }, { skipFly: true });
  });

  // Map city pin click
  document.addEventListener('weather:city-select', ({ detail }) => {
    if (detail) loadPlace(detail);
  });

  window.addEventListener('resize', () => {
    if (currentData?.current) {
      updateSkyCanvas(currentData.current.conditionKey, currentData.current.isDay);
      renderMeteogram();
    }
  });

  // Initial boot: render quick strip, load last city (or New York), and hydrate popular cities in background
  renderQuickStrip();
  const initialPlace = loadJson(STORAGE_LAST, null) || DEFAULT_CITIES[0];
  loadPlace(initialPlace, { skipFly: false });

  allQuickCities().forEach(async item => {
    if (item.name.toLowerCase() === initialPlace.name.toLowerCase()) return;
    try {
      const data = await apiGet({ lat: item.lat.toFixed(3), lon: item.lon.toFixed(3) });
      snapshots.set(item.name, { ...data, _fetchedAt: Date.now() });
      renderQuickStrip();
    } catch {}
  });
})();
