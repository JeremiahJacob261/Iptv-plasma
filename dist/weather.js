(() => {
  const byId = id => document.getElementById(id);
  const status = byId('weather-status');
  const results = byId('weather-results');
  const panel = byId('weather-panel');
  const popular = [
    ['New York', 'United States', 40.71, -74.01],
    ['Los Angeles', 'United States', 34.05, -118.24],
    ['Chicago', 'United States', 41.88, -87.63],
    ['Miami', 'United States', 25.76, -80.19],
    ['London', 'United Kingdom', 51.51, -0.13],
    ['Lagos', 'Nigeria', 6.52, 3.38]
  ];
  const snapshots = new Map();
  let latest;
  let requestId = 0;
  let controller;

  function start(message) {
    controller?.abort();
    controller = new AbortController();
    status.textContent = message;
    results.hidden = true;
    panel.hidden = true;
    return ++requestId;
  }

  async function request(params, signal = controller?.signal) {
    const response = await fetch('/api/weather?' + new URLSearchParams(params), { signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Weather is temporarily unavailable.');
    return data;
  }

  function conditions(symbol = '') {
    if (symbol.startsWith('clearsky')) return 'Clear';
    if (symbol.startsWith('fair')) return 'Mostly clear';
    if (symbol.startsWith('partlycloudy')) return 'Partly cloudy';
    if (symbol.startsWith('cloudy')) return 'Cloudy';
    if (symbol.includes('thunder')) return 'Thunderstorms';
    if (symbol.includes('sleet')) return 'Sleet';
    if (symbol.includes('snow')) return 'Snow';
    if (symbol.includes('rain')) return 'Rain';
    if (symbol.includes('fog')) return 'Fog';
    return 'Conditions unavailable';
  }

  const useFahrenheit = () => document.querySelector('[name="weather-unit"]:checked').value === 'f';
  const temperature = c => useFahrenheit() ? Math.round(c * 1.8 + 32) + ' °F' : Math.round(c) + ' °C';

  const cityRows = popular.map(([city, country, lat, lon]) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const place = document.createElement('span');
    const label = document.createElement('strong');
    label.textContent = city;
    const region = document.createElement('small');
    region.textContent = country;
    place.append(label, region);
    const summary = document.createElement('span');
    summary.className = 'weather-city-summary';
    summary.textContent = 'Loading…';
    const name = city + ', ' + country;
    button.append(place, summary);
    row.append(button);
    button.addEventListener('click', () => showWeather({ name, lat, lon }));
    return { row, summary, name, lat, lon };
  });

  function updateCity({ name, summary }) {
    const current = snapshots.get(name)?.forecast?.[0];
    if (!current) return;
    const temp = document.createElement('strong');
    temp.textContent = temperature(current.temperature);
    const description = document.createElement('small');
    description.textContent = conditions(current.symbol);
    summary.replaceChildren(temp, description);
  }

  function render() {
    const { forecast, name, updatedAt } = latest;
    const [current, ...hours] = forecast;
    const fahrenheit = useFahrenheit();
    byId('weather-place').textContent = name;
    byId('weather-temp').textContent = temperature(current.temperature);
    byId('weather-conditions').textContent = conditions(current.symbol);
    byId('weather-humidity').textContent = Number.isFinite(current.humidity) ? Math.round(current.humidity) + '%' : 'Unavailable';
    byId('weather-wind').textContent = Number.isFinite(current.wind)
      ? Math.round(current.wind * (fahrenheit ? 2.23694 : 3.6)) + (fahrenheit ? ' mph' : ' km/h')
      : 'Unavailable';
    byId('weather-rain').textContent = Number.isFinite(current.rain)
      ? (fahrenheit ? (current.rain / 25.4).toFixed(2) + ' in' : current.rain + ' mm')
      : 'Unavailable';

    const hourLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
    byId('weather-hours').replaceChildren(...hours.map(hour => {
      const row = document.createElement('li');
      const time = document.createElement('time');
      time.dateTime = hour.time;
      time.textContent = hourLabel.format(new Date(hour.time));
      const temp = document.createElement('strong');
      temp.textContent = temperature(hour.temperature);
      const condition = document.createElement('span');
      condition.textContent = conditions(hour.symbol);
      row.append(time, temp, condition);
      return row;
    }));

    const updated = updatedAt ? new Date(updatedAt) : null;
    byId('weather-time').textContent = 'Times shown in your device time zone.' +
      (updated && Number.isFinite(updated.getTime()) ? ' Forecast updated ' +
        updated.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) + '.' : '');
    panel.hidden = false;
  }

  async function showWeather({ name, lat, lon }) {
    const id = start('Loading weather…');
    document.dispatchEvent(new CustomEvent('weather:location', {
      detail: { name, lat: Number(Number(lat).toFixed(2)), lon: Number(Number(lon).toFixed(2)) }
    }));
    try {
      const data = snapshots.get(name) || await request({ lat: Number(lat).toFixed(2), lon: Number(lon).toFixed(2) });
      if (id !== requestId) return;
      latest = { ...data, name };
      render();
      status.textContent = '';
      byId('weather-place').focus();
    } catch (error) {
      if (id === requestId) status.textContent = error.message || 'Weather is unavailable.';
    }
  }

  byId('weather-form').addEventListener('submit', async event => {
    event.preventDefault();
    const city = byId('weather-city').value.trim();
    if (city.length < 2) {
      status.textContent = 'Enter at least two characters.';
      return;
    }
    const id = start('Searching for cities…');
    try {
      const { places } = await request({ city });
      if (id !== requestId) return;
      results.replaceChildren(...places.map(place => {
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = place.name;
        button.addEventListener('click', () => showWeather(place));
        row.append(button);
        return row;
      }));
      results.hidden = !places.length;
      status.textContent = places.length ? 'Choose a location.' : 'No cities found. Try a nearby city.';
    } catch (error) {
      if (id === requestId) status.textContent = error.message || 'City search is unavailable.';
    }
  });

  byId('weather-location').addEventListener('click', () => {
    const id = start('Finding your location…');
    if (!navigator.geolocation) {
      status.textContent = 'Location is unavailable in this browser. Search for a city instead.';
      return;
    }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (id === requestId) showWeather({ name: 'Your location', lat: coords.latitude, lon: coords.longitude });
    }, error => {
      if (id !== requestId) return;
      status.textContent = error.code === 1
        ? 'Location permission was blocked. Search for a city instead.'
        : 'Your location could not be found. Search for a city instead.';
    }, { timeout: 10000, maximumAge: 300000 });
  });

  document.querySelectorAll('[name="weather-unit"]').forEach(input => input.addEventListener('change', () => {
    cityRows.forEach(updateCity);
    if (latest && !panel.hidden) render();
  }));
  byId('weather-popular').append(...cityRows.map(city => city.row));
  cityRows.forEach(async city => {
    try {
      snapshots.set(city.name, await request({ lat: city.lat, lon: city.lon }));
      updateCity(city);
    } catch {
      city.summary.textContent = 'Unavailable';
    }
  });
})();
