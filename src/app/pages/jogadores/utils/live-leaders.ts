import { Fixture, PlayerStat } from '../../../api/api-football';
import { FINISHED, LIVE_STATUSES } from '../../../shared/utils/fixture-status';

// Gols que contam para a artilharia: gol contra e pênalti perdido não.
const SCORED = new Set(['Normal Goal', 'Penalty']);

/** Foto de quem ainda não estava no ranking (o mesmo endereço que a API usa nas outras listas). */
const photoOf = (id: number) => `https://media.api-sports.io/football/players/${id}.png`;

/**
 * Artilharia ou assistências com os lances dos jogos que o ranking ainda não contou (rolando agora, ou
 * que acabaram há pouco): cada gol soma 1 a quem marcou (e o pênalti, ao total de pênaltis); cada passe,
 * a quem deu. Quem participou de um lance ganha também o jogo. Reordena como o ranking do Worker: mais
 * gols (ou assistências) primeiro; empate, quem jogou menos minutos.
 */
export function withLiveEvents(ranking: PlayerStat[], fixtures: Fixture[], kind: 'goals' | 'assists'): PlayerStat[] {
  const rows = new Map(ranking.map((p) => [p.player.id, structuredClone(p)]));
  const order = new Map(ranking.map((p, i) => [p.player.id, i]));

  for (const f of fixtures) {
    const status = f.fixture.status.short;
    if (!LIVE_STATUSES.has(status) && !FINISHED.has(status)) continue;
    const played = new Set<number>();
    for (const e of f.events ?? []) {
      if (e.type !== 'Goal' || !SCORED.has(e.detail)) continue;
      const who = kind === 'goals' ? e.player : e.assist;
      if (!who.id || !who.name) continue;
      const row =
        rows.get(who.id) ??
        ({
          player: { id: who.id, name: who.name, photo: photoOf(who.id) },
          statistics: [{ team: e.team, games: { appearences: 0, minutes: 0, rating: null }, goals: { total: 0, assists: 0 }, penalty: { scored: 0 } }],
        } satisfies PlayerStat);
      const s = row.statistics[0];
      if (kind === 'goals') {
        s.goals.total = (s.goals.total ?? 0) + 1;
        if (e.detail === 'Penalty') s.penalty.scored = (s.penalty.scored ?? 0) + 1;
      } else {
        s.goals.assists = (s.goals.assists ?? 0) + 1;
      }
      if (!played.has(who.id)) {
        played.add(who.id);
        s.games.appearences = (s.games.appearences ?? 0) + 1;
      }
      rows.set(who.id, row);
    }
  }

  const value = (p: PlayerStat) => (kind === 'goals' ? p.statistics[0].goals.total : p.statistics[0].goals.assists) ?? 0;
  return [...rows.values()].sort(
    (a, b) =>
      value(b) - value(a) ||
      (a.statistics[0].games.minutes ?? 0) - (b.statistics[0].games.minutes ?? 0) ||
      (order.get(a.player.id) ?? Infinity) - (order.get(b.player.id) ?? Infinity),
  );
}
