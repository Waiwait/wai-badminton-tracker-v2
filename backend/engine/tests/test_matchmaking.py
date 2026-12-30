import ast
from pathlib import Path

from engine import (
    MatchmakingWeights,
    PlayerCandidate,
    generate_matches,
)
from engine.matchmaking import (
    calculate_normalised_playtime,
    eval_gender_balance,
    eval_match_played_against,
    eval_match_played_with,
    eval_pair_repeat_limit,
    eval_skill_difference,
)


def make_player(
    pid: int,
    *,
    gender: str = "M",
    mu: float = 25.0,
    sigma: float = 4.0,
    games_played: int = 0,
    games_skipped: int = 0,
    played_with: dict[int, int] | None = None,
    played_against: dict[int, int] | None = None,
    partner_id: int | None = None,
    required_gender: str | None = None,
) -> PlayerCandidate:
    return PlayerCandidate(
        id=pid,
        name=f"P{pid}",
        gender=gender,  # type: ignore[arg-type]
        mu=mu,
        sigma=sigma,
        games_played=games_played,
        games_skipped=games_skipped,
        played_with=played_with or {},
        played_against=played_against or {},
        partner_id=partner_id,
        required_gender=required_gender,  # type: ignore[arg-type]
    )


def test_engine_has_zero_django_imports():
    engine_dir = Path(__file__).resolve().parent.parent
    for py_file in engine_dir.glob("*.py"):
        tree = ast.parse(py_file.read_text())
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert not alias.name.startswith("django")
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert not node.module.startswith("django")


def test_fewer_than_four_players_returns_empty():
    players = [make_player(1), make_player(2), make_player(3)]
    assert generate_matches(players) == []
    assert generate_matches([make_player(i) for i in range(1, 5)], top_n=0) == []


def test_playtime_normalization_and_priority():
    # Everyone equal -> all +1.0
    equal = [make_player(i) for i in range(1, 5)]
    assert calculate_normalised_playtime(equal) == {1: 1.0, 2: 1.0, 3: 1.0, 4: 1.0}

    # Players 1-4 haven't played; players 5-8 have played 4 games
    waiting = [make_player(i, games_played=0, games_skipped=3) for i in range(1, 5)] + [
        make_player(i, games_played=4, games_skipped=0) for i in range(5, 9)
    ]
    matches = generate_matches(waiting, top_n=1)
    assert len(matches) == 1
    chosen = set(matches[0].team1) | set(matches[0].team2)
    assert chosen == {1, 2, 3, 4}


def test_skill_fairness_prefers_balanced_teams():
    players = [
        make_player(1, mu=38.0),
        make_player(2, mu=38.0),
        make_player(3, mu=15.0),
        make_player(4, mu=15.0),
    ]
    # Weight fairness heavily over intra-team gap
    weights = MatchmakingWeights(
        games_played=0,
        fairness=50,
        played_with=0,
        played_against=0,
        gender=0,
        skill_difference=0,
    )
    matches = generate_matches(players, weights=weights, top_n=3)
    top = matches[0]
    # Each team should have one strong (1 or 2) and one weak (3 or 4) player
    assert set(top.team1) not in ({1, 2}, {3, 4})
    assert set(top.team2) not in ({1, 2}, {3, 4})


def test_gender_balance_scores():
    m1, m2, m3, m4 = (make_player(i, gender="M") for i in range(1, 5))
    f1, f2, f3, f4 = (make_player(i, gender="F") for i in range(5, 9))

    assert eval_gender_balance((m1, m2), (m3, m4)) == 1.0
    assert eval_gender_balance((f1, f2), (f3, f4)) == 1.0
    assert eval_gender_balance((m1, f1), (m2, f2)) == 1.0
    assert eval_gender_balance((m1, m2), (f1, f2)) == -1.0
    assert eval_gender_balance((m1, m2), (m3, f1)) == 0.2


def test_skill_difference_curve_is_monotonic_and_adjusts_for_women():
    # Global range = 20.0 (10.0 to 30.0)
    scores = []
    for gap in (0.0, 4.0, 5.0, 7.0, 7.2, 8.5, 10.0, 14.0):
        t1 = (make_player(1, mu=10.0), make_player(2, mu=10.0 + gap))
        t2 = (make_player(3, mu=20.0), make_player(4, mu=20.0))
        scores.append(eval_skill_difference(t1, t2, min_mu=10.0, max_mu=30.0))

    # Must be monotonically non-increasing as gap grows
    assert scores == sorted(scores, reverse=True)
    assert scores[0] == 1.0
    assert scores[-1] == -1.0

    # Female rated 21.0 + 4.0 adjustment == Male rated 25.0 -> zero gap!
    mixed_t1 = (make_player(1, gender="M", mu=25.0), make_player(2, gender="F", mu=21.0))
    mixed_t2 = (make_player(3, gender="M", mu=25.0), make_player(4, gender="F", mu=21.0))
    assert eval_skill_difference(mixed_t1, mixed_t2, min_mu=10.0, max_mu=35.0) == 1.0


def test_mandatory_partner_pairing_is_enforced_and_exempt_from_repeat_blacklist():
    # P1 & P2 are mandatory partners who already played 5 games together
    p1 = make_player(1, partner_id=2, played_with={2: 5}, played_against={3: 5, 4: 5})
    p2 = make_player(2, partner_id=1, played_with={1: 5}, played_against={3: 5, 4: 5})
    p3 = make_player(3)
    p4 = make_player(4)

    assert eval_pair_repeat_limit(p1, p2) is True

    matches = generate_matches([p1, p2, p3, p4], top_n=5)
    assert len(matches) == 1
    assert {matches[0].team1, matches[0].team2} == {(1, 2), (3, 4)}


def test_gender_partner_requirement_enforced():
    # P1 requires a female partner; P2 is female, P3 & P4 are male
    players = [
        make_player(1, gender="M", required_gender="F"),
        make_player(2, gender="F"),
        make_player(3, gender="M"),
        make_player(4, gender="M"),
    ]
    matches = generate_matches(players, top_n=5)
    assert len(matches) == 1
    assert {matches[0].team1, matches[0].team2} == {(1, 2), (3, 4)}

    # Impossible requirement (no female available) -> returns empty list
    impossible = [
        make_player(1, gender="M", required_gender="F"),
        make_player(2, gender="M"),
        make_player(3, gender="M"),
        make_player(4, gender="M"),
    ]
    assert generate_matches(impossible) == []


def test_teammate_and_opponent_freshness_penalizes_repeats():
    # P1 and P2 already teamed up in all 4 of their matches
    p1 = make_player(1, played_with={2: 4}, played_against={3: 4, 4: 4})
    p2 = make_player(2, played_with={1: 4}, played_against={3: 4, 4: 4})
    p3 = make_player(3, played_with={4: 4}, played_against={1: 4, 2: 4})
    p4 = make_player(4, played_with={3: 4}, played_against={1: 4, 2: 4})

    # Repeat teams score -1.0; fresh teams score +1.0
    assert eval_match_played_with((p1, p2), (p3, p4)) == -1.0
    assert eval_match_played_with((p1, p3), (p2, p4)) == 1.0

    # Repeat opponents score lower than fresh opponents
    p5 = make_player(5)
    p6 = make_player(6)
    assert eval_match_played_against((p1, p2), (p3, p4)) < eval_match_played_against(
        (p1, p2), (p5, p6)
    )

    # Non-partnered pair with >60% repeat ratio after >=3 matches is blacklisted
    assert eval_pair_repeat_limit(p1, p2) is False


def test_sampling_cap_preserves_mandatory_partner_outside_cutoff():
    # 10 players, cap = 6. Player 1 has highest priority, and their mandatory partner
    # Player 10 has lowest priority (outside top 6). Both must stay in the candidate pool!
    players = [
        make_player(1, games_played=0, games_skipped=5, partner_id=10),
        *(make_player(i, games_played=1, games_skipped=2) for i in range(2, 10)),
        make_player(10, games_played=5, games_skipped=0, partner_id=1),
    ]
    matches = generate_matches(players, top_n=5, max_players_before_sampling=6)
    assert len(matches) == 5
    # Whenever player 1 is chosen, player 10 must be their teammate
    for m in matches:
        all_ids = set(m.team1) | set(m.team2)
        if 1 in all_ids or 10 in all_ids:
            assert (1, 10) in (m.team1, m.team2)


def test_generate_matches_is_deterministic_with_unique_scores_and_breakdowns():
    players = [make_player(i, mu=25.0) for i in range(1, 7)]

    run1 = generate_matches(players, top_n=5)
    run2 = generate_matches(players, top_n=5)

    assert run1 == run2
    assert len(run1) == 5
    # Scores are strictly unique and descending
    scores = [m.score for m in run1]
    assert len(set(scores)) == 5
    assert scores == sorted(scores, reverse=True)
    # Every candidate includes transparent per-factor breakdown
    expected_keys = {
        "games_played",
        "fairness",
        "played_with",
        "played_against",
        "gender",
        "skill_difference",
    }
    assert all(set(m.breakdown.keys()) == expected_keys for m in run1)
