'use strict';

const chartPeriods = [
  { label: 'Day', range: '1D' },
  { label: 'Week', range: '7D' },
  { label: 'Month', range: '1M' },
  { label: 'Year', range: '12M' }
];

for (const card of document.querySelectorAll('.market-card')) {
  const container = card.querySelector('.tradingview-widget-container');
  const label = card.querySelector('h2').textContent.trim();
  const controls = document.createElement('div');
  controls.className = 'market-periods';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', `${label} chart period`);
  container.before(controls);

  function loadChart(period) {
    const previous = container.querySelector('.market-plot, .tradingview-widget-container__widget');
    const plot = document.createElement('div');
    plot.className = 'market-plot';
    plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', `${label} chart for the selected period: ${period.label}`);

    // Keep the plot on PlasmaX while leaving its separate source links usable.
    const embedHost = document.createElement('div');
    embedHost.className = 'tradingview-widget-container';
    embedHost.inert = true;
    const widget = document.createElement('div');
    widget.className = 'tradingview-widget-container__widget';
    embedHost.append(widget);
    plot.append(embedHost);
    previous.replaceWith(plot);

    const embed = document.createElement('script');
    embed.src = 'https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js';
    embed.async = true;
    embed.textContent = JSON.stringify({
      symbol: card.dataset.symbol,
      width: '100%',
      height: 230,
      locale: 'en',
      dateRange: period.range,
      colorTheme: 'dark',
      isTransparent: true,
      autosize: false,
      largeChartUrl: ''
    });
    embed.addEventListener('error', () => {
      plot.removeAttribute('role');
      plot.removeAttribute('aria-label');
      plot.classList.add('market-chart-error');
      plot.textContent = 'Chart unavailable.';
    });
    embedHost.append(embed);
  }

  let selected = chartPeriods[2];
  for (const period of chartPeriods) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = period.label;
    button.setAttribute('aria-pressed', String(period === selected));
    button.addEventListener('click', () => {
      if (period === selected) return;
      controls.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      selected = period;
      loadChart(period);
    });
    controls.append(button);
  }
  loadChart(selected);
}
