"""
Python LLM Delegation Engine using the official google-genai SDK.
Runs fast structured JSON evaluations with low thinking latency alongside
the vectorized NumPy/Pandas quant engine.
"""

from __future__ import annotations

import json
import os
import time
from datetime import datetime
from typing import Any, Dict, Tuple

try:
    from google import genai
except ImportError:
    genai = None  # Install google-genai in fastapi_backend/requirements.txt


def is_python_ai_configured() -> bool:
    return bool(os.getenv("GEMINI_API_KEY") and genai is not None)


def _get_client():
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not set on the FastAPI Python server.")
    if genai is None:
        raise RuntimeError("google-genai package is not installed on the FastAPI Python server.")
    return genai.Client(api_key=api_key)


def evaluate_strategy_python_ai(payload: Dict[str, Any]) -> Tuple[Dict[str, Any], float]:
    """Fast structured strategy evaluation via Gemini Interactions API in Python."""
    t0 = time.perf_counter()
    client = _get_client()

    prompt = f"""Evaluate whether current conditions are favorable for the "{payload.get('strategy')}" strategy on NSE stock/index "{payload.get('symbol')}".

Telemetry:
- Trading Date: {payload.get('tradingDate')}
- Expiry Date: {payload.get('expiryDate')}
- Spot Price: {payload.get('spotPrice')}
- IV: {payload.get('iv')}% | HV(10): {payload.get('hv10')}% | HV(30): {payload.get('hv30')}%
- ADX(14): {payload.get('adx14')} | RSI Daily: {payload.get('rsiDaily')} | RSI Weekly: {payload.get('rsiWeekly')}
- India VIX: {payload.get('indiaVix')} | Nifty Trend: {payload.get('niftyTrend')}

Return crisp quantitative JSON matching the schema."""

    schema = {
        "type": "object",
        "properties": {
            "verdict": {"type": "string", "enum": ["FAVORABLE", "NEUTRAL", "UNFAVORABLE"]},
            "confidence": {"type": "number"},
            "summary": {"type": "string"},
            "reasons": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "label": {"type": "string"},
                        "status": {"type": "string", "enum": ["pass", "caution", "fail"]},
                        "detail": {"type": "string"},
                    },
                    "required": ["label", "status", "detail"],
                },
            },
            "suggestedAction": {"type": "string"},
            "riskNotes": {"type": "string"},
        },
        "required": ["verdict", "confidence", "summary", "reasons", "suggestedAction", "riskNotes"],
    }

    interaction = client.interactions.create(
        model="gemini-helium",
        input=prompt,
        system_instruction="You are a quantitative NSE equity derivatives strategist. Be fast, direct, and data-backed.",
        generation_config={"thinking_level": "minimal"},
        store=False,
        response_format={"type": "text", "mime_type": "application/json", "schema": schema},
    )

    raw = (getattr(interaction, "output_text", None) or "").strip()
    if not raw:
        raise RuntimeError("Python Gemini client returned an empty response.")

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    result = json.loads(raw)
    result["evaluatedAt"] = datetime.utcnow().isoformat() + "Z"
    result["engine"] = "fastapi-python-gemini"
    result["llmComputeMs"] = elapsed_ms
    return result, elapsed_ms


def evaluate_iron_condor_python_ai(snapshot: Dict[str, Any]) -> Tuple[Dict[str, Any], float]:
    """Full 14-condition Iron Condor evaluation via Gemini Interactions API in Python."""
    t0 = time.perf_counter()
    client = _get_client()

    compact = [
        {
            "id": c.get("id"),
            "title": c.get("title"),
            "currentValue": c.get("currentValue"),
            "targetRule": c.get("targetRule"),
            "quantitativeStatus": c.get("status"),
        }
        for c in snapshot.get("conditions", [])
    ]

    prompt = f"""Analyze NSE F&O stock {snapshot.get('symbol')} for an Iron Condor trade across all 14 conditions.

Spot: {snapshot.get('spotPrice')} | Expiry: {snapshot.get('expiryDate')}
Bollinger Band: [{snapshot.get('bbLower')}, {snapshot.get('bbMiddle')}, {snapshot.get('bbUpper')}] | Stay Prob: {snapshot.get('bbStayProbabilityPct')}%
Support: {snapshot.get('supportZone')} | Resistance: {snapshot.get('resistanceZone')}
Legs: {json.dumps(snapshot.get('legs', []))}
Net Credit: {snapshot.get('netCredit')} | Max Profit/Lot: {snapshot.get('maxProfitPerLot')} | Max Loss/Lot: {snapshot.get('maxLossPerLot')}

14 Conditions:
{json.dumps(compact)}

Provide verdict, probabilityOfProfitPct, bbStayProbabilityPct, headline, executiveSummary, strikeGuidance, riskWarnings, and concise conditionOverrides for IDs 1..14."""

    schema = {
        "type": "object",
        "properties": {
            "verdict": {"type": "string", "enum": ["FAVORABLE", "SELECTIVE", "UNFAVORABLE"]},
            "probabilityOfProfitPct": {"type": "number"},
            "bbStayProbabilityPct": {"type": "number"},
            "headline": {"type": "string"},
            "executiveSummary": {"type": "string"},
            "strikeGuidance": {"type": "string"},
            "riskWarnings": {"type": "array", "items": {"type": "string"}},
            "conditionOverrides": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer"},
                        "status": {"type": "string", "enum": ["pass", "caution", "fail"]},
                        "rationale": {"type": "string"},
                    },
                    "required": ["id", "status", "rationale"],
                },
            },
        },
        "required": [
            "verdict",
            "probabilityOfProfitPct",
            "bbStayProbabilityPct",
            "headline",
            "executiveSummary",
            "strikeGuidance",
            "riskWarnings",
            "conditionOverrides",
        ],
    }

    interaction = client.interactions.create(
        model="gemini-helium",
        input=prompt,
        system_instruction="You are an institutional NSE options strategist. Respect all 14 rules strictly including RSI(14) 20-40.",
        generation_config={"thinking_level": "low"},
        store=False,
        response_format={"type": "text", "mime_type": "application/json", "schema": schema},
    )

    raw = (getattr(interaction, "output_text", None) or "").strip()
    if not raw:
        raise RuntimeError("Python Gemini client returned an empty response.")

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    result = json.loads(raw)
    result["generatedAt"] = datetime.utcnow().isoformat() + "Z"
    result["model"] = "gemini-helium"
    result["engine"] = "fastapi-python-gemini"
    result["llmComputeMs"] = elapsed_ms
    return result, elapsed_ms
