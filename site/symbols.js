// Shared, searchable list of markets for every symbol box (coach posts, journal, checklist, feed search).
// Members and coaches can still type any symbol; this list only suggests.
(() => {
  const S = [
    // Prop-firm / evaluation futures (micro first)
    ['MGC', 'Micro Gold futures'], ['GC', 'Gold futures'], ['MNQ', 'Micro Nasdaq-100 futures'], ['NQ', 'E-mini Nasdaq-100 futures'],
    ['MES', 'Micro S&P 500 futures'], ['ES', 'E-mini S&P 500 futures'], ['MYM', 'Micro Dow futures'], ['YM', 'E-mini Dow futures'],
    ['M2K', 'Micro Russell 2000 futures'], ['RTY', 'E-mini Russell 2000 futures'], ['MCL', 'Micro Crude Oil futures'], ['CL', 'Crude Oil futures'],
    ['SIL', 'Micro Silver futures'], ['SI', 'Silver futures'], ['NG', 'Natural Gas futures'], ['MBT', 'Micro Bitcoin futures'],
    ['M6E', 'Micro Euro FX futures'], ['6E', 'Euro FX futures'], ['6B', 'British Pound futures'], ['6J', 'Japanese Yen futures'], ['ZB', '30-Year T-Bond futures'], ['ZN', '10-Year T-Note futures'],
    // Broker CFDs
    ['XAUUSD', 'Gold / US Dollar'], ['XAGUSD', 'Silver / US Dollar'], ['NAS100', 'Nasdaq 100 CFD'], ['US30', 'Dow Jones 30 CFD'], ['SPX500', 'S&P 500 CFD'],
    ['US2000', 'Russell 2000 CFD'], ['GER40', 'DAX 40 CFD'], ['UK100', 'FTSE 100 CFD'], ['JP225', 'Nikkei 225 CFD'], ['HK50', 'Hang Seng CFD'], ['USOIL', 'WTI Crude Oil CFD'], ['UKOIL', 'Brent Crude Oil CFD'], ['DXY', 'US Dollar Index'],
    // Forex
    ['EURUSD', 'Euro / US Dollar'], ['GBPUSD', 'British Pound / US Dollar'], ['USDJPY', 'US Dollar / Japanese Yen'], ['USDCAD', 'US Dollar / Canadian Dollar'],
    ['AUDUSD', 'Australian Dollar / US Dollar'], ['NZDUSD', 'New Zealand Dollar / US Dollar'], ['USDCHF', 'US Dollar / Swiss Franc'], ['GBPJPY', 'British Pound / Japanese Yen'],
    ['EURJPY', 'Euro / Japanese Yen'], ['EURGBP', 'Euro / British Pound'], ['AUDJPY', 'Australian Dollar / Japanese Yen'], ['CADJPY', 'Canadian Dollar / Japanese Yen'], ['USDPHP', 'US Dollar / Philippine Peso'],
    // Crypto
    ['BTCUSD', 'Bitcoin / US Dollar'], ['ETHUSD', 'Ethereum / US Dollar'], ['SOLUSD', 'Solana / US Dollar'], ['XRPUSD', 'XRP / US Dollar'],
  ];
  window.SKY_SYMBOLS = S;
  // Fill every <datalist data-symbols> on the page.
  const fill = () => document.querySelectorAll('datalist[data-symbols]').forEach(dl => {
    if (dl.childElementCount) return;
    for (const [code, name] of S) { const o = document.createElement('option'); o.value = code; o.label = name; o.textContent = name; dl.append(o); }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
})();
