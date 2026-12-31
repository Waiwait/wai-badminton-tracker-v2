from collections.abc import Iterator, Sequence
from itertools import combinations

from .ratings import evaluate_win_differential
from .types import CandidateMatch, MatchmakingWeights, PlayerCandidate, PlayerRating

FEMALE_SKILL_ADJUSTMENT = 6.0

Team = tuple[PlayerCandidate, PlayerCandidate]


def _clamp(value: float, low: float = -1.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def _total_matches(player: PlayerCandidate) -> int:
    """In doubles, each match adds 1 teammate entry and 2 opponent entries."""
    with_total = sum(player.played_with.values())
    against_total = sum(player.played_against.values())
    return max(with_total, against_total // 2)


# ====================== PAIR-LEVEL HARD FILTERS ======================


def eval_pair_pairings(p1: PlayerCandidate, p2: PlayerCandidate) -> bool:
    """Enforce mandatory partner pairings."""
    if p1.partner_id is None and p2.partner_id is None:
        return True
    return p1.id == p2.partner_id and p2.id == p1.partner_id


def eval_gender_pair_requirement(p1: PlayerCandidate, p2: PlayerCandidate) -> bool:
    """Enforce gender-specific partner requirements."""
    p1_ok = p1.required_gender is None or p2.gender == p1.required_gender
    p2_ok = p2.required_gender is None or p1.gender == p2.required_gender
    return p1_ok and p2_ok


def eval_pair_repeat_limit(
    p1: PlayerCandidate,
    p2: PlayerCandidate,
    min_avg_matches: float = 3.0,
    max_repeat_ratio: float = 0.6,
) -> bool:
    """
    Blacklist non-partnered pairs who have shared the court too frequently.

    Exempts mandatory partners and early-session players (< min_avg_matches)
    so small sessions do not deadlock.
    """
    if p1.partner_id == p2.id and p2.partner_id == p1.id:
        return True

    games_together = p1.played_with.get(p2.id, 0) + p1.played_against.get(p2.id, 0)
    if games_together == 0:
        return True

    m1 = _total_matches(p1)
    m2 = _total_matches(p2)
    if m1 == 0 or m2 == 0:
        return True

    avg_matches = (m1 + m2) / 2.0
    if avg_matches < min_avg_matches:
        return True

    return (games_together / avg_matches) <= max_repeat_ratio


# ====================== MATCH-LEVEL SOFT SCORERS ======================


def calculate_normalised_playtime(players: Sequence[PlayerCandidate]) -> dict[int, float]:
    """
    Map each waiting player to a playtime fairness score in [-1.0, +1.0].

    +1.0 = played least (highest priority to play next)
    -1.0 = played most (lowest priority)
    """
    if not players:
        return {}

    raw_ratios = {
        p.id: p.games_played / (p.games_played + p.games_skipped + 1)
        for p in players
    }
    min_ratio = min(raw_ratios.values())
    max_ratio = max(raw_ratios.values())
    span = max_ratio - min_ratio

    if span <= 1e-9:
        return {p.id: 1.0 for p in players}

    return {
        pid: round(1.0 - 2.0 * ((ratio - min_ratio) / span), 3)
        for pid, ratio in raw_ratios.items()
    }


def eval_games_played(
    team1: Team,
    team2: Team,
    playtime_scores: dict[int, float],
) -> float:
    """Evaluate playtime fairness using pre-normalized player scores."""
    scores = [playtime_scores.get(p.id, 0.0) for p in (*team1, *team2)]
    return _clamp(sum(scores) / len(scores))


def eval_match_fairness(team1: Team, team2: Team) -> float:
    """Evaluate overall skill fairness via OpenSkill win-probability differential."""
    ratings1 = [PlayerRating(p.id, p.mu, p.sigma) for p in team1]
    ratings2 = [PlayerRating(p.id, p.mu, p.sigma) for p in team2]
    raw_diff = evaluate_win_differential(ratings1, ratings2)
    unfairness = raw_diff**1.65
    return _clamp(1.0 - 2.0 * unfairness)


def eval_match_played_with(
    team1: Team,
    team2: Team,
    repeat_ceiling: float = 0.5,
) -> float:
    """Evaluate teammate freshness in [-1.0, 1.0], ignoring mandatory partner pairs."""
    total_ratio = 0.0
    active_players = 0

    for team in (team1, team2):
        p1, p2 = team
        # Ignore mandatory partner pairs completely
        if p1.partner_id == p2.id and p2.partner_id == p1.id:
            continue

        for player, teammate in ((p1, p2), (p2, p1)):
            total_matches = _total_matches(player)
            if total_matches == 0:
                continue

            repeats = player.played_with.get(teammate.id, 0)
            ratio = repeats / total_matches
            if ratio >= repeat_ceiling:
                return -1.0

            total_ratio += ratio
            active_players += 1

    if active_players == 0:
        # Either all pairs are mandatory partners or no one has match history yet
        both_mandatory = all(
            t[0].partner_id == t[1].id and t[1].partner_id == t[0].id
            for t in (team1, team2)
        )
        return 0.0 if both_mandatory else 1.0

    avg_ratio = total_ratio / active_players
    unfairness = min(1.0, avg_ratio / repeat_ceiling)
    return _clamp(1.0 - 2.0 * unfairness)


def eval_match_played_against(
    team1: Team,
    team2: Team,
    repeat_ceiling: float = 0.5,
) -> float:
    """Evaluate opponent freshness in [-1.0, 1.0]."""
    total_ratio = 0.0
    active_players = 0

    for team, opponents in ((team1, team2), (team2, team1)):
        for player in team:
            total_opponent_slots = sum(player.played_against.values())
            if total_opponent_slots == 0:
                continue

            repeat_games = sum(player.played_against.get(opp.id, 0) for opp in opponents)
            player_ratio = repeat_games / total_opponent_slots
            total_ratio += player_ratio
            active_players += 1

    if active_players == 0:
        return 1.0

    avg_ratio = total_ratio / active_players
    unfairness = min(1.0, avg_ratio / repeat_ceiling)
    return _clamp(1.0 - 2.0 * unfairness)


def eval_gender_balance(team1: Team, team2: Team) -> float:
    """Evaluate gender composition symmetry across both teams in [-1.0, 1.0]."""

    def composition(team: Team) -> str:
        males = sum(1 for p in team if p.gender == "M")
        if males == 2:
            return "MM"
        if males == 0:
            return "FF"
        return "MF"

    t1 = composition(team1)
    t2 = composition(team2)

    if t1 == t2:
        return 1.0
    if {t1, t2} == {"MM", "FF"}:
        return -1.0
    return 0.2


def eval_skill_difference(
    team1: Team,
    team2: Team,
    min_mu: float,
    max_mu: float,
) -> float:
    """
    Evaluate intra-team skill gap relative to the session skill range.

    Applies a +6.0 adjustment for female players so mixed-gender gaps reflect
    comparable playing skill. Uses a smooth, monotonically decreasing curve.
    """
    global_range = max_mu - min_mu
    if global_range <= 1e-9:
        return 1.0

    def team_gap(team: Team) -> float:
        adjusted = [
            p.mu + (FEMALE_SKILL_ADJUSTMENT if p.gender == "F" else 0.0)
            for p in team
        ]
        return abs(adjusted[0] - adjusted[1])

    max_gap = max(team_gap(team1), team_gap(team2))
    rel_gap = max_gap / global_range

    if rel_gap <= 0.20:
        score = 1.0
    elif rel_gap <= 0.35:
        score = 1.0 - ((rel_gap - 0.20) / 0.15) * 1.2
    elif rel_gap <= 0.50:
        score = -0.2 - ((rel_gap - 0.35) / 0.15) * 0.8
    else:
        score = -1.0

    return round(_clamp(score), 3)


# ====================== CANDIDATE SELECTION & GENERATION ======================


def _select_candidate_pool(
    players: Sequence[PlayerCandidate],
    playtime_scores: dict[int, float],
    max_players: int,
) -> list[PlayerCandidate]:
    """
    Bound combinatorics to `max_players` highest-priority waiting players while
    preserving mandatory partner pairs when both partners are waiting.
    """
    if len(players) <= max_players:
        return list(players)

    by_id = {p.id: p for p in players}
    ranked = sorted(players, key=lambda p: (-playtime_scores.get(p.id, 0.0), p.id))

    selected: list[PlayerCandidate] = []
    selected_ids: set[int] = set()

    for player in ranked:
        if player.id in selected_ids:
            continue
        if len(selected) >= max_players:
            break

        partner = by_id.get(player.partner_id) if player.partner_id is not None else None
        if partner is not None and partner.id not in selected_ids:
            # Need 2 slots to include both mandatory partners together
            if len(selected) + 2 <= max_players:
                selected.append(player)
                selected.append(partner)
                selected_ids.add(player.id)
                selected_ids.add(partner.id)
        else:
            selected.append(player)
            selected_ids.add(player.id)

    return selected


def _build_blacklisted_pairs(players: Sequence[PlayerCandidate]) -> set[frozenset[int]]:
    blacklisted: set[frozenset[int]] = set()
    for p1, p2 in combinations(players, 2):
        allowed = (
            eval_pair_pairings(p1, p2)
            and eval_gender_pair_requirement(p1, p2)
            and eval_pair_repeat_limit(p1, p2)
        )
        if not allowed:
            blacklisted.add(frozenset((p1.id, p2.id)))
    return blacklisted


def _valid_splits(
    four: tuple[PlayerCandidate, PlayerCandidate, PlayerCandidate, PlayerCandidate],
    blacklisted_pairs: set[frozenset[int]],
) -> Iterator[tuple[Team, Team]]:
    a, b, c, d = four
    splits: list[tuple[Team, Team]] = [
        ((a, b), (c, d)),
        ((a, c), (b, d)),
        ((a, d), (b, c)),
    ]
    for team1, team2 in splits:
        if (
            frozenset((team1[0].id, team1[1].id)) not in blacklisted_pairs
            and frozenset((team2[0].id, team2[1].id)) not in blacklisted_pairs
        ):
            yield team1, team2


def _canonical_match_key(team1: Team, team2: Team) -> tuple[tuple[int, int], tuple[int, int]]:
    t1 = tuple(sorted((team1[0].id, team1[1].id)))
    t2 = tuple(sorted((team2[0].id, team2[1].id)))
    return (t1, t2) if t1 <= t2 else (t2, t1)


def generate_matches(
    players: Sequence[PlayerCandidate],
    weights: MatchmakingWeights | None = None,
    top_n: int = 5,
    max_players_before_sampling: int = 16,
) -> list[CandidateMatch]:
    """
    Generate the top `top_n` ranked doubles match candidates from waiting players.
    """
    if len(players) < 4 or top_n <= 0:
        return []

    w = weights or MatchmakingWeights()
    playtime_scores = calculate_normalised_playtime(players)
    pool = _select_candidate_pool(players, playtime_scores, max_players_before_sampling)

    if len(pool) < 4:
        return []

    all_mus = [p.mu for p in pool]
    min_mu = min(all_mus)
    max_mu = max(all_mus)
    blacklisted_pairs = _build_blacklisted_pairs(pool)

    scored_candidates: list[tuple[float, tuple[tuple[int, int], tuple[int, int]], dict[str, float]]] = []

    for four in combinations(pool, 4):
        for team1, team2 in _valid_splits(four, blacklisted_pairs):
            breakdown = {
                "games_played": round(eval_games_played(team1, team2, playtime_scores), 4),
                "fairness": round(eval_match_fairness(team1, team2), 4),
                "played_with": round(eval_match_played_with(team1, team2), 4),
                "played_against": round(eval_match_played_against(team1, team2), 4),
                "gender": round(eval_gender_balance(team1, team2), 4),
                "skill_difference": round(eval_skill_difference(team1, team2, min_mu, max_mu), 4),
            }
            total_score = (
                w.games_played * breakdown["games_played"]
                + w.fairness * breakdown["fairness"]
                + w.played_with * breakdown["played_with"]
                + w.played_against * breakdown["played_against"]
                + w.gender * breakdown["gender"]
                + w.skill_difference * breakdown["skill_difference"]
            )
            canonical_teams = _canonical_match_key(team1, team2)
            scored_candidates.append((total_score, canonical_teams, breakdown))

    scored_candidates.sort(key=lambda item: (-item[0], item[1]))

    results: list[CandidateMatch] = []
    used_scores: set[float] = set()

    for raw_score, (t1_ids, t2_ids), breakdown in scored_candidates[:top_n]:
        score = round(raw_score, 2)
        while score in used_scores:
            score = round(score - 0.01, 2)
        used_scores.add(score)

        results.append(
            CandidateMatch(
                team1=t1_ids,
                team2=t2_ids,
                score=score,
                breakdown=breakdown,
            )
        )

    return results
