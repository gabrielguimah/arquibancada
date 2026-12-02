import { Fixture, Standing } from '../../../api/api-football';
import { isLive } from '../../../shared/components/fixture-card/fixture-card';
import { FINISHED, liveStandings } from './live-standings';

/** Zona de uma posição da tabela, para as chances (a pré-Libertadores conta como Libertadores). */
export type ChanceZone = 'libertadores' | 'sulamericana' | 'rebaixamento' | null;

/** Jogo que ainda falta (ou ainda está rolando) para a simulação. */
export interface SimMatch {
  home: number;
  away: number;
  /** Placar atual (jogo em andamento); 0 × 0 se não começou. */
  homeGoals: number;
  awayGoals: number;
  /** Fração do jogo que falta: 1 se não começou, 0,5 no intervalo, 0 nos acréscimos do fim. */
  remaining: number;
}

/** Chance (0 a 1) de cada desfecho para um time. */
export interface TeamChances {
  title: number;
  libertadores: number;
  sulamericana: number;
  relegation: number;
}

/** Chances do time e a de terminar em cada posição (`positions[0]`: 1º lugar). */
export interface TeamProjection extends TeamChances {
  positions: number[];
}

/** Chance (0 a 1) de cada resultado de um jogo. */
export interface MatchChances {
  home: number;
  draw: number;
  away: number;
}

export const SIMULATIONS = 10_000;

// Peso (em jogos com média da liga) que puxa ataque e defesa de cada time para a média: com poucos jogos
// disputados, um placar fora da curva não vira "força" do time.
const PRIOR_GAMES = 6;
// Vantagem de jogar em casa: no Brasileirão, o mandante faz cerca de 1,3 vez os gols do visitante.
const HOME_FACTOR = 1.15;
const AWAY_FACTOR = 0.87;

/**
 * Chances de título, Libertadores, Sul-Americana e rebaixamento: simula os jogos que faltam `runs`
 * vezes a partir da classificação `table` (já com os jogos encerrados) e conta onde cada time termina.
 *
 * Gols de cada time num jogo: Poisson com média = gols por jogo da liga × ataque do time × defesa do
 * adversário (gols feitos/sofridos por jogo em relação à média), com o fator casa/fora. Jogo em
 * andamento parte do placar atual, com a média proporcional ao tempo que falta. Desempate: pontos,
 * vitórias, saldo, gols marcados e, no empate total, sorteio (o confronto direto e os cartões ficam de
 * fora). `zones[i]` é a zona da posição i + 1. A sequência aleatória é fixa (`seed`): com os mesmos
 * dados, os números não mudam a cada atualização da página.
 */
export function simulateChances(
  table: Standing[],
  matches: SimMatch[],
  zones: ChanceZone[],
  runs = SIMULATIONS,
  seed = 2026,
): Map<number, TeamProjection> {
  const n = table.length;
  const model = teamModel(table);
  const games = matches
    .filter((m) => model.index.has(m.home) && model.index.has(m.away))
    .map((m) => {
      const h = model.index.get(m.home)!;
      const a = model.index.get(m.away)!;
      return { h, a, hg: m.homeGoals, ag: m.awayGoals, ...expectedGoals(model, h, a, m.remaining) };
    });

  const counts = table.map(() => ({ title: 0, libertadores: 0, sulamericana: 0, relegation: 0 }));
  // Vezes que cada time (linha) terminou em cada posição (coluna).
  const finish = new Float64Array(n * n);
  const random = mulberry32(seed);
  const points = new Float64Array(n);
  const wins = new Float64Array(n);
  const diff = new Float64Array(n);
  const goals = new Float64Array(n);
  const lot = new Float64Array(n);
  const order = Array.from({ length: n }, (_, i) => i);

  for (let run = 0; run < runs; run++) {
    for (let i = 0; i < n; i++) {
      const s = table[i];
      points[i] = s.points;
      wins[i] = s.all.win;
      diff[i] = s.goalsDiff;
      goals[i] = s.all.goals.for;
      lot[i] = random();
    }
    for (const g of games) {
      const hg = g.hg + poisson(g.lh, random);
      const ag = g.ag + poisson(g.la, random);
      goals[g.h] += hg;
      goals[g.a] += ag;
      diff[g.h] += hg - ag;
      diff[g.a] += ag - hg;
      if (hg > ag) {
        points[g.h] += 3;
        wins[g.h]++;
      } else if (ag > hg) {
        points[g.a] += 3;
        wins[g.a]++;
      } else {
        points[g.h]++;
        points[g.a]++;
      }
    }
    order.sort((x, y) => points[y] - points[x] || wins[y] - wins[x] || diff[y] - diff[x] || goals[y] - goals[x] || lot[x] - lot[y]);
    for (let pos = 0; pos < n; pos++) {
      finish[order[pos] * n + pos]++;
      const c = counts[order[pos]];
      if (pos === 0) c.title++;
      const zone = zones[pos];
      if (zone === 'libertadores') c.libertadores++;
      else if (zone === 'sulamericana') c.sulamericana++;
      else if (zone === 'rebaixamento') c.relegation++;
    }
  }

  return new Map(
    table.map((s, i) => [
      s.team.id,
      {
        title: counts[i].title / runs,
        libertadores: counts[i].libertadores / runs,
        sulamericana: counts[i].sulamericana / runs,
        relegation: counts[i].relegation / runs,
        positions: Array.from({ length: n }, (_, pos) => finish[i * n + pos] / runs),
      },
    ]),
  );
}

/** Força de cada time: ataque e defesa em relação à média da liga (gols por jogo), puxados para a média. */
interface TeamModel {
  index: Map<number, number>;
  mu: number;
  attack: number[];
  defense: number[];
}

function teamModel(table: Standing[]): TeamModel {
  const played = table.reduce((t, s) => t + s.all.played, 0);
  const scored = table.reduce((t, s) => t + s.all.goals.for, 0);
  const mu = played ? scored / played : 1.2;
  const strength = (goals: number, games: number) => (goals + PRIOR_GAMES * mu) / ((games + PRIOR_GAMES) * mu);
  return {
    index: new Map(table.map((s, i) => [s.team.id, i])),
    mu,
    attack: table.map((s) => strength(s.all.goals.for, s.all.played)),
    defense: table.map((s) => strength(s.all.goals.against, s.all.played)),
  };
}

/** Gols esperados de cada lado no que falta do jogo (`remaining`: fração do tempo), com o fator casa/fora. */
function expectedGoals(model: TeamModel, h: number, a: number, remaining: number): { lh: number; la: number } {
  const left = Math.min(1, Math.max(0, remaining));
  return {
    lh: model.mu * HOME_FACTOR * model.attack[h] * model.defense[a] * left,
    la: model.mu * AWAY_FACTOR * model.attack[a] * model.defense[h] * left,
  };
}

// Gols a mais que entram na conta exata de um jogo: além disso, a chance é desprezível.
const MAX_GOALS = 12;

/**
 * Chance de vitória do mandante, empate e vitória do visitante num jogo, pelo mesmo modelo das chances do
 * campeonato (força pelos gols feitos e sofridos na temporada, fator casa), calculada na conta (sem sorteio).
 * Jogo em andamento parte do placar atual, com o tempo que falta. `null` se algum time não está na tabela.
 */
export function matchChances(table: Standing[], m: SimMatch): MatchChances | null {
  const model = teamModel(table);
  const h = model.index.get(m.home);
  const a = model.index.get(m.away);
  if (h === undefined || a === undefined) return null;
  const { lh, la } = expectedGoals(model, h, a, m.remaining);
  const ph = poissonTable(lh);
  const pa = poissonTable(la);
  const result = { home: 0, draw: 0, away: 0 };
  for (let i = 0; i < ph.length; i++) {
    for (let j = 0; j < pa.length; j++) {
      const p = ph[i] * pa[j];
      const diff = m.homeGoals + i - (m.awayGoals + j);
      if (diff > 0) result.home += p;
      else if (diff < 0) result.away += p;
      else result.draw += p;
    }
  }
  // O que ficou de fora (mais de MAX_GOALS gols) é dividido na proporção, para somar 100%.
  const total = result.home + result.draw + result.away;
  return { home: result.home / total, draw: result.draw / total, away: result.away / total };
}

/** Chance de 0, 1, 2… gols (até MAX_GOALS) com média `lambda`. */
function poissonTable(lambda: number): number[] {
  const p = [Math.exp(-lambda)];
  for (let k = 1; k <= MAX_GOALS; k++) p.push((p[k - 1] * lambda) / k);
  return p;
}

/** Fração do jogo em andamento que ainda falta (pelo minuto): 1 antes de começar, 0,5 no intervalo. */
export function remainingFraction(f: Fixture): number {
  const { short, elapsed } = f.fixture.status;
  if (NOT_STARTED.has(short)) return 1;
  if (short === 'HT') return 0.5;
  if (!['1H', '2H', 'LIVE'].includes(short)) return 0;
  return Math.max(0, Math.min(1, (90 - (elapsed ?? 0)) / 90));
}

// Jogo que ainda não começou (adiado e sem data também: ainda vai ser disputado).
export const NOT_STARTED = new Set(['NS', 'TBD', 'PST']);

/**
 * O que a simulação da temporada precisa, a partir da classificação da API: a tabela com os encerrados que
 * ela ainda não contou (`finished`, os da temporada) e os jogos que faltam: os em andamento (`live`, com o
 * placar e o tempo que falta) e os que não começaram (`remaining`; os que já estão rolando ou terminaram,
 * mas a lista ainda não sabe, ficam de fora).
 */
export function seasonSimulation(
  standings: Standing[],
  finished: Fixture[] | null,
  live: Fixture[],
  remaining: Fixture[],
): { table: Standing[]; matches: SimMatch[] } {
  const table = liveStandings(standings, [], finished);
  const running = live.filter(isLive);
  const skip = new Set([...running.map((f) => f.fixture.id), ...(finished ?? []).filter((f) => FINISHED.has(f.fixture.status.short)).map((f) => f.fixture.id)]);
  const toMatch = (f: Fixture): SimMatch => ({
    home: f.teams.home.id,
    away: f.teams.away.id,
    homeGoals: f.goals.home ?? 0,
    awayGoals: f.goals.away ?? 0,
    remaining: remainingFraction(f),
  });
  return {
    table,
    matches: [...running.map(toMatch), ...remaining.filter((f) => !skip.has(f.fixture.id) && NOT_STARTED.has(f.fixture.status.short)).map(toMatch)],
  };
}

/** Gols de Poisson com média `lambda` (método de Knuth: médias pequenas, como as de futebol). */
function poisson(lambda: number, random: () => number): number {
  if (lambda <= 0) return 0;
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = random();
  while (p > limit) {
    k++;
    p *= random();
  }
  return k;
}

/** Gerador pseudoaleatório pequeno e rápido, com semente (mesma sequência a cada simulação). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Chance em texto: "0%", "<1%", "37%", ">99%", "100%". */
export function formatChance(p: number): string {
  if (p <= 0) return '0%';
  if (p >= 1) return '100%';
  if (p < 0.005) return '<1%';
  if (p > 0.995) return '>99%';
  return `${Math.round(p * 100)}%`;
}

export type ChanceKey = keyof TeamChances;

export interface ChanceColumn {
  key: ChanceKey;
  label: string;
  short: string;
}

/** Colunas da grade das chances (a grade e o esqueleto dela na página do campeonato usam as mesmas). */
export const CHANCE_COLUMNS: ChanceColumn[] = [
  { key: 'title', label: 'Título', short: 'Tít.' },
  { key: 'libertadores', label: 'Libertadores', short: 'Lib.' },
  { key: 'sulamericana', label: 'Sul-Americana', short: 'Sul.' },
  { key: 'relegation', label: 'Rebaixamento', short: 'Reb.' },
];
