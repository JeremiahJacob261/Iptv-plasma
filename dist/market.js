'use strict';

for (const card of document.querySelectorAll('.market-card')) {
  const container = card.querySelector('.tradingview-widget-container');
  const embed = document.createElement('script');
  embed.src = 'https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js';
  embed.async = true;
  embed.textContent = JSON.stringify({
    symbol: card.dataset.symbol,
    width: '100%',
    height: 230,
    locale: 'en',
    dateRange: '1M',
    colorTheme: 'dark',
    isTransparent: true,
    autosize: false,
    largeChartUrl: ''
  });
  embed.addEventListener('error', () => {
    const widget = container.querySelector('.tradingview-widget-container__widget');
    widget.classList.add("market-chart-error");
    widget.textContent = 'Chart unavailable.';
  });
  container.append(embed);
}
