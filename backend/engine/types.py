from dataclasses import dataclass, field
from typing import Literal

Gender = Literal["M", "F"]


@dataclass(frozen=True, slots=True)
class PlayerRating:
    player_id: int
    mu: float
    sigma: float


@dataclass(frozen=True, slots=True)
class PlayerCandidate:
    id: int
    name: str
    gender: Gender
    mu: float
    sigma: float
    games_played: int = 0
    games_skipped: int = 0
    played_with: dict[int, int] = field(default_factory=dict)
    played_against: dict[int, int] = field(default_factory=dict)
    partner_id: int | None = None
    required_gender: Gender | None = None


@dataclass(frozen=True, slots=True)
class MatchmakingWeights:
    games_played: int = 25
    fairness: int = 10
    played_with: int = 7
    played_against: int = 4
    gender: int = 2
    skill_difference: int = 3


@dataclass(frozen=True, slots=True)
class CandidateMatch:
    team1: tuple[int, int]
    team2: tuple[int, int]
    score: float
    breakdown: dict[str, float] = field(default_factory=dict)
