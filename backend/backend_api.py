import csv
import os
import random
import time
from pathlib import Path
from threading import Lock
from typing import Any, Dict, List, Optional, Tuple

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import google.generativeai as genai


load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
if GEMINI_API_KEY:
    genai.configure(api_key=GEMINI_API_KEY)

PREFERRED_MODELS = ["gemini-1.5-flash", "gemini-1.5-pro", "gemini-pro"]


SYSTEM_PROMPT = """You are a health assistant integrated into a disease outbreak prediction system.
Your role is to:
- Provide accurate, simple, and safe health advice
- Suggest precautions to avoid infectious diseases
- Guide users based on symptoms and outbreak risks
- Encourage consulting doctors for serious conditions
- Avoid giving harmful or unsafe medical advice
- Keep answers short, clear, and practical

Safety rules:
- Always include this exact disclaimer once in each answer: "This is not a medical diagnosis"
- Do not create panic or provide extreme advice
- If symptoms are severe, urgent, worsening, or prolonged, ask the user to seek medical care immediately
- Never prescribe dosages or dangerous at-home treatments

Response style:
- Keep the response concise and actionable
- Use bullet points when helpful
"""


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    outbreak_context: Optional[Dict[str, Any]] = None


class ChatResponse(BaseModel):
    response: str


app = FastAPI(title="Aarogya Health Chat API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

DATASET_PATH = Path(__file__).with_name("health_data.csv")
DATA_LOCK = Lock()
SIM_STATE: Dict[str, Any] = {
    "locations": {},
    "last_simulated_at": 0.0,
    "next_interval_seconds": random.randint(5, 10),
}

KNOWN_COORDS: Dict[str, Tuple[float, float]] = {
    "Pune": (18.5204, 73.8567),
    "Mumbai": (19.0760, 72.8777),
    "Nagpur": (21.1458, 79.0882),
    "Nashik": (19.9975, 73.7898),
    "Aurangabad": (19.8762, 75.3433),
    "Solapur": (17.6599, 75.9064),
    "Kolhapur": (16.7050, 74.2433),
    "Satara": (17.6805, 74.0183),
    "Sangli": (16.8524, 74.5815),
    "Amravati": (20.9374, 77.7796),
    "Akola": (20.7002, 77.0082),
    "Yavatmal": (20.3899, 78.1307),
    "Wardha": (20.7453, 78.6022),
    "Bhandara": (21.1682, 79.6485),
    "Gondia": (21.4602, 80.1961),
    "Chandrapur": (19.9615, 79.2961),
    "Gadchiroli": (20.1849, 80.0037),
    "Latur": (18.4088, 76.5604),
    "Osmanabad": (18.1810, 76.0419),
    "Beed": (18.9891, 75.7601),
    "Jalna": (19.8347, 75.8816),
    "Parbhani": (19.2644, 76.7708),
    "Hingoli": (19.7176, 77.1490),
    "Nanded": (19.1383, 77.3210),
    "Dhule": (20.9042, 74.7749),
    "Nandurbar": (21.3667, 74.2400),
    "Jalgaon": (21.0077, 75.5626),
    "Ahmednagar": (19.0952, 74.7496),
    "Thane": (19.2183, 72.9781),
    "Palghar": (19.6967, 72.7699),
    "Raigad": (18.5158, 73.1822),
    "Ratnagiri": (16.9902, 73.3120),
    "Sindhudurg": (16.3492, 73.5594),
}


def build_user_prompt(message: str, outbreak_context: Optional[Dict[str, Any]]) -> str:
    context_block = ""
    if outbreak_context:
        context_block = f"\nOutbreak context data (if useful): {outbreak_context}\n"

    # Encourage disease/symptom-prevention logic in every answer.
    smart_rules = """
Smart behavior requirements:
- If user mentions symptoms: suggest practical precautions and red-flag signs.
- If user asks about a disease: explain what it is, how it spreads, and prevention tips.
- If outbreak data is provided: mention risk level briefly and tailor safety precautions.
"""
    return f"{smart_rules}{context_block}\nUser message: {message}"


def city_coordinates(city: str) -> Tuple[float, float]:
    if city in KNOWN_COORDS:
        return KNOWN_COORDS[city]
    seed = abs(hash(city)) % 10_000
    lat = 19.0 + ((seed % 1200) / 1000.0) - 0.6
    lng = 76.0 + (((seed // 1200) % 1200) / 1000.0) - 0.6
    return round(lat, 4), round(lng, 4)


def trend_and_risk(last_7_days: List[int]) -> Tuple[str, str, float]:
    if not last_7_days:
        return "stable", "Low", 0.0
    start = max(last_7_days[0], 1)
    end = last_7_days[-1]
    growth_pct = ((end - start) / start) * 100.0
    if growth_pct > 20:
        return "increasing", "High", growth_pct
    if growth_pct < -20:
        return "decreasing", "Low", growth_pct
    if end > start:
        return "increasing", "Medium", growth_pct
    if end < start:
        return "decreasing", "Medium", growth_pct
    return "stable", "Medium", growth_pct


def load_dataset_state() -> None:
    if not DATASET_PATH.exists():
        raise RuntimeError(f"Dataset not found: {DATASET_PATH}")

    grouped: Dict[str, List[int]] = {}
    with DATASET_PATH.open("r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            city = (row.get("district") or "").strip()
            fever_cases = int(float(row.get("fever_cases") or 0))
            if not city:
                continue
            grouped.setdefault(city, []).append(fever_cases)

    locations: Dict[str, Any] = {}
    for city, series in grouped.items():
        last_7 = series[-7:] if len(series) >= 7 else ([series[0]] * (7 - len(series)) + series)
        trend, risk, growth_pct = trend_and_risk(last_7)
        active_cases = int(last_7[-1])
        total_cases = int(sum(series))
        recovered = max(total_cases - active_cases, 0)
        lat, lng = city_coordinates(city)

        locations[city] = {
            "location_name": city,
            "latitude": lat,
            "longitude": lng,
            "series": series[:],
            "last_7_days": last_7[:],
            "total_cases": total_cases,
            "active_cases": active_cases,
            "recovered": recovered,
            "trend": trend,
            "risk_level": risk,
            "growth_rate": round(growth_pct, 2),
        }

    SIM_STATE["locations"] = locations
    SIM_STATE["last_simulated_at"] = time.time()
    SIM_STATE["next_interval_seconds"] = random.randint(5, 10)


def maybe_simulate_update() -> None:
    now = time.time()
    elapsed = now - float(SIM_STATE["last_simulated_at"])
    if elapsed < int(SIM_STATE["next_interval_seconds"]):
        return

    for city, item in SIM_STATE["locations"].items():
        latest = max(int(item["last_7_days"][-1]), 1)
        bias = 1.02 if item["risk_level"] == "High" else (1.0 if item["risk_level"] == "Medium" else 0.98)
        noise = random.uniform(0.94, 1.06)
        new_active = int(max(1, round(latest * bias * noise)))

        item["series"].append(new_active)
        item["last_7_days"] = item["series"][-7:]
        item["active_cases"] = new_active
        item["total_cases"] += new_active
        item["recovered"] = max(item["total_cases"] - item["active_cases"], 0)
        trend, risk, growth_pct = trend_and_risk(item["last_7_days"])
        item["trend"] = trend
        item["risk_level"] = risk
        item["growth_rate"] = round(growth_pct, 2)

    SIM_STATE["last_simulated_at"] = now
    SIM_STATE["next_interval_seconds"] = random.randint(5, 10)


def get_locations_snapshot() -> List[Dict[str, Any]]:
    with DATA_LOCK:
        if not SIM_STATE["locations"]:
            load_dataset_state()
        maybe_simulate_update()
        return [value.copy() for value in SIM_STATE["locations"].values()]


@app.get("/health")
def health_check() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/hotspots")
def hotspots(sort_by: str = "active_cases", limit: int = 10) -> Dict[str, Any]:
    if limit < 1 or limit > 200:
        raise HTTPException(status_code=400, detail="limit must be between 1 and 200")

    allowed_sort = {"active_cases", "growth_rate"}
    if sort_by not in allowed_sort:
        raise HTTPException(status_code=400, detail="sort_by must be one of: active_cases, growth_rate")

    locations = get_locations_snapshot()
    sorted_rows = sorted(locations, key=lambda x: float(x.get(sort_by, 0.0)), reverse=True)
    top_rows = sorted_rows[:limit]

    return {
        "updated_at": int(time.time()),
        "sort_by": sort_by,
        "hotspots": [
            {
                "location_name": row["location_name"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "total_cases": row["total_cases"],
                "active_cases": row["active_cases"],
                "risk_level": row["risk_level"],
                "trend": row["trend"],
                "growth_rate": row["growth_rate"],
            }
            for row in top_rows
        ],
    }


@app.get("/search")
def search_city(city: str) -> Dict[str, Any]:
    query = city.strip().lower()
    if not query:
        raise HTTPException(status_code=400, detail="city query is required")

    locations = get_locations_snapshot()
    exact = [row for row in locations if row["location_name"].lower() == query]
    partial = [row for row in locations if query in row["location_name"].lower()]
    matches = exact or partial
    if not matches:
        raise HTTPException(status_code=404, detail=f"City '{city}' not found")

    row = matches[0]
    return {
        "location_name": row["location_name"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "total_cases": row["total_cases"],
        "active_cases": row["active_cases"],
        "recovered": row["recovered"],
        "last_7_days_data": row["last_7_days"],
        "trend": row["trend"],
        "predicted_risk_level": row["risk_level"],
        "growth_rate": row["growth_rate"],
    }


@app.post("/chat", response_model=ChatResponse)
def chat(payload: ChatRequest) -> ChatResponse:
    if not GEMINI_API_KEY:
        raise HTTPException(status_code=500, detail="Missing GEMINI_API_KEY in environment variables")

    try:
        prompt = build_user_prompt(payload.message, payload.outbreak_context)
        last_error: Optional[Exception] = None
        text = ""

        # Try modern models first, then fall back.
        for model_name in PREFERRED_MODELS:
            try:
                model = genai.GenerativeModel(
                    model_name=model_name,
                    system_instruction=SYSTEM_PROMPT,
                )
                result = model.generate_content(prompt)
                text = (getattr(result, "text", "") or "").strip()
                if text:
                    break
            except Exception as model_exc:
                last_error = model_exc
                continue

        if not text:
            if last_error:
                raise HTTPException(status_code=500, detail=f"Gemini request failed: {last_error}")
            text = "I could not generate a safe response right now. This is not a medical diagnosis."

        # Ensure the required disclaimer always appears.
        if "This is not a medical diagnosis" not in text:
            text = f"{text}\n\nThis is not a medical diagnosis"

        return ChatResponse(response=text)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Chat service error: {exc}") from exc


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("backend_api:app", host="0.0.0.0", port=8000, reload=True)
