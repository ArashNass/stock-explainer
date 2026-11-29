# Stock Explainer

A free page that explains a US or UK share in plain English: trend against the
50- and 200-day averages, RSI, 52-week range, volatility, worst fall, P/E against
its sector and dividend yield, with a transparent rule-based summary.

Live at **https://arashnassirpour.com/stock-explainer/**

Educational information only, not financial advice.

## How it works

- `tickers.txt` lists the symbols covered (Yahoo Finance format; London symbols end in `.L`).
- `build.py` downloads two years of daily closes plus P/E, dividend yield and sector
  for each symbol with [yfinance](https://github.com/ranaroussi/yfinance), and writes
  `dist/data/index.json` and `dist/data/t/<SYMBOL>.json` next to the page in `site/`.
- `site/app.js` computes every indicator in the browser. All thresholds are in the
  `R` object at the top of that file, and the rules table on the page matches them.
- `.github/workflows/refresh.yml` runs the build each weekday at 22:30 UTC and
  publishes `dist/` to GitHub Pages. No API key is used.

## Add a ticker

Add a line to `tickers.txt` and push. The next build picks it up.

## Run locally

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python build.py              # or: --only AAPL,VOD.L for a quick test
python3 -m http.server -d dist 8000
```
