"""
AI Trading Bot — FastAPI / Python Quantitative & AI Engine Bridge
Run locally on your whitelisted static IP machine (223.235.241.210):
    pip install -r fastapi_backend/requirements.txt
    uvicorn fastapi_backend.main:app --host 127.0.0.1 --port 8000 --reload
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import os
import threading
import time
import urllib.request
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs, urlencode, urlparse

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from fastapi_backend.ai_engine import (
    evaluate_iron_condor_python_ai,
    evaluate_strategy_python_ai,
    is_python_ai_configured,
)
from fastapi_backend.quant_engine import (
    compute_iron_condor_snapshot,
    compute_macd_stochastics_scan,
    extract_atm_option_symbols,
)

load_dotenv()

try:
    from fyers_apiv3 import fyersModel
except ImportError:
    fyersModel = None  # Install fyers-apiv3 for live brokerage calls

app = FastAPI(title="AI Trading Bot FastAPI Python Engine", version="2.0.0")

ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,"
        "https://ais-dev-uhdl4ebocadlhnfvmwohvo-229004384314.asia-east1.run.app,"
        "https://ais-pre-uhdl4ebocadlhnfvmwohvo-229004384314.asia-east1.run.app",
    ).split(",")
    if origin.strip()
]
# APP_URL is the deployed frontend origin (not the Cloudflare API tunnel URL).
frontend_origin = (os.getenv("APP_URL") or "").strip().rstrip("/")
if frontend_origin and frontend_origin not in ALLOWED_ORIGINS:
    ALLOWED_ORIGINS.append(frontend_origin)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)

# In-memory session state (never written to disk)
SESSION_STATE: Dict[str, Any] = {
    "access_token": os.getenv("FYERS_ACCESS_TOKEN"),
    "app_id": os.getenv("FYERS_APP_ID"),
    "client_name": None,
    "fyers": None,
}

STATIC_IP = "223.235.241.210"
APP_NAME = "Algo trading app"

# Cached official Fyers NSE F&O lot sizes (loaded lazily from Fyers public symbol master)
_LOT_SIZE_LOCK = threading.Lock()
_LOT_SIZE_CACHE: Dict[str, int] = {}
_LOT_SIZE_LOADED_AT: float = 0.0
_LOT_SIZE_TTL_SECONDS = 12 * 3600
_FYERS_NSE_FO_CSV = "https://public.fyers.in/sym_details/NSE_FO.csv"


def _refresh_fyers_lot_sizes() -> Dict[str, int]:
    global _LOT_SIZE_CACHE, _LOT_SIZE_LOADED_AT
    now = time.time()
    with _LOT_SIZE_LOCK:
        if _LOT_SIZE_CACHE and (now - _LOT_SIZE_LOADED_AT) < _LOT_SIZE_TTL_SECONDS:
            return _LOT_SIZE_CACHE
    try:
        req = urllib.request.Request(_FYERS_NSE_FO_CSV, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            text = resp.read().decode("utf-8", errors="ignore")
        parsed: Dict[str, int] = {}
        reader = csv.reader(io.StringIO(text))
        for row in reader:
            if len(row) < 14:
                continue
            # Fyers NSE_FO.csv: col 3 = min lot size, col 13 = underlying symbol
            und = row[13].strip().upper()
            if not und or und in parsed:
                continue
            try:
                lot = int(float(row[3].strip()))
            except (ValueError, TypeError):
                continue
            if lot > 1:
                parsed[und] = lot
        if parsed:
            with _LOT_SIZE_LOCK:
                _LOT_SIZE_CACHE = parsed
                _LOT_SIZE_LOADED_AT = now
            return parsed
    except Exception:
        pass
    with _LOT_SIZE_LOCK:
        return _LOT_SIZE_CACHE


def _resolve_fno_lot_size(
    clean_sym: str,
    stock_quote: Dict[str, Any],
    option_chain_raw: List[Dict[str, Any]],
    fyers_client: Any = None,
    opt_symbol: Optional[str] = None,
) -> int:
    # 1. Check equity quote directly if it carries a valid derivative lot size > 1
    for key in ("lot_size", "min_lot", "lotSize"):
        try:
            val = int(stock_quote.get(key) or 0)
            if val > 1:
                return val
        except (ValueError, TypeError):
            pass

    # 2. Check option chain rows for embedded lot_size
    for row in option_chain_raw:
        if not isinstance(row, dict):
            continue
        for key in ("lot_size", "lotSize", "min_lot"):
            try:
                val = int(row.get(key) or 0)
                if val > 1:
                    return val
            except (ValueError, TypeError):
                pass

    # 3. Check official Fyers NSE_FO.csv symbol master (cached for 12h)
    base_sym = clean_sym.split(":")[-1].replace("-EQ", "").replace("-INDEX", "").strip().upper()
    lot_map = _refresh_fyers_lot_sizes()
    if base_sym in lot_map and lot_map[base_sym] > 1:
        return lot_map[base_sym]

    # 4. Fallback: query quote on a live option contract symbol
    if fyers_client is not None and opt_symbol:
        try:
            opt_q = fyers_client.quotes(data={"symbols": opt_symbol})
            if isinstance(opt_q, dict) and opt_q.get("s") == "ok":
                for item in opt_q.get("d", []):
                    v = item.get("v", {})
                    for key in ("lot_size", "min_lot", "lotSize"):
                        try:
                            val = int(v.get(key) or 0)
                            if val > 1:
                                return val
                        except (ValueError, TypeError):
                            pass
        except Exception:
            pass

    return max(1, int(stock_quote.get("lot_size") or 1))

# Thread-safe local cache for non-secret daily market observations (PCR & ATM IV snapshots)
_HISTORY_LOCK = threading.Lock()
_MARKET_HISTORY_FILE = os.path.join(os.path.dirname(__file__), ".market_history.json")


def _load_symbol_history(symbol: str) -> tuple[List[Dict[str, Any]], Dict[str, float]]:
    sym = symbol.upper().strip()
    with _HISTORY_LOCK:
        if not os.path.exists(_MARKET_HISTORY_FILE):
            return [], {}
        try:
            with open(_MARKET_HISTORY_FILE, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:
            return [], {}
    entries = data.get(sym, []) if isinstance(data, dict) else []
    iv_map = {
        str(e["date"]): float(e["atmIv"])
        for e in entries
        if isinstance(e, dict) and e.get("date") and e.get("atmIv") is not None
    }
    return entries if isinstance(entries, list) else [], iv_map


def _record_symbol_observation(
    symbol: str, date_iso: str, pcr: float, atm_iv: float, call_oi: float = 0.0, put_oi: float = 0.0
) -> None:
    if not date_iso or (pcr <= 0 and atm_iv <= 0):
        return
    sym = symbol.upper().strip()
    try:
        day_lbl = datetime.fromisoformat(date_iso).strftime("%d %b")
    except ValueError:
        day_lbl = date_iso
    with _HISTORY_LOCK:
        data: Dict[str, Any] = {}
        if os.path.exists(_MARKET_HISTORY_FILE):
            try:
                with open(_MARKET_HISTORY_FILE, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                    if isinstance(loaded, dict):
                        data = loaded
            except Exception:
                data = {}
        entries = [e for e in data.get(sym, []) if isinstance(e, dict) and e.get("date") != date_iso]
        entries.append(
            {
                "date": date_iso,
                "day": day_lbl,
                "pcr": round(float(pcr), 2),
                "atmIv": round(float(atm_iv), 2),
                "callOi": round(float(call_oi), 1),
                "putOi": round(float(put_oi), 1),
            }
        )
        entries.sort(key=lambda e: str(e.get("date", "")))
        data[sym] = entries[-30:]
        try:
            with open(_MARKET_HISTORY_FILE, "w", encoding="utf-8") as fh:
                json.dump(data, fh)
        except Exception:
            pass


class FyersAuthPayload(BaseModel):
    app_id: Optional[str] = None
    secret_id: Optional[str] = None
    return_url: Optional[str] = None
    auth_code: Optional[str] = None
    state: Optional[str] = ""
    redirect_url: Optional[str] = None


class DecipherUrlPayload(BaseModel):
    redirect_url: str


def decipher_fyers_url(raw_url: str) -> Dict[str, Any]:
    """Automatically extract auth_code, state, s, and code from any Fyers redirect URL."""
    trimmed = raw_url.strip()
    if not trimmed:
        return {"valid": False, "auth_code": "", "state": "", "s": "", "code": "", "error": "Empty URL."}

    if trimmed.startswith("http://") or trimmed.startswith("https://"):
        query = urlparse(trimmed).query
    elif trimmed.startswith("?"):
        query = trimmed[1:]
    elif "auth_code=" in trimmed or "code_token=" in trimmed:
        query = trimmed
    else:
        return {
            "valid": False,
            "auth_code": "",
            "state": "",
            "s": "",
            "code": "",
            "error": "URL must start with http(s):// or contain auth_code=.",
        }

    params = parse_qs(query, keep_blank_values=True)
    auth_code = (params.get("auth_code") or params.get("code_token") or [""])[0]
    state = (params.get("state") or [""])[0]
    status = (params.get("s") or [""])[0]
    code = (params.get("code") or [""])[0]

    if not auth_code:
        return {
            "valid": False,
            "auth_code": "",
            "state": state,
            "s": status,
            "code": code,
            "error": "No auth_code parameter found in the pasted URL.",
        }

    return {
        "valid": True,
        "auth_code": auth_code,
        "state": state,
        "s": status or "ok",
        "code": code or "200",
    }


class OrderPayload(BaseModel):
    symbol: str
    exchange: str = "NFO"
    side: str = Field(..., pattern="^(BUY|SELL)$")
    orderType: str = "LIMIT"
    product: str = "MARGIN"
    qty: int = Field(..., gt=0)
    price: Optional[float] = 0.0
    triggerPrice: Optional[float] = 0.0
    tag: Optional[str] = APP_NAME


class BasketPayload(BaseModel):
    orders: List[OrderPayload]
    app_name: Optional[str] = APP_NAME
    static_ip: Optional[str] = STATIC_IP


class EvaluatePayload(BaseModel):
    symbol: str
    strategy: str = "Iron Condor"
    tradingDate: Optional[str] = ""
    expiryDate: Optional[str] = ""
    spotPrice: Optional[float] = 0.0
    iv: Optional[float] = 0.0
    hv10: Optional[float] = 0.0
    hv30: Optional[float] = 0.0
    adx14: Optional[float] = 0.0
    rsiDaily: Optional[float] = 0.0
    rsiWeekly: Optional[float] = 0.0
    indiaVix: Optional[float] = 0.0
    niftyTrend: Optional[str] = ""


class IronCondorAiPayload(BaseModel):
    snapshot: Dict[str, Any]


def get_fyers_client():
    client = SESSION_STATE.get("fyers")
    if client is not None:
        return client
    if fyersModel and SESSION_STATE.get("app_id") and SESSION_STATE.get("access_token"):
        client = fyersModel.FyersModel(
            client_id=SESSION_STATE["app_id"],
            is_async=False,
            token=SESSION_STATE["access_token"],
            log_path="",
        )
        SESSION_STATE["fyers"] = client
        return client
    raise HTTPException(
        status_code=503,
        detail="Fyers session is not authenticated. Complete Fyers Auth with auto-decipher link first.",
    )


@app.get("/health")
def health():
    return {
        "ok": True,
        "service": APP_NAME,
        "static_ip": STATIC_IP,
        "fyers_authenticated": bool(SESSION_STATE.get("access_token")),
        "python_ai_configured": is_python_ai_configured(),
        "client_name": SESSION_STATE.get("client_name"),
        "timestamp": datetime.utcnow().isoformat(),
    }


@app.get("/fyers/auth/config")
def get_fyers_auth_config():
    """Returns non-secret Fyers env var status and generated login URL. Secret ID is never returned."""
    app_id = (os.getenv("FYERS_APP_ID") or "").strip()
    secret_configured = bool((os.getenv("FYERS_SECRET_ID") or "").strip())
    return_url = (os.getenv("FYERS_RETURN_URL") or "").strip()
    state = "ai_trading_bot_state"

    login_url = ""
    if app_id and return_url:
        qs = urlencode(
            {
                "client_id": app_id,
                "redirect_uri": return_url,
                "response_type": "code",
                "state": state,
            }
        )
        login_url = f"https://api-t1.fyers.in/api/v3/generate-authcode?{qs}"

    return {
        "app_id_configured": bool(app_id),
        "secret_id_configured": secret_configured,
        "return_url_configured": bool(return_url),
        "app_id": app_id,
        "return_url": return_url,
        "login_url": login_url,
    }


@app.post("/fyers/auth/decipher")
def decipher_redirect_link(payload: DecipherUrlPayload):
    result = decipher_fyers_url(payload.redirect_url)
    if not result["valid"]:
        raise HTTPException(status_code=400, detail=result.get("error", "Invalid redirect URL."))
    return result


@app.post("/fyers/auth/session")
def create_fyers_session(payload: FyersAuthPayload):
    if fyersModel is None:
        raise HTTPException(
            status_code=500,
            detail="fyers-apiv3 package is not installed. Run pip install -r requirements.txt.",
        )

    # Auto-decipher redirect_url if provided
    auth_code = (payload.auth_code or "").strip()
    state = (payload.state or "").strip()
    if payload.redirect_url:
        parsed = decipher_fyers_url(payload.redirect_url)
        if not parsed["valid"]:
            raise HTTPException(status_code=400, detail=parsed.get("error", "Could not decipher redirect URL."))
        auth_code = parsed["auth_code"]
        state = parsed["state"] or state

    if not auth_code:
        raise HTTPException(
            status_code=400,
            detail="Provide the full Fyers redirect URL (auto-deciphered) or auth_code.",
        )

    # Prefer environment variables FYERS_APP_ID, FYERS_SECRET_ID, FYERS_RETURN_URL
    app_id = (payload.app_id or os.getenv("FYERS_APP_ID") or "").strip()
    secret_id = (payload.secret_id or os.getenv("FYERS_SECRET_ID") or "").strip()
    return_url = (payload.return_url or os.getenv("FYERS_RETURN_URL") or "").strip()

    if not app_id or not secret_id or not return_url:
        raise HTTPException(
            status_code=400,
            detail="Missing FYERS_APP_ID, FYERS_SECRET_ID, or FYERS_RETURN_URL in environment variables or request.",
        )

    session = fyersModel.SessionModel(
        client_id=app_id,
        secret_key=secret_id,
        redirect_uri=return_url,
        response_type="code",
        grant_type="authorization_code",
    )
    session.set_token(auth_code)
    response = session.generate_token()

    if response.get("s") != "ok" or not response.get("access_token"):
        raise HTTPException(
            status_code=401,
            detail=response.get("message", "Fyers token exchange failed."),
        )

    access_token = response["access_token"]
    client = fyersModel.FyersModel(
        client_id=app_id,
        is_async=False,
        token=access_token,
        log_path="",
    )
    profile = client.get_profile()
    client_name = (
        profile.get("data", {}).get("name", "Fyers User")
        if isinstance(profile, dict)
        else "Fyers User"
    )

    SESSION_STATE["app_id"] = app_id
    SESSION_STATE["access_token"] = access_token
    SESSION_STATE["client_name"] = client_name
    SESSION_STATE["fyers"] = client

    return {
        "ok": True,
        "client_name": client_name,
        "state": state,
        "message": f"Authenticated {client_name} with Fyers API v3 (state: {state or 'none'}).",
    }


@app.post("/fyers/auth/disconnect")
def disconnect_fyers_session():
    """Clears the active in-memory Fyers API session immediately."""
    SESSION_STATE["access_token"] = None
    SESSION_STATE["client_name"] = None
    SESSION_STATE["fyers"] = None
    return {
        "ok": True,
        "fyers_authenticated": False,
        "message": "Disconnected from Fyers API and cleared active session.",
    }


@app.get("/funds")
def get_funds():
    fyers = get_fyers_client()
    raw = fyers.funds()
    if raw.get("s") != "ok":
        raise HTTPException(status_code=502, detail=raw.get("message", "Unable to fetch Fyers funds."))

    items = {entry.get("title"): float(entry.get("equityAmount", 0)) for entry in raw.get("fund_limit", [])}
    total = items.get("Total Balance", 0.0)
    avail = items.get("Available Balance", 0.0)
    utilized = items.get("Utilized Amount", 0.0)
    collateral = items.get("Collaterals", 0.0)
    realized = items.get("Realized Profit and Loss", 0.0)
    clear_bal = items.get("Clear Balance", total)
    util_pct = round((utilized / total) * 100, 1) if total > 0 else 0.0

    return {
        "totalBalance": total,
        "availableMargin": avail,
        "utilizedMargin": utilized,
        "collateralMargin": collateral,
        "realizedPnl": realized,
        "unrealizedPnl": 0.0,
        "clearBalance": clear_bal,
        "marginUtilizationPct": util_pct,
    }


@app.get("/positions")
def get_positions():
    fyers = get_fyers_client()
    raw = fyers.positions()
    if raw.get("s") != "ok":
        raise HTTPException(status_code=502, detail=raw.get("message", "Unable to fetch Fyers positions."))

    positions = []
    for idx, p in enumerate(raw.get("netPositions", [])):
        net_qty = int(p.get("netQty", 0))
        if net_qty == 0 and float(p.get("realized_profit", 0)) == 0:
            continue
        positions.append(
            {
                "id": p.get("id", f"pos-{idx}"),
                "symbol": p.get("symbol", ""),
                "exchange": "NFO" if ":" in p.get("symbol", "") else "NSE",
                "product": p.get("productType", "MARGIN"),
                "side": "BUY" if net_qty >= 0 else "SELL",
                "qty": abs(net_qty),
                "lotSize": int(p.get("lotSize", 1)),
                "avgPrice": float(p.get("netAvg", 0)),
                "ltp": float(p.get("ltp", 0)),
                "realizedPnl": float(p.get("realized_profit", 0)),
                "unrealizedPnl": float(p.get("unrealized_profit", 0)),
                "expiry": "",
            }
        )
    return {"positions": positions}


@app.get("/market/quotes")
def get_market_quotes():
    fyers = get_fyers_client()
    symbols = [
        "NSE:NIFTY50-INDEX",
        "NSE:NIFTYBANK-INDEX",
        "BSE:SENSEX-INDEX",
        "NSE:MIDCPNIFTY-INDEX",
        "NSE:INDIAVIX-INDEX",
    ]
    raw = fyers.quotes(data={"symbols": ",".join(symbols)})
    if raw.get("s") != "ok":
        raise HTTPException(status_code=502, detail=raw.get("message", "Unable to fetch market quotes."))

    tickers = []
    for row in raw.get("d", []):
        v = row.get("v", {})
        sym = row.get("n", "")
        tickers.append(
            {
                "id": sym.lower().replace(":", "_"),
                "symbol": sym,
                "displayName": v.get("short_name", sym),
                "price": float(v.get("lp", 0)),
                "change": float(v.get("ch", 0)),
                "changePct": float(v.get("chp", 0)),
                "currency": "PTS",
                "category": "volatility" if "VIX" in sym else "india-index",
            }
        )
    return {"tickers": tickers}


@app.get("/market/intraday")
async def get_market_intraday():
    fyers = get_fyers_client()
    today = datetime.now().strftime("%Y-%m-%d")

    def _fetch(symbol: str):
        return fyers.history(
            data={
                "symbol": symbol,
                "resolution": "30",
                "date_format": "1",
                "range_from": today,
                "range_to": today,
                "cont_flag": "1",
            }
        )

    nifty_hist, vix_hist = await asyncio.gather(
        asyncio.to_thread(_fetch, "NSE:NIFTY50-INDEX"),
        asyncio.to_thread(_fetch, "NSE:INDIAVIX-INDEX"),
    )
    nifty_candles = nifty_hist.get("candles", []) if isinstance(nifty_hist, dict) else []
    vix_map = {
        c[0]: float(c[4]) for c in (vix_hist.get("candles", []) if isinstance(vix_hist, dict) else [])
    }
    series = [
        {
            "time": datetime.fromtimestamp(c[0]).strftime("%H:%M"),
            "nifty": float(c[4]),
            "vix": vix_map.get(c[0], 0.0),
        }
        for c in nifty_candles
    ]
    return {"series": series}


@app.get("/market/iron-condor/{symbol}")
async def get_iron_condor_metrics(
    symbol: str,
    trading_date: str = "",
    expiry_date: str = "",
    include_ai: bool = Query(default=False),
):
    """
    Fetches live Fyers daily history, quotes, and option chain concurrently,
    runs vectorized NumPy/Pandas quantitative engine, and optionally delegates
    concurrently to the Python Gemini LLM engine for single-trip responses.
    """
    fyers = get_fyers_client()
    clean_sym = symbol.upper().strip()
    fyers_symbol = clean_sym if ":" in clean_sym else f"NSE:{clean_sym}-EQ"
    end_date = trading_date or datetime.now().strftime("%Y-%m-%d")
    start_date = (datetime.fromisoformat(end_date) - timedelta(days=200)).strftime("%Y-%m-%d")

    def _fetch_quotes():
        return fyers.quotes(data={"symbols": f"{fyers_symbol},NSE:NIFTY50-INDEX"})

    def _fetch_history():
        return fyers.history(
            data={
                "symbol": fyers_symbol,
                "resolution": "D",
                "date_format": "1",
                "range_from": start_date,
                "range_to": end_date,
                "cont_flag": "1",
            }
        )

    def _fetch_optionchain():
        return fyers.optionchain(data={"symbol": fyers_symbol, "strikecount": 10, "timestamp": ""})

    # Concurrent I/O fetch to Fyers for minimum latency
    quotes_resp, hist_resp, oc_resp = await asyncio.gather(
        asyncio.to_thread(_fetch_quotes),
        asyncio.to_thread(_fetch_history),
        asyncio.to_thread(_fetch_optionchain),
    )

    if quotes_resp.get("s") != "ok":
        raise HTTPException(status_code=502, detail=quotes_resp.get("message", "Unable to fetch live quotes."))
    if hist_resp.get("s") != "ok":
        raise HTTPException(status_code=502, detail=hist_resp.get("message", "Unable to fetch historical candles."))

    stock_quote: Dict[str, Any] = {}
    nifty_quote: Dict[str, Any] = {}
    for item in quotes_resp.get("d", []):
        name = item.get("n", "")
        v = item.get("v", {})
        if "NIFTY50-INDEX" in name:
            nifty_quote = v
        else:
            stock_quote = v

    spot = float(stock_quote.get("lp", 0) or 0)
    if spot <= 0:
        raise HTTPException(status_code=502, detail=f"Live spot price unavailable for {fyers_symbol}.")

    company_name = stock_quote.get("short_name") or clean_sym
    option_chain_raw = oc_resp.get("data", {}).get("optionsChain", []) if isinstance(oc_resp, dict) else []
    daily_candles = hist_resp.get("candles", [])

    # Fetch real last 3 trading days intraday candles for ATM CE + ATM PE straddle
    atm_ce_sym, atm_pe_sym, atm_strike = extract_atm_option_symbols(option_chain_raw, spot)
    lot_size = await asyncio.to_thread(
        _resolve_fno_lot_size,
        clean_sym,
        stock_quote,
        option_chain_raw,
        fyers,
        atm_ce_sym or atm_pe_sym,
    )
    straddle_candles: Optional[List[Dict[str, Any]]] = None
    if atm_ce_sym and atm_pe_sym:
        straddle_from = (datetime.fromisoformat(end_date) - timedelta(days=7)).strftime("%Y-%m-%d")

        def _fetch_opt_hist(opt_symbol: str):
            return fyers.history(
                data={
                    "symbol": opt_symbol,
                    "resolution": "30",
                    "date_format": "1",
                    "range_from": straddle_from,
                    "range_to": end_date,
                    "cont_flag": "1",
                }
            )

        try:
            ce_hist, pe_hist = await asyncio.gather(
                asyncio.to_thread(_fetch_opt_hist, atm_ce_sym),
                asyncio.to_thread(_fetch_opt_hist, atm_pe_sym),
            )
            ce_rows = ce_hist.get("candles", []) if isinstance(ce_hist, dict) and ce_hist.get("s") == "ok" else []
            pe_map = {
                int(c[0]): float(c[4])
                for c in (pe_hist.get("candles", []) if isinstance(pe_hist, dict) and pe_hist.get("s") == "ok" else [])
            }
            atm_iv_live = 0.0
            for r in option_chain_raw:
                if float(r.get("strike_price", 0) or 0) == atm_strike and float(r.get("iv", 0) or 0) > 0:
                    atm_iv_live = float(r.get("iv", 0) or 0)
                    break

            merged: List[Dict[str, Any]] = []
            for c in ce_rows:
                ts = int(c[0])
                if ts not in pe_map:
                    continue
                dt_pt = datetime.fromtimestamp(ts)
                ce_px = round(float(c[4]), 2)
                pe_px = round(float(pe_map[ts]), 2)
                merged.append(
                    {
                        "dayKey": dt_pt.strftime("%Y-%m-%d"),
                        "day": dt_pt.strftime("%d %b"),
                        "time": dt_pt.strftime("%d %b %H:%M"),
                        "cePrice": ce_px,
                        "pePrice": pe_px,
                        "straddlePrice": round(ce_px + pe_px, 2),
                        "atmIv": round(atm_iv_live, 2),
                    }
                )
            if merged:
                last_3_days = sorted({m["dayKey"] for m in merged})[-3:]
                straddle_candles = [
                    {k: v for k, v in m.items() if k != "dayKey"}
                    for m in merged
                    if m["dayKey"] in last_3_days
                ]
        except Exception:
            straddle_candles = None

    pcr_history, iv_history_map = _load_symbol_history(clean_sym)

    try:
        snapshot, quant_ms = await asyncio.to_thread(
            compute_iron_condor_snapshot,
            symbol=clean_sym,
            company_name=company_name,
            sector="NSE F&O",
            spot=spot,
            lot_size=lot_size,
            trading_date=end_date,
            expiry_date=expiry_date or end_date,
            daily_candles=daily_candles,
            nifty_quote=nifty_quote,
            option_chain_raw=option_chain_raw,
            intraday_straddle_candles=straddle_candles,
            pcr_history=pcr_history,
            iv_history_map=iv_history_map,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    # Record live PCR & ATM IV snapshot for future multi-day charts (non-secret market data only)
    latest_pcr_pt = snapshot.get("pcrSeries", [])[-1] if snapshot.get("pcrSeries") else {}
    _record_symbol_observation(
        symbol=clean_sym,
        date_iso=end_date,
        pcr=float(snapshot.get("pcr", 0.0)),
        atm_iv=float(snapshot.get("iv", 0.0)),
        call_oi=float(latest_pcr_pt.get("callOi", 0.0)),
        put_oi=float(latest_pcr_pt.get("putOi", 0.0)),
    )

    if include_ai and is_python_ai_configured():
        try:
            ai_report, llm_ms = await asyncio.to_thread(evaluate_iron_condor_python_ai, snapshot)
            snapshot["aiReport"] = ai_report
            snapshot["engineMeta"]["llmComputeMs"] = llm_ms
        except Exception as exc:
            snapshot["aiError"] = str(exc)

    return snapshot


@app.post("/ai/evaluate-strategy")
async def api_evaluate_strategy(payload: EvaluatePayload):
    if not is_python_ai_configured():
        raise HTTPException(
            status_code=503,
            detail="Python GEMINI_API_KEY not configured on FastAPI host.",
        )
    try:
        result, _ = await asyncio.to_thread(evaluate_strategy_python_ai, payload.model_dump())
        return result
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/ai/evaluate-iron-condor")
async def api_evaluate_iron_condor(payload: IronCondorAiPayload):
    if not is_python_ai_configured():
        raise HTTPException(
            status_code=503,
            detail="Python GEMINI_API_KEY not configured on FastAPI host.",
        )
    try:
        result, _ = await asyncio.to_thread(evaluate_iron_condor_python_ai, payload.snapshot)
        return result
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/evaluate")
async def evaluate_conditions(payload: EvaluatePayload):
    """Unified endpoint running Python calculations + optional Python LLM evaluation."""
    if payload.strategy.lower() == "iron condor":
        return await get_iron_condor_metrics(
            symbol=payload.symbol,
            trading_date=payload.tradingDate or "",
            expiry_date=payload.expiryDate or "",
            include_ai=True,
        )
    return await api_evaluate_strategy(payload)


def _map_order_type(order_type: str) -> int:
    return {"LIMIT": 1, "MARKET": 2, "SL": 4, "SL-M": 3}.get(order_type.upper(), 1)


@app.post("/orders")
def place_order(order: OrderPayload):
    fyers = get_fyers_client()
    fyers_symbol = order.symbol if ":" in order.symbol else f"{order.exchange}:{order.symbol}"
    data = {
        "symbol": fyers_symbol,
        "qty": order.qty,
        "type": _map_order_type(order.orderType),
        "side": 1 if order.side == "BUY" else -1,
        "productType": order.product,
        "limitPrice": order.price if order.orderType in ("LIMIT", "SL") else 0,
        "stopPrice": order.triggerPrice if order.orderType in ("SL", "SL-M") else 0,
        "validity": "DAY",
        "disclosedQty": 0,
        "offlineOrder": False,
        "orderTag": (order.tag or APP_NAME)[:20],
    }
    resp = fyers.place_order(data=data)
    if resp.get("s") != "ok":
        raise HTTPException(status_code=400, detail=resp.get("message", "Order rejected by Fyers."))
    return {
        "order_id": resp.get("id", ""),
        "status": "PLACED",
        "message": resp.get("message", "Order submitted to Fyers."),
    }


@app.post("/orders/basket")
def place_basket(payload: BasketPayload):
    ordered = sorted(payload.orders, key=lambda o: 0 if o.side == "BUY" else 1)
    results = [place_order(leg) for leg in ordered]
    return {
        "placed": len(results),
        "orders": results,
        "message": f"Placed {len(results)} legs via {payload.app_name} ({payload.static_ip}).",
    }


class MacdScannerPayload(BaseModel):
    symbols: List[str]
    trading_date: Optional[str] = ""
    macd_min: float = 0.0
    macd_signal_min: float = 0.0
    stoch_max: float = 100.0
    bbwp_min_zone: float = 0.0
    bbwp_max_zone: float = 100.0
    include_relaxed: bool = False
    max_relaxed: int = 0


@app.post("/scanner/macd-stochastics")
async def scan_macd_stochastics(payload: MacdScannerPayload):
    """
    Scans Nifty 220 F&O symbols in batches of 3 against:
      1. Weekly MACD (12, 26, 9) > 0 (positive)
      2. Daily Stochastics (14, 3, 3) > 0 (positive)
    """
    t0 = time.perf_counter()
    fyers = get_fyers_client()

    clean_symbols = [s.strip().upper() for s in payload.symbols if s and s.strip()][:50]
    if not clean_symbols:
        return {
            "results": [],
            "scanned": 0,
            "failed": 0,
            "strictCount": 0,
            "relaxedCount": 0,
            "computeMs": 0,
        }

    end_date = payload.trading_date or datetime.now().strftime("%Y-%m-%d")
    start_date = (datetime.fromisoformat(end_date) - timedelta(days=430)).strftime("%Y-%m-%d")

    sem = asyncio.Semaphore(3)

    async def _scan_one(sym: str):
        fyers_sym = sym if ":" in sym else f"NSE:{sym}-EQ"
        async with sem:
            def _fetch():
                return fyers.history(
                    data={
                        "symbol": fyers_sym,
                        "resolution": "D",
                        "date_format": "1",
                        "range_from": start_date,
                        "range_to": end_date,
                        "cont_flag": "1",
                    }
                )

            try:
                resp = await asyncio.to_thread(_fetch)
                if not isinstance(resp, dict) or resp.get("s") != "ok":
                    return ("fail", None)
                candles = resp.get("candles", [])
                match = await asyncio.to_thread(
                    compute_macd_stochastics_scan,
                    sym,
                    candles,
                    payload.macd_min,
                    payload.macd_signal_min,
                    payload.stoch_max,
                    payload.bbwp_min_zone,
                    payload.bbwp_max_zone,
                    payload.include_relaxed,
                    payload.max_relaxed,
                )
                return ("ok", match)
            except Exception:
                return ("fail", None)

    outcomes = await asyncio.gather(*[_scan_one(s) for s in clean_symbols])
    results: List[Dict[str, Any]] = []
    failed = 0
    strict_count = 0
    relaxed_count = 0

    for status, item in outcomes:
        if status == "fail":
            failed += 1
        elif item is not None:
            results.append(item)
            if item["matchType"] == "strict":
                strict_count += 1
            else:
                relaxed_count += 1

    results.sort(key=lambda r: (0 if r["matchType"] == "strict" else 1, -r["score"], -r["macd"]))
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    return {
        "results": results,
        "scanned": len(clean_symbols),
        "failed": failed,
        "strictCount": strict_count,
        "relaxedCount": relaxed_count,
        "computeMs": elapsed_ms,
    }

