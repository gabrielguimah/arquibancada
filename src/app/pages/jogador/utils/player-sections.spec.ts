import { PlayerRow } from '../../../api/api-football';
import { SECTIONS, sectionRows, sectionsFor } from './player-sections';

const row = (id: number, over: Partial<PlayerRow> = {}): PlayerRow =>
  ({
    id,
    name: `J${id}`,
    photo: '',
    team: { id: 1, name: 'Time', logo: '' },
    position: 'F',
    appearances: 20,
    minutes: 1800,
    rating: 7,
    goals: 0,
    assists: 0,
    shots: 0,
    shotsOn: 0,
    passes: 0,
    keyPasses: 0,
    passAccuracy: null,
    tackles: 0,
    interceptions: 0,
    blocks: 0,
    duels: 0,
    duelsWon: 0,
    dribbles: 0,
    dribblesWon: 0,
    foulsDrawn: 0,
    foulsCommitted: 0,
    yellowCards: 0,
    redCards: 0,
    penaltiesScored: 0,
    penaltiesMissed: 0,
    penaltiesWon: 0,
    penaltiesCommitted: 0,
    saves: 0,
    goalsConceded: 0,
    penaltiesSaved: 0,
    ...over,
  }) as PlayerRow;

const geral = SECTIONS[0];

describe('Estatísticas da página do jogador', () => {
  const all = [row(1, { goals: 10 }), row(2, { goals: 12 }), row(3, { goals: 8 }), row(4, { goals: 30, appearances: 3 })];

  it('posição entre os regulares (quem jogou pouco não conta) e o 1º em destaque', () => {
    const goals = sectionRows(geral, all[0], all, 10, 'total').find((r) => r.id === 'goals')!;
    expect([goals.text, goals.rank, goals.tone]).toEqual(['10', 2, 'top']);
    expect(sectionRows(geral, all[1], all, 10, 'total').find((r) => r.id === 'goals')!.tone).toBe('first');
  });

  it('abaixo do mínimo de jogos, e na disciplina, sem posição', () => {
    expect(sectionRows(geral, all[3], all, 10, 'total').every((r) => r.rank === null)).toBe(true);
    const discipline = SECTIONS.find((s) => s.id === 'disciplina')!;
    expect(sectionRows(discipline, all[0], all, 10, 'total').every((r) => r.rank === null)).toBe(true);
  });

  it('médias por 90 minutos; menos gols sofridos é melhor, entre os goleiros', () => {
    const per90 = sectionRows(geral, all[0], all, 10, 'p90').find((r) => r.id === 'goals')!;
    expect(per90.text).toBe('0,50');
    const keepers = [row(5, { position: 'G', goalsConceded: 20 }), row(6, { position: 'G', goalsConceded: 15 })];
    const sections = sectionsFor(keepers[0]);
    expect(sections.map((s) => s.id)).toContain('goleiro');
    expect(sections[0].columns).toContain('saves');
    const conceded = sectionRows(sections[0], keepers[0], [...all, ...keepers], 10, 'total').find((r) => r.id === 'conceded')!;
    expect([conceded.label, conceded.rank]).toEqual(['Menos gols sofridos', 2]);
    expect(sectionsFor(all[0]).map((s) => s.id)).not.toContain('goleiro');
  });
});
