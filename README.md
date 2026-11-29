# Stock Explainer

A fast page for comparing the largest US and UK shares and index funds by
industry: 1-year, 5-year and all-time returns (dividends included), trend, P/E
against the sector, dividend yield and risk. Tick up to 4 to compare them on one
growth chart, or open one for its 1Y / 2Y / 5Y / Max chart and key numbers.

Live at **https://arashnassirpour.com/stock-explainer/**

Educational information only, not financial advice.

## How it works

- `tickers.txt` lists the symbols covered (Yahoo Finance format; London symbols end in `.L`).
- `build.py` downloads two years of daily closes, the full weekly history (adjusted
  for dividends) and P/E, dividend yield and sector for each symbol with
  [yfinance](https://github.com/ranaroussi/yfinance). It writes `dist/data/index.json`
  (one row of ready-made stats per ticker, for the tables) and `dist/data/t/<SYMBOL>.json`
  (price history, loaded only when a chart needs it) next to the page in `site/`.
- `site/app.js` draws the tables, compare view and detail view. The colour rules are
  in the "rules" section of that file and match the note at the bottom of the page.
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
