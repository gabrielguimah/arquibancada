import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';
import { ApiFootball, Fixture, PlayerStat, Standing } from '../../api/api-football';
import { Time } from './time';

const fla = { id: 127, name: 'Flamengo', logo: '' };
const pal = { id: 121, name: 'Palmeiras', logo: '' };

const standing = (rank: number, team: typeof fla, points: number, description: string | null): Standing => ({
  rank,
  team,
  points,
  goalsDiff: 3,
  form: null,
  description,
  all: { played: 3, win: points / 3, draw: 0, lose: 3 - points / 3, goals: { for: 5, against: 2 } },
});

let nextId = 1;
const game = (day: number, home: typeof fla, away: typeof fla, goals: [number | null, number | null], short = 'FT'): Fixture => ({
  fixture: { id: nextId++, date: '', timestamp: day * 86400, venue: { name: null, city: null }, status: { long: '', short, elapsed: null, extra: null } },
  league: { id: 71, name: '', logo: '', round: `Regular Season - ${day}` },
  teams: { home, away },
  goals: { home: goals[0], away: goals[1] },
});

const scorer: PlayerStat = {
  player: { id: 9, name: 'Pedro', photo: '' },
  statistics: [{ team: fla, games: { appearences: 3, minutes: 270, rating: null }, goals: { total: 4, assists: 0 }, penalty: { scored: 0 } }],
};

function render(id: number) {
  // Flamengo: venceu os 3 jogos (o 1º contra o Palmeiras); falta um, depois.
  const finished = [game(1, fla, pal, [2, 0]), game(2, pal, fla, [0, 1]), game(3, fla, pal, [3, 1])];
  TestBed.configureTestingModule({
    imports: [Time],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: String(id) })) } },
      {
        provide: ApiFootball,
        useValue: {
          standings: () => of([standing(1, fla, 9, 'Promotion - Copa Libertadores (Group Stage)'), standing(2, pal, 0, null)]),
          finishedFixtures: () => of(finished),
          remainingFixtures: () => of([game(9, pal, fla, [null, null], 'NS')]),
          teamRatings: () => of({ updatedAt: '', season: null, last5: null }),
          playerStats: () => of({ updatedAt: '', minAppearances: 1, players: [] }),
          leaders: () => of({ fixtures: [], scorers: [scorer], assists: [] }),
          fixturesOn: () => NEVER,
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(Time);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('Página do time', () => {
  it('cabeçalho com a posição, a zona e a campanha; últimos 5 do mais antigo ao mais recente', () => {
    const el = render(127);
    expect(el.querySelector('h1')?.textContent).toContain('Flamengo');
    expect(el.querySelector('.place')?.textContent).toContain('1º lugar');
    expect(el.querySelector('.zone')?.textContent?.trim()).toBe('Libertadores');
    expect([...el.querySelectorAll('.chips app-form-chip')].map((c) => c.textContent?.trim())).toEqual(['V', 'V', 'V']);
  });

  it('próximo jogo, últimos resultados (o mais recente primeiro) e o artilheiro do ranking em dia', () => {
    const el = render(127);
    const [next, last] = [...el.querySelectorAll('.games')];
    expect(next.querySelectorAll('app-fixture-card').length).toBe(1);
    expect(last.querySelectorAll('app-fixture-card').length).toBe(3);
    expect(last.querySelector('app-fixture-card')?.textContent).toContain('3');
    expect(el.querySelector('.leaders li')?.textContent).toContain('Pedro');
    expect(el.querySelector('.leaders li .value')?.textContent?.trim()).toBe('4');
  });

  it('time que não está no campeonato: aviso', () => {
    const el = render(999);
    expect(el.querySelector('app-notice')?.textContent).toContain('Time não encontrado');
  });
});
