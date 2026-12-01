# Stock Explainer

A fast page for comparing the largest US and UK shares and index funds, laid out
as a grid of industry cards. Each card lists its top 10 by size with the 1-year
and 2-year returns in pounds (click a column to sort), dividend yield and a Strong / Mixed / Weak signal (seven fixed
checks on business quality, price and track record, explained on the page), under
an index-fund yardstick row, and expands to a full comparison table: 1Y and 2Y returns, distance from
the 2-year high, worst fall in 2 years, yield, P/E, profit growth, margin (yearly fee for funds) and signal. A toggle shows returns as what £1,000 became. Tap any share for its 1Y / 2Y / 5Y /
Max chart, a £1,000 what-if and the worst 2-year fall against the index fund, a fund's yearly fee, next results and ex-dividend
dates, the analysts' average rating and target, and the signal's reasons.
Quick filters (pays a dividend, strong signal, fell less than its index, near its 2-year high)
narrow every card at once. Tap **+ Compare** on up to 3 shares to see them on one chart in pounds,
from £1,000, against the index fund, with a summary table. Dividend payers show their record:
years paid, years raised or held, the last drop and the last 10 years as bars.
Each share opens with an "In short" summary in plain English, built from the same figures.
A "This week" strip shows the biggest risers and fallers over the last 5 trading days.
The only thing saved is the watchlist, in the browser (localStorage), along with any price alert
set on a watched share: a level below or above, checked against each new close and shown at the
top of the page. There is no server, so nothing is emailed or sent anywhere.
A comparison has its own link (for example `#compare=AAPL,KO,VUSA.L`).
Fund fees come from Yahoo where it has them, otherwise from a short list in `build.py` (checked 30 Nov 2026).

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
