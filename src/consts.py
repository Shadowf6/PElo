import os
import dotenv
import math
import json

dotenv.load_dotenv()
API_KEY = os.getenv("API_KEY")

URL = "https://events.vex.com/api/v2"

HEADERS = {"Authorization": f"Bearer {API_KEY}", "Accept": "application/json"}

GAMES = {
    "HighStakes": dict(SEASON=190, YEAR=2025, MAX_SCORE=95, AWPRATE=0.4, WINRATE=0.85, AUTONRATE=0.75, MEDIAN=40, AWARDRATE=4, AUTONWIN=6),
    "PushBack": dict(SEASON=197, YEAR=2026, MAX_SCORE=206, AWPRATE=0.5, WINRATE=0.9, AUTONRATE=0.8, MEDIAN=70, AWARDRATE=4, AUTONWIN=10),
    "Override": dict(SEASON=204, YEAR=2027, MAX_SCORE=638, AWPRATE=0.1, WINRATE=0.85, AUTONRATE=0.8, MEDIAN=140, AWARDRATE=4, AUTONWIN=12),
}
GAME = os.getenv("GAME", "Override")
globals().update(GAMES[GAME])

elos = {}
DEFAULT_ELO = 1000

events = []

active = {}
inactive = {}
INACTIVITY = 45


WQ_MULTIPLIER = 1.2
LEAGUE_MULTIPLIER = 0.6
EVENT_TYPES = {
    1: 1,
    2: WQ_MULTIPLIER,
    3: LEAGUE_MULTIPLIER
}

ELIM_MULTIPLIER = 0.8
MATCH_TYPES = {
    2: 1,
    3: ELIM_MULTIPLIER,
    4: ELIM_MULTIPLIER,
    5: ELIM_MULTIPLIER,
    6: ELIM_MULTIPLIER,
    7: ELIM_MULTIPLIER
}

BASE = 40
DQ = 10
ODDS = 400 / math.log10(2)
