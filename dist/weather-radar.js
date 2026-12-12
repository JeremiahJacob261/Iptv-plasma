(() => {
  const element = document.getElementById('weather-radar-map');
  const status = document.getElementById('weather-radar-status');
  const locationLabel = document.getElementById('weather-radar-location');
  const time = document.getElementById('weather-radar-time');

  if (!window.L) {
    status.textContent = 'The radar map could not load. City forecasts are available below.';
    time.disabled = true;
    return;
  }

  const map = L.map(element, {
    scrollWheelZoom: false,
    minZoom: 2,
    maxZoom: 10,
    attributionControl: true
  }).setView([38, -96], 4);
  map.attributionControl.setPrefix(false);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 10,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).addTo(map);

  const radar = L.tileLayer.wms('https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi', {
    layers: 'nexrad-n0q-900913',
    format: 'image/png',
    transparent: true,
    opacity: 0.74,
    maxNativeZoom: 8,
    noWrap: true,
    attribution: '<a href="https://mesonet.agron.iastate.edu/ogc/">Iowa Environmental Mesonet / NEXRAD</a>'
  });

  let failed = false;
  radar.on('loading', () => { failed = false; });
  radar.on('tileerror', () => { failed = true; });
  radar.on('load', () => {
    status.textContent = failed ? 'Some radar tiles could not load. Try another snapshot or zoom level.' : '';
  });
  radar.addTo(map);

  function refreshRadar() {
    const minutes = Number(time.value);
    radar.setParams({
      layers: minutes ? 'nexrad-n0q-900913-m' + minutes + 'm' : 'nexrad-n0q-900913',
      refresh: Math.floor(Date.now() / 300000)
    });
  }
  time.addEventListener('change', refreshRadar);
  setInterval(() => {
    if (!document.hidden) refreshRadar();
  }, 300000);

  let marker;
  document.addEventListener('weather:location', ({ detail: { name, lat, lon } }) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const position = [Math.max(-85, Math.min(85, lat)), lon];
    if (marker) marker.setLatLng(position);
    else marker = L.circleMarker(position, { radius: 6, weight: 2, color: '#fff', fillColor: '#693695', fillOpacity: 1 }).addTo(map);
    map.setView(position, 7, { animate: false });
    locationLabel.textContent = name + ' · Radar overlay covers U.S. areas only';
  });
})();
