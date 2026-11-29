"""Fetch end-of-day prices and basic fundamentals for every symbol in
tickers.txt and write static JSON next to the web page in dist/.

The page computes every indicator itself from these numbers, so the rules
stay visible in one place (site/app.js) and nothing secret ships to the browser.

Usage:  python build.py [--dist dist] [--only AAPL,VOD.L]
"""
import argparse
import json
import math
import shutil
import statistics
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yfinance as yf

ROOT = Path(__file__).parent
LIVE = "https://arashnassirpour.com/stock-explainer/data/t/"
BENCH = {"US": "SPY", "UK": "ISF.L"}
# UK-listed funds that hold non-UK shares are compared with a global fund instead
# of the FTSE 100; UK-focused funds keep the FTSE 100.
GLOBAL_BENCH = "VWRL.L"
UK_FOCUSED = {"ISF.L", "VUKE.L"}


def read_tickers(only=None):
    syms = []
    for line in (ROOT / "tickers.txt").read_text().splitlines():
        s = line.split("#")[0].strip().upper()
        if s and s not in syms:
            syms.append(s)
    if only:
        keep = {s.strip().upper() for s in only.split(",")}
        syms = [s for s in syms if s in keep or s in BENCH.values() or s == GLOBAL_BENCH]
    return syms


def num(v, digits=4):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(v) or math.isinf(v):
        return None
    return round(v, digits)


def fetch_prices(syms):
    """Two years of daily closes (split-adjusted, not dividend-adjusted)."""
    df = yf.download(syms, period="2y", interval="1d", auto_adjust=False,
                     group_by="ticker", threads=True, progress=False)
    out = {}
    for s in syms:
        try:
            col = df[s]["Close"] if len(syms) > 1 else df["Close"]
            col = col.dropna()
        except KeyError:
            continue
        if len(col) < 60:
            continue
        out[s] = ([d.strftime("%Y-%m-%d") for d in col.index],
                  [float(x) for x in col.values])
    return out


def fetch_info(sym, tries=3):
    for i in range(tries):
        try:
            return yf.Ticker(sym).info or {}
        except Exception as e:  # network hiccups, rate limits
            print(f"  info {sym}: {e}", file=sys.stderr)
            time.sleep(2 * (i + 1))
    return {}


def fund_yield(sym):
    """Trailing 12-month dividends / price, for funds Yahoo gives no yield for."""
    try:
        t = yf.Ticker(sym)
        d = t.dividends
        if not len(d):
            return None
        cutoff = datetime.now(d.index.tz) - timedelta(days=365)
        total = float(d[d.index > cutoff].sum())
        price = float(t.history(period="5d")["Close"].iloc[-1])
        y = total / price * 100
        return round(y, 3) if 0.05 <= y <= 15 else None
    except Exception:
        return None


def previous(sym):
    """Last published copy, used when today's download fails."""
    try:
        with urllib.request.urlopen(LIVE + sym + ".json", timeout=15) as r:
            return json.load(r)
    except Exception:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", default="dist")
    ap.add_argument("--only", help="comma-separated subset, for quick local tests")
    args = ap.parse_args()

    dist = Path(args.dist)
    if dist.exists():
        shutil.rmtree(dist)
    shutil.copytree(ROOT / "site", dist)
    tdir = dist / "data" / "t"
    tdir.mkdir(parents=True)

    syms = read_tickers(args.only)
    print(f"Fetching prices for {len(syms)} symbols")
    prices = fetch_prices(syms)

    records, failed, stale = [], [], []
    for n, s in enumerate(syms, 1):
        info = fetch_info(s) if s in prices else {}
        if s not in prices or not info:
            old = previous(s)
            if old:
                stale.append(s)
                (tdir / f"{s}.json").write_text(json.dumps(old, separators=(",", ":")))
                records.append(old)
            else:
                failed.append(s)
            continue
        dates, closes = prices[s]
        cur = info.get("currency") or ""
        scale = 1.0
        if cur in ("GBp", "GBX"):  # London prices quoted in pence
            scale, cur = 0.01, "GBP"
        market = "UK" if s.endswith(".L") else "US"
        qt = (info.get("quoteType") or "").upper()
        dy = num(info.get("dividendYield"), 3)  # yfinance gives a percentage
        if dy is None and qt == "ETF":
            y = num(info.get("yield"), 5)
            dy = round(y * 100, 3) if y is not None else fund_yield(s)
        rec = {
            "s": s,
            "name": info.get("longName") or info.get("shortName") or s,
            "type": "ETF" if qt in ("ETF", "MUTUALFUND") else "EQUITY",
            "market": market,
            "exch": info.get("exchange") or "",
            "cur": cur,
            "sector": info.get("sector"),
            "industry": info.get("industry"),
            "pe": num(info.get("trailingPE"), 2),
            "fpe": num(info.get("forwardPE"), 2),
            "dy": dy,
            "mcap": num(info.get("marketCap"), 0),
            "bench": GLOBAL_BENCH if (market == "UK" and qt == "ETF" and s not in UK_FOCUSED) else BENCH[market],
            "d": dates,
            "c": [round(x * scale, 4) for x in closes],
        }
        (tdir / f"{s}.json").write_text(json.dumps(rec, separators=(",", ":")))
        records.append(rec)
        if n % 25 == 0:
            print(f"  {n}/{len(syms)}")
        time.sleep(0.3)

    # Sector median P/E across the companies we track (positive P/E only).
    by_sector = {}
    for r in records:
        if r.get("type") == "EQUITY" and r.get("sector") and r.get("pe") and 0 < r["pe"] < 1000:
            by_sector.setdefault(r["sector"], []).append(r["pe"])
    sectors = {k: {"pe": round(statistics.median(v), 2), "n": len(v)}
               for k, v in sorted(by_sector.items())}

    index = {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "sectors": sectors,
        "tickers": [{"s": r["s"], "name": r["name"], "type": r["type"],
                     "market": r["market"], "sector": r.get("sector")}
                    for r in sorted(records, key=lambda r: r["s"])],
    }
    (dist / "data" / "index.json").write_text(json.dumps(index, separators=(",", ":")))

    print(f"Wrote {len(records)} tickers ({len(stale)} from the last published copy)")
    if failed:
        print("No data for: " + ", ".join(failed))
    if len(records) < len(syms) / 2:
        sys.exit("Fewer than half the tickers have data; not publishing.")


if __name__ == "__main__":
    main()
