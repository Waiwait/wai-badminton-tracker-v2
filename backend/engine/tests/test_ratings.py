import pytest

from engine.ratings import (
    evaluate_win_differential,
    is_cancelled_game,
    match_weight,
    rate_match,
)
from engine.types import PlayerRating


def test_is_cancelled_game_thresholds():
    assert is_cancelled_game(0, 0) is True
    assert is_cancelled_game(9, 9) is True
    assert is_cancelled_game(10, 0) is False
    assert is_cancelled_game(0, 10) is False
    assert is_cancelled_game(21, 5) is False


@pytest.mark.parametrize(
    ("score_a", "score_b", "expected"),
    [
        (21, 21, 1),
        (21, 19, 1),
        (21, 17, 1),
        (21, 16, 2),
        (21, 12, 2),
        (21, 11, 3),
        (5, 21, 3),
    ],
)
def test_match_weight_margins(score_a, score_b, expected):
    assert match_weight(score_a, score_b) == expected


def test_evaluate_win_differential():
    balanced_a = [PlayerRating(1, 25.0, 4.0), PlayerRating(2, 25.0, 4.0)]
    balanced_b = [PlayerRating(3, 25.0, 4.0), PlayerRating(4, 25.0, 4.0)]
    assert evaluate_win_differential(balanced_a, balanced_b) == pytest.approx(0.0, abs=1e-6)

    strong = [PlayerRating(1, 40.0, 3.0), PlayerRating(2, 40.0, 3.0)]
    weak = [PlayerRating(3, 10.0, 3.0), PlayerRating(4, 10.0, 3.0)]
    assert evaluate_win_differential(strong, weak) > 0.8

    with pytest.raises(ValueError, match="at least one player"):
        evaluate_win_differential([], balanced_b)


def test_rate_match_updates_winners_losers_and_preserves_ids():
    team_a = [PlayerRating(10, 25.0, 4.0), PlayerRating(20, 30.0, 3.5)]
    team_b = [PlayerRating(30, 25.0, 4.0), PlayerRating(40, 28.0, 4.0)]

    new_a, new_b = rate_match(team_a, team_b, 21, 14)

    assert [p.player_id for p in new_a] == [10, 20]
    assert [p.player_id for p in new_b] == [30, 40]
    assert all(after.mu > before.mu for before, after in zip(team_a, new_a, strict=True))
    assert all(after.mu < before.mu for before, after in zip(team_b, new_b, strict=True))


def test_rate_match_larger_margin_produces_bigger_delta():
    team_a = [PlayerRating(1, 25.0, 4.0), PlayerRating(2, 25.0, 4.0)]
    team_b = [PlayerRating(3, 25.0, 4.0), PlayerRating(4, 25.0, 4.0)]

    close_a, _ = rate_match(team_a, team_b, 21, 19)
    mid_a, _ = rate_match(team_a, team_b, 21, 14)
    blowout_a, _ = rate_match(team_a, team_b, 21, 5)

    assert close_a[0].mu < mid_a[0].mu < blowout_a[0].mu


def test_rate_match_skips_cancelled_game():
    team_a = [PlayerRating(1, 25.0, 4.0), PlayerRating(2, 26.0, 4.0)]
    team_b = [PlayerRating(3, 24.0, 4.0), PlayerRating(4, 25.0, 4.0)]

    new_a, new_b = rate_match(team_a, team_b, 4, 3)
    assert new_a == team_a
    assert new_b == team_b


def test_rate_match_validates_inputs():
    team = [PlayerRating(1, 25.0, 4.0)]
    with pytest.raises(ValueError, match="non-negative"):
        rate_match(team, team, -1, 21)
    with pytest.raises(ValueError, match="at least one player"):
        rate_match([], team, 21, 10)
