const providerHeaders = { 'User-Agent': 'PlasmaX Weather/1.0 (https://plasmax.io/weather/)', Accept: 'application/json' };

async function readProvider(url) {
  const response = await fetch(url, { headers: providerHeaders, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Weather provider unavailable');
  return response.json();
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  res.setHeader('Cache-Control', 'no-store');

  if (typeof req.query.city === 'string') {
    const city = req.query.city.trim();
    if (city.length < 2 || city.length > 100) return res.status(400).json({ error: 'Enter a city name.' });
    try {
      const url = new URL('https://photon.komoot.io/api/');
      url.search = new URLSearchParams({ q: city, limit: '5', lang: 'en' });
      for (const layer of ['city', 'locality']) url.searchParams.append('layer', layer);
      const data = await readProvider(url);
      const places = (data.features || []).filter(feature => feature.properties?.name && feature.geometry?.type === 'Point')
        .map(({ geometry, properties }) => ({
          name: [...new Set([properties.name, properties.state, properties.country].filter(Boolean))].join(', '),
          lat: geometry.coordinates[1],
          lon: geometry.coordinates[0]
        }));
      res.setHeader('Cache-Control', 'public, s-maxage=3600');
      return res.json({ places });
    } catch {
      return res.status(503).json({ error: 'City search is unavailable. Try again in a moment.' });
    }
  }

  const { lat, lon } = req.query;
  if (typeof lat !== 'string' || typeof lon !== 'string' || !lat.trim() || !lon.trim() ||
      !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon)) ||
      Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180) {
    return res.status(400).json({ error: 'Choose a valid location.' });
  }

  try {
    const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/compact');
    url.search = new URLSearchParams({ lat: Number(lat).toFixed(2), lon: Number(lon).toFixed(2) });
    const data = await readProvider(url);
    const forecast = (data.properties?.timeseries || []).slice(0, 7).map(({ time, data }) => ({
      time,
      temperature: data.instant?.details?.air_temperature,
      wind: data.instant?.details?.wind_speed,
      humidity: data.instant?.details?.relative_humidity,
      symbol: data.next_1_hours?.summary?.symbol_code || data.next_6_hours?.summary?.symbol_code,
      rain: data.next_1_hours?.details?.precipitation_amount ?? null
    })).filter(period => Number.isFinite(period.temperature));
    if (!forecast.length) throw new Error('Forecast unavailable');
    res.setHeader('Cache-Control', 'public, s-maxage=600');
    return res.json({ forecast, updatedAt: data.properties.meta?.updated_at });
  } catch {
    return res.status(503).json({ error: 'Weather is unavailable for this location. Try again in a moment.' });
  }
}
