import { Fixture, FixtureEvent, PlayerStat } from '../../../api/api-football';
import { withLiveEvents } from './live-leaders';

const flamengo = { id: 127, name: 'Flamengo', logo: '' };

const stat = (id: number, name: string, goals: number, assists: number, minutes: number): PlayerStat => ({
  player: { id, name, photo: '' },
  statistics: [{ team: flamengo, games: { appearences: 30, minutes, rating: null }, goals: { total: goals, assists }, penalty: { scored: 0 } }],
});

const event = (player: [number, string], detail = 'Normal Goal', assist: [number, string] | null = null, type = 'Goal'): FixtureEvent => ({
  time: { elapsed: 10, extra: null },
  team: flamengo,
  player: { id: player[0], name: player[1] },
  assist: { id: assist?.[0] ?? null, name: assist?.[1] ?? null },
  type,
  detail,
});

const match = (short: string, events: FixtureEvent[]): Fixture => ({
  fixture: { id: 1, date: '', timestamp: 0, venue: { name: null, city: null }, status: { long: '', short, elapsed: 50, extra: null } },
  teams: { home: flamengo, away: { id: 121, name: 'Palmeiras', logo: '' } },
  goals: { home: events.length, away: 0 },
  events,
});

describe('Artilharia ao vivo', () => {
  const ranking = [stat(1, 'Pedro', 20, 2, 2700), stat(2, 'Arrascaeta', 19, 9, 2500)];

  it('soma os gols do jogo rolando e reordena (gol contra e pênalti perdido não contam)', () => {
    const live = match('2H', [
      event([2, 'Arrascaeta'], 'Normal Goal', [1, 'Pedro']),
      event([2, 'Arrascaeta'], 'Penalty'),
      event([9, 'Zagueiro'], 'Own Goal'),
      event([1, 'Pedro'], 'Missed Penalty'),
    ]);
    const scorers = withLiveEvents(ranking, [live], 'goals');
    expect(scorers.map((p) => [p.player.name, p.statistics[0].goals.total, p.statistics[0].penalty.scored])).toEqual([
      ['Arrascaeta', 21, 1],
      ['Pedro', 20, 0],
    ]);
    // Quem marcou ganha o jogo uma vez, mesmo com dois gols.
    expect(scorers[0].statistics[0].games.appearences).toBe(31);
    // O ranking de entrada não muda.
    expect(ranking[1].statistics[0].goals.total).toBe(19);

    const assists = withLiveEvents(ranking, [live], 'assists');
    expect(assists.map((p) => [p.player.name, p.statistics[0].goals.assists])).toEqual([
      ['Arrascaeta', 9],
      ['Pedro', 3],
    ]);
  });

  it('quem ainda não estava no ranking entra com o gol; jogo que nem começou não conta', () => {
    const scorers = withLiveEvents(ranking, [match('1H', [event([7, 'Plata'])]), match('NS', [event([1, 'Pedro'])])], 'goals');
    expect(scorers.map((p) => [p.player.name, p.statistics[0].goals.total])).toEqual([
      ['Pedro', 20],
      ['Arrascaeta', 19],
      ['Plata', 1],
    ]);
    expect(scorers[2].player.photo).toContain('/players/7.png');
  });
});
