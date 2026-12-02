import { Fixture, FixtureEvent, LineupPlayer } from '../../../api/api-football';
import { playerMatch } from './player-match';

const home = { id: 120, name: 'Botafogo', logo: '' };
const away = { id: 126, name: 'São Paulo', logo: '' };

const player = (id: number, name: string, pos: string, grid: string | null): { player: LineupPlayer } => ({
  player: { id, name, number: id, pos, grid },
});

function event(team: typeof home, type: string, detail: string, elapsed: number, playerId: number, assistId: number | null = null, comments: string | null = null): FixtureEvent {
  return {
    time: { elapsed, extra: null },
    team,
    player: { id: playerId, name: `J${playerId}` },
    assist: { id: assistId, name: assistId ? `J${assistId}` : null },
    type,
    detail,
    comments,
  };
}

function match(): Fixture {
  return {
    fixture: { id: 1, date: '', timestamp: 0, venue: { name: null, city: null }, status: { long: '', short: 'FT', elapsed: 90, extra: null } },
    teams: { home, away },
    goals: { home: 1, away: 0 },
    lineups: [
      {
        team: home,
        formation: '1',
        startXI: [player(1, 'John', 'G', '1:1'), player(9, 'T. Soares', 'F', '2:1')],
        substitutes: [player(7, 'D. Santos', 'M', null), player(8, 'Não Entrou', 'D', null)],
        coach: null,
      },
      { team: away, formation: '1', startXI: [player(21, 'Rafael', 'G', '1:1'), player(22, 'Calleri', 'F', '2:1')], substitutes: [], coach: null },
    ],
    players: [
      {
        team: home,
        players: [
          {
            player: { id: 1, name: 'John', photo: '' },
            statistics: [{ games: { minutes: 90, rating: '7.4', captain: true, substitute: false, position: 'G' }, goals: { total: 0, conceded: 0, assists: 0, saves: 4 }, passes: { total: 30, key: 0, accuracy: '24' } }],
          },
          {
            player: { id: 9, name: 'T. Soares', photo: '' },
            statistics: [
              {
                games: { minutes: 70, rating: '8.1', captain: false, substitute: false, position: 'F' },
                shots: { total: 3, on: 2 },
                passes: { total: 20, key: 2, accuracy: '15' },
                duels: { total: 10, won: 6 },
                dribbles: { attempts: 4, success: 1, past: null },
                tackles: { total: 1, blocks: 0, interceptions: 0 },
                fouls: { drawn: 2, committed: 1 },
                penalty: { won: 1, commited: null },
                offsides: 0,
              },
            ],
          },
          { player: { id: 7, name: 'D. Santos', photo: '' }, statistics: [{ games: { minutes: 20, rating: '6.6', captain: false, substitute: true } }] },
          { player: { id: 8, name: 'Não Entrou', photo: '' }, statistics: [{ games: { minutes: null, rating: null, captain: false, substitute: true } }] },
        ],
      },
    ],
    events: [
      event(home, 'Goal', 'Penalty', 30, 9),
      event(home, 'Card', 'Yellow Card', 40, 9, null, 'Foul'),
      event(home, 'Goal', 'Normal Goal', 60, 7, 9),
      event(home, 'subst', 'Substitution 1', 70, 9, 7),
    ],
  };
}

describe('Detalhes do jogador na partida', () => {
  it('reúne situação, destaques, números em grupos e os lances do jogador', () => {
    const p = playerMatch(match(), 'id:9')!;
    expect(p.team.id).toBe(120);
    expect(p.position).toBe('Atacante');
    expect(p.status).toBe("Titular · saiu aos 70'");
    expect(p.facts).toEqual([
      { label: 'Minutos', value: "70'" },
      { label: 'Gols', value: '1' },
      { label: 'Assist.', value: '1' },
    ]);
    expect(p.groups.map((g) => g.id)).toEqual(['ataque', 'passe', 'defesa', 'disciplina']);
    const stat = (label: string) => p.groups.flatMap((g) => g.stats).find((s) => s.label === label);
    expect(stat('Finalizações')).toMatchObject({ value: '3', detail: '2 no gol' });
    expect(stat('Passes certos')).toMatchObject({ value: '15/20', detail: '75%', ratio: 0.75 });
    expect(stat('Duelos ganhos')?.value).toBe('6/10');
    // Lances raros só quando acontecem: pênalti sofrido sim, impedimento (0) não.
    expect(stat('Pênaltis sofridos')?.value).toBe('1');
    expect(stat('Impedimentos')).toBeUndefined();
    expect(p.events.map((e) => [e.minute, e.kind, e.label, e.detail])).toEqual([
      ["30'", 'goal', 'Gol de pênalti', null],
      ["40'", 'yellow', 'Cartão amarelo', 'Falta'],
      ["60'", 'assist', 'Assistência', 'Gol de D. Santos'],
      ["70'", 'sub-out', 'Saiu', 'Entrou D. Santos'],
    ]);
  });

  it('goleiro: defesas e gols sofridos (contados no lance a lance) no lugar de gols e assistências', () => {
    const f = match();
    // A API manda os gols sofridos zerados; o gol do adversário conta.
    f.events!.push(event(away, 'Goal', 'Normal Goal', 80, 22));
    const p = playerMatch(f, 'id:1')!;
    expect(p.keeper).toBe(true);
    expect(p.status).toBe('Titular · capitão');
    expect(p.facts).toEqual([
      { label: 'Minutos', value: "90'" },
      { label: 'Defesas', value: '4' },
      { label: 'Gols sofridos', value: '1' },
    ]);
    expect(p.groups[0].id).toBe('goleiro');
    expect(p.groups[0].stats[0]).toMatchObject({ label: 'Chutes defendidos', value: '4/5', detail: '80%' });
    expect(p.groups.some((g) => g.id === 'ataque')).toBe(false);
  });

  it('reserva que entrou e reserva que não entrou', () => {
    const sub = playerMatch(match(), 'id:7')!;
    expect(sub.status).toBe("Entrou aos 70'");
    expect(sub.events.map((e) => e.kind)).toEqual(['goal', 'sub-in']);
    expect(sub.events[0].detail).toBe('Assistência de T. Soares');
    const unused = playerMatch(match(), 'id:8')!;
    expect(unused.played).toBe(false);
    expect(unused.status).toBe('Reserva, não entrou');
    expect(unused.groups).toEqual([]);
  });

  it('jogador fora da escalação', () => {
    expect(playerMatch(match(), 'id:99')).toBeNull();
  });
});
