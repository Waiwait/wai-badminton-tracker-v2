from collections.abc import Sequence

from openskill.models import PlackettLuce

from .types import PlayerRating

_MODEL = PlackettLuce()

CANCELLED_SCORE_THRESHOLD = 10


def is_cancelled_game(
    score_a: int,
    score_b: int,
    threshold: int = CANCELLED_SCORE_THRESHOLD,
) -> bool:
    """Return True when both teams scored below the minimum threshold."""
    return score_a < threshold and score_b < threshold


def match_weight(score_a: int, score_b: int) -> int:
    """Margin-of-victory multiplier applied to OpenSkill rating updates."""
    diff = abs(score_a - score_b)
    if diff <= 4:
        return 1
    if diff <= 9:
        return 2
    return 3


def evaluate_win_differential(
    team_a: Sequence[PlayerRating],
    team_b: Sequence[PlayerRating],
) -> float:
    """Return |P(team_a wins) - P(team_b wins)| in [0.0, 1.0]."""
    if not team_a or not team_b:
        raise ValueError("Both teams must have at least one player.")

    ratings_a = [_MODEL.rating(mu=float(p.mu), sigma=float(p.sigma)) for p in team_a]
    ratings_b = [_MODEL.rating(mu=float(p.mu), sigma=float(p.sigma)) for p in team_b]

    predictions = _MODEL.predict_win([ratings_a, ratings_b])
    return abs(predictions[0] - predictions[1])


def rate_match(
    team_a: Sequence[PlayerRating],
    team_b: Sequence[PlayerRating],
    score_a: int,
    score_b: int,
) -> tuple[list[PlayerRating], list[PlayerRating]]:
    """
    Compute updated OpenSkill ratings for a completed match.

    Returns unchanged ratings if the match qualifies as cancelled.
    """
    if not team_a or not team_b:
        raise ValueError("Both teams must have at least one player.")
    if score_a < 0 or score_b < 0:
        raise ValueError("Scores must be non-negative.")

    if is_cancelled_game(score_a, score_b):
        return list(team_a), list(team_b)

    ratings_a = [_MODEL.rating(mu=float(p.mu), sigma=float(p.sigma)) for p in team_a]
    ratings_b = [_MODEL.rating(mu=float(p.mu), sigma=float(p.sigma)) for p in team_b]

    for _ in range(match_weight(score_a, score_b)):
        ratings_a, ratings_b = _MODEL.rate([ratings_a, ratings_b], scores=[score_a, score_b])

    updated_a = [
        PlayerRating(player_id=orig.player_id, mu=updated.mu, sigma=updated.sigma)
        for orig, updated in zip(team_a, ratings_a, strict=True)
    ]
    updated_b = [
        PlayerRating(player_id=orig.player_id, mu=updated.mu, sigma=updated.sigma)
        for orig, updated in zip(team_b, ratings_b, strict=True)
    ]
    return updated_a, updated_b
