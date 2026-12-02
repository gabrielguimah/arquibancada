import { DurableObject } from 'cloudflare:workers';
import { BROADCASTS_PATH, broadcastsTtl, fetchBroadcasts, validDate } from './broadcasts';
import { keyFor } from './cache-key';
import { GoalPush } from './goal-push';
import { FINISHED as FINISHED_STATUSES, LIVE_STATUSES } from '../../src/app/shared/utils/fixture-status';

export { GoalPush };

const UPSTREAM = 'https://v3.football.api-sports.io';
const BRASILEIRAO = '71';

// Status de jogo em andamento na API-Football.
// Intervalo mínimo entre chamadas à API: ela recusa rajadas, mesmo abaixo do limite por minuto. Com 500 ms
// (no máximo 120 por minuto, abaixo dos 300 do plano), a página inicial com cache frio não espera 1 s por
// chamada.
const MIN_GAP_MS = 500;
// Respostas com cache a partir disto podem ser servidas vencidas enquanto atualizam (ver `get`).
const STALE_MIN_TTL = 60;

// A API-Football limita alguns endereços de saída da Cloudflare (compartilhados com outros clientes).
// As chamadas saem por Durable Objects nestas regiões; se uma for bloqueada, passa para a próxima.
const REGIONS: DurableObjectLocationHint[] = ['eeur', 'apac', 'weur', 'enam', 'wnam', 'sam', 'oc'];
// Região limitada fica de fora só por 15 s: o bloqueio vem e vai em segundos (não é a nossa cota, que segue
// com folga). Com 10 min, numa noite de muitos jogos as 7 regiões eram bloqueadas em sequência e o ao vivo
// congelava até a primeira voltar.
const REGION_COOLDOWN_MS = 15_000;
const MAX_REGION_ATTEMPTS = 4;
// Prazo de cada chamada à API (e à instância da região que a faz). Sem ele, uma chamada que nunca volta
// deixa a atualização daquela chave pendurada para sempre: o placar ao vivo congela.
const UPSTREAM_TIMEOUT_MS = 8000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`sem resposta em ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Ranking de notas: a API não tem um pronto. Sai da soma jogo a jogo dos jogos encerrados (a mesma da
// tabela de jogadores: nota média com peso pelos minutos). Enquanto ela não existe, o Worker percorre as
// páginas de `players` em segundo plano (alarme do Durable Object) e monta pelas médias da temporada.
const TOP_RATED_PATH = 'players/toprated';
const TOP_RATED_TTL = 6 * 3600;
const TOP_RATED_SIZE = 20;
// Sobe quando o formato do ranking muda, para não servir a versão antiga guardada no cache.
const TOP_RATED_VERSION = 3;
const CRAWL_GAP_MS = 2000;
// Só entra no ranking quem jogou ao menos esta fração das partidas do jogador com mais jogos.
const TOP_RATED_MIN_APPEARANCES = 0.5;

// Tabela de jogadores (grade da página de estatísticas): números de cada jogador na temporada, somados
// jogo a jogo dos detalhes dos jogos encerrados (os mesmos da artilharia). Os números da temporada da API
// (páginas de `players`) levam dias para mudar e nem tinham quem estreou na rodada (Andrew, goleiro do
// Flamengo, 90 min em 29/11/2026); ficam só de reserva, enquanto a soma jogo a jogo não fica pronta.
const PLAYER_STATS_PATH = 'players/stats';
const PLAYER_STATS_VERSION = 1;
const PLAYER_TOTALS_VERSION = 1;
// No navegador: o site pega a tabela nova logo depois de acabar um jogo.
const PLAYER_STATS_BROWSER_TTL = 300;
// Jogos de um jogador na temporada (página do jogador): nota, minutos, gols e assistências em cada jogo,
// guardados na mesma montagem da tabela (uma chave só, em listas curtas) e servidos por jogador.
const PLAYER_GAMES_PATH = 'players/games';

// Estatísticas dos times (a API não tem um ranking pronto). A nota média da temporada sai das mesmas
// páginas de `players` do ranking de jogadores; o resto (e a nota das últimas 5) sai dos detalhes de
// cada jogo encerrado, buscados em grupos de 2 rodadas (até 20 jogos por chamada de `fixtures?ids=`).
const TEAM_RATINGS_PATH = 'teams/ratings';
const TEAM_RATINGS_VERSION = 3;
const TEAM_LAST_MATCHES = 5;
const TEAM_STATS_TTL = 3600;
// Grupos fixos de rodadas: a chave do cache de cada grupo só muda quando um jogo dele termina.
const ROUNDS_PER_CALL = 2;

// Artilharia e assistências, somadas dos detalhes de cada jogo encerrado (os mesmos das estatísticas dos
// times, sem chamada a mais). O ranking pronto da API (players/topscorers) leva dias para contar os jogos:
// em 29/11/2026, horas depois dos jogos, ainda não tinha os gols do dia. Este conta o jogo assim que ele
// acaba; o site soma por cima os gols dos jogos rolando (e dos que acabaram e ainda não entraram aqui).
const LEADERS_PATH = 'players/leaders';
const LEADERS_VERSION = 1;
const LEADERS_SIZE = 30;

// Time da rodada (4-3-3): melhores notas da rodada por posição, como o "time da semana" do SofaScore.
const ROUND_TEAM_PATH = 'players/team-of-round';
// Últimos jogos de dois times antes de uma partida (tela da partida).
const TEAM_FORM_PATH = 'teams/form';
// Quantos jogos anteriores de cada time.
const TEAM_FORM_GAMES = 5;
const ROUND_TEAM_VERSION = 2;
// Nome de cada jogador (por id), das páginas de `players` da temporada: com acento e igual em todo o site.
const PLAYER_NAMES_PATH = 'players/names';
const PLAYER_NAMES_VERSION = 1;
// Respostas da API com nomes de jogadores (escalações, eventos, estatísticas, desfalques, artilharia).
const RENAMED_MEMO_SIZE = 100;
const NAMED_KEY_RE = /^(fixtures|injuries|players\/top)/;
// Só entra quem jogou ao menos isto na partida (evita quem entrou no fim com nota alta).
const ROUND_TEAM_MIN_MINUTES = 45;
const ROUND_TEAM_FORMATION: Record<string, number> = { G: 1, D: 4, M: 3, F: 3 };


// Relógio dos jogos ao vivo. A API só informa o minuto, e ele não vira a cada 60 s certinhos (num
// mesmo jogo, minutos de 33 s e de 71 s). O Worker, que vê os dados assim que saem da API, marca cada
// virada de minuto no meio entre a última busca com o minuto anterior e a primeira com o novo, e daí
// tira quando o período teria começado. A estimativa é a mediana das últimas viradas: as irregulares
// da API se compensam, sem o relógio ir se adiantando aos poucos. Vai para o site em
// `fixture.status.clockStart`, para quem abre a página no meio do minuto já ver o relógio acertado.
const CLOCK_RUNNING = new Set(['1H', '2H', 'ET']);
const CLOCK_RUNNING_RE = /"short":\s*"(1H|2H|ET)"/;
// Estimativas de jogos que já acabaram são apagadas depois disso.
const CLOCK_MAX_AGE_MS = 6 * 3600_000;
// Virada vista com buscas mais espaçadas que isso é imprecisa demais para entrar na mediana.
const CLOCK_MAX_GAP_MS = 40_000;
// Quantas viradas recentes entram na mediana.
const CLOCK_SAMPLES = 20;
// A API publica cada virada de minuto com atraso, e o relógio estimado por elas herda esse atraso: no
// Atlético-MG x Corinthians (25/11/2026), ficou uns 30 s atrás do Sofascore (que registra o segundo exato
// do início de cada tempo). Com 30 s de adiantamento, ficou uns 30 s à frente do placar do Google; 20 s
// fica no meio, mais perto do Sofascore (27/11/2026). O site recebe o relógio adiantado nesse tanto.
const CLOCK_LEAD_MS = 20_000;

// Endpoints liberados e por quanto tempo (segundos) cada resposta fica em cache.
// `fixtures` tem TTL dinâmico, calculado a partir dos jogos da resposta.
const ROUTES: Record<string, number | ((body: ApiBody, key: string) => number)> = {
  fixtures: fixturesTtl,
  'fixtures/rounds': 3600,
  'fixtures/headtohead': 6 * 3600,
  standings: 300,
  teams: 24 * 3600,
  'teams/statistics': 3600,
  players: 6 * 3600,
  'players/squads': 24 * 3600,
  'players/topscorers': 3600,
  'players/topassists': 3600,
  'players/topyellowcards': 3600,
  'players/topredcards': 3600,
  injuries: injuriesTtl,
  // Técnicos de um time (com a carreira): muda raramente.
  coachs: 24 * 3600,
  // Transferências de um jogador (aba Carreira da página do jogador): muda raramente.
  transfers: 24 * 3600,
};

interface ApiBody {
  errors?: unknown[] | Record<string, string>;
  paging?: { current: number; total: number };
  response?: Array<{
    fixture?: {
      id?: number;
      timestamp?: number;
      status?: { short?: string; elapsed?: number | null; extra?: number | null; clockStart?: number };
    };
  }>;
}

interface ClockAnchor {
  period: string;
  /** Maior minuto já visto neste período (com acréscimo somado). */
  minute: number;
  /** Última busca à API em que o jogo ainda estava nesse minuto. */
  lastAt: number;
  /** Início do período estimado por cada virada de minuto recente. */
  samples: number[];
  /** Instante (ms) em que o relógio do período marcaria 00:00: a mediana das amostras. */
  start: number;
}

/** Junta o minuto `minute`, visto na busca feita em `at`, à estimativa do relógio. */
function observeClock(anchor: ClockAnchor | undefined, period: string, minute: number, at: number): ClockAnchor {
  // Primeira vez no período: só se sabe que o minuto já começou; fica no início dele até a primeira virada.
  if (!anchor || anchor.period !== period) {
    return { period, minute, lastAt: at, samples: [], start: at - (minute - 1) * 60_000 };
  }
  // Dado mais velho que o já visto (outra lista da API, ainda sem a virada): ignora.
  if (minute < anchor.minute) return anchor;
  if (minute === anchor.minute) return { ...anchor, lastAt: at };

  // Virou o minuto entre `lastAt` e `at`. Só entra na mediana se as buscas foram próximas e virou um só.
  if (minute !== anchor.minute + 1 || at - anchor.lastAt > CLOCK_MAX_GAP_MS) {
    return { ...anchor, minute, lastAt: at };
  }
  const turn = (anchor.lastAt + at) / 2;
  const samples = [...anchor.samples, Math.round(turn - (minute - 1) * 60_000)].slice(-CLOCK_SAMPLES);
  return { period, minute, lastAt: at, samples, start: median(samples) };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Período do relógio; a prorrogação tem um intervalo curto no meio sem mudar o status. */
function clockPeriod(short: string, elapsed: number): string {
  if (short !== 'ET') return short;
  return elapsed > 105 ? 'ET2' : 'ET1';
}

/** Jogo das "Últimas 5" na classificação: id, horário (s), mandante, visitante e placar. */
interface FormMatch {
  id: number;
  t: number;
  h: number;
  a: number;
  hg: number;
  ag: number;
}

interface StandingRow {
  team: { id: number };
  all?: { played?: number };
  formMatches?: FormMatch[];
}

interface FixtureDetail {
  fixture: { id: number; timestamp: number; status: { short: string } };
  league: { round: string };
  teams: { home: TeamRef; away: TeamRef };
  goals: { home: number | null; away: number | null };
  statistics?: Array<{ team: { id: number }; statistics: Array<{ type: string; value: number | string | null }> }>;
  players?: Array<{
    team: { id: number };
    players: Array<{
      player: { id: number; name: string; photo: string };
      statistics: Array<{
        games: { minutes: number | null; rating: string | null; position?: string | null; substitute?: boolean };
        shots?: { total: number | null; on: number | null };
        // `accuracy` aqui é o número de passes certos (texto), não a porcentagem da temporada.
        passes: { total?: number | null; key: number | null; accuracy?: string | number | null };
        tackles: { total: number | null; blocks?: number | null; interceptions: number | null };
        duels?: { total: number | null; won: number | null };
        dribbles: { attempts?: number | null; success: number | null };
        fouls?: { drawn: number | null; committed: number | null };
        penalty: { won?: number | null; scored: number | null; missed?: number | null; saved?: number | null; commited: number | null };
        goals?: { total: number | null; assists: number | null; saves?: number | null };
        cards?: { yellow: number | null; red: number | null };
      }>;
    }>;
  }>;
  events?: Array<{ time: { elapsed: number | null; extra: number | null }; team: { id: number }; type: string; detail: string }>;
}

/** Números de um time em uma partida (ou somados em várias). Os nomes são os do site. */
interface TeamStats {
  goalsFor: number;
  goalsAgainst: number;
  yellowCards: number;
  redCards: number;
  possession: number;
  passesAccurate: number;
  shots: number;
  shotsOnGoal: number;
  dribbles: number;
  tackles: number;
  interceptions: number;
  corners: number;
  fouls: number;
  penaltyGoals: number;
  penaltiesConceded: number;
  cleanSheets: number;
  xg: number;
  keyPasses: number;
}

interface TeamMatch {
  timestamp: number;
  /** O time foi o mandante. */
  home: boolean;
  rating: number | null;
  stats: TeamStats;
}

interface TeamRef {
  id: number;
  name: string;
  logo: string;
}

interface PlayerSeason {
  player: { id: number; name: string; photo: string };
  statistics: Array<{
    team: { id: number; name: string; logo: string };
    league: { id: number };
    games: { appearences: number | null; minutes: number | null; rating: string | null; position?: string | null };
    goals: { total: number | null; assists: number | null; conceded?: number | null; saves?: number | null };
    shots?: { total: number | null; on: number | null };
    passes?: { total: number | null; key: number | null; accuracy: number | null };
    tackles?: { total: number | null; blocks: number | null; interceptions: number | null };
    duels?: { total: number | null; won: number | null };
    dribbles?: { attempts: number | null; success: number | null };
    fouls?: { drawn: number | null; committed: number | null };
    cards?: { yellow: number | null; yellowred: number | null; red: number | null };
    penalty?: { won: number | null; commited: number | null; scored: number | null; missed: number | null; saved: number | null };
  }>;
}

/** Linha da tabela de jogadores: soma dos clubes do jogador no campeonato. */
interface PlayerStatsRow {
  id: number;
  name: string;
  photo: string;
  /** Clube onde o jogador mais jogou no campeonato. */
  team: TeamRef;
  /** G (goleiro), D, M ou F (atacante). */
  position: string | null;
  appearances: number;
  minutes: number;
  /** Média das notas, com peso pelos minutos; `null` sem nota. */
  rating: number | null;
  goals: number;
  assists: number;
  shots: number;
  shotsOn: number;
  passes: number;
  keyPasses: number;
  /** Acerto no passe (%), com peso pelos passes de cada clube; `null` sem passes. */
  passAccuracy: number | null;
  tackles: number;
  interceptions: number;
  blocks: number;
  duels: number;
  duelsWon: number;
  dribbles: number;
  dribblesWon: number;
  foulsDrawn: number;
  foulsCommitted: number;
  yellowCards: number;
  redCards: number;
  penaltiesScored: number;
  penaltiesMissed: number;
  penaltiesWon: number;
  penaltiesCommitted: number;
  saves: number;
  goalsConceded: number;
  penaltiesSaved: number;
}

const POSITIONS: Record<string, string> = { Goalkeeper: 'G', Defender: 'D', Midfielder: 'M', Attacker: 'F' };

/** Junta as linhas do jogador no Brasileirão (uma por clube) numa só. */
function playerStatsRow(item: PlayerSeason, stats: PlayerSeason['statistics']): PlayerStatsRow {
  const sum = (pick: (s: PlayerSeason['statistics'][number]) => number | null | undefined) =>
    stats.reduce((total, s) => total + (pick(s) ?? 0), 0);
  const main = [...stats].sort((a, b) => (b.games.minutes ?? 0) - (a.games.minutes ?? 0))[0];

  const rated = stats.filter((s) => s.games.rating && s.games.minutes);
  const ratedMinutes = rated.reduce((t, s) => t + (s.games.minutes ?? 0), 0);
  const passes = sum((s) => s.passes?.total);
  const withAccuracy = stats.filter((s) => s.passes?.total && s.passes.accuracy != null);
  const accuracyPasses = withAccuracy.reduce((t, s) => t + (s.passes?.total ?? 0), 0);

  return {
    id: item.player.id,
    name: playerName(item.player),
    photo: item.player.photo,
    team: { id: main.team.id, name: main.team.name, logo: main.team.logo },
    position: POSITIONS[main.games.position ?? ''] ?? null,
    appearances: sum((s) => s.games.appearences),
    minutes: sum((s) => s.games.minutes),
    rating: ratedMinutes
      ? round2(rated.reduce((t, s) => t + Number(s.games.rating) * (s.games.minutes ?? 0), 0) / ratedMinutes)
      : null,
    goals: sum((s) => s.goals.total),
    assists: sum((s) => s.goals.assists),
    shots: sum((s) => s.shots?.total),
    shotsOn: sum((s) => s.shots?.on),
    passes,
    keyPasses: sum((s) => s.passes?.key),
    passAccuracy: accuracyPasses
      ? Math.round(withAccuracy.reduce((t, s) => t + (s.passes?.accuracy ?? 0) * (s.passes?.total ?? 0), 0) / accuracyPasses)
      : null,
    tackles: sum((s) => s.tackles?.total),
    interceptions: sum((s) => s.tackles?.interceptions),
    blocks: sum((s) => s.tackles?.blocks),
    duels: sum((s) => s.duels?.total),
    duelsWon: sum((s) => s.duels?.won),
    dribbles: sum((s) => s.dribbles?.attempts),
    dribblesWon: sum((s) => s.dribbles?.success),
    foulsDrawn: sum((s) => s.fouls?.drawn),
    foulsCommitted: sum((s) => s.fouls?.committed),
    yellowCards: sum((s) => s.cards?.yellow),
    redCards: sum((s) => (s.cards?.red ?? 0) + (s.cards?.yellowred ?? 0)),
    penaltiesScored: sum((s) => s.penalty?.scored),
    penaltiesMissed: sum((s) => s.penalty?.missed),
    penaltiesWon: sum((s) => s.penalty?.won),
    penaltiesCommitted: sum((s) => s.penalty?.commited),
    saves: sum((s) => s.goals.saves),
    goalsConceded: sum((s) => s.goals.conceded),
    penaltiesSaved: sum((s) => s.penalty?.saved),
  };
}

interface UpstreamResponse {
  ok: boolean;
  text: string;
  rateLimited: boolean;
  remaining: number | null;
  minuteLimit: number | null;
  minuteRemaining: number | null;
}

interface CacheEntry {
  body: string;
  fetchedAt: number;
  ttl: number;
}

interface CacheResult {
  body: string;
  status: 'HIT' | 'MISS' | 'STALE';
  age: number;
  ttl: number;
}

interface CacheError {
  error: string;
  httpStatus: number;
}

function fixturesTtl(body: ApiBody, key: string): number {
  const fixtures = body.response ?? [];
  // Jogos pedidos por id, todos encerrados há mais de 3 h: não mudam mais.
  const byId = /[?&]ids?=/.test(key);
  const settled = fixtures.every(
    (f) => FINISHED_STATUSES.has(f.fixture?.status?.short ?? '') && Date.now() / 1000 - (f.fixture?.timestamp ?? 0) > 3 * 3600,
  );
  if (byId && fixtures.length && settled) return 7 * 24 * 3600;
  // Último jogo de um time (técnico atual): só muda quando o time joga de novo.
  if (/[?&]last=/.test(key) && fixtures.length && settled) return 6 * 3600;
  const now = Date.now() / 1000;
  const live = fixtures.some((f) => LIVE_STATUSES.has(f.fixture?.status?.short ?? ''));
  const startsWithin = (seconds: number) =>
    fixtures.some((f) => {
      const t = f.fixture?.timestamp ?? 0;
      return f.fixture?.status?.short === 'NS' && t - now < seconds && t - now > -3600;
    });
  // Busca por id é a fonte dos jogos ao vivo do site (placar, relógio, gols): 15 s com jogo rolando
  // ou começando em até 10 min, para pegar o apito inicial na hora.
  if (byId && (live || startsWithin(10 * 60))) return 15;
  // Listas (rodada, dia): só dizem quais jogos existem e o horário; o ao vivo vem da busca por id.
  if (live || startsWithin(2 * 3600)) return 60;
  return 600;
}

/**
 * Desfalques (lesionados e suspensos) de uma partida: a lista muda até perto do jogo, então 30 min;
 * de jogo já passado (mais de 3 h do início), não muda mais.
 */
function injuriesTtl(body: ApiBody): number {
  const items = body.response ?? [];
  const past = items.length > 0 && items.every((i) => Date.now() / 1000 - (i.fixture?.timestamp ?? 0) > 3 * 3600);
  return past ? 7 * 24 * 3600 : 1800;
}

function hasErrors(body: ApiBody): boolean {
  const e = body.errors;
  return Array.isArray(e) ? e.length > 0 : !!e && Object.keys(e).length > 0;
}

function numberHeader(res: Response, name: string): number | null {
  const value = res.headers.get(name);
  return value === null || value === '' ? null : Number(value);
}

function teamSeasonKey(season: string): string {
  return `${TEAM_RATINGS_PATH}/season?league=${BRASILEIRAO}&season=${season}&v=${TEAM_RATINGS_VERSION}`;
}

/** Lista de jogos encerrados da temporada: a mesma chave que o site usa (classificação ao vivo). */
function seasonFinishedKey(season: string): string {
  return `fixtures?league=${BRASILEIRAO}&season=${season}&status=FT-AET-PEN`;
}

function playerTotalsKey(season: string): string {
  return `${PLAYER_STATS_PATH}/games?league=${BRASILEIRAO}&season=${season}&v=${PLAYER_TOTALS_VERSION}`;
}

function playerGamesKey(season: string): string {
  return `${PLAYER_GAMES_PATH}?league=${BRASILEIRAO}&season=${season}&v=${PLAYER_TOTALS_VERSION}`;
}

function leadersKey(season: string): string {
  return `${LEADERS_PATH}?league=${BRASILEIRAO}&season=${season}&v=${LEADERS_VERSION}`;
}

/** Números de um jogador somados jogo a jogo (tabela de jogadores, artilharia e assistências). */
interface PlayerTotals {
  player: { id: number; name: string; photo: string };
  /** Time do jogo mais recente (quem trocou de clube no campeonato aparece no atual). */
  team: TeamRef;
  lastPlayed: number;
  /** Jogos em cada posição (G, D, M, F): a posição do jogador é a mais frequente. */
  positions: Record<string, number>;
  games: number;
  minutes: number;
  /** Soma de nota × minutos e os minutos com nota (média com peso pelos minutos). */
  ratingSum: number;
  ratedMinutes: number;
  goals: number;
  assists: number;
  penalties: number;
  shots: number;
  shotsOn: number;
  passes: number;
  passesAccurate: number;
  keyPasses: number;
  tackles: number;
  interceptions: number;
  blocks: number;
  duels: number;
  duelsWon: number;
  dribbles: number;
  dribblesWon: number;
  foulsDrawn: number;
  foulsCommitted: number;
  yellowCards: number;
  redCards: number;
  penaltiesMissed: number;
  penaltiesWon: number;
  penaltiesCommitted: number;
  saves: number;
  goalsConceded: number;
  penaltiesSaved: number;
}

/**
 * Soma os números de cada jogador de um jogo encerrado (quem entrou em campo). Os gols sofridos do
 * goleiro não vêm no jogo (`conceded` nulo): saem dos gols do adversário (o time do lance é quem fez o
 * gol, também no gol contra). Sem troca de goleiro, todos são do titular; com troca, o titular fica com os
 * do minuto em que saiu para trás (o minuto do lance, sem os acréscimos: 45+2 ainda é dele) e quem entrou,
 * com os de depois.
 */
function addPlayerTotals(totals: Map<number, PlayerTotals>, f: FixtureDetail) {
  const goalsAgainst = (teamId: number) =>
    (f.events ?? []).filter((e) => e.type === 'Goal' && e.detail !== 'Missed Penalty' && e.team.id !== teamId).map((e) => e.time.elapsed ?? 0);
  for (const side of f.players ?? []) {
    const team = side.team.id === f.teams.home.id ? f.teams.home : f.teams.away;
    const against = goalsAgainst(team.id);
    const starterKeeper = side.players.find((p) => p.statistics[0]?.games.position === 'G' && !p.statistics[0].games.substitute);
    const keeperOut = starterKeeper?.statistics[0].games.minutes ?? 0;
    const keeperChanged = side.players.some(
      (p) => p.statistics[0]?.games.position === 'G' && p.statistics[0].games.substitute && (p.statistics[0].games.minutes ?? 0) > 0,
    );
    for (const p of side.players) {
      const stat = p.statistics[0];
      const minutes = stat?.games.minutes ?? 0;
      if (!stat || minutes <= 0) continue;
      const t =
        totals.get(p.player.id) ??
        ({
          player: { id: p.player.id, name: playerName(p.player), photo: p.player.photo },
          team: { id: team.id, name: team.name, logo: team.logo },
          lastPlayed: 0,
          positions: {},
          ...Object.fromEntries(PLAYER_TOTAL_FIELDS.map((k) => [k, 0])),
        } as PlayerTotals);
      const rating = Number(stat.games.rating);
      const position = stat.games.position ?? '';
      t.positions[position] = (t.positions[position] ?? 0) + 1;
      t.games += 1;
      t.minutes += minutes;
      if (rating > 0) {
        t.ratingSum += rating * minutes;
        t.ratedMinutes += minutes;
      }
      t.goals += stat.goals?.total ?? 0;
      t.assists += stat.goals?.assists ?? 0;
      t.penalties += stat.penalty.scored ?? 0;
      t.shots += stat.shots?.total ?? 0;
      t.shotsOn += stat.shots?.on ?? 0;
      t.passes += stat.passes.total ?? 0;
      t.passesAccurate += Number(stat.passes.accuracy ?? 0) || 0;
      t.keyPasses += stat.passes.key ?? 0;
      t.tackles += stat.tackles.total ?? 0;
      t.interceptions += stat.tackles.interceptions ?? 0;
      t.blocks += stat.tackles.blocks ?? 0;
      t.duels += stat.duels?.total ?? 0;
      t.duelsWon += stat.duels?.won ?? 0;
      t.dribbles += stat.dribbles.attempts ?? 0;
      t.dribblesWon += stat.dribbles.success ?? 0;
      t.foulsDrawn += stat.fouls?.drawn ?? 0;
      t.foulsCommitted += stat.fouls?.committed ?? 0;
      t.yellowCards += stat.cards?.yellow ?? 0;
      t.redCards += stat.cards?.red ?? 0;
      t.penaltiesMissed += stat.penalty.missed ?? 0;
      t.penaltiesWon += stat.penalty.won ?? 0;
      t.penaltiesCommitted += stat.penalty.commited ?? 0;
      t.saves += stat.goals?.saves ?? 0;
      t.penaltiesSaved += stat.penalty.saved ?? 0;
      if (position === 'G') {
        const onPitch = stat.games.substitute ? (m: number) => m > keeperOut : (m: number) => !keeperChanged || m <= keeperOut;
        t.goalsConceded += against.filter(onPitch).length;
      }
      if (f.fixture.timestamp > t.lastPlayed) {
        t.lastPlayed = f.fixture.timestamp;
        t.team = { id: team.id, name: team.name, logo: team.logo };
      }
      totals.set(p.player.id, t);
    }
  }
}

/**
 * Jogos guardados para a página do jogador, em listas (a chave tem os ~370 jogos de ~740 jogadores):
 * `games` por id do jogo: [horário, rodada, mandante, visitante, gols do mandante, do visitante];
 * `players` por id do jogador: [jogo, time, minutos, nota (0 sem nota), gols, assistências, amarelos,
 * vermelhos, entrou do banco (1/0), posição].
 */
interface GameLogStore {
  fixtures: number;
  games: Record<number, [number, number, number, number, number, number]>;
  teams: Record<number, TeamRef>;
  players: Record<number, Array<[number, number, number, number, number, number, number, number, number, string]>>;
}

/** Guarda o jogo e a linha de cada jogador que entrou em campo nele. */
function addGameLog(store: GameLogStore, f: FixtureDetail) {
  store.games[f.fixture.id] = [
    f.fixture.timestamp,
    roundNumber(f.league.round),
    f.teams.home.id,
    f.teams.away.id,
    f.goals.home ?? 0,
    f.goals.away ?? 0,
  ];
  for (const team of [f.teams.home, f.teams.away]) store.teams[team.id] = { id: team.id, name: team.name, logo: team.logo };
  for (const side of f.players ?? []) {
    for (const p of side.players) {
      const stat = p.statistics[0];
      const minutes = stat?.games.minutes ?? 0;
      if (!stat || minutes <= 0) continue;
      (store.players[p.player.id] ??= []).push([
        f.fixture.id,
        side.team.id,
        minutes,
        Number(stat.games.rating) || 0,
        stat.goals?.total ?? 0,
        stat.goals?.assists ?? 0,
        stat.cards?.yellow ?? 0,
        stat.cards?.red ?? 0,
        stat.games.substitute ? 1 : 0,
        stat.games.position ?? '',
      ]);
    }
  }
}

/** Campos numéricos somados de PlayerTotals (começam em 0). */
const PLAYER_TOTAL_FIELDS = [
  'games', 'minutes', 'ratingSum', 'ratedMinutes', 'goals', 'assists', 'penalties', 'shots', 'shotsOn', 'passes',
  'passesAccurate', 'keyPasses', 'tackles', 'interceptions', 'blocks', 'duels', 'duelsWon', 'dribbles', 'dribblesWon',
  'foulsDrawn', 'foulsCommitted', 'yellowCards', 'redCards', 'penaltiesMissed', 'penaltiesWon', 'penaltiesCommitted',
  'saves', 'goalsConceded', 'penaltiesSaved',
] as const;

/** Linha da tabela de jogadores a partir da soma jogo a jogo (o mesmo formato da montada da temporada). */
function totalsRow(t: PlayerTotals): PlayerStatsRow {
  const position = Object.entries(t.positions).sort((a, b) => b[1] - a[1])[0]?.[0];
  return {
    id: t.player.id,
    name: t.player.name,
    photo: t.player.photo,
    team: t.team,
    position: position && 'GDMF'.includes(position) ? position : null,
    appearances: t.games,
    minutes: t.minutes,
    rating: t.ratedMinutes ? round2(t.ratingSum / t.ratedMinutes) : null,
    goals: t.goals,
    assists: t.assists,
    shots: t.shots,
    shotsOn: t.shotsOn,
    passes: t.passes,
    keyPasses: t.keyPasses,
    passAccuracy: t.passes ? Math.round((t.passesAccurate / t.passes) * 100) : null,
    tackles: t.tackles,
    interceptions: t.interceptions,
    blocks: t.blocks,
    duels: t.duels,
    duelsWon: t.duelsWon,
    dribbles: t.dribbles,
    dribblesWon: t.dribblesWon,
    foulsDrawn: t.foulsDrawn,
    foulsCommitted: t.foulsCommitted,
    yellowCards: t.yellowCards,
    redCards: t.redCards,
    penaltiesScored: t.penalties,
    penaltiesMissed: t.penaltiesMissed,
    penaltiesWon: t.penaltiesWon,
    penaltiesCommitted: t.penaltiesCommitted,
    saves: t.saves,
    goalsConceded: t.goalsConceded,
    penaltiesSaved: t.penaltiesSaved,
  };
}

/**
 * Ranking no mesmo formato de `players/topscorers` (o site lê os dois do mesmo jeito). Empate: quem
 * jogou menos minutos fica na frente, como no ranking da API.
 */
function leaderRanking(totals: PlayerTotals[], value: (t: PlayerTotals) => number) {
  return totals
    .filter((t) => value(t) > 0)
    .sort((a, b) => value(b) - value(a) || a.minutes - b.minutes || a.player.name.localeCompare(b.player.name))
    .slice(0, LEADERS_SIZE)
    .map((t) => ({
      player: t.player,
      statistics: [
        {
          team: t.team,
          games: { appearences: t.games, minutes: t.minutes, rating: null },
          goals: { total: t.goals, assists: t.assists },
          penalty: { scored: t.penalties },
        },
      ],
    }));
}

function teamStatsKey(season: string): string {
  return `${TEAM_RATINGS_PATH}/stats?league=${BRASILEIRAO}&season=${season}&v=${TEAM_RATINGS_VERSION}`;
}

function roundNumber(round: string): number {
  return Number(round.match(/(\d+)$/)?.[1] ?? 0);
}

/** Lê os números de um time num jogo: estatísticas do time + soma das dos jogadores. */
function matchStats(f: FixtureDetail, teamId: number): TeamMatch {
  const home = f.teams.home.id === teamId;
  const goalsFor = (home ? f.goals.home : f.goals.away) ?? 0;
  const goalsAgainst = (home ? f.goals.away : f.goals.home) ?? 0;
  const teamStat = (type: string) => {
    const v = f.statistics?.find((t) => t.team.id === teamId)?.statistics.find((s) => s.type === type)?.value;
    return typeof v === 'string' ? parseFloat(v) || 0 : (v ?? 0);
  };

  let weighted = 0;
  let minutes = 0;
  const sum = { keyPasses: 0, tackles: 0, interceptions: 0, dribbles: 0, penaltyGoals: 0, penaltiesConceded: 0 };
  for (const p of f.players?.find((t) => t.team.id === teamId)?.players ?? []) {
    const st = p.statistics[0];
    if (!st) continue;
    // Nota do time no jogo: notas de quem entrou em campo, com peso pelos minutos.
    if (st.games.rating && st.games.minutes) {
      weighted += Number(st.games.rating) * st.games.minutes;
      minutes += st.games.minutes;
    }
    sum.keyPasses += st.passes.key ?? 0;
    sum.tackles += st.tackles.total ?? 0;
    sum.interceptions += st.tackles.interceptions ?? 0;
    sum.dribbles += st.dribbles.success ?? 0;
    sum.penaltyGoals += st.penalty.scored ?? 0;
    sum.penaltiesConceded += st.penalty.commited ?? 0;
  }

  return {
    timestamp: f.fixture.timestamp,
    home,
    rating: minutes ? weighted / minutes : null,
    stats: {
      goalsFor,
      goalsAgainst,
      yellowCards: teamStat('Yellow Cards'),
      redCards: teamStat('Red Cards'),
      possession: teamStat('Ball Possession'),
      passesAccurate: teamStat('Passes accurate'),
      shots: teamStat('Total Shots'),
      shotsOnGoal: teamStat('Shots on Goal'),
      corners: teamStat('Corner Kicks'),
      fouls: teamStat('Fouls'),
      xg: teamStat('expected_goals'),
      cleanSheets: goalsAgainst === 0 ? 1 : 0,
      ...sum,
    },
  };
}

/** Soma os jogos; posse de bola é média, e xG fica com 2 casas. */
function aggregate(matches: TeamMatch[]): TeamStats {
  const total = {} as TeamStats;
  for (const m of matches) {
    for (const [k, v] of Object.entries(m.stats) as Array<[keyof TeamStats, number]>) total[k] = (total[k] ?? 0) + v;
  }
  if (matches.length) total.possession = Math.round((total.possession / matches.length) * 10) / 10;
  total.xg = round2(total.xg ?? 0);
  return total;
}

interface RoundCandidate {
  player: { id: number; name: string; photo: string };
  team: TeamRef;
  rating: number;
  minutes: number;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  result: 'W' | 'D' | 'L';
}

const RESULT_ORDER = { W: 2, D: 1, L: 0 };

/**
 * Ordem do time da rodada (e do melhor da rodada, no site): nota (duas casas), gols + assistências,
 * resultado do time, menos minutos (mesma nota em menos tempo) e menos cartões.
 */
function compareRoundPlayers(a: RoundCandidate, b: RoundCandidate): number {
  return (
    b.rating - a.rating ||
    b.goals + b.assists - (a.goals + a.assists) ||
    RESULT_ORDER[b.result] - RESULT_ORDER[a.result] ||
    a.minutes - b.minutes ||
    a.yellowCards + a.redCards * 2 - (b.yellowCards + b.redCards * 2)
  );
}

/** Rodada pedida em `players/team-of-round?round=...`, no formato da API ("Regular Season - 36"). */
/** `teams=ID,ID` (dois times) e `before` (horário da partida, em segundos). */
function teamFormParams(url: URL): { teams: number[]; before: number } {
  const teams = (url.searchParams.get('teams') ?? '').split(',').map(Number);
  const before = Number(url.searchParams.get('before'));
  if (teams.length !== 2 || !teams.every((t) => Number.isInteger(t) && t > 0) || !Number.isInteger(before) || before <= 0) {
    throw new HttpError(400, 'Parâmetros inválidos');
  }
  return { teams, before };
}

function roundParam(url: URL): string {
  const round = url.searchParams.get('round') ?? '';
  if (!/^Regular Season - \d{1,2}$/.test(round)) throw new HttpError(400, 'Rodada inválida');
  return round;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function playerStatsKey(season: string): string {
  return `${PLAYER_STATS_PATH}?league=${BRASILEIRAO}&season=${season}&v=${PLAYER_STATS_VERSION}`;
}

/** Ranking de notas somado jogo a jogo (ver TOP_RATED_PATH); o outro, da temporada da API, fica de reserva. */
function gameTopRatedKey(season: string): string {
  return `${TOP_RATED_PATH}/games?league=${BRASILEIRAO}&season=${season}&v=${PLAYER_TOTALS_VERSION}`;
}

function topRatedKey(season: string): string {
  return `${TOP_RATED_PATH}?league=${BRASILEIRAO}&season=${season}&v=${TOP_RATED_VERSION}`;
}

function playerNamesKey(season: string): string {
  return `${PLAYER_NAMES_PATH}?league=${BRASILEIRAO}&season=${season}&v=${PLAYER_NAMES_VERSION}`;
}

/**
 * Nomes com grafia errada no próprio cadastro da API (ex.: "Jája Silva"). Vale em todo o site: tabelas,
 * escalações, eventos, desfalques e avisos de gol.
 */
const PLAYER_NAME_FIXES = new Map<number, string>([[54894, 'Jajá']]);

function playerName(player: { id: number; name: string }): string {
  return PLAYER_NAME_FIXES.get(player.id) ?? player.name;
}

/**
 * Troca o nome de cada jogador da resposta pelo do cadastro: cada endpoint da API escreve de um jeito
 * (desfalques sem acento, eventos com o nome completo, escalações abreviadas). Vale para todo objeto
 * `player` ou `assist` (quem deu o passe, ou quem entrou na substituição) com id conhecido.
 */
function renamePlayers(value: unknown, names: Map<number, string>) {
  if (Array.isArray(value)) {
    for (const item of value) renamePlayers(item, names);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if ((key === 'player' || key === 'assist') && child && typeof child === 'object' && !Array.isArray(child)) {
      const ref = child as { id?: unknown; name?: unknown };
      const name = typeof ref.id === 'number' ? names.get(ref.id) : undefined;
      if (name && typeof ref.name === 'string') ref.name = name;
    }
    if (child && typeof child === 'object') renamePlayers(child, names);
  }
}

function playersPageKey(season: string, page: number): string {
  return `players?league=${BRASILEIRAO}&page=${page}&season=${season}`;
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * A instância "global" coordena todas as chamadas à API-Football: guarda o cache,
 * evita chamadas duplicadas simultâneas e conta a cota diária. As instâncias "fetch-<região>"
 * só executam a chamada (`upstream`), para que ela saia por endereços daquela região.
 */
export class ApiCache extends DurableObject<Env> {
  private memory = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<CacheResult | CacheError>>();
  // Regiões bloqueadas pela API, com o instante em que podem ser tentadas de novo.
  private regionCooldown = new Map<DurableObjectLocationHint, number>();
  private lastRegion: DurableObjectLocationHint | null = null;
  // Jogos encerrados da temporada por time, montados da lista em cache (refeitos quando ela muda).
  private formSource: { fetchedAt: number; byTeam: Map<number, FormMatch[]>; teams: Map<number, TeamRef> } | null = null;
  // Última falha ao buscar na API (região e resposta), para diagnóstico em /status.
  private lastFailure: { at: string; region: string; text: string } | null = null;
  // Alarme da varredura do ranking de notas em execução.
  private crawling = false;
  // Montagem das estatísticas dos times em andamento (uma por vez).
  private teamStatsBuild: Promise<void> | null = null;
  // Quantos jogos encerrados há na última lista lida (para notar um jogo que acabou).
  private finishedCount: { body: string; count: number } | null = null;
  private renamed = new Map<string, { source: string; names: Map<number, string>; body: string }>();
  /**
   * Última tabela de jogadores entregue (com os nomes do cadastro) e o número de jogos dela: sem isto, cada
   * pedido lia os ~470 kB duas vezes e montava o texto de novo, e os outros pedidos esperavam na fila.
   */
  private statsMemo: { source: string; names: Map<number, string> | null; fixtures: number; body: string } | null = null;
  private namesSource: { fetchedAt: number; names: Map<number, string> } | null = null;
  private ratingsSource: { fetchedAt: number; ratings: Record<string, number> | null } | null = null;
  /** Jogos dos jogadores já lidos da chave (ver playerGames), para não ler o JSON grande a cada pedido. */
  private gameLogSource: { fetchedAt: number; store: GameLogStore } | null = null;
  // Fila que espaça as chamadas à API em MIN_GAP_MS.
  private queue: Promise<void> = Promise.resolve();
  private lastCallAt = 0;
  // Últimos cabeçalhos de limite por minuto recebidos, para diagnóstico em /status.
  private minuteRate: { limit: number | null; remaining: number | null } = { limit: null, remaining: null };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, body TEXT NOT NULL, fetched_at INTEGER NOT NULL, ttl INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS quota (day TEXT PRIMARY KEY, used INTEGER NOT NULL, remaining INTEGER);
        DROP TABLE IF EXISTS clock;
        CREATE TABLE IF NOT EXISTS live_clock (fixture INTEGER PRIMARY KEY, anchor TEXT NOT NULL, start INTEGER NOT NULL);
      `);
    });
  }

  async get(key: string): Promise<CacheResult | CacheError> {
    const entry = this.read(key);
    const age = entry ? Math.floor((Date.now() - entry.fetchedAt) / 1000) : 0;
    if (entry && age < entry.ttl) return { body: entry.body, status: 'HIT', age, ttl: entry.ttl };

    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.refresh(key, entry).finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    // Vencida há pouco (até mais um TTL): responde na hora com a cópia e atualiza em segundo plano, para
    // ninguém esperar a fila da API. A próxima busca (o site atualiza sozinho) já pega a nova. Não vale
    // para o ao vivo (TTL curto): placar e gols atrasariam mais um ciclo.
    if (entry && entry.ttl >= STALE_MIN_TTL && age < entry.ttl * 2) {
      pending.catch(() => undefined);
      return { body: entry.body, status: 'STALE', age, ttl: entry.ttl };
    }
    return pending;
  }

  /** O que o site recebe: a resposta em cache e, nos jogos com bola rolando, o início estimado do relógio. */
  async serve(key: string): Promise<CacheResult | CacheError> {
    const result = await this.get(key);
    if ('error' in result) return result;
    if (key.startsWith('standings?')) return this.withFormMatches(result);
    const clock = key.startsWith('fixtures?') && CLOCK_RUNNING_RE.test(result.body);
    const names = this.namesFor(key, result.body);
    if (!clock && !names) return result;
    // Sem relógio, a troca de nomes só muda quando a resposta (ou o cadastro) muda: guarda a última.
    const memo = this.renamed.get(key);
    if (!clock && memo && memo.source === result.body && memo.names === names) return { ...result, body: memo.body };
    const body: ApiBody = JSON.parse(result.body);
    if (clock) {
      for (const { fixture: f } of body.response ?? []) {
        const short = f?.status?.short ?? '';
        if (!f?.id || !f.status || !CLOCK_RUNNING.has(short) || f.status.elapsed == null) continue;
        const anchor = this.clockAnchor(f.id);
        // A resposta em cache pode ser de antes de o período mudar: só vale a estimativa do mesmo período.
        if (anchor?.period === clockPeriod(short, f.status.elapsed)) f.status.clockStart = anchor.start - CLOCK_LEAD_MS;
      }
    }
    if (names) renamePlayers(body, names);
    const renamed = JSON.stringify(body);
    if (!clock && names) {
      if (this.renamed.size >= RENAMED_MEMO_SIZE) this.renamed.delete(this.renamed.keys().next().value!);
      this.renamed.set(key, { source: result.body, names, body: renamed });
    }
    return { ...result, body: renamed };
  }

  /** Como `get`, com os nomes dos jogadores padronizados (avisos de gol: sem o relógio estimado). */
  async getNamed(key: string): Promise<CacheResult | CacheError> {
    const result = await this.get(key);
    if ('error' in result) return result;
    const names = this.namesFor(key, result.body);
    if (!names) return result;
    const body = JSON.parse(result.body) as unknown;
    renamePlayers(body, names);
    return { ...result, body: JSON.stringify(body) };
  }

  /** Nomes do cadastro, se a resposta tem jogadores (e se os nomes já foram montados). */
  private namesFor(key: string, body: string): Map<number, string> | null {
    return NAMED_KEY_RE.test(key) && body.includes('"player"') ? this.playerNames() : null;
  }

  /**
   * Nome de cada jogador da temporada, por id. Montado junto com o ranking de notas (ao fim da varredura
   * das páginas de `players`); na primeira vez, das páginas já em cache. `null` enquanto não há páginas.
   */
  private playerNames(): Map<number, string> | null {
    let entry = this.read(playerNamesKey(this.env.SEASON));
    if (!entry) {
      const pages = this.cachedPlayerPages();
      if (!pages) return null;
      this.buildPlayerNames(pages);
      entry = this.read(playerNamesKey(this.env.SEASON));
      if (!entry) return null;
    }
    if (this.namesSource?.fetchedAt !== entry.fetchedAt) {
      const names = new Map(Object.entries(JSON.parse(entry.body) as Record<string, string>).map(([id, name]) => [Number(id), name]));
      this.namesSource = { fetchedAt: entry.fetchedAt, names };
    }
    return this.namesSource.names;
  }

  private buildPlayerNames(pages: number) {
    const names: Record<number, string> = {};
    for (let page = 1; page <= pages; page++) {
      const entry = this.read(playersPageKey(this.env.SEASON, page));
      if (!entry) continue;
      for (const item of (JSON.parse(entry.body) as { response: PlayerSeason[] }).response) {
        if (item.player.id && item.player.name) names[item.player.id] = playerName(item.player);
      }
    }
    if (Object.keys(names).length) this.store(playerNamesKey(this.env.SEASON), JSON.stringify(names), TOP_RATED_TTL);
  }

  status() {
    const row = this.ctx.storage.sql
      .exec<{ used: number; remaining: number | null }>('SELECT used, remaining FROM quota WHERE day = ?', utcDay())
      .toArray()[0];
    return { day: utcDay(), used: row?.used ?? 0, limit: Number(this.env.DAILY_LIMIT), apiRemaining: row?.remaining ?? null, minuteRate: this.minuteRate, region: this.lastRegion,
      cooldowns: Object.fromEntries([...this.regionCooldown].filter(([, until]) => until > Date.now()).map(([r, until]) => [r, Math.round((until - Date.now()) / 1000)])),
      lastFailure: this.lastFailure };
  }

  private async refresh(key: string, stale: CacheEntry | undefined): Promise<CacheResult | CacheError> {
    const staleResult = (): CacheResult | null =>
      stale ? { body: stale.body, status: 'STALE', age: Math.floor((Date.now() - stale.fetchedAt) / 1000), ttl: stale.ttl } : null;

    const regions = REGIONS.filter((r) => (this.regionCooldown.get(r) ?? 0) < Date.now()).slice(0, MAX_REGION_ATTEMPTS);
    if (regions.length === 0) {
      return staleResult() ?? { httpStatus: 429, error: 'API temporariamente indisponível, tente em instantes' };
    }

    let res: UpstreamResponse | null = null;
    for (const region of regions) {
      if (this.status().used >= Number(this.env.DAILY_LIMIT)) {
        return staleResult() ?? { httpStatus: 503, error: 'Cota diária esgotada' };
      }
      await this.waitTurn();
      this.countRequest(null);
      try {
        // Com prazo: uma chamada que nunca volta prenderia esta atualização (e todos que esperam por ela).
        res = await withTimeout(
          this.env.API_CACHE.get(this.env.API_CACHE.idFromName(`fetch-${region}`), { locationHint: region }).upstream(key),
          UPSTREAM_TIMEOUT_MS + 2000,
        );
      } catch (err) {
        // Falha na instância da região (ou na rede dela): tenta a próxima.
        console.error(`upstream ${region} falhou`, err);
        this.lastFailure = { at: new Date().toISOString(), region, text: String(err).slice(0, 300) };
        this.regionCooldown.set(region, Date.now() + 60_000);
        res = null;
        continue;
      }
      if (res.remaining !== null) this.countRequest(res.remaining, false);
      this.minuteRate = { limit: res.minuteLimit, remaining: res.minuteRemaining };
      this.lastRegion = region;
      if (!res.rateLimited) break;
      console.warn(`upstream ${region} limitado: ${key}`, res.text.slice(0, 300));
      this.lastFailure = { at: new Date().toISOString(), region, text: res.text.slice(0, 300) };
      this.regionCooldown.set(region, Date.now() + REGION_COOLDOWN_MS);
    }

    if (!res || !res.ok) {
      console.warn(`upstream sem sucesso: ${key}`, res ? res.text.slice(0, 300) : 'todas as regiões falharam');
      return staleResult() ?? { httpStatus: res?.rateLimited ? 429 : 502, error: res?.text ?? 'Falha ao acessar a API' };
    }
    const text = res.text;
    const body: ApiBody = JSON.parse(text);

    const route = ROUTES[key.split('?')[0]];
    const ttl = typeof route === 'function' ? route(body, key) : route;
    this.store(key, text, ttl);
    if (key.startsWith('fixtures?')) this.observeClocks(body, Date.now());
    return { body: text, status: 'MISS', age: 0, ttl };
  }

  /**
   * Classificação com os jogos das "Últimas 5" de cada time (`formMatches`, o mais recente primeiro, como
   * `form`): data, mandante, visitante e placar, para o site mostrar ao passar o mouse. Vêm da lista de
   * jogos encerrados da temporada, a mesma do site, e só do que já está em cache: a classificação não
   * espera por ela. Vencida ou ausente, é buscada em segundo plano e entra numa próxima resposta.
   */
  private withFormMatches(result: CacheResult): CacheResult {
    const entry = this.read(seasonFinishedKey(this.env.SEASON));
    if (!entry || Date.now() - entry.fetchedAt >= entry.ttl * 1000) void this.get(seasonFinishedKey(this.env.SEASON)).catch(() => undefined);
    if (!entry) return result;
    const { byTeam } = this.formFrom(entry);
    const body = JSON.parse(result.body) as { response?: Array<{ league: { standings: Array<Array<StandingRow>> } }> };
    for (const row of (body.response?.[0]?.league.standings ?? []).flat()) {
      // Os jogos que a classificação já contou: os `played` primeiros do time. Lista com menos jogos que
      // isso (ainda sem o último) não confere com `form`: fica sem.
      const matches = byTeam.get(row.team.id) ?? [];
      const played = row.all?.played ?? 0;
      if (matches.length < played) continue;
      row.formMatches = matches.slice(Math.max(0, played - 5), played).reverse();
    }
    return { ...result, body: JSON.stringify(body) };
  }

  /** Jogos encerrados da temporada por time (do mais antigo ao mais recente) e os times, da lista em cache. */
  private formFrom(entry: CacheEntry): { byTeam: Map<number, FormMatch[]>; teams: Map<number, TeamRef> } {
    if (this.formSource?.fetchedAt !== entry.fetchedAt) {
      const byTeam = new Map<number, FormMatch[]>();
      const teams = new Map<number, TeamRef>();
      const fixtures = (JSON.parse(entry.body) as { response: FixtureDetail[] }).response;
      for (const f of [...fixtures].sort((a, b) => a.fixture.timestamp - b.fixture.timestamp)) {
        if (f.goals.home == null || f.goals.away == null) continue;
        const m: FormMatch = { id: f.fixture.id, t: f.fixture.timestamp, h: f.teams.home.id, a: f.teams.away.id, hg: f.goals.home, ag: f.goals.away };
        for (const id of [m.h, m.a]) byTeam.set(id, [...(byTeam.get(id) ?? []), m]);
        for (const t of [f.teams.home, f.teams.away]) teams.set(t.id, { id: t.id, name: t.name, logo: t.logo });
      }
      this.formSource = { fetchedAt: entry.fetchedAt, byTeam, teams };
    }
    return this.formSource;
  }

  /**
   * Últimos jogos encerrados de dois times antes de `before` (o início da partida), o mais recente
   * primeiro, com nome e escudo dos dois lados. Sai da lista de jogos encerrados da temporada em cache.
   */
  async teamForm({ teams, before }: { teams: number[]; before: number }): Promise<CacheResult | CacheError> {
    const list = await this.get(seasonFinishedKey(this.env.SEASON));
    if ('error' in list) return list;
    const entry = this.read(seasonFinishedKey(this.env.SEASON));
    if (!entry) return { httpStatus: 502, error: 'Falha ao montar os últimos jogos' };
    const source = this.formFrom(entry);
    const ratings = this.matchRatings();
    const ref = (id: number) => source.teams.get(id) ?? { id, name: '', logo: '' };
    const body = JSON.stringify(
      teams.map((id) => {
        const matches = (source.byTeam.get(id) ?? [])
          .filter((m) => m.t < before)
          .slice(-TEAM_FORM_GAMES)
          .reverse()
          .map((m) => ({
            id: m.id,
            timestamp: m.t,
            home: ref(m.h),
            away: ref(m.a),
            goals: { home: m.hg, away: m.ag },
            rating: ratings?.[`${m.id}-${id}`] ?? null,
          }));
        // Média das notas do time nesses jogos (os que já têm nota).
        const rated = matches.map((m) => m.rating).filter((r): r is number => r !== null);
        const rating = rated.length ? round2(rated.reduce((a, b) => a + b, 0) / rated.length) : null;
        return { team: id, rating, matches };
      }),
    );
    // Segue a lista: mesma idade e validade. Notas ainda sendo calculadas: o navegador não guarda.
    return { body, status: list.status, age: list.age, ttl: ratings ? list.ttl : 0 };
  }

  /** Anota o minuto de cada jogo com bola rolando, recém-chegado da API, na estimativa do relógio. */
  private observeClocks(body: ApiBody, at: number) {
    for (const { fixture: f } of body.response ?? []) {
      const short = f?.status?.short ?? '';
      const elapsed = f?.status?.elapsed;
      if (!f?.id || !CLOCK_RUNNING.has(short) || elapsed == null) continue;
      const anchor = this.clockAnchor(f.id);
      const next = observeClock(anchor, clockPeriod(short, elapsed), elapsed + (f.status?.extra ?? 0), at);
      if (next === anchor) continue;
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO live_clock (fixture, anchor, start) VALUES (?, ?, ?)',
        f.id,
        JSON.stringify(next),
        next.start,
      );
    }
    this.ctx.storage.sql.exec('DELETE FROM live_clock WHERE start < ?', at - CLOCK_MAX_AGE_MS);
  }

  private clockAnchor(fixture: number): ClockAnchor | undefined {
    const row = this.ctx.storage.sql
      .exec<{ anchor: string }>('SELECT anchor FROM live_clock WHERE fixture = ?', fixture)
      .toArray()[0];
    return row ? (JSON.parse(row.anchor) as ClockAnchor) : undefined;
  }

  private store(key: string, body: string, ttl: number) {
    const entry = { body, fetchedAt: Date.now(), ttl };
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO cache (key, body, fetched_at, ttl) VALUES (?, ?, ?, ?)',
      key,
      entry.body,
      entry.fetchedAt,
      entry.ttl,
    );
    this.memory.set(key, entry);
  }

  /**
   * "Onde assistir" de um dia (canais dos jogos da Série A, do site da CBF), guardado conforme
   * `broadcastsTtl`. Vencido, responde na hora com a cópia e atualiza em segundo plano (uma busca só,
   * mesmo com vários pedidos juntos); se a CBF falhar, fica a cópia antiga.
   */
  async broadcasts(date: string): Promise<CacheResult | CacheError> {
    // v2: canais já com o nome que o site mostra.
    const key = `${BROADCASTS_PATH}/v2?date=${date}`;
    const entry = this.read(key);
    const age = entry ? Math.floor((Date.now() - entry.fetchedAt) / 1000) : 0;
    if (entry && age < entry.ttl) return { body: entry.body, status: 'HIT', age, ttl: entry.ttl };

    let pending = this.inflight.get(key);
    if (!pending) {
      pending = fetchBroadcasts(date)
        .then((games): CacheResult => {
          const body = JSON.stringify({ date, games });
          const ttl = broadcastsTtl(date);
          this.store(key, body, ttl);
          return { body, status: 'MISS', age: 0, ttl };
        })
        .catch((err): CacheError => {
          console.error('onde assistir: CBF falhou', err);
          return { httpStatus: 502, error: 'Canais indisponíveis no momento' };
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    if (entry) return { body: entry.body, status: 'STALE', age, ttl: 300 + age };
    return pending;
  }

  /** Ranking de notas da temporada. Devolve o último montado e, se estiver velho, agenda outro. */
  async topRated(): Promise<CacheResult | CacheError> {
    const games = this.read(gameTopRatedKey(this.env.SEASON));
    await this.refreshGameTotals(games ? (JSON.parse(games.body) as { fixtures: number }).fixtures : null);
    if (games) {
      const names = this.playerNames();
      let body = games.body;
      if (names) {
        const parsed = JSON.parse(body) as unknown;
        renamePlayers(parsed, names);
        body = JSON.stringify(parsed);
      }
      return { body, status: 'HIT', age: 0, ttl: PLAYER_STATS_BROWSER_TTL };
    }
    return this.seasonTopRated();
  }

  /** Ranking de notas pelas médias da temporada da API (reserva, enquanto a soma jogo a jogo não existe). */
  private async seasonTopRated(): Promise<CacheResult | CacheError> {
    const key = topRatedKey(this.env.SEASON);
    const entry = this.read(key);
    const age = entry ? Math.floor((Date.now() - entry.fetchedAt) / 1000) : 0;
    const fresh = !!entry && age < entry.ttl;
    if (!fresh) await this.startCrawl();
    if (entry) return { body: entry.body, status: fresh ? 'HIT' : 'STALE', age, ttl: entry.ttl };
    return { httpStatus: 503, error: 'Ranking de notas sendo montado, tente em alguns minutos' };
  }

  /**
   * Tabela de jogadores da temporada: a soma jogo a jogo (ver PLAYER_STATS_PATH), refeita em segundo plano
   * quando acaba mais um jogo, como a artilharia. Enquanto ela não existe, a montada pelos números da
   * temporada da API.
   */
  async playerStats(): Promise<CacheResult | CacheError> {
    const totals = this.read(playerTotalsKey(this.env.SEASON));
    // Mesma tabela da última vez: o número de jogos e o texto com os nomes já estão prontos.
    let memo = totals && this.statsMemo?.source === totals.body ? this.statsMemo : null;
    const counted = totals ? (memo?.fixtures ?? (JSON.parse(totals.body) as { fixtures: number }).fixtures) : null;
    await this.refreshGameTotals(counted);
    if (totals) {
      const names = this.playerNames();
      if (!memo || memo.names !== names) {
        const parsed = JSON.parse(totals.body) as { fixtures: number; players: PlayerStatsRow[] };
        if (names) for (const row of parsed.players) row.name = names.get(row.id) ?? row.name;
        memo = { source: totals.body, names, fixtures: parsed.fixtures, body: names ? JSON.stringify(parsed) : totals.body };
        this.statsMemo = memo;
      }
      return { body: memo.body, status: 'HIT', age: 0, ttl: PLAYER_STATS_BROWSER_TTL };
    }
    return this.seasonPlayerStats();
  }

  /** Tabela de jogadores pelos números da temporada da API. Como o ranking de notas: devolve a última montada e, se velha, agenda outra. */
  private async seasonPlayerStats(): Promise<CacheResult | CacheError> {
    const entry = this.read(playerStatsKey(this.env.SEASON));
    const age = entry ? Math.floor((Date.now() - entry.fetchedAt) / 1000) : 0;
    const fresh = !!entry && age < entry.ttl;
    if (!fresh) await this.startCrawl();
    if (entry) return { body: entry.body, status: fresh ? 'HIT' : 'STALE', age, ttl: entry.ttl };
    // Primeira vez: as páginas de `players` podem já estar todas no cache (ranking de notas); aí monta na hora.
    const pages = this.cachedPlayerPages();
    if (pages) {
      this.buildPlayerStats(pages, await this.leagueTeamIds());
      const built = this.read(playerStatsKey(this.env.SEASON));
      if (built) return { body: built.body, status: 'MISS', age: 0, ttl: built.ttl };
    }
    return { httpStatus: 503, error: 'Tabela de jogadores sendo montada, tente em alguns minutos' };
  }

  /** Total de páginas de `players`, se todas estão no cache; `null` se falta alguma. */
  private cachedPlayerPages(): number | null {
    const first = this.read(playersPageKey(this.env.SEASON, 1));
    if (!first) return null;
    const total = (JSON.parse(first.body) as ApiBody).paging?.total ?? 1;
    for (let page = 2; page <= total; page++) if (!this.read(playersPageKey(this.env.SEASON, page))) return null;
    return total;
  }

  /** Monta a tabela de jogadores: uma linha por jogador com jogos no Brasileirão, por clubes da Série A. */
  private buildPlayerStats(pages: number, teams: Set<number> | null) {
    const rows: PlayerStatsRow[] = [];
    for (let page = 1; page <= pages; page++) {
      const entry = this.read(playersPageKey(this.env.SEASON, page));
      if (!entry) continue;
      for (const item of (JSON.parse(entry.body) as { response: PlayerSeason[] }).response) {
        const stats = item.statistics.filter(
          (s) => String(s.league.id) === BRASILEIRAO && (s.games.appearences ?? 0) > 0 && (!teams || teams.has(s.team.id)),
        );
        if (stats.length) rows.push(playerStatsRow(item, stats));
      }
    }
    const maxApps = Math.max(0, ...rows.map((r) => r.appearances));
    const body = {
      updatedAt: new Date().toISOString(),
      // Mesmo critério de "Regulares" do ranking de notas.
      minAppearances: Math.ceil(maxApps * TOP_RATED_MIN_APPEARANCES),
      players: rows,
    };
    this.store(playerStatsKey(this.env.SEASON), JSON.stringify(body), TOP_RATED_TTL);
  }

  private async startCrawl() {
    // Durante a execução do alarme, getAlarm() volta null; `crawling` cobre esse intervalo.
    if (this.crawling || (await this.ctx.storage.getAlarm()) !== null) return;
    // Sem alarme e com página salva: a varredura foi interrompida (ex.: deploy) e continua de onde parou.
    if ((await this.ctx.storage.get<number>('crawlPage')) === undefined) await this.ctx.storage.put('crawlPage', 1);
    await this.ctx.storage.setAlarm(Date.now());
  }

  /** Busca uma página de `players` por vez; na última, monta o ranking. */
  async alarm() {
    this.crawling = true;
    try {
      await this.crawlStep();
    } finally {
      this.crawling = false;
    }
  }

  private async crawlStep() {
    const page = (await this.ctx.storage.get<number>('crawlPage')) ?? 1;
    const result = await this.get(playersPageKey(this.env.SEASON, page));
    if ('error' in result) {
      await this.ctx.storage.setAlarm(Date.now() + 60_000);
      return;
    }
    const total = (JSON.parse(result.body) as ApiBody).paging?.total ?? page;
    if (page < total) {
      await this.ctx.storage.put('crawlPage', page + 1);
      await this.ctx.storage.setAlarm(Date.now() + CRAWL_GAP_MS);
      return;
    }
    await this.ctx.storage.delete('crawlPage');
    const teams = await this.leagueTeamIds();
    this.buildTopRated(total, teams);
  }

  /**
   * Times do campeonato, pela classificação. As páginas de `players` trazem, na liga 71, estatísticas
   * de times que não disputam a Série A (ex.: "Chapecoense B"); elas ficam fora dos rankings.
   * `null` se a classificação não puder ser lida: aí nada é filtrado.
   */
  private async leagueTeamIds(): Promise<Set<number> | null> {
    const result = await this.get(`standings?league=${BRASILEIRAO}&season=${this.env.SEASON}`);
    if ('error' in result) return null;
    const body = JSON.parse(result.body) as { response: Array<{ league: { standings: Array<Array<{ team: { id: number } }>> } }> };
    const ids = new Set((body.response[0]?.league.standings ?? []).flat().map((s) => s.team.id));
    return ids.size ? ids : null;
  }

  private buildTopRated(pages: number, teams: Set<number> | null) {
    const rows = [];
    for (let page = 1; page <= pages; page++) {
      const entry = this.read(playersPageKey(this.env.SEASON, page));
      if (!entry) continue;
      for (const item of (JSON.parse(entry.body) as { response: PlayerSeason[] }).response) {
        // Quem mudou de time no campeonato tem uma linha por clube; vale a do clube onde mais jogou.
        const stat = item.statistics
          .filter((s) => String(s.league.id) === BRASILEIRAO && s.games.rating && (!teams || teams.has(s.team.id)))
          .sort((a, b) => (b.games.minutes ?? 0) - (a.games.minutes ?? 0))[0];
        if (!stat) continue;
        rows.push({
          player: { id: item.player.id, name: playerName(item.player), photo: item.player.photo },
          team: stat.team,
          rating: Number(stat.games.rating),
          appearances: stat.games.appearences ?? 0,
          minutes: stat.games.minutes ?? 0,
          goals: stat.goals.total ?? 0,
          assists: stat.goals.assists ?? 0,
        });
      }
    }
    const maxApps = Math.max(0, ...rows.map((r) => r.appearances));
    const minAppearances = Math.ceil(maxApps * TOP_RATED_MIN_APPEARANCES);
    rows.sort((a, b) => b.rating - a.rating);
    // `response`: jogadores regulares (mínimo de jogos). `all`: todos, como a opção "Todos os jogadores" do site.
    const response = rows.filter((r) => r.appearances >= minAppearances).slice(0, TOP_RATED_SIZE);
    const all = rows.slice(0, TOP_RATED_SIZE);
    const body = { updatedAt: new Date().toISOString(), maxAppearances: maxApps, minAppearances, response, all };
    this.store(topRatedKey(this.env.SEASON), JSON.stringify(body), TOP_RATED_TTL);
    this.buildTeamSeasonRatings(pages, teams);
    this.buildPlayerStats(pages, teams);
    this.buildPlayerNames(pages);
  }

  /** Nota média de cada time na temporada: notas dos jogadores, com peso pelos minutos jogados pelo clube. */
  private buildTeamSeasonRatings(pages: number, leagueTeams: Set<number> | null) {
    const teams = new Map<number, { team: TeamRef; weighted: number; minutes: number; players: number }>();
    for (let page = 1; page <= pages; page++) {
      const entry = this.read(playersPageKey(this.env.SEASON, page));
      if (!entry) continue;
      for (const item of (JSON.parse(entry.body) as { response: PlayerSeason[] }).response) {
        // Aqui vale cada clube por onde o jogador passou, cada um com os seus minutos.
        for (const stat of item.statistics) {
          const minutes = stat.games.minutes ?? 0;
          if (String(stat.league.id) !== BRASILEIRAO || !stat.games.rating || !minutes) continue;
          if (leagueTeams && !leagueTeams.has(stat.team.id)) continue;
          const t = teams.get(stat.team.id) ?? { team: stat.team, weighted: 0, minutes: 0, players: 0 };
          t.weighted += Number(stat.games.rating) * minutes;
          t.minutes += minutes;
          t.players += 1;
          teams.set(stat.team.id, t);
        }
      }
    }
    const rows = [...teams.values()]
      .map((t) => ({ team: t.team, rating: round2(t.weighted / t.minutes), players: t.players }))
      .sort((a, b) => b.rating - a.rating);
    this.store(teamSeasonKey(this.env.SEASON), JSON.stringify(rows), TOP_RATED_TTL);
  }

  /**
   * Estatísticas dos times guardadas (o que houver); velhas, ausentes ou sem as notas por jogo (versão
   * antiga), recalcula em segundo plano.
   */
  private teamStatsEntry(): CacheEntry | undefined {
    const entry = this.read(teamStatsKey(this.env.SEASON));
    // Versão antiga (sem as notas por jogo ou sem casa/fora): refaz.
    const outdated = !entry?.body.includes('"ratings"') || !entry.body.includes('"home"');
    const stale = !entry || Date.now() - entry.fetchedAt >= entry.ttl * 1000 || outdated;
    // Sem a artilharia (montagem de antes dela): refaz também.
    if (stale || !this.read(leadersKey(this.env.SEASON))) this.rebuildTeamStats();
    return entry;
  }

  /** Nota de cada time em cada jogo encerrado (`<jogo>-<time>`), das estatísticas guardadas. */
  private matchRatings(): Record<string, number> | null {
    const entry = this.teamStatsEntry();
    if (!entry) return null;
    if (this.ratingsSource?.fetchedAt !== entry.fetchedAt) {
      const ratings = (JSON.parse(entry.body) as { ratings?: Record<string, number> }).ratings ?? null;
      this.ratingsSource = { fetchedAt: entry.fetchedAt, ratings };
    }
    return this.ratingsSource.ratings;
  }

  /**
   * Jogos de um jogador na temporada, do mais recente ao mais antigo (ver PLAYER_GAMES_PATH). Lista vazia
   * para quem não jogou; 503 enquanto a primeira montagem não fica pronta.
   */
  async playerGames(playerId: number): Promise<CacheResult | CacheError> {
    const entry = this.read(playerGamesKey(this.env.SEASON));
    if (entry && this.gameLogSource?.fetchedAt !== entry.fetchedAt) {
      this.gameLogSource = { fetchedAt: entry.fetchedAt, store: JSON.parse(entry.body) as GameLogStore };
    }
    const store = entry ? this.gameLogSource!.store : null;
    await this.refreshGameTotals(store ? store.fixtures : null);
    if (!store) return { httpStatus: 503, error: 'Jogos dos jogadores sendo montados, tente em alguns minutos' };
    const team = (id: number) => store.teams[id] ?? { id, name: '', logo: '' };
    const games = (store.players[playerId] ?? [])
      .map(([fixture, teamId, minutes, rating, goals, assists, yellowCards, redCards, substitute, position]) => {
        const [timestamp, round, home, away, homeGoals, awayGoals] = store.games[fixture];
        return {
          fixture,
          timestamp,
          round,
          home: team(home),
          away: team(away),
          score: { home: homeGoals, away: awayGoals },
          team: teamId,
          minutes,
          rating: rating || null,
          goals,
          assists,
          yellowCards,
          redCards,
          substitute: substitute === 1,
          position: position || null,
        };
      })
      .sort((a, b) => b.timestamp - a.timestamp);
    return { body: JSON.stringify({ games }), status: 'HIT', age: 0, ttl: PLAYER_STATS_BROWSER_TTL };
  }

  /**
   * Artilharia e assistências somadas jogo a jogo (ver LEADERS_PATH). Quando acaba mais um jogo (a lista
   * de encerrados fica 1 min em cache com jogo rolando), refaz em segundo plano: só o grupo de jogos que
   * mudou vai à API. O site busca de novo a cada minuto enquanto houver jogo a contar.
   */
  async leaders(): Promise<CacheResult | CacheError> {
    const entry = this.read(leadersKey(this.env.SEASON));
    await this.refreshGameTotals(entry ? (JSON.parse(entry.body) as { fixtures: number[] }).fixtures.length : null);
    if (!entry) return { httpStatus: 503, error: 'Artilharia sendo montada, tente em alguns minutos' };
    const names = this.playerNames();
    let body = entry.body;
    if (names) {
      const parsed = JSON.parse(body) as unknown;
      renamePlayers(parsed, names);
      body = JSON.stringify(parsed);
    }
    // 1 min no navegador: o site volta a perguntar enquanto houver jogo a contar.
    return { body, status: 'HIT', age: 0, ttl: 60 };
  }

  /**
   * Somas jogo a jogo (artilharia e tabela de jogadores), com `counted` jogos: se já acabou outro (a lista
   * de encerrados fica 1 min em cache com jogo rolando), refaz em segundo plano; só o grupo de jogos que
   * mudou vai à API. Sem nada montado (ou velho), o mesmo cálculo das estatísticas dos times.
   */
  private async refreshGameTotals(counted: number | null) {
    const finished = await this.get(seasonFinishedKey(this.env.SEASON));
    if (!('error' in finished) && counted !== null) {
      if (this.finishedCount?.body !== finished.body) {
        this.finishedCount = { body: finished.body, count: (JSON.parse(finished.body) as ApiBody).response?.length ?? 0 };
      }
      if (this.finishedCount.count !== counted) this.rebuildTeamStats();
    }
    if (counted === null) this.rebuildTeamStats();
    this.teamStatsEntry();
  }

  /** Recalcula as estatísticas dos times (e a artilharia) em segundo plano, se não estiver recalculando. */
  private rebuildTeamStats() {
    if (this.teamStatsBuild) return;
    this.teamStatsBuild = this.buildTeamStats()
      .catch((err) => console.error('estatísticas dos times falharam', err))
      .finally(() => (this.teamStatsBuild = null));
  }

  /**
   * Estatísticas dos times: temporada e últimos 5 jogos. Devolve o que já está calculado e, se estiver
   * velho, recalcula em segundo plano (a primeira montagem busca os ~350 jogos da temporada).
   */
  async teamRatings(): Promise<CacheResult | CacheError> {
    const ratingEntry = this.read(teamSeasonKey(this.env.SEASON));
    if (!ratingEntry || Date.now() - ratingEntry.fetchedAt >= ratingEntry.ttl * 1000) await this.startCrawl();

    const statsEntry = this.teamStatsEntry();

    if (!ratingEntry && !statsEntry) return { httpStatus: 503, error: 'Estatísticas dos times sendo calculadas, tente em alguns minutos' };

    // Nota da temporada (páginas de jogadores) junto com as demais estatísticas (jogos).
    const ratings = new Map<number, number>(
      (ratingEntry ? (JSON.parse(ratingEntry.body) as Array<{ team: TeamRef; rating: number }>) : []).map((r) => [r.team.id, r.rating]),
    );
    const stats = statsEntry
      ? (JSON.parse(statsEntry.body) as {
          season: Array<{ team: TeamRef; games: number; stats: TeamStats }>;
          last5: unknown[];
          home?: unknown;
          away?: unknown;
        })
      : null;
    const season = stats
      ? stats.season.map((r) => ({ ...r, rating: ratings.get(r.team.id) ?? null }))
      : ratingEntry
        ? (JSON.parse(ratingEntry.body) as unknown[])
        : null;

    const body = JSON.stringify({
      updatedAt: new Date().toISOString(),
      season,
      last5: stats?.last5 ?? null,
      // Só os jogos em casa / só os fora ({ season, last5 }); null até a versão nova ser montada.
      home: stats?.home ?? null,
      away: stats?.away ?? null,
    });
    // Resposta montada aqui; com alguma lista ainda faltando, o navegador não deve guardá-la.
    return { body, status: 'HIT', age: 0, ttl: season && stats?.home ? 600 : 0 };
  }

  /**
   * Time da rodada em 4-3-3: goleiro, 4 defensores, 3 meias e 3 atacantes com as melhores notas
   * nos jogos encerrados da rodada (posição e nota de cada jogo, mínimo de 45 minutos).
   */
  /** Time da rodada com os nomes dos jogadores padronizados. */
  async roundTeam(round: string): Promise<CacheResult | CacheError> {
    const result = await this.buildRoundTeam(round);
    const names = 'error' in result ? null : this.playerNames();
    if ('error' in result || !names) return result;
    const body = JSON.parse(result.body) as unknown;
    renamePlayers(body, names);
    return { ...result, body: JSON.stringify(body) };
  }

  private async buildRoundTeam(round: string): Promise<CacheResult | CacheError> {
    const key = `${ROUND_TEAM_PATH}?round=${encodeURIComponent(round)}&season=${this.env.SEASON}&v=${ROUND_TEAM_VERSION}`;
    const cached = this.read(key);
    const fresh = (c: CacheEntry) => Date.now() - c.fetchedAt < c.ttl * 1000;
    const hit = (c: CacheEntry): CacheResult => ({ body: c.body, status: 'HIT', age: Math.floor((Date.now() - c.fetchedAt) / 1000), ttl: c.ttl });
    // Rodada encerrada há horas: nem consulta os jogos.
    if (cached && fresh(cached) && cached.ttl > 600) return hit(cached);

    // Mesma chave que o site usa ao abrir a rodada (parâmetros em ordem, como em cacheKey). Com jogo
    // rolando, ela fica em cache por 1 min: é o que avisa que mais um jogo acabou.
    const list = await this.get(`fixtures?${new URLSearchParams({ league: BRASILEIRAO, round, season: this.env.SEASON })}`);
    if ('error' in list) return list;
    const fixtures = (JSON.parse(list.body) as { response: FixtureDetail[] }).response;
    const finished = fixtures.filter((f) => FINISHED_STATUSES.has(f.fixture.status.short));
    // Mesmo número de jogos encerrados que o time guardado: ainda vale (as notas são refeitas a cada 10 min).
    // Um jogo acabou: refaz na hora, com as notas dele.
    if (cached && fresh(cached) && (JSON.parse(cached.body) as { games?: number }).games === finished.length) return hit(cached);

    const candidates = new Map<string, RoundCandidate[]>();
    if (finished.length) {
      const details = await this.get(`fixtures?ids=${finished.map((f) => f.fixture.id).sort((a, b) => a - b).join('-')}`);
      if ('error' in details) return details;
      for (const f of (JSON.parse(details.body) as { response: FixtureDetail[] }).response) {
        for (const side of f.players ?? []) {
          const team = [f.teams.home, f.teams.away].find((t) => t.id === side.team.id);
          if (!team) continue;
          // Resultado do time no jogo, para o desempate.
          const home = f.teams.home.id === team.id;
          const [own, other] = home ? [f.goals.home ?? 0, f.goals.away ?? 0] : [f.goals.away ?? 0, f.goals.home ?? 0];
          const result = own > other ? 'W' : own < other ? 'L' : 'D';
          for (const p of side.players) {
            const st = p.statistics[0];
            const g = st?.games;
            if (!g?.rating || !g.position || (g.minutes ?? 0) < ROUND_TEAM_MIN_MINUTES) continue;
            const list = candidates.get(g.position) ?? [];
            list.push({
              player: { id: p.player.id, name: p.player.name, photo: p.player.photo },
              team: { id: team.id, name: team.name, logo: team.logo },
              rating: Number(g.rating),
              minutes: g.minutes ?? 0,
              goals: st.goals?.total ?? 0,
              assists: st.goals?.assists ?? 0,
              yellowCards: st.cards?.yellow ?? 0,
              redCards: st.cards?.red ?? 0,
              result,
            });
            candidates.set(g.position, list);
          }
        }
      }
    }

    const players = Object.entries(ROUND_TEAM_FORMATION).flatMap(([position, count]) =>
      (candidates.get(position) ?? [])
        .sort(compareRoundPlayers)
        .slice(0, count)
        .map((p) => ({ ...p, position })),
    );
    const complete = finished.length === fixtures.length && fixtures.length > 0;
    const settled = complete && finished.every((f) => Date.now() / 1000 - f.fixture.timestamp > 3 * 3600);
    const body = JSON.stringify({ round, formation: '4-3-3', games: finished.length, totalGames: fixtures.length, players });
    // Rodada encerrada há horas não muda; rodada em andamento é refeita a cada 10 min.
    const ttl = settled ? 7 * 24 * 3600 : 600;
    this.store(key, body, ttl);
    return { body, status: 'MISS', age: 0, ttl };
  }

  /** Busca os detalhes de todos os jogos encerrados e soma os números de cada time. */
  private async buildTeamStats() {
    const finished = await this.get(`fixtures?league=${BRASILEIRAO}&season=${this.env.SEASON}&status=FT-AET-PEN`);
    if ('error' in finished) return;
    const fixtures = (JSON.parse(finished.body) as { response: FixtureDetail[] }).response;

    const groups = new Map<number, number[]>();
    for (const f of fixtures) {
      const group = Math.floor((roundNumber(f.league.round) - 1) / ROUNDS_PER_CALL);
      groups.set(group, [...(groups.get(group) ?? []), f.fixture.id]);
    }

    const byTeam = new Map<number, { team: TeamRef; matches: TeamMatch[] }>();
    // Nota de cada time em cada jogo (`<jogo>-<time>`): média dos últimos jogos na página da partida.
    const ratings: Record<string, number> = {};
    // Artilharia e assistências (ver LEADERS_PATH) e os jogos que entraram nelas.
    const leaders = new Map<number, PlayerTotals>();
    const gameLog: GameLogStore = { fixtures: 0, games: {}, teams: {}, players: {} };
    const counted: number[] = [];
    for (const ids of groups.values()) {
      const result = await this.get(`fixtures?ids=${ids.sort((a, b) => a - b).join('-')}`);
      if ('error' in result) return;
      for (const f of (JSON.parse(result.body) as { response: FixtureDetail[] }).response) {
        if (!FINISHED_STATUSES.has(f.fixture.status.short)) continue;
        addPlayerTotals(leaders, f);
        addGameLog(gameLog, f);
        counted.push(f.fixture.id);
        for (const team of [f.teams.home, f.teams.away]) {
          const t = byTeam.get(team.id) ?? { team: { id: team.id, name: team.name, logo: team.logo }, matches: [] };
          const match = matchStats(f, team.id);
          t.matches.push(match);
          byTeam.set(team.id, t);
          if (match.rating !== null) ratings[`${f.fixture.id}-${team.id}`] = round2(match.rating);
        }
      }
    }

    // Média das notas de cada jogo (temporada em casa/fora e últimos 5; a da temporada inteira vem das
    // notas dos jogadores, em teamRatings).
    const average = (list: TeamMatch[]) => {
      const values = list.map((m) => m.rating).filter((r): r is number => r !== null);
      return { rating: values.length ? round2(values.reduce((a, b) => a + b, 0) / values.length) : null, matches: values.map(round2) };
    };
    const lastRow = (team: TeamRef, list: TeamMatch[]) => {
      const recent = list.slice(0, TEAM_LAST_MATCHES);
      const { rating, matches } = average(recent);
      return { team, games: recent.length, rating, matches, stats: aggregate(recent) };
    };

    const season = [];
    const last5 = [];
    // Só os jogos em casa / só os fora: mesmas tabelas (temporada e últimos 5 jogos naquele mando).
    const home = { season: [] as unknown[], last5: [] as unknown[] };
    const away = { season: [] as unknown[], last5: [] as unknown[] };
    for (const { team, matches } of byTeam.values()) {
      matches.sort((a, b) => b.timestamp - a.timestamp);
      season.push({ team, games: matches.length, stats: aggregate(matches) });
      last5.push(lastRow(team, matches));
      for (const [venue, list] of [
        [home, matches.filter((m) => m.home)],
        [away, matches.filter((m) => !m.home)],
      ] as const) {
        venue.season.push({ team, games: list.length, rating: average(list).rating, stats: aggregate(list) });
        venue.last5.push(lastRow(team, list));
      }
    }
    this.store(teamStatsKey(this.env.SEASON), JSON.stringify({ season, last5, home, away, ratings }), TEAM_STATS_TTL);
    const all = [...leaders.values()];
    // Tabela de jogadores: o mesmo critério de "Regulares" da montada pela temporada.
    const rows = all.map(totalsRow);
    const maxApps = Math.max(0, ...rows.map((r) => r.appearances));
    const minAppearances = Math.ceil(maxApps * TOP_RATED_MIN_APPEARANCES);
    const updatedAt = new Date().toISOString();
    this.store(
      playerTotalsKey(this.env.SEASON),
      JSON.stringify({ updatedAt, fixtures: counted.length, minAppearances, players: rows }),
      TEAM_STATS_TTL,
    );
    gameLog.fixtures = counted.length;
    this.store(playerGamesKey(this.env.SEASON), JSON.stringify(gameLog), TEAM_STATS_TTL);
    // Ranking de notas (mesmo formato do montado pela temporada): `response`, os regulares; `all`, todos.
    const rated = rows
      .filter((r) => r.rating !== null)
      .sort((a, b) => b.rating! - a.rating! || b.minutes - a.minutes)
      .map((r) => ({
        player: { id: r.id, name: r.name, photo: r.photo },
        team: r.team,
        rating: r.rating!,
        appearances: r.appearances,
        minutes: r.minutes,
        goals: r.goals,
        assists: r.assists,
      }));
    this.store(
      gameTopRatedKey(this.env.SEASON),
      JSON.stringify({
        updatedAt,
        fixtures: counted.length,
        maxAppearances: maxApps,
        minAppearances,
        response: rated.filter((r) => r.appearances >= minAppearances).slice(0, TOP_RATED_SIZE),
        all: rated.slice(0, TOP_RATED_SIZE),
      }),
      TEAM_STATS_TTL,
    );
    this.store(
      leadersKey(this.env.SEASON),
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        fixtures: counted.sort((a, b) => a - b),
        scorers: leaderRanking(all, (t) => t.goals),
        assists: leaderRanking(all, (t) => t.assists),
      }),
      TEAM_STATS_TTL,
    );
  }

  /** Executa a chamada à API a partir desta instância (usado pelas instâncias "fetch-<região>"). */
  async upstream(key: string): Promise<UpstreamResponse> {
    const res = await fetch(`${UPSTREAM}/${key}`, {
      headers: { 'x-apisports-key': this.env.API_FOOTBALL_KEY },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const text = await res.text();
    let body: ApiBody;
    try {
      body = JSON.parse(text);
    } catch {
      body = { errors: ['invalid json'] };
    }
    return {
      ok: res.ok && !hasErrors(body),
      text,
      rateLimited: res.status === 429 || (!!body.errors && 'rateLimit' in body.errors),
      remaining: numberHeader(res, 'x-ratelimit-requests-remaining'),
      minuteLimit: numberHeader(res, 'x-ratelimit-limit'),
      minuteRemaining: numberHeader(res, 'x-ratelimit-remaining'),
    };
  }

  private waitTurn(): Promise<void> {
    const turn = this.queue.then(async () => {
      const wait = this.lastCallAt + MIN_GAP_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastCallAt = Date.now();
    });
    this.queue = turn;
    return turn;
  }

  private read(key: string): CacheEntry | undefined {
    let entry = this.memory.get(key);
    if (!entry) {
      const row = this.ctx.storage.sql
        .exec<{ body: string; fetched_at: number; ttl: number }>('SELECT body, fetched_at, ttl FROM cache WHERE key = ?', key)
        .toArray()[0];
      if (row) {
        entry = { body: row.body, fetchedAt: row.fetched_at, ttl: row.ttl };
        this.memory.set(key, entry);
      }
    }
    return entry;
  }

  private countRequest(remaining: number | null, increment = true) {
    this.ctx.storage.sql.exec(
      `INSERT INTO quota (day, used, remaining) VALUES (?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET used = used + ?, remaining = COALESCE(?, remaining)`,
      utcDay(),
      increment ? 1 : 0,
      remaining,
      increment ? 1 : 0,
      remaining,
    );
  }
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Monta a chave de cache (caminho + query ordenada) e recusa pedidos fora do Brasileirão. */
function cacheKey(url: URL): string {
  const path = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!(path in ROUTES)) throw new HttpError(404, 'Endpoint não suportado');

  const league = url.searchParams.get('league');
  if (league !== null && league !== BRASILEIRAO) throw new HttpError(400, 'Somente league=71');

  if ([...url.searchParams.keys()].length === 0) throw new HttpError(400, 'Parâmetros obrigatórios');
  return keyFor(path, url.searchParams.entries());
}

/** Jogador da página do jogador (`?id=123`). */
function playerParam(url: URL): number {
  const id = Number(url.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Use id=<jogador>');
  return id;
}

/** Data do "Onde assistir" (`?date=AAAA-MM-DD`). */
function dateParam(url: URL): string {
  const date = url.searchParams.get('date');
  if (!validDate(date)) throw new HttpError(400, 'Use date=AAAA-MM-DD');
  return date;
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('origin') ?? '';
  const allowed = env.ALLOWED_ORIGINS.split(',').includes(origin);
  return allowed ? { 'access-control-allow-origin': origin, vary: 'origin' } : {};
}

/**
 * Notificações de gol por push (`/push/...`): inscrever e cancelar (POST com a inscrição do navegador, em
 * JSON; o site manda como texto simples, sem preflight). A chave pública fica no próprio site. `null` se não for um desses caminhos.
 */
async function pushRoute(request: Request, env: Env, url: URL, cors: Record<string, string>): Promise<Response | null> {
  if (!url.pathname.startsWith('/push/')) return null;
  const stub = env.GOAL_PUSH.getByName('push');
  if (request.method === 'GET' && url.pathname === '/push/status') return Response.json(await stub.status(), { headers: cors });
  if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers: cors });
  // Só do site: outras origens nem passariam do CORS no navegador.
  if (!cors['access-control-allow-origin']) return new Response('Origem não permitida', { status: 403 });
  const text = await request.text();
  if (text.length > 4096) return new Response('Corpo grande demais', { status: 413, headers: cors });
  let body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ ok: false, error: 'JSON inválido' }, { status: 400, headers: cors });
  }
  if (url.pathname === '/push/subscribe') {
    const result = await stub.subscribe(body);
    return Response.json(result, { status: result.ok ? 200 : 400, headers: cors });
  }
  if (url.pathname === '/push/unsubscribe') return Response.json(await stub.unsubscribe(body?.endpoint), { headers: cors });
  return new Response('Não encontrado', { status: 404, headers: cors });
}

const JSON_TYPE = 'application/json; charset=utf-8';

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' },
      });
    }
    const url = new URL(request.url);
    const push = await pushRoute(request, env, url, cors);
    if (push) return push;
    if (request.method !== 'GET') return new Response('Método não permitido', { status: 405, headers: cors });

    const stub = env.API_CACHE.getByName('global');

    if (url.pathname === '/status') return Response.json(await stub.status(), { headers: cors });

    // Cópia na borda (o data center que atendeu, ex.: São Paulo): enquanto vale, responde sem ir ao Durable
    // Object, que fica longe (~230 ms a mais por pedido). Vale o mesmo tempo que o navegador guardaria.
    const edgeKey = new Request(url.toString());
    const edge = await caches.default.match(edgeKey).catch(() => undefined);
    if (edge) {
      const storedAt = Number(edge.headers.get('x-stored-at'));
      const maxAge = Number(edge.headers.get('x-max-age'));
      const left = Math.max(0, maxAge - Math.floor((Date.now() - storedAt) / 1000));
      return new Response(edge.body, {
        headers: { ...cors, 'content-type': JSON_TYPE, 'cache-control': `public, max-age=${left}`, 'x-cache': 'EDGE' },
      });
    }

    try {
      const result =
        url.pathname === `/${TOP_RATED_PATH}`
          ? await stub.topRated()
          : url.pathname === `/${PLAYER_STATS_PATH}`
            ? await stub.playerStats()
            : url.pathname === `/${TEAM_RATINGS_PATH}`
              ? await stub.teamRatings()
              : url.pathname === `/${LEADERS_PATH}`
                ? await stub.leaders()
              : url.pathname === `/${PLAYER_GAMES_PATH}`
                ? await stub.playerGames(playerParam(url))
              : url.pathname === `/${TEAM_FORM_PATH}`
                ? await stub.teamForm(teamFormParams(url))
              : url.pathname === `/${ROUND_TEAM_PATH}`
                ? await stub.roundTeam(roundParam(url))
                : url.pathname === `/${BROADCASTS_PATH}`
                  ? await stub.broadcasts(dateParam(url))
                  : await stub.serve(cacheKey(url));
      if ('error' in result) return Response.json({ error: result.error }, { status: result.httpStatus, headers: cors });
      const maxAge = Math.max(0, result.ttl - result.age);
      if (maxAge > 0) {
        // Guarda na borda sem os cabeçalhos de CORS (dependem do site que pediu); a idade vai junto.
        const copy = new Response(result.body, {
          headers: {
            'content-type': JSON_TYPE,
            'cache-control': `public, max-age=${maxAge}`,
            'x-stored-at': String(Date.now()),
            'x-max-age': String(maxAge),
          },
        });
        ctx.waitUntil(caches.default.put(edgeKey, copy).catch(() => undefined));
      }
      return new Response(result.body, {
        headers: {
          ...cors,
          'content-type': JSON_TYPE,
          'cache-control': `public, max-age=${maxAge}`,
          'x-cache': result.status,
        },
      });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status, headers: cors });
    }
  },

  // Rede de segurança dos avisos de gol: o alarme do GoalPush se reagenda sozinho; o cron só o religa
  // se ele tiver parado.
  async scheduled(_controller, env) {
    await env.GOAL_PUSH.getByName('push').wake();
  },
} satisfies ExportedHandler<Env>;
