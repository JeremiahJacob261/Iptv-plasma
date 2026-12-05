(() => {
  const byId = id => document.getElementById(id);
  const status = byId('weather-status');
  const results = byId('weather-results');
  const panel = byId('weather-panel');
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

  async function request(params) {
    const response = await fetch('/api/weather?' + new URLSearchParams(params), { signal: controller.signal });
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

  function render() {
    const { forecast, name, updatedAt } = latest;
    const [current, ...hours] = forecast;
    const fahrenheit = document.querySelector('[name="weather-unit"]:checked').value === 'f';
    const temperature = c => Math.round(fahrenheit ? c * 1.8 + 32 : c) + (fahrenheit ? ' °F' : ' °C');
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
    try {
      const data = await request({ lat: Number(lat).toFixed(2), lon: Number(lon).toFixed(2) });
      if (id !== requestId) return;
      latest = { ...data, name };
      render();
      status.textContent = '';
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
    if (latest && !panel.hidden) render();
  }));
})();
