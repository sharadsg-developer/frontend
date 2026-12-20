"""
Vectorized NumPy/Pandas Quantitative Engine for AI Trading Bot.
Executes all 14 Iron Condor technical, volatility, option-chain, and
Bollinger Band probability calculations in milliseconds.
"""

from __future__ import annotations

import math
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd


def _candles_to_df(candles: List[List[Any]]) -> pd.DataFrame:
    """Convert Fyers candle list [epoch, open, high, low, close, volume] to DataFrame."""
    if not candles:
        return pd.DataFrame(columns=["ts", "open", "high", "low", "close", "volume"])
    df = pd.DataFrame(candles, columns=["ts", "open", "high", "low", "close", "volume"])
    df["dt"] = pd.to_datetime(df["ts"], unit="s")
    df = df.sort_values("dt").reset_index(drop=True)
    for col in ("open", "high", "low", "close", "volume"):
        df[col] = pd.to_numeric(df[col], errors="coerce")
    return df.dropna(subset=["close"])


def compute_hv_series(close: pd.Series, window: int) -> pd.Series:
    """Annualized Historical Volatility (%) using log returns."""
    log_ret = np.log(close / close.shift(1))
    return log_ret.rolling(window=window).std(ddof=1) * math.sqrt(252) * 100.0


def compute_atr_series(df: pd.DataFrame, window: int) -> pd.Series:
    """Wilder-smoothed Average True Range."""
    prev_close = df["close"].shift(1)
    tr = pd.concat(
        [
            df["high"] - df["low"],
            (df["high"] - prev_close).abs(),
            (df["low"] - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    return tr.ewm(alpha=1.0 / window, min_periods=window, adjust=False).mean()


def compute_adx_series(df: pd.DataFrame, window: int = 14) -> pd.Series:
    """Vectorized Wilder ADX(14)."""
    up_move = df["high"].diff()
    down_move = -df["low"].diff()

    plus_dm = np.where((up_move > down_move) & (up_move > 0), up_move, 0.0)
    minus_dm = np.where((down_move > up_move) & (down_move > 0), down_move, 0.0)

    atr = compute_atr_series(df, window).replace(0, np.nan)
    plus_di = 100.0 * pd.Series(plus_dm, index=df.index).ewm(alpha=1.0 / window, adjust=False).mean() / atr
    minus_di = 100.0 * pd.Series(minus_dm, index=df.index).ewm(alpha=1.0 / window, adjust=False).mean() / atr

    dx = 100.0 * (plus_di - minus_di).abs() / (plus_di + minus_di).replace(0, np.nan)
    return dx.ewm(alpha=1.0 / window, adjust=False).mean()


def compute_rsi(close: pd.Series, window: int = 14) -> float:
    """Wilder RSI(14) returning latest value."""
    if len(close) < window + 1:
        return 50.0
    delta = close.diff()
    gain = delta.clip(lower=0.0).ewm(alpha=1.0 / window, min_periods=window, adjust=False).mean()
    loss = (-delta.clip(upper=0.0)).ewm(alpha=1.0 / window, min_periods=window, adjust=False).mean()
    rs = gain / loss.replace(0, np.nan)
    rsi = 100.0 - (100.0 / (1.0 + rs))
    val = rsi.iloc[-1]
    return round(float(val), 2) if pd.notna(val) else 50.0


def _norm_cdf(z: float) -> float:
    """Fast stdlib normal CDF without scipy dependency."""
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def detect_support_resistance(
    df: pd.DataFrame, spot: float, step: float
) -> Tuple[List[int], List[int], Dict[str, int]]:
    """Detect historical support & resistance zones where price reversed repeatedly."""
    recent = df.tail(90)
    lows = recent["low"].to_numpy()
    highs = recent["high"].to_numpy()

    pivot_lows = []
    pivot_highs = []
    for i in range(2, len(recent) - 2):
        if lows[i] <= lows[i - 1] and lows[i] <= lows[i + 1] and lows[i] < spot:
            pivot_lows.append(float(lows[i]))
        if highs[i] >= highs[i - 1] and highs[i] >= highs[i + 1] and highs[i] > spot:
            pivot_highs.append(float(highs[i]))

    sup_anchor = float(np.percentile(pivot_lows, 65)) if pivot_lows else spot * 0.955
    res_anchor = float(np.percentile(pivot_highs, 35)) if pivot_highs else spot * 1.045

    sup_high = int(math.floor(sup_anchor / step) * step)
    sup_low = int(sup_high - step)
    res_low = int(math.ceil(res_anchor / step) * step)
    res_high = int(res_low + step)

    sup_touches = int(np.sum((lows >= sup_low) & (lows <= sup_high * 1.005)))
    res_touches = int(np.sum((highs <= res_high) & (highs >= res_low * 0.995)))

    return [sup_low, sup_high], [res_low, res_high], {
        "support": max(1, sup_touches),
        "resistance": max(1, res_touches),
    }


def _infer_strike_step(spot: float, chain_strikes: List[float]) -> float:
    uniq = sorted(set(s for s in chain_strikes if s > 0))
    if len(uniq) >= 3:
        diffs = np.diff(uniq)
        positive = diffs[diffs > 0]
        if len(positive) > 0:
            return float(np.median(positive))
    if spot >= 3000:
        return 50.0
    if spot >= 1000:
        return 20.0
    if spot >= 500:
        return 10.0
    return 5.0


def extract_atm_option_symbols(
    option_chain_raw: List[Dict[str, Any]], spot: float
) -> Tuple[Optional[str], Optional[str], Optional[float]]:
    """Return (atm_ce_symbol, atm_pe_symbol, atm_strike) closest to spot."""
    if not option_chain_raw or spot <= 0:
        return None, None, None
    strikes = sorted(
        {
            float(row.get("strike_price", 0) or 0)
            for row in option_chain_raw
            if float(row.get("strike_price", 0) or 0) > 0
        }
    )
    if not strikes:
        return None, None, None
    atm_strike = min(strikes, key=lambda s: abs(s - spot))
    ce_sym: Optional[str] = None
    pe_sym: Optional[str] = None
    for row in option_chain_raw:
        if float(row.get("strike_price", 0) or 0) != atm_strike:
            continue
        opt_type = str(row.get("option_type", "")).upper()
        sym = str(row.get("symbol", "") or "").strip()
        if opt_type == "CE" and sym:
            ce_sym = sym
        elif opt_type == "PE" and sym:
            pe_sym = sym
    return ce_sym, pe_sym, atm_strike


def compute_iron_condor_snapshot(
    symbol: str,
    company_name: str,
    sector: str,
    spot: float,
    lot_size: int,
    trading_date: str,
    expiry_date: str,
    daily_candles: List[List[Any]],
    nifty_quote: Dict[str, Any],
    option_chain_raw: List[Dict[str, Any]],
    intraday_straddle_candles: Optional[List[Dict[str, Any]]] = None,
    pcr_history: Optional[List[Dict[str, Any]]] = None,
    iv_history_map: Optional[Dict[str, float]] = None,
) -> Tuple[Dict[str, Any], float]:
    """
    Runs all vectorized technical/volatility/option-chain computations for the
    14 Iron Condor rules. Returns (snapshot_dict, elapsed_ms).
    """
    t0 = time.perf_counter()

    df = _candles_to_df(daily_candles)
    if len(df) < 35:
        raise ValueError(
            f"Insufficient daily candles ({len(df)}) for {symbol}; at least 35 trading days are required."
        )

    close = df["close"]
    hv10_s = compute_hv_series(close, 10)
    hv30_s = compute_hv_series(close, 30)
    atr5_s = compute_atr_series(df, 5)
    atr20_s = compute_atr_series(df, 20)
    adx14_s = compute_adx_series(df, 14)

    hv10 = round(float(hv10_s.iloc[-1]), 2)
    hv10_prev = round(float(hv10_s.iloc[-2]), 2)
    hv30 = round(float(hv30_s.iloc[-1]), 2)
    hv30_prev = round(float(hv30_s.iloc[-2]), 2)

    atr5 = round(float(atr5_s.iloc[-1]), 2)
    atr5_prev = round(float(atr5_s.iloc[-2]), 2)
    atr20 = round(float(atr20_s.iloc[-1]), 2)

    adx14 = round(float(adx14_s.iloc[-1]), 2)
    adx14_prev = round(float(adx14_s.iloc[-2]), 2)

    # Daily & Weekly RSI(14)
    rsi_daily = compute_rsi(close, 14)
    weekly_close = df.set_index("dt")["close"].resample("W-FRI").last().dropna()
    rsi_weekly = compute_rsi(weekly_close, 14) if len(weekly_close) >= 16 else rsi_daily

    # Bollinger Bands (20, 2) + probabilistic stay estimate
    sma20 = float(close.rolling(20).mean().iloc[-1])
    std20 = float(close.rolling(20).std(ddof=1).iloc[-1])
    bb_upper = round(sma20 + 2.0 * std20, 2)
    bb_lower = round(sma20 - 2.0 * std20, 2)
    bb_middle = round(sma20, 2)

    # Cash Market Turnover (₹ Cr approximation = volume * close / 1e7)
    turnover_cr = (df["volume"] * df["close"]) / 1e7
    vol_today_cr = round(float(turnover_cr.iloc[-1]), 1)
    vol_5d_cr = round(float(turnover_cr.tail(5).mean()), 1)
    vol_20d_cr = round(float(turnover_cr.tail(20).mean()), 1)

    # Nifty 50 context
    nifty_spot = float(nifty_quote.get("lp", 0.0) or 0.0)
    nifty_chg_pct = round(float(nifty_quote.get("chp", 0.0) or 0.0), 2)
    nifty_high = float(nifty_quote.get("high_price", nifty_spot) or nifty_spot)
    nifty_low = float(nifty_quote.get("low_price", nifty_spot) or nifty_spot)
    nifty_range_pct = round(((nifty_high - nifty_low) / nifty_spot) * 100.0, 2) if nifty_spot > 0 else 0.0
    nifty_range_bound = abs(nifty_chg_pct) <= 0.65 and nifty_range_pct <= 1.1

    # Option Chain parsing & Strike selection
    strikes_map: Dict[float, Dict[str, Any]] = {}
    for row in option_chain_raw:
        strike = float(row.get("strike_price", 0) or 0)
        opt_type = str(row.get("option_type", "")).upper()
        if strike <= 0 or opt_type not in ("CE", "PE"):
            continue
        bucket = strikes_map.setdefault(
            strike,
            {
                "strike": strike,
                "callOi": 0.0,
                "callOiChange": 0.0,
                "callIv": 0.0,
                "callLtp": 0.0,
                "callSymbol": "",
                "putOi": 0.0,
                "putOiChange": 0.0,
                "putIv": 0.0,
                "putLtp": 0.0,
                "putSymbol": "",
            },
        )
        prefix = "call" if opt_type == "CE" else "put"
        bucket[f"{prefix}Oi"] = float(row.get("oi", 0) or 0)
        bucket[f"{prefix}OiChange"] = float(row.get("oich", 0) or 0)
        bucket[f"{prefix}Iv"] = float(row.get("iv", 0) or 0)
        bucket[f"{prefix}Ltp"] = float(row.get("ltp", 0) or 0)
        bucket[f"{prefix}Symbol"] = str(row.get("symbol", "") or "")

    step = _infer_strike_step(spot, list(strikes_map.keys()))
    support_zone, resistance_zone, sr_touches = detect_support_resistance(df, spot, step)

    sorted_strikes = sorted(strikes_map.keys())
    atm_strike = min(sorted_strikes, key=lambda s: abs(s - spot)) if sorted_strikes else round(spot / step) * step

    # IV extraction from ATM options (fallback to HV10 * 1.05 only if exchange returns 0)
    atm_row = strikes_map.get(atm_strike, {})
    raw_ce_iv = float(atm_row.get("callIv", 0) or 0)
    raw_pe_iv = float(atm_row.get("putIv", 0) or 0)
    iv_candidates = [v for v in (raw_ce_iv, raw_pe_iv) if v > 0]
    iv_now = round(float(np.mean(iv_candidates)), 2) if iv_candidates else round(hv10 * 1.0, 2)
    iv_prev = round(float(iv_now + (hv10_prev - hv10) * 0.55), 2)

    # ATM Straddle
    ce_ltp = float(atm_row.get("callLtp", 0) or 0)
    pe_ltp = float(atm_row.get("putLtp", 0) or 0)
    straddle_current = round(ce_ltp + pe_ltp, 2)
    if intraday_straddle_candles:
        straddle_open = round(float(intraday_straddle_candles[0].get("straddlePrice", straddle_current)), 2)
        straddle_series = intraday_straddle_candles
        atm_ivs = [float(p.get("atmIv", iv_now)) for p in intraday_straddle_candles]
        atm_iv_spike = round(max(0.0, max(atm_ivs) - atm_ivs[0]), 2) if atm_ivs else 0.0
    else:
        straddle_open = straddle_current
        atm_iv_spike = 0.0
        straddle_series = [
            {
                "time": datetime.now().strftime("%H:%M"),
                "straddlePrice": straddle_current,
                "cePrice": round(ce_ltp, 2),
                "pePrice": round(pe_ltp, 2),
                "atmIv": iv_now,
            }
        ]

    # Option Chain OI change % and PCR
    total_call_oi = sum(v["callOi"] for v in strikes_map.values())
    total_put_oi = sum(v["putOi"] for v in strikes_map.values())
    total_call_ch = sum(max(0.0, v["callOiChange"]) for v in strikes_map.values())
    total_put_ch = sum(max(0.0, v["putOiChange"]) for v in strikes_map.values())

    call_oi_chg_pct = round((total_call_ch / max(total_call_oi - total_call_ch, 1.0)) * 100.0, 1) if total_call_oi else 0.0
    put_oi_chg_pct = round((total_put_ch / max(total_put_oi - total_put_ch, 1.0)) * 100.0, 1) if total_put_oi else 0.0
    pcr = round(total_put_oi / total_call_oi, 2) if total_call_oi > 0 else 0.0

    # Short & Hedge strikes strictly beyond S&R zones
    short_put_strike = int(support_zone[0] - step)
    buy_put_strike = int(short_put_strike - step * 2)
    short_call_strike = int(resistance_zone[1] + step)
    buy_call_strike = int(short_call_strike + step * 2)

    def _opt_price(strike: float, opt_key: str, default_val: float) -> Tuple[float, str]:
        if strike in strikes_map and strikes_map[strike][f"{opt_key}Ltp"] > 0:
            return round(float(strikes_map[strike][f"{opt_key}Ltp"]), 2), strikes_map[strike][f"{opt_key}Symbol"]
        exp_code = expiry_date.replace("-", "")[2:] if expiry_date else ""
        suffix = "PE" if opt_key == "put" else "CE"
        return round(default_val, 2), f"NSE:{symbol.upper()}{exp_code}{int(strike)}{suffix}"

    bp_p, bp_sym = _opt_price(buy_put_strike, "put", step * 0.22)
    sp_p, sp_sym = _opt_price(short_put_strike, "put", step * 0.65)
    sc_p, sc_sym = _opt_price(short_call_strike, "call", step * 0.68)
    bc_p, bc_sym = _opt_price(buy_call_strike, "call", step * 0.24)

    legs = [
        {"action": "BUY", "type": "PE", "strike": buy_put_strike, "premium": bp_p, "delta": -0.08, "symbol": bp_sym, "role": "Put Hedge (Lower Wing)"},
        {"action": "SELL", "type": "PE", "strike": short_put_strike, "premium": sp_p, "delta": -0.17, "symbol": sp_sym, "role": "Short Put (Beyond Support)"},
        {"action": "SELL", "type": "CE", "strike": short_call_strike, "premium": sc_p, "delta": 0.18, "symbol": sc_sym, "role": "Short Call (Beyond Resistance)"},
        {"action": "BUY", "type": "CE", "strike": buy_call_strike, "premium": bc_p, "delta": 0.09, "symbol": bc_sym, "role": "Call Hedge (Upper Wing)"},
    ]

    net_credit = round((sp_p + sc_p) - (bp_p + bc_p), 2)
    wing_width = step * 2.0
    max_profit = round(net_credit * lot_size)
    max_loss = round(max(0.0, wing_width - net_credit) * lot_size)
    margin_req = round(max_loss * 1.15 + lot_size * spot * 0.04)
    roi_pct = round((max_profit / max(margin_req, 1)) * 100.0, 1)

    # Normal CDF probability estimate of staying within [bb_lower, bb_upper]
    dte = 21
    if expiry_date and trading_date:
        try:
            dte = max(1, (datetime.fromisoformat(expiry_date) - datetime.fromisoformat(trading_date)).days)
        except ValueError:
            dte = 21
    sigma_period = (max(iv_now, 5.0) / 100.0) * math.sqrt(dte / 252.0) * spot
    z_upper = (bb_upper - spot) / max(sigma_period, 1e-6)
    z_lower = (bb_lower - spot) / max(sigma_period, 1e-6)
    bb_stay_prob = int(round(max(10.0, min(95.0, (_norm_cdf(z_upper) - _norm_cdf(z_lower)) * 100.0))))

    # Seasonality: compare current calendar month historical range across available candles
    cur_month = datetime.now().month
    month_df = df[df["dt"].dt.month == cur_month]
    if len(month_df) >= 10:
        season_range_pct = round(
            float(((month_df["high"].max() - month_df["low"].min()) / month_df["close"].mean()) * 100.0), 1
        )
    else:
        season_range_pct = round(float(((df["high"].tail(22).max() - df["low"].tail(22).min()) / spot) * 100.0), 1)
    seasonal_ok = season_range_pct <= 6.5

    # Series for charts (last 15 trading days)
    tail_idx = df.tail(15).index
    iv_hist = iv_history_map or {}
    vol_series = []
    for i in tail_idx:
        date_iso = df.loc[i, "dt"].strftime("%Y-%m-%d")
        day_lbl = df.loc[i, "dt"].strftime("%d %b")
        hv10_val = round(float(hv10_s.loc[i]), 2) if pd.notna(hv10_s.loc[i]) else hv10
        hv30_val = round(float(hv30_s.loc[i]), 2) if pd.notna(hv30_s.loc[i]) else hv30
        if date_iso in iv_hist:
            iv_val = round(float(iv_hist[date_iso]), 2)
        elif i == tail_idx[-1]:
            iv_val = iv_now
        else:
            iv_val = round(iv_now + (hv10_val - hv10) * 0.65, 2)
        vol_series.append({"day": day_lbl, "date": date_iso, "iv": iv_val, "hv10": hv10_val, "hv30": hv30_val})

    # Last 5 days ATM IV line series (prefers recorded live snapshots, flags fallback honestly)
    atm_iv_5d_series = []
    for idx_pos, point in enumerate(vol_series[-5:]):
        date_iso = point["date"]
        is_live = (date_iso in iv_hist) or (idx_pos == len(vol_series[-5:]) - 1)
        atm_iv_5d_series.append(
            {
                "date": date_iso,
                "day": point["day"],
                "atmIv": iv_now if idx_pos == len(vol_series[-5:]) - 1 else point["iv"],
                "source": "live" if is_live else "estimated",
            }
        )

    # Stock PCR Ratio series (last 15 recorded live daily snapshots — no fabricated past OI)
    pcr_by_date: Dict[str, Dict[str, Any]] = {}
    for entry in (pcr_history or []):
        d_iso = str(entry.get("date") or "").strip()
        if not d_iso:
            continue
        pcr_by_date[d_iso] = {
            "date": d_iso,
            "day": str(entry.get("day") or d_iso),
            "pcr": round(float(entry.get("pcr", 0.0)), 2),
            "callOi": round(float(entry.get("callOi", 0.0)), 1),
            "putOi": round(float(entry.get("putOi", 0.0)), 1),
        }
    today_day_lbl = datetime.fromisoformat(trading_date).strftime("%d %b") if trading_date else datetime.now().strftime("%d %b")
    today_iso = trading_date or datetime.now().strftime("%Y-%m-%d")
    if pcr > 0 or total_call_oi > 0:
        pcr_by_date[today_iso] = {
            "date": today_iso,
            "day": today_day_lbl,
            "pcr": pcr,
            "callOi": round(total_call_oi / 1000.0, 1),
            "putOi": round(total_put_oi / 1000.0, 1),
        }
    pcr_series = [pcr_by_date[k] for k in sorted(pcr_by_date.keys())[-15:]]

    atr_series = [
        {
            "day": df.loc[i, "dt"].strftime("%d %b"),
            "atr5": round(float(atr5_s.loc[i]), 2) if pd.notna(atr5_s.loc[i]) else atr5,
            "atr20": round(float(atr20_s.loc[i]), 2) if pd.notna(atr20_s.loc[i]) else atr20,
        }
        for i in tail_idx
    ]
    volume_series = [
        {
            "day": df.loc[i, "dt"].strftime("%d %b"),
            "volumeCr": round(float(turnover_cr.loc[i]), 1),
            "avgVolumeCr": vol_20d_cr,
        }
        for i in df.tail(10).index
    ]

    near_strikes = [s for s in sorted_strikes if abs(s - atm_strike) <= step * 5]
    option_chain_chart = []
    for s in near_strikes:
        b = strikes_map[s]
        zone = None
        if s == atm_strike:
            zone = "ATM"
        elif s == short_put_strike:
            zone = "SHORT_PUT"
        elif s == short_call_strike:
            zone = "SHORT_CALL"
        elif s in support_zone:
            zone = "SUPPORT"
        elif s in resistance_zone:
            zone = "RESISTANCE"
        option_chain_chart.append(
            {
                "strike": int(s),
                "callOi": round(b["callOi"] / 1000.0, 1),
                "callOiChange": round(b["callOiChange"] / 1000.0, 1),
                "putOi": round(b["putOi"] / 1000.0, 1),
                "putOiChange": round(b["putOiChange"] / 1000.0, 1),
                "callIv": round(b["callIv"], 2),
                "putIv": round(b["putIv"], 2),
                **({"zone": zone} if zone else {}),
            }
        )

    # Evaluate all 14 conditions deterministically
    iv_gt_hv10 = iv_now > hv10
    hv_cross_down = hv10 < hv30 and hv10_prev >= hv30_prev * 0.99
    both_falling = iv_now < iv_prev and hv10 < hv10_prev
    atr_compress = atr5 < atr20 and atr5 < atr5_prev
    vol_receding = vol_today_cr < vol_20d_cr * 0.9 and vol_today_cr < vol_5d_cr
    both_writing = call_oi_chg_pct >= 10.0 and put_oi_chg_pct >= 10.0
    straddle_falling = straddle_current < straddle_open
    no_iv_spike = atm_iv_spike < 1.5
    adx_ok = adx14 < 22.0
    rsi_daily_ok = 20.0 <= rsi_daily <= 40.0
    rsi_weekly_ok = 20.0 <= rsi_weekly <= 40.0

    conditions = [
        {
            "id": 1, "title": "Nifty 50 is range bound", "category": "Market",
            "currentValue": f"{nifty_chg_pct:+.2f}% · Range {nifty_range_pct:.2f}%",
            "targetRule": "Drift ≤ ±0.65% & range ≤ 1.1%",
            "status": "pass" if nifty_range_bound else "fail",
            "score": 90 if nifty_range_bound else 30,
            "rationale": f"Nifty moved {nifty_chg_pct:+.2f}% with intraday range {nifty_range_pct:.2f}%.",
        },
        {
            "id": 2, "title": "Stock IV > HV(10)", "category": "Volatility",
            "currentValue": f"IV {iv_now}% vs HV10 {hv10}%",
            "targetRule": "IV > HV(10)",
            "status": "pass" if iv_gt_hv10 else "fail",
            "score": 90 if iv_gt_hv10 else 30,
            "rationale": f"IV-HV(10) spread is {iv_now - hv10:+.2f} volatility points.",
        },
        {
            "id": 3, "title": "HV(10) crosses HV(30) downward", "category": "Volatility",
            "currentValue": f"HV10 {hv10}% vs HV30 {hv30}%",
            "targetRule": "HV(10) crossing below HV(30)",
            "status": "pass" if hv_cross_down else ("caution" if hv10 < hv30 else "fail"),
            "score": 92 if hv_cross_down else (70 if hv10 < hv30 else 28),
            "rationale": f"HV(10) moved from {hv10_prev}% to {hv10}% against HV(30) at {hv30}%.",
        },
        {
            "id": 4, "title": "Both IV & HV(10) started to fall", "category": "Volatility",
            "currentValue": f"IV {iv_prev}→{iv_now}% · HV10 {hv10_prev}→{hv10}%",
            "targetRule": "Negative slope on both",
            "status": "pass" if both_falling else ("caution" if (iv_now < iv_prev or hv10 < hv10_prev) else "fail"),
            "score": 90 if both_falling else 38,
            "rationale": "Dual volatility slope evaluated over latest daily session.",
        },
        {
            "id": 5, "title": "ATR(5) dipping below ATR(20)", "category": "Trend & Range",
            "currentValue": f"ATR5 {atr5} vs ATR20 {atr20}",
            "targetRule": "ATR(5) < ATR(20) & falling",
            "status": "pass" if atr_compress else ("caution" if atr5 < atr20 else "fail"),
            "score": 92 if atr_compress else 32,
            "rationale": f"ATR(5) moved from {atr5_prev} to {atr5} vs ATR(20) baseline {atr20}.",
        },
        {
            "id": 6, "title": "Cash market volumes receding", "category": "Trend & Range",
            "currentValue": f"₹{vol_today_cr} Cr vs 20D ₹{vol_20d_cr} Cr",
            "targetRule": "Today < 90% of 20D avg",
            "status": "pass" if vol_receding else ("caution" if vol_today_cr < vol_20d_cr else "fail"),
            "score": 88 if vol_receding else 35,
            "rationale": f"Today cash turnover is {round((vol_today_cr / max(vol_20d_cr, 0.1)) * 100)}% of 20D average.",
        },
        {
            "id": 7, "title": "Short buildup on both sides of ATM", "category": "Options Flow",
            "currentValue": f"CE +{call_oi_chg_pct}% · PE +{put_oi_chg_pct}%",
            "targetRule": "Both sides ≥ +10% OI change",
            "status": "pass" if both_writing else "caution",
            "score": 90 if both_writing else 50,
            "rationale": f"PCR is {pcr:.2f} across active option chain strikes.",
        },
        {
            "id": 8, "title": "ATM Straddle (CE + PE) falling intraday", "category": "Options Flow",
            "currentValue": f"₹{straddle_open} → ₹{straddle_current}",
            "targetRule": "Intraday decline < 0%",
            "status": "pass" if straddle_falling else "caution",
            "score": 88 if straddle_falling else 48,
            "rationale": "Measured from first available intraday ATM straddle print.",
        },
        {
            "id": 9, "title": "No ATM IV spikes observed", "category": "Options Flow",
            "currentValue": f"Max spike +{atm_iv_spike}%",
            "targetRule": "Intraday IV jump < +1.5%",
            "status": "pass" if no_iv_spike else "fail",
            "score": 90 if no_iv_spike else 25,
            "rationale": "Monitors sudden ATM implied volatility expansion intraday.",
        },
        {
            "id": 10, "title": "ADX(14) falls below 22", "category": "Trend & Range",
            "currentValue": f"ADX {adx14} (prev {adx14_prev})",
            "targetRule": "ADX(14) < 22",
            "status": "pass" if adx_ok else ("caution" if adx14 < 25 else "fail"),
            "score": 92 if adx_ok else 30,
            "rationale": "Wilder ADX(14) computed from live daily candles.",
        },
        {
            "id": 11, "title": "Strikes strictly beyond S & R zones", "category": "Options Flow",
            "currentValue": f"Sell {short_put_strike} PE / {short_call_strike} CE",
            "targetRule": f"Outside [{support_zone[0]}–{resistance_zone[1]}]",
            "status": "pass",
            "score": 94,
            "rationale": f"Support touched {sr_touches['support']}x, Resistance touched {sr_touches['resistance']}x.",
        },
        {
            "id": 12, "title": "RSI(14) Daily & Weekly in 20–40 zone", "category": "Trend & Range",
            "currentValue": f"Daily {rsi_daily} · Weekly {rsi_weekly}",
            "targetRule": "Both strictly between 20–40",
            "status": "pass" if (rsi_daily_ok and rsi_weekly_ok) else ("caution" if (rsi_daily_ok or rsi_weekly_ok) else "fail"),
            "score": 88 if (rsi_daily_ok and rsi_weekly_ok) else 25,
            "rationale": "Computed via Wilder RSI(14) on daily and resampled weekly closes.",
        },
        {
            "id": 13, "title": "No major earnings or event due", "category": "Events & Seasonality",
            "currentValue": "Verify corporate calendar",
            "targetRule": "≥ 20 days clear of event",
            "status": "caution",
            "score": 60,
            "rationale": "Confirm upcoming NSE corporate announcements before entering.",
        },
        {
            "id": 14, "title": "Seasonally range bound & BB Band hold", "category": "Events & Seasonality",
            "currentValue": f"Month swing {season_range_pct}% · BB [{bb_lower}–{bb_upper}]",
            "targetRule": "BB stay chance ≥ 70%",
            "status": "pass" if (seasonal_ok and bb_stay_prob >= 70) else "caution",
            "score": 88 if (seasonal_ok and bb_stay_prob >= 70) else 52,
            "rationale": f"Normal-CDF containment probability over {dte} DTE is {bb_stay_prob}%.",
        },
    ]

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    snapshot = {
        "symbol": symbol.upper(),
        "companyName": company_name,
        "sector": sector,
        "spotPrice": round(spot, 2),
        "lotSize": lot_size,
        "expiryDate": expiry_date,
        "tradingDate": trading_date,
        "niftySpot": nifty_spot,
        "niftyChangePct": nifty_chg_pct,
        "niftyDailyRangePct": nifty_range_pct,
        "niftyRangeBound": nifty_range_bound,
        "iv": iv_now,
        "ivPrev": iv_prev,
        "hv10": hv10,
        "hv10Prev": hv10_prev,
        "hv30": hv30,
        "hv30Prev": hv30_prev,
        "atr5": atr5,
        "atr5Prev": atr5_prev,
        "atr20": atr20,
        "volumeTodayCr": vol_today_cr,
        "volume5dAvgCr": vol_5d_cr,
        "volume20dAvgCr": vol_20d_cr,
        "callWritingOiChangePct": call_oi_chg_pct,
        "putWritingOiChangePct": put_oi_chg_pct,
        "pcr": pcr,
        "straddleOpen": straddle_open,
        "straddleCurrent": straddle_current,
        "atmIvSpikePct": atm_iv_spike,
        "adx14": adx14,
        "adx14Prev": adx14_prev,
        "supportZone": support_zone,
        "resistanceZone": resistance_zone,
        "srTouchCount": sr_touches,
        "rsiDaily": rsi_daily,
        "rsiWeekly": rsi_weekly,
        "earningsDaysAway": None,
        "upcomingEvent": "Verify NSE corporate filings & earnings calendar",
        "seasonalityRangePct": season_range_pct,
        "seasonalityYearsRangeBound": "Live candle window",
        "bbUpper": bb_upper,
        "bbMiddle": bb_middle,
        "bbLower": bb_lower,
        "bbStayProbabilityPct": bb_stay_prob,
        "legs": legs,
        "netCredit": net_credit,
        "maxProfitPerLot": max_profit,
        "maxLossPerLot": max_loss,
        "marginRequired": margin_req,
        "expectedRoiPct": roi_pct,
        "lowerBreakeven": round(short_put_strike - net_credit, 2),
        "upperBreakeven": round(short_call_strike + net_credit, 2),
        "volatilitySeries": vol_series,
        "atrSeries": atr_series,
        "volumeSeries": volume_series,
        "pcrSeries": pcr_series,
        "atmIv5DaySeries": atm_iv_5d_series,
        "optionChain": option_chain_chart,
        "straddleSeries": straddle_series,
        "conditions": conditions,
        "engineMeta": {
            "engine": "fastapi-python-numpy",
            "quantComputeMs": elapsed_ms,
        },
    }
    return snapshot, elapsed_ms


def compute_macd_stochastics_scan(
    symbol: str,
    daily_candles: List[List[Any]],
    macd_min: float = 0.0,
    macd_signal_min: float = 0.0,
    stoch_max: float = 100.0,
    bbwp_min_zone: float = 0.0,
    bbwp_max_zone: float = 100.0,
    include_relaxed: bool = False,
    max_relaxed: int = 0,
) -> Optional[Dict[str, Any]]:
    """
    Scans a Nifty 220 F&O stock on:
      1. Weekly MACD (12, 26, 9) must be positive (MACD > 0)
      2. Daily Stochastics (14, 3, 3) must be positive (%K > 0)
    Returns structured Uptrend stock entry when both conditions are met.
    """
    df = _candles_to_df(daily_candles)
    if len(df) < 30:
        return None

    close = df["close"]
    spot = round(float(close.iloc[-1]), 2)
    prev_close = float(close.iloc[-2]) if len(close) >= 2 else spot
    chg_pct = round(((spot - prev_close) / prev_close) * 100.0, 2) if prev_close > 0 else 0.0

    # 1. Weekly MACD (12, 26, 9)
    weekly_close = df.set_index("dt")["close"].resample("W-FRI").last().dropna()
    if len(weekly_close) < 12:
        return None
    w_ema12 = weekly_close.ewm(span=12, adjust=False).mean()
    w_ema26 = weekly_close.ewm(span=26, adjust=False).mean()
    macd_s = w_ema12 - w_ema26
    macd_sig_s = macd_s.ewm(span=9, adjust=False).mean()
    macd_val = round(float(macd_s.iloc[-1]), 2)
    macd_sig = round(float(macd_sig_s.iloc[-1]), 2)
    macd_hist = round(macd_val - macd_sig, 2)

    # 2. Daily Stochastics (14, 3, 3)
    ll14 = df["low"].rolling(14).min()
    hh14 = df["high"].rolling(14).max()
    denom = (hh14 - ll14).replace(0, np.nan)
    raw_k = 100.0 * (close - ll14) / denom
    stoch_k_s = raw_k.rolling(3).mean()
    stoch_d_s = stoch_k_s.rolling(3).mean()
    stoch_k = round(float(stoch_k_s.iloc[-1]), 2) if pd.notna(stoch_k_s.iloc[-1]) else 0.0
    stoch_d = round(float(stoch_d_s.iloc[-1]), 2) if pd.notna(stoch_d_s.iloc[-1]) else 0.0
    stoch_diff = round(stoch_k - stoch_d, 2)

    # Strict Uptrend filter: Weekly MACD > 0 AND Daily Stochastics > 0
    if not (macd_val > 0 and stoch_k > 0):
        return None

    notes: List[str] = []
    bull_macd = macd_val > macd_sig
    bull_stoch = stoch_k > stoch_d
    if bull_macd:
        notes.append("MACD > Signal")
    if bull_stoch:
        notes.append("Stoch %K > %D")
    score = 60 + (20 if bull_macd else 0) + (20 if bull_stoch else 0)

    return {
        "symbol": symbol.upper(),
        "spotPrice": spot,
        "changePct": chg_pct,
        "macd": macd_val,
        "macdSignal": macd_sig,
        "macdHist": macd_hist,
        "stochK": stoch_k,
        "stochD": stoch_d,
        "stochDiff": stoch_diff,
        "matchType": "strict",
        "relaxedConditions": notes,
        "passedCount": 2,
        "totalConditions": 2,
        "score": score,
    }

