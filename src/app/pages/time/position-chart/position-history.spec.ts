import { Fixture } from '../../../api/api-football';
import { positionHistory } from './position-history';

const DAY = 24 * 3600;
const team = (id: number, name: string) => ({ id, name, logo: '' });
const A = team(1, 'Alfa');
const B = team(2, 'Beta');
const C = team(3, 'Gama');
const D = team(4, 'Delta');

let nextId = 1;
const game = (round: number, day: number, home: typeof A, away: typeof A, hg: number, ag: number): Fixture => ({
  fixture: { id: nextId++, date: '', timestamp: day * DAY, venue: { name: null, city: null }, status: { long: '', short: 'FT', elapsed: 90, extra: null } },
  league: { id: 71, name: '', logo: '', round: `Regular Season - ${round}` },
  teams: { home, away },
  goals: { home: hg, away: ag },
});

describe('Evolução na tabela', () => {
  it('posição ao fim de cada rodada, com pontos, vitórias, saldo e gols como critérios', () => {
    const history = positionHistory([
      // Rodada 1: Alfa e Gama vencem (Gama com saldo maior).
      game(1, 0, A, B, 1, 0),
      game(1, 0, C, D, 3, 0),
      // Rodada 2: Beta vence Gama; Alfa e Delta empatam.
      game(2, 7, B, C, 2, 0),
      game(2, 7, A, D, 1, 1),
    ]);
    expect(history.get(C.id)!.map((p) => p.rank)).toEqual([1, 2]);
    expect(history.get(A.id)!.map((p) => [p.rank, p.points])).toEqual([
      [2, 3],
      [1, 4],
    ]);
    // Rodada 1: Beta (saldo −1) à frente de Delta (−3). Rodada 2: Beta e Gama com 3 pts, 1 vitória e saldo
    // +1; Gama fez mais gols.
    expect(history.get(B.id)!.map((p) => p.rank)).toEqual([3, 3]);
  });

  it('jogo adiado conta quando foi jogado, não no fim da rodada dele', () => {
    const history = positionHistory([
      game(1, 0, A, B, 1, 0),
      game(1, 0, C, D, 0, 0),
      // Rodada 2: Delta x Alfa adiado para depois da rodada 3.
      game(2, 7, B, C, 0, 0),
      game(3, 14, A, C, 0, 0),
      game(3, 14, B, D, 0, 0),
      game(2, 20, D, A, 5, 0),
    ]);
    // Ao fim da rodada 2, o adiado ainda não tinha sido jogado: Delta tinha 1 jogo e 1 ponto.
    expect(history.get(D.id)!.map((p) => [p.round, p.played, p.points])).toEqual([
      [1, 1, 1],
      [2, 1, 1],
      [3, 2, 2],
    ]);
  });
});
