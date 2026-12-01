"""Fetch end-of-day prices and basic fundamentals for every symbol in
tickers.txt and write static JSON next to the web page in dist/.

  data/index.json      one row of ready-made stats per ticker (the tables)
  data/t/<SYM>.json    2 years of daily closes + full weekly history (charts)
  data/fx.json         weekly GBP/USD, for the side-by-side chart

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
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import yfinance as yf

ROOT = Path(__file__).parent
LIVE = "https://arashnassirpour.com/stock-explainer/data/t/"
BENCH = {"US": "SPY", "UK": "ISF.L"}
# UK-listed funds that hold non-UK shares are compared with a global fund instead
# of the FTSE 100; UK-focused funds keep the FTSE 100.
GLOBAL_BENCH = "VWRL.L"
UK_FOCUSED = {"ISF.L", "VUKE.L"}

# Yahoo sector -> the industry tabs on the page
GROUPS = {
    "Technology": "Tech",
    "Financial Services": "Finance",
    "Healthcare": "Healthcare",
    "Consumer Cyclical": "Consumer",
    "Consumer Defensive": "Consumer",
    "Communication Services": "Media & telecom",
    "Energy": "Energy & mining",
    "Basic Materials": "Energy & mining",
    "Industrials": "Industrials",
    "Utilities": "Utilities & property",
    "Real Estate": "Utilities & property",
}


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


def series(df, s, field, multi):
    try:
        col = (df[s][field] if multi else df[field]).dropna()
    except KeyError:
        return None
    return [d.strftime("%Y-%m-%d") for d in col.index], [float(x) for x in col.values]


def fetch_daily(syms):
    """Two years of daily closes (split-adjusted, not dividend-adjusted)."""
    df = yf.download(syms, period="2y", interval="1d", auto_adjust=False,
                     group_by="ticker", threads=True, progress=False)
    out = {}
    for s in syms:
        r = series(df, s, "Close", len(syms) > 1)
        if r and len(r[1]) >= 60:
            out[s] = r
    return out


def fetch_weekly(syms):
    """Whole history, weekly. Returns, per symbol:
    growth: (dates, closes adjusted for splits and dividends) for total-return charts
    hl:     (dates, highs, lows) adjusted for splits only, for 5-year highs and lows."""
    df = yf.download(syms, period="max", interval="1wk", auto_adjust=False,
                     group_by="ticker", threads=True, progress=False)
    multi = len(syms) > 1
    out = {}
    for s in syms:
        r = series(df, s, "Adj Close", multi)
        if not r or len(r[1]) < 10:
            continue
        # Yahoo's old London data sometimes mixes pence and pounds: drop any
        # week that jumps more than 10x from the last good one.
        d, c = [], []
        for di, ci in zip(*r):
            if ci <= 0 or (c and not (0.1 < ci / c[-1] < 10)):
                continue
            d.append(di)
            c.append(ci)
        hl = None
        try:
            sub = (df[s] if multi else df)[["High", "Low", "Close"]].dropna()
            hl = ([x.strftime("%Y-%m-%d") for x in sub.index],
                  [float(x) for x in sub["High"].values],
                  [float(x) for x in sub["Low"].values],
                  [float(x) for x in sub["Close"].values])
        except KeyError:
            pass
        out[s] = {"growth": (d, c), "hl": hl}
    return out


def five_year_range(hl, scale):
    """Highest high and lowest low over the last 5 years (weekly bars),
    ignoring bad bars more than 3x away from that week's close."""
    if not hl:
        return {}
    dates, hi, lo, cl = hl
    start = (date.fromisoformat(dates[-1]) - timedelta(days=round(365.25 * 5))).isoformat()
    best_hi = best_lo = None
    for d, h, l, c in zip(dates, hi, lo, cl):
        if d < start or c <= 0:
            continue
        if 0 < h <= c * 3 and (best_hi is None or h > best_hi[1]):
            best_hi = (d, h)
        if c / 3 <= l and l > 0 and (best_lo is None or l < best_lo[1]):
            best_lo = (d, l)
    if not best_hi or not best_lo:
        return {}
    return {"hi5": float(f"{best_hi[1] * scale:.6g}"), "hi5d": best_hi[0][:7],
            "lo5": float(f"{best_lo[1] * scale:.6g}"), "lo5d": best_lo[0][:7],
            "r5since": max(dates[0], start)[:4]}


def fetch_fx():
    """Weekly GBP/USD (dollars per pound) since 2003, plus today's EUR/GBP."""
    fx = {"wd": [], "wc": [], "eurgbp": None}
    try:
        df = yf.download("GBPUSD=X", period="max", interval="1wk", auto_adjust=False, progress=False)
        col = df["Close"]
        col = (col.iloc[:, 0] if getattr(col, "ndim", 1) > 1 else col).dropna()
        fx["wd"] = [d.strftime("%Y-%m-%d") for d in col.index]
        fx["wc"] = [float(x) for x in col.values]
        e = yf.download("EURGBP=X", period="5d", interval="1d", auto_adjust=False, progress=False)["Close"]
        e = (e.iloc[:, 0] if getattr(e, "ndim", 1) > 1 else e).dropna()
        fx["eurgbp"] = float(e.iloc[-1])
    except Exception as ex:
        print(f"  fx: {ex}", file=sys.stderr)
    return fx


def to_gbp(wd, wc, fx):
    """Convert a weekly USD series to pounds; weeks before the FX history are dropped."""
    import bisect
    if not fx["wd"]:
        return [], []
    od, oc = [], []
    for d, c in zip(wd, wc):
        k = bisect.bisect_right(fx["wd"], d) - 1
        if k < 0:
            continue
        od.append(d)
        oc.append(c / fx["wc"][k])
    return od, oc


def day(ts):
    """Unix timestamp -> YYYY-MM-DD, or None."""
    try:
        return datetime.fromtimestamp(int(ts), timezone.utc).strftime("%Y-%m-%d") if ts and int(ts) > 1e9 else None
    except (TypeError, ValueError, OSError):
        return None


def next_results(info):
    """The next results date that is today or later, if Yahoo knows it."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    days = [day(info.get(k)) for k in ("earningsTimestamp", "earningsTimestampStart")]
    days = sorted(d for d in days if d and d >= today)
    return days[0] if days else None


def fetch_info(sym, tries=3):
    for i in range(tries):
        try:
            return yf.Ticker(sym).info or {}
        except Exception as e:  # network hiccups, rate limits
            print(f"  info {sym}: {e}", file=sys.stderr)
            time.sleep(2 * (i + 1))
    return {}


def dividend_record(sym, scale):
    """Yearly dividend totals for the last 10 full years, the paying and growing
    streaks, and the most recent cut (a year more than 15% below the one before)."""
    try:
        d = yf.Ticker(sym).dividends
    except Exception as e:
        print(f"  dividends {sym}: {e}", file=sys.stderr)
        return {}
    if d is None or not len(d):
        return {}
    by = {}
    for ts, v in d.items():
        by[ts.year] = by.get(ts.year, 0.0) + float(v)
    now = datetime.now().year
    full = [y for y in by if y < now]
    if not full:
        return {}
    first = min(full)
    paid, y = 0, now - 1
    while by.get(y, 0) > 0:
        paid, y = paid + 1, y - 1
    grow, y = 0, now - 1
    while by.get(y, 0) > 0 and by.get(y - 1, 0) > 0 and by[y] >= by[y - 1] * 0.98:
        grow, y = grow + 1, y - 1
    cut = None
    for y in range(now - 1, now - 11, -1):
        if by.get(y - 1, 0) > 0 and by.get(y, 0) < by[y - 1] * 0.85:
            cut = y
            break
    return {"dv": [[y, round(by.get(y, 0.0) * scale, 4)] for y in range(max(first, now - 10), now)],
            "dv_paid": paid, "dv_grow": grow, "dv_cut": cut, "dv_since": first}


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


# ---------- stats for the tables (same rules as site/app.js) ----------

def back(wd, wc, years):
    """Weekly value about `years` ago, or None if history is shorter."""
    target = (date.fromisoformat(wd[-1]) - timedelta(days=round(365.25 * years))).isoformat()
    if wd[0] > target:
        return None
    i = max(k for k in range(len(wd)) if wd[k] <= target)
    return wc[i]


# Yearly fees (TER, %) for London funds Yahoo gives no figure for.
# From justETF fund pages, read 30 Nov 2026; Yahoo's own figure wins when present.
FEES = {"VUSA.L": 0.07, "VWRL.L": 0.14, "VUKE.L": 0.09, "VEVE.L": 0.12, "VFEM.L": 0.17}


def worst_fall(d, c):
    """Biggest peak-to-trough fall in the given closes, with dates and whether it has recovered."""
    peak, pi, best = c[0], 0, (0.0, 0, 0)
    for i, x in enumerate(c):
        if x > peak:
            peak, pi = x, i
        f = x / peak - 1
        if f < best[0]:
            best = (f, pi, i)
    f, pi, ti = best
    if f > -0.005:
        return {"dd2": 0}
    return {"dd2": round(-f * 100, 1), "dd2p": d[pi][:7], "dd2t": d[ti][:7],
            "dd2r": round((1 - c[-1] / c[pi]) * 100, 1)}


def stats(r, sectors, fx):
    c, wd, wc = r["c"], r.get("wd") or [], r.get("wc") or []
    nd, nc = wd, wc                       # native currency, for the all-time figure
    if r["cur"] == "USD":                 # returns in pounds for a UK investor
        wd, wc = to_gbp(wd, wc, fx)
    last = c[-1]
    out = {"s": r["s"], "name": r["name"], "type": r["type"], "market": r["market"],
           "cur": r["cur"], "sector": r.get("sector"),
           "group": "Index funds" if r["type"] == "ETF" else GROUPS.get(r.get("sector"), "Other"),
           "price": round(last, 4), "d1": round((last / c[-2] - 1) * 100, 2),
           "w1": round((last / c[-6] - 1) * 100, 1) if len(c) > 5 else None,
           "pe": r.get("pe"), "dy": r.get("dy"), "size": r.get("mcap") or r.get("aum")}
    if len(wc) > 52:
        for key, yrs in (("r1", 1), ("r2", 2), ("r5", 5)):
            b = back(wd, wc, yrs)
            out[key] = round((wc[-1] / b - 1) * 100, 1) if b else None
    if len(nc) > 52:
        yrs = (date.fromisoformat(nd[-1]) - date.fromisoformat(nd[0])).days / 365.25
        out["cagr"] = round(((nc[-1] / nc[0]) ** (1 / yrs) - 1) * 100, 1) if yrs >= 1 else None
        out["since"] = int(nd[0][:4])
    if len(wc) > 52:
        out["spark"] = [round(x, 4) for x in wc[-53:]]
        w2 = wc[-105:]
        out["spark2"] = [float(f"{x:.4g}") for x in w2[::2]] + ([float(f"{w2[-1]:.4g}")] if (len(w2) - 1) % 2 else [])
        w5 = wc[-261:]
        step = max(1, len(w5) // 60)
        out["spark5"] = [float(f"{x:.4g}") for x in w5[::step]] + ([float(f"{w5[-1]:.4g}")] if (len(w5) - 1) % step else [])
    if len(c) >= 200:
        m200 = sum(c[-200:]) / 200
        d = (last / m200 - 1) * 100
        out["trend"] = "up" if d > 1 else "down" if d < -1 else "flat"
    y = c[-253:]
    rets = [math.log(y[i] / y[i - 1]) for i in range(1, len(y))]
    m = sum(rets) / len(rets)
    out["vol"] = round(math.sqrt(sum((x - m) ** 2 for x in rets) / (len(rets) - 1) * 252) * 100, 1)
    out["off_hi"] = round((1 - last / max(y)) * 100, 1)
    out["off_hi2"] = round((1 - last / max(c[-504:])) * 100, 1)
    out.update(worst_fall(r["d"][-504:], c[-504:]))
    if r.get("fee") is not None:
        out["fee"] = r["fee"]
    for k in ("dv_paid", "dv_grow", "dv_cut", "dv_since"):
        if r.get(k) is not None:
            out[k] = r[k]
    for k in ("hi5", "hi5d", "lo5", "lo5d"):
        if r.get(k) is not None:
            out[k] = r[k]
    if out.get("hi5") and last > out["hi5"]:
        out["hi5"], out["hi5d"] = round(last, 4), r["d"][-1][:7]
    if out.get("lo5") and last < out["lo5"]:
        out["lo5"], out["lo5d"] = round(last, 4), r["d"][-1][:7]
    # business figures (companies only)
    for k in ("next_res", "res_est", "exdiv", "an_mean", "an_n", "tgt", "tgt_lo", "tgt_hi"):
        if r.get(k):
            out[k] = r[k]
    for k in ("eg", "rg", "pm", "de"):
        if r.get(k) is not None:
            out[k] = r[k]
    fcf, fin = r.get("fcf"), r.get("fin")
    if fcf and r.get("mcap"):
        rate = None
        if fin == r["cur"]:
            rate = 1.0
        elif fin == "USD" and r["cur"] == "GBP" and fx["wc"]:
            rate = 1 / fx["wc"][-1]
        elif fin == "GBP" and r["cur"] == "USD" and fx["wc"]:
            rate = fx["wc"][-1]
        elif fin == "EUR" and r["cur"] == "GBP" and fx["eurgbp"]:
            rate = fx["eurgbp"]
        if rate:
            out["fcfy"] = round(fcf * rate / r["mcap"] * 100, 2)
    sec = sectors.get(r.get("sector"))
    out["sector_pe"] = sec["pe"] if sec and sec["n"] >= 3 else None
    return out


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
    daily = fetch_daily(syms)
    weekly = fetch_weekly(syms)
    fx = fetch_fx()

    records, failed, stale = [], [], []
    for n, s in enumerate(syms, 1):
        info = fetch_info(s) if s in daily else {}
        if s not in daily or not info:
            old = previous(s)
            if old:
                stale.append(s)
                (tdir / f"{s}.json").write_text(json.dumps(old, separators=(",", ":")))
                records.append(old)
            else:
                failed.append(s)
            continue
        dates, closes = daily[s]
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
        wk = weekly.get(s) or {"growth": ([], []), "hl": None}
        wd, wc = wk["growth"]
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
            "aum": num(info.get("totalAssets"), 0),
            "fee": (num(info.get("netExpenseRatio"), 3) or FEES.get(s)) if qt == "ETF" else None,
            "eg": num(info.get("earningsGrowth"), 3),
            "rg": num(info.get("revenueGrowth"), 3),
            "pm": num(info.get("profitMargins"), 3),
            "de": num(info.get("debtToEquity"), 1),
            "fcf": num(info.get("freeCashflow"), 0),
            "fin": info.get("financialCurrency"),
            "next_res": next_results(info),
            "res_est": bool(info.get("isEarningsDateEstimate")),
            "exdiv": day(info.get("exDividendDate")),
            "an_mean": num(info.get("recommendationMean"), 2),
            "an_n": info.get("numberOfAnalystOpinions"),
            "tgt": num((info.get("targetMeanPrice") or 0) * scale, 4) or None,
            "tgt_lo": num((info.get("targetLowPrice") or 0) * scale, 4) or None,
            "tgt_hi": num((info.get("targetHighPrice") or 0) * scale, 4) or None,
            "bench": GLOBAL_BENCH if (market == "UK" and qt == "ETF" and s not in UK_FOCUSED) else BENCH[market],
            "d": dates,
            "c": [round(x * scale, 4) for x in closes],
            "wd": wd,
            "wc": [float(f"{x * scale:.5g}") for x in wc],
        }
        rec.update(five_year_range(wk["hl"], scale))
        if rec["type"] == "EQUITY":
            rec.update(dividend_record(s, scale))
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

    rows = []
    for r in records:
        try:
            rows.append(stats(r, sectors, fx))
        except Exception as e:
            print(f"  stats {r.get('s')}: {e}", file=sys.stderr)
    index = {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "sectors": sectors,
        "tickers": sorted(rows, key=lambda x: -(x.get("size") or 0)),
    }
    (dist / "data" / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    # Weekly dollars-per-pound, for comparing US and UK shares in pounds on one chart.
    (dist / "data" / "fx.json").write_text(json.dumps(
        {"d": fx["wd"], "c": [float(f"{x:.5g}") for x in fx["wc"]]}, separators=(",", ":")))

    print(f"Wrote {len(records)} tickers ({len(stale)} from the last published copy)")
    if failed:
        print("No data for: " + ", ".join(failed))
    if len(records) < len(syms) / 2:
        sys.exit("Fewer than half the tickers have data; not publishing.")


if __name__ == "__main__":
    main()
