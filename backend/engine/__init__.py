"""Pure Python matchmaking and OpenSkill rating engine (framework-agnostic)."""

from .matchmaking import FEMALE_SKILL_ADJUSTMENT, generate_matches
from .ratings import evaluate_win_differential, is_cancelled_game, match_weight, rate_match
from .types import CandidateMatch, Gender, MatchmakingWeights, PlayerCandidate, PlayerRating

__all__ = [
    "FEMALE_SKILL_ADJUSTMENT",
    "CandidateMatch",
    "Gender",
    "MatchmakingWeights",
    "PlayerCandidate",
    "PlayerRating",
    "evaluate_win_differential",
    "generate_matches",
    "is_cancelled_game",
    "match_weight",
    "rate_match",
]
