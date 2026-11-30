import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApiFootball, PlayerGame, PlayerProfile, PlayerRow, PlayerStats, Transfer } from '../../api/api-football';
import { Jogador } from './jogador';

const fla = { id: 127, name: 'Flamengo', logo: '' };
const pal = { id: 121, name: 'Palmeiras', logo: '' };

const row = (id: number, over: Partial<PlayerRow> = {}): PlayerRow =>
  ({
    id,
    name: `J. ${id}`,
    photo: '',
    team: fla,
    position: 'F',
    appearances: 20,
    minutes: 1800,
    rating: 7,
    goals: 5,
    assists: 2,
    shots: 30,
    shotsOn: 12,
    passes: 400,
    keyPasses: 20,
    passAccuracy: 80,
    tackles: 10,
    interceptions: 4,
    blocks: 1,
    duels: 100,
    duelsWon: 50,
    dribbles: 20,
    dribblesWon: 10,
    foulsDrawn: 15,
    foulsCommitted: 12,
    yellowCards: 3,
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

const stats: PlayerStats = {
  updatedAt: '',
  minAppearances: 10,
  players: [row(9, { name: 'Pedro', goals: 21, rating: 7.4 }), row(10), row(11, { goals: 2 })],
};

const game = (fixture: number, day: number, over: Partial<PlayerGame> = {}): PlayerGame => ({
  fixture,
  timestamp: day * 86400,
  round: day,
  home: fla,
  away: pal,
  score: { home: 2, away: 1 },
  team: 127,
  minutes: 90,
  rating: 7.5,
  goals: 1,
  assists: 0,
  yellowCards: 0,
  redCards: 0,
  substitute: false,
  position: 'F',
  ...over,
});

const profile: PlayerProfile = {
  id: 9,
  name: 'Pedro',
  firstname: 'Pedro',
  lastname: 'Guilherme Abreu dos Santos',
  age: 29,
  birth: null,
  nationality: 'Brazil',
  height: '185 cm',
  weight: null,
  photo: '',
};

const fiorentina = { id: 502, name: 'Fiorentina', logo: '' };
const transfers: Transfer[] = [
  { date: '2019-08-01', type: '€ 11M', from: { id: 124, name: 'Fluminense', logo: '' }, to: fiorentina },
  { date: '2020-01-31', type: 'Loan', from: fiorentina, to: fla },
];

function render(id: number, games: PlayerGame[]) {
  TestBed.configureTestingModule({
    imports: [Jogador],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: String(id) })) } },
      {
        provide: ApiFootball,
        useValue: {
          playerStats: () => of(stats),
          playerGames: () => of(games),
          playerProfile: () => of(id === 9 ? profile : null),
          playerTransfers: () => of(id === 9 ? transfers : []),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(Jogador);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('Página do jogador', () => {
  it('cabeçalho: nome, nome completo, clube (link), posição, idade, país e altura; titular e números', () => {
    const el = render(9, [game(1, 3), game(2, 2, { substitute: true, minutes: 20, goals: 0 })]);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Pedro');
    expect(el.querySelector('.full-name')?.textContent).toContain('Guilherme Abreu dos Santos');
    expect(el.querySelector('.club')?.getAttribute('href')).toBe('/times/127');
    expect(el.querySelector('.details')?.textContent).toContain('Atacante');
    expect(el.querySelector('.details')?.textContent).toContain('29 anos');
    // País na bandeira ao lado do nome (o nome do país vai no texto alternativo e na dica), não no texto.
    const flag = el.querySelector('h1 img.flag');
    expect(flag?.getAttribute('src')).toBe('https://media.api-sports.io/flags/br.svg');
    expect(flag?.getAttribute('alt')).toBe('Brasil');
    expect(el.querySelector('.details')?.textContent).not.toContain('Brasil');
    expect(el.querySelector('.details')?.textContent).toContain('1,85 m');
    const facts = Object.fromEntries([...el.querySelectorAll('.facts div')].map((d) => [d.querySelector('dt')?.textContent?.trim(), d.querySelector('dd')?.textContent?.trim()]));
    expect(facts).toMatchObject({ Jogos: '20', Titular: '1', Gols: '21', Nota: '7,4' });
  });

  it('jogos do mais recente ao mais antigo, cada um levando à partida; estatísticas com a posição', () => {
    const el = render(9, [game(1, 3), game(2, 2, { home: pal, away: fla, score: { home: 0, away: 0 }, rating: null })]);
    const lines = [...el.querySelectorAll('.lines a.line')];
    expect(lines.map((a) => a.getAttribute('href'))).toEqual(['/partida/1', '/partida/2']);
    expect(lines[0].textContent).toContain('Palmeiras');
    expect(lines[0].querySelector('app-form-chip')?.textContent?.trim()).toBe('V');
    expect(lines[1].textContent).toContain('Fora');
    const goals = [...el.querySelectorAll('app-rank-list li')].find((li) => li.querySelector('.label')?.textContent?.trim() === 'Gols marcados');
    expect(goals?.querySelector('.rank')?.textContent?.trim()).toBe('1º');
  });

  it('carreira: tabela das transferências, da mais recente à mais antiga, com o tipo e o valor em colunas separadas; só os times do Brasileirão têm link', () => {
    const el = render(9, [game(1, 3)]);
    const items = [...el.querySelectorAll('.transfers tbody tr')];
    expect(items.map((tr) => tr.querySelector('.date .day')?.textContent?.trim())).toEqual(['31/01/2020', '01/08/2019']);
    // Tipo e valor em colunas separadas (empréstimo sem valor: só a tag).
    const cols = (tr: Element) => [...tr.querySelectorAll('td.value-col')].map((td) => td.textContent?.trim());
    expect(cols(items[0])).toEqual(['Empréstimo', '–']);
    expect(cols(items[1])).toEqual(['Transferência', '€ 11 mi']);
    // Flamengo está na tabela do Brasileirão (link); Fiorentina e Fluminense (fora da tabela do teste), não.
    expect([...items[0].querySelectorAll('.club-link')].map((c) => c.getAttribute('href'))).toEqual([null, '/times/127']);
  });

  it('jogador sem jogos no campeonato: aviso', () => {
    const el = render(999, []);
    expect(el.querySelector('app-notice')?.textContent).toContain('Jogador sem jogos');
  });
});
