const providerHeaders = {
  'User-Agent': 'PlasmaX Weather/2.0 (https://plasmax.io/weather/)',
  Accept: 'application/json'
};

async function readProvider(url, timeoutMs = 8000) {
  const response = await fetch(url, { headers: providerHeaders, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error('Weather provider unavailable');
  return response.json();
}

function wmoToCondition(code, isDay = 1) {
  const day = Boolean(isDay);
  if (code === 0) return { key: day ? 'clear-day' : 'clear-night', label: 'Clear sky' };
  if (code === 1) return { key: day ? 'mostly-clear-day' : 'mostly-clear-night', label: 'Mostly clear' };
  if (code === 2) return { key: day ? 'partly-cloudy-day' : 'partly-cloudy-night', label: 'Partly cloudy' };
  if (code === 3) return { key: 'cloudy', label: 'Overcast' };
  if (code === 45 || code === 48) return { key: 'fog', label: code === 48 ? 'Rime fog' : 'Fog' };
  if (code >= 51 && code <= 55) return { key: 'drizzle', label: code === 55 ? 'Dense drizzle' : 'Light drizzle' };
  if (code === 56 || code === 57) return { key: 'sleet', label: 'Freezing drizzle' };
  if (code === 61 || code === 63) return { key: 'rain', label: code === 61 ? 'Light rain' : 'Moderate rain' };
  if (code === 65) return { key: 'heavy-rain', label: 'Heavy rain' };
  if (code === 66 || code === 67) return { key: 'sleet', label: 'Freezing rain' };
  if (code >= 71 && code <= 77) return { key: 'snow', label: code === 75 ? 'Heavy snow' : 'Snow' };
  if (code >= 80 && code <= 82) return { key: code === 82 ? 'heavy-rain' : 'rain', label: code === 82 ? 'Heavy showers' : 'Rain showers' };
  if (code === 85 || code === 86) return { key: 'snow', label: 'Snow showers' };
  if (code >= 95 && code <= 99) return { key: 'storm', label: code >= 96 ? 'Thunderstorm with hail' : 'Thunderstorms' };
  return { key: 'cloudy', label: 'Variable' };
}

function metSymbolToWmo(symbol = '') {
  if (symbol.startsWith('clearsky')) return 0;
  if (symbol.startsWith('fair')) return 1;
  if (symbol.startsWith('partlycloudy')) return 2;
  if (symbol.startsWith('cloudy')) return 3;
  if (symbol.includes('thunder')) return 95;
  if (symbol.includes('sleet')) return 66;
  if (symbol.includes('snow')) return 73;
  if (symbol.includes('heavyrain')) return 65;
  if (symbol.includes('rain')) return 61;
  if (symbol.includes('fog')) return 45;
  return 2;
}

function parseCoordinate(value, maxAbs) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || Math.abs(num) > maxAbs) return null;
  return num;
}

async function handleCitySearch(req, res) {
  const city = req.query.city.trim();
  if (city.length < 2 || city.length > 100) {
    return res.status(400).json({ error: 'Enter at least two characters to search.' });
  }
  try {
    const url = new URL('https://photon.komoot.io/api/');
    url.search = new URLSearchParams({ q: city, limit: '6', lang: 'en' });
    for (const layer of ['city', 'locality']) url.searchParams.append('layer', layer);
    const data = await readProvider(url, 6000);
    const seen = new Set();
    const places = (data.features || [])
      .filter(f => f.properties?.name && f.geometry?.type === 'Point')
      .map(({ geometry, properties }) => {
        const name = [...new Set([properties.name, properties.state, properties.country].filter(Boolean))].join(', ');
        return {
          name,
          city: properties.name,
          region: [properties.state, properties.country].filter(Boolean).join(', '),
          lat: Number(geometry.coordinates[1].toFixed(4)),
          lon: Number(geometry.coordinates[0].toFixed(4))
        };
      })
      .filter(p => {
        const key = p.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=7200');
    return res.json({ places });
  } catch {
    return res.status(503).json({ error: 'City search is temporarily unavailable. Try again in a moment.' });
  }
}

async function handleReverseGeocode(lat, lon, res) {
  try {
    const url = new URL('https://photon.komoot.io/reverse');
    url.search = new URLSearchParams({ lat: lat.toFixed(4), lon: lon.toFixed(4), lang: 'en' });
    const data = await readProvider(url, 5000);
    const props = data.features?.[0]?.properties;
    const primary = props?.city || props?.town || props?.village || props?.locality || props?.county || props?.name;
    const parts = [...new Set([primary, props?.state, props?.country].filter(Boolean))];
    const name = parts.length ? parts.join(', ') : `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
    res.setHeader('Cache-Control', 'public, s-maxage=3600');
    return res.json({ name, lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) });
  } catch {
    return res.json({ name: `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`, lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) });
  }
}

async function handleRadarFrames(res) {
  try {
    const data = await readProvider('https://api.rainviewer.com/public/weather-maps.json', 6000);
    const host = typeof data.host === 'string' && data.host.startsWith('https://') ? data.host : 'https://tilecache.rainviewer.com';
    const past = Array.isArray(data.radar?.past)
      ? data.radar.past.slice(-6).map(frame => ({ time: frame.time, path: frame.path, kind: 'past' }))
      : [];
    const nowcast = Array.isArray(data.radar?.nowcast)
      ? data.radar.nowcast.slice(0, 2).map(frame => ({ time: frame.time, path: frame.path, kind: 'forecast' }))
      : [];
    const frames = [...past, ...nowcast];
    if (!frames.length) throw new Error('No radar frames');
    res.setHeader('Cache-Control', 'public, s-maxage=180, stale-while-revalidate=360');
    return res.json({ provider: 'rainviewer', host, generated: data.generated || Math.floor(Date.now() / 1000), frames });
  } catch {
    res.setHeader('Cache-Control', 'public, s-maxage=60');
    return res.json({ provider: 'nexrad-fallback', frames: [] });
  }
}

async function handleBatchCurrent(rawBatch, res) {
  const pairs = rawBatch.split(';').slice(0, 12).map(pair => {
    const [latStr, lonStr] = pair.split(',');
    const lat = parseCoordinate(latStr, 90);
    const lon = parseCoordinate(lonStr, 180);
    return lat !== null && lon !== null ? [lat.toFixed(2), lon.toFixed(2)] : null;
  }).filter(Boolean);

  if (!pairs.length) return res.status(400).json({ error: 'Provide valid coordinates.' });

  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude: pairs.map(p => p[0]).join(','),
      longitude: pairs.map(p => p[1]).join(','),
      current: 'temperature_2m,weather_code,is_day'
    });
    const raw = await readProvider(url, 6000);
    const rows = Array.isArray(raw) ? raw : [raw];
    const items = rows.map(row => {
      const cur = row?.current || {};
      const cond = wmoToCondition(cur.weather_code ?? 2, cur.is_day ?? 1);
      return {
        temperature: Number.isFinite(cur.temperature_2m) ? cur.temperature_2m : null,
        conditionKey: cond.key,
        conditionLabel: cond.label
      };
    });
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1200');
    return res.json({ items });
  } catch {
    return res.status(503).json({ error: 'Quick city temperatures are temporarily unavailable.' });
  }
}

async function fetchOpenMeteo(lat, lon) {
  const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast');
  forecastUrl.search = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    timezone: 'auto',
    forecast_days: '7',
    wind_speed_unit: 'ms',
    current: [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'is_day',
      'precipitation',
      'weather_code',
      'cloud_cover',
      'pressure_msl',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m'
    ].join(','),
    hourly: [
      'temperature_2m',
      'apparent_temperature',
      'relative_humidity_2m',
      'dew_point_2m',
      'precipitation_probability',
      'precipitation',
      'weather_code',
      'cloud_cover',
      'visibility',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
      'uv_index',
      'is_day'
    ].join(','),
    daily: [
      'weather_code',
      'temperature_2m_max',
      'temperature_2m_min',
      'sunrise',
      'sunset',
      'uv_index_max',
      'precipitation_sum',
      'precipitation_probability_max',
      'wind_speed_10m_max'
    ].join(',')
  });

  const aqiUrl = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  aqiUrl.search = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    timezone: 'auto',
    current: 'us_aqi,pm2_5,pm10,ozone'
  });

  const [forecastResult, aqiResult] = await Promise.allSettled([
    readProvider(forecastUrl, 8000),
    readProvider(aqiUrl, 5000)
  ]);

  if (forecastResult.status !== 'fulfilled') throw forecastResult.reason;
  const data = forecastResult.value;
  const cur = data.current || {};
  const hourly = data.hourly || {};
  const daily = data.daily || {};

  if (!Number.isFinite(cur.temperature_2m) || !Array.isArray(hourly.time) || !hourly.time.length) {
    throw new Error('Incomplete Open-Meteo forecast');
  }

  // Locate current local hour index in hourly.time
  const curPrefix = typeof cur.time === 'string' ? cur.time.slice(0, 13) : '';
  let startIndex = curPrefix ? hourly.time.findIndex(t => t.startsWith(curPrefix)) : 0;
  if (startIndex < 0) startIndex = 0;

  const hourlySlice = [];
  const limit = Math.min(hourly.time.length, startIndex + 48);
  for (let i = startIndex; i < limit; i++) {
    const code = hourly.weather_code?.[i] ?? 2;
    const isDay = hourly.is_day?.[i] ?? 1;
    const cond = wmoToCondition(code, isDay);
    hourlySlice.push({
      time: hourly.time[i],
      temperature: hourly.temperature_2m?.[i] ?? null,
      feelsLike: hourly.apparent_temperature?.[i] ?? null,
      humidity: hourly.relative_humidity_2m?.[i] ?? null,
      dewPoint: hourly.dew_point_2m?.[i] ?? null,
      precipProb: hourly.precipitation_probability?.[i] ?? 0,
      rain: hourly.precipitation?.[i] ?? 0,
      wind: hourly.wind_speed_10m?.[i] ?? null,
      windDir: hourly.wind_direction_10m?.[i] ?? null,
      windGusts: hourly.wind_gusts_10m?.[i] ?? null,
      uv: hourly.uv_index?.[i] ?? 0,
      cloudCover: hourly.cloud_cover?.[i] ?? null,
      visibility: hourly.visibility?.[i] ?? null,
      weatherCode: code,
      conditionKey: cond.key,
      conditionLabel: cond.label,
      isDay: Boolean(isDay)
    });
  }

  const dailyList = (daily.time || []).slice(0, 7).map((date, i) => {
    const code = daily.weather_code?.[i] ?? 2;
    const cond = wmoToCondition(code, 1);
    return {
      date,
      weatherCode: code,
      conditionKey: cond.key,
      conditionLabel: cond.label,
      tempMax: daily.temperature_2m_max?.[i] ?? null,
      tempMin: daily.temperature_2m_min?.[i] ?? null,
      sunrise: daily.sunrise?.[i] ?? null,
      sunset: daily.sunset?.[i] ?? null,
      uvMax: daily.uv_index_max?.[i] ?? null,
      precipSum: daily.precipitation_sum?.[i] ?? 0,
      precipProbMax: daily.precipitation_probability_max?.[i] ?? 0,
      windMax: daily.wind_speed_10m_max?.[i] ?? null
    };
  });

  const currentHour = hourlySlice[0] || {};
  const curCond = wmoToCondition(cur.weather_code ?? currentHour.weatherCode ?? 2, cur.is_day ?? 1);
  const aqiData = aqiResult.status === 'fulfilled' ? aqiResult.value?.current : null;

  const current = {
    time: cur.time || currentHour.time,
    temperature: cur.temperature_2m,
    feelsLike: Number.isFinite(cur.apparent_temperature) ? cur.apparent_temperature : cur.temperature_2m,
    humidity: cur.relative_humidity_2m ?? currentHour.humidity ?? null,
    dewPoint: currentHour.dewPoint ?? null,
    wind: cur.wind_speed_10m ?? currentHour.wind ?? null,
    windDir: cur.wind_direction_10m ?? currentHour.windDir ?? null,
    windGusts: cur.wind_gusts_10m ?? currentHour.windGusts ?? null,
    pressure: cur.pressure_msl ?? null,
    cloudCover: cur.cloud_cover ?? currentHour.cloudCover ?? null,
    visibility: currentHour.visibility ?? null,
    uv: currentHour.uv ?? null,
    rain: cur.precipitation ?? currentHour.rain ?? 0,
    precipProb: currentHour.precipProb ?? 0,
    weatherCode: cur.weather_code ?? 2,
    conditionKey: curCond.key,
    conditionLabel: curCond.label,
    isDay: Boolean(cur.is_day ?? 1)
  };

  // Backwards-compatible forecast array for lightweight consumers
  const forecast = hourlySlice.slice(0, 7).map(h => ({
    time: h.time,
    temperature: h.temperature,
    wind: h.wind,
    humidity: h.humidity,
    symbol: h.conditionKey,
    rain: h.rain
  }));

  return {
    provider: 'open-meteo',
    timezone: data.timezone || 'UTC',
    utcOffsetSeconds: Number.isFinite(data.utc_offset_seconds) ? data.utc_offset_seconds : 0,
    updatedAt: new Date().toISOString(),
    current,
    hourly: hourlySlice,
    daily: dailyList,
    airQuality: aqiData && Number.isFinite(aqiData.us_aqi) ? {
      usAqi: Math.round(aqiData.us_aqi),
      pm25: Number.isFinite(aqiData.pm2_5) ? Number(aqiData.pm2_5.toFixed(1)) : null,
      pm10: Number.isFinite(aqiData.pm10) ? Number(aqiData.pm10.toFixed(1)) : null,
      ozone: Number.isFinite(aqiData.ozone) ? Math.round(aqiData.ozone) : null
    } : null,
    forecast
  };
}

async function fetchMetNorwayFallback(lat, lon) {
  const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/compact');
  url.search = new URLSearchParams({ lat: lat.toFixed(2), lon: lon.toFixed(2) });
  const data = await readProvider(url, 8000);
  const series = (data.properties?.timeseries || []).slice(0, 48).map(({ time, data: d }) => {
    const inst = d.instant?.details || {};
    const symbol = d.next_1_hours?.summary?.symbol_code || d.next_6_hours?.summary?.symbol_code || '';
    const code = metSymbolToWmo(symbol);
    const isDay = !symbol.includes('night');
    const cond = wmoToCondition(code, isDay);
    return {
      time,
      temperature: inst.air_temperature,
      feelsLike: inst.air_temperature,
      humidity: inst.relative_humidity ?? null,
      dewPoint: null,
      precipProb: (d.next_1_hours?.details?.precipitation_amount ?? 0) > 0 ? 60 : 0,
      rain: d.next_1_hours?.details?.precipitation_amount ?? 0,
      wind: inst.wind_speed ?? null,
      windDir: inst.wind_from_direction ?? null,
      windGusts: null,
      pressure: inst.air_pressure_at_sea_level ?? null,
      cloudCover: inst.cloud_area_fraction ?? null,
      visibility: null,
      uv: null,
      weatherCode: code,
      conditionKey: cond.key,
      conditionLabel: cond.label,
      isDay
    };
  }).filter(p => Number.isFinite(p.temperature));

  if (!series.length) throw new Error('Forecast unavailable');
  const current = series[0];
  return {
    provider: 'met-norway',
    timezone: 'UTC',
    utcOffsetSeconds: 0,
    updatedAt: data.properties?.meta?.updated_at || new Date().toISOString(),
    current,
    hourly: series,
    daily: [],
    airQuality: null,
    forecast: series.slice(0, 7).map(h => ({
      time: h.time,
      temperature: h.temperature,
      wind: h.wind,
      humidity: h.humidity,
      symbol: h.conditionKey,
      rain: h.rain
    }))
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  res.setHeader('Cache-Control', 'no-store');

  if (req.query.radar === '1') {
    return handleRadarFrames(res);
  }

  if (typeof req.query.batch === 'string') {
    return handleBatchCurrent(req.query.batch, res);
  }

  if (typeof req.query.city === 'string') {
    return handleCitySearch(req, res);
  }

  const lat = parseCoordinate(req.query.lat, 90);
  const lon = parseCoordinate(req.query.lon, 180);
  if (lat === null || lon === null) {
    return res.status(400).json({ error: 'Choose a valid location.' });
  }

  if (req.query.reverse === '1') {
    return handleReverseGeocode(lat, lon, res);
  }

  try {
    let payload;
    try {
      payload = await fetchOpenMeteo(lat, lon);
    } catch {
      payload = await fetchMetNorwayFallback(lat, lon);
    }
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1200');
    return res.json(payload);
  } catch {
    return res.status(503).json({ error: 'Weather is unavailable for this location. Try again in a moment.' });
  }
}
