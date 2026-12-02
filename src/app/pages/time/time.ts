import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { ApiFootball, Fixture, PlayerRow, PlayerStat, Standing, Team } from '../../api/api-football';
import { BackLink } from '../../shared/components/back-link/back-link';
import { Card } from '../../shared/components/card/card';
import { FavoriteHeart } from '../../shared/components/favorite-heart/favorite-heart';
import { FiltersPanel } from '../../shared/components/filters-panel/filters-panel';
import { FixtureCard, isLive } from '../../shared/components/fixture-card/fixture-card';
import { FixtureCardSkeleton } from '../../shared/components/fixture-card/fixture-card-skeleton/fixture-card-skeleton';
import { FormChip, FormResult } from '../../shared/components/form-chip/form-chip';
import { Notice } from '../../shared/components/notice/notice';
import { PlayersTable } from '../../shared/components/players-table/players-table';
import { SectionTabs, TabOption } from '../../shared/components/section-tabs/section-tabs';
import { ToggleGroup, ToggleOption } from '../../shared/components/toggle-group/toggle-group';
import { Crest } from '../../shared/directives/crest';
import { PlayerPhoto } from '../../shared/directives/player-photo';
import { FavoriteTeam } from '../../shared/services/favorite-team';
import { LiveFixtures } from '../../shared/services/live-fixtures';
import { FINISHED, TZ } from '../../shared/utils/fixture-status';
import { ACCUMULATIONS, Accumulation } from '../../shared/utils/player-columns';
import { formatRating, ratingClass } from '../../shared/utils/rating';
import { positionZones } from '../../shared/utils/zones';
import { SIMULATIONS, formatChance, seasonSimulation, simulateChances } from '../campeonato/utils/chances';
import { liveStandings } from '../campeonato/utils/live-standings';
import { formatNumber } from '../../shared/utils/number-format';
import { teamRanks } from '../times/utils/team-metrics';
import { PositionChart } from './position-chart/position-chart';
import { RankList } from '../../shared/components/rank-list/rank-list';
import { positionHistory } from './position-chart/position-history';

// Jogos em cada lista (próximos e últimos) e resultados no "Últimas 5".
const GAMES = 5;
const FORM_GAMES = 5;

type Section = 'resumo' | 'jogos' | 'elenco';

/** Destaque do elenco: o melhor do time numa categoria. */
interface SquadLeader {
  label: string;
  player: PlayerRow;
  /** Valor à direita: número ou a nota (selo colorido). */
  value: string;
  rating: number | null;
  detail: string;
}

/**
 * Página de um time (`/times/:id`): posição e campanha na classificação ao vivo, a evolução rodada a
 * rodada, a posição em cada estatística, os próximos jogos e os últimos resultados, e os destaques do
 * elenco, com a tabela dos jogadores do time. No celular, em abas (Jogos, Resumo, Elenco); o cabeçalho
 * fica sempre à mostra.
 */
@Component({
  selector: 'app-time',
  imports: [
    BackLink,
    Card,
    Crest,
    FavoriteHeart,
    FiltersPanel,
    FixtureCard,
    FixtureCardSkeleton,
    FormChip,
    MatIcon,
    Notice,
    PlayerPhoto,
    PlayersTable,
    PositionChart,
    RankList,
    RouterLink,
    SectionTabs,
    ToggleGroup,
  ],
  templateUrl: './time.html',
  styleUrl: './time.scss',
})
export class Time {
  private api = inject(ApiFootball);
  private live = inject(LiveFixtures);
  protected favorite = inject(FavoriteTeam);

  protected teamId = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => Number(p.get('id')))), { initialValue: 0 });

  // Dados da página (os mesmos das outras abas, com cache): `null` enquanto carrega.
  private standings = signal<Standing[] | null>(null);
  private finished = signal<Fixture[] | null>(null);
  private remaining = signal<Fixture[] | null>(null);
  private ratings = toSignal(this.api.teamRatings().pipe(catchError(() => of(null))), { initialValue: undefined });
  private players = toSignal(this.api.playerStats().pipe(catchError(() => of(null))), { initialValue: undefined });
  // Gols e assistências somados jogo a jogo no Worker (o número da temporada da API leva dias para mudar).
  private leaders = toSignal(this.api.leaders().pipe(catchError(() => of(null))), { initialValue: undefined });
  protected failed = signal(false);

  protected section = signal<Section>('jogos');
  protected sections: TabOption<Section>[] = [
    { id: 'jogos', label: 'Jogos' },
    { id: 'resumo', label: 'Resumo' },
    { id: 'elenco', label: 'Elenco' },
  ];

  /** Acumulado da tabela do elenco (totais ou médias), o mesmo filtro da página de jogadores. */
  protected mode = signal<Accumulation>('total');
  protected accumulations: ToggleOption<Accumulation>[] = ACCUMULATIONS;
  protected modeLabel = computed(() => ACCUMULATIONS.find((a) => a.id === this.mode())!.label);

  /** Jogos deste time rolando agora (placar ao vivo, os mesmos da página do campeonato). */
  private liveGames = computed(() => [...this.live.byId().values()].filter((f) => isLive(f) && this.plays(f)));

  /** Classificação ao vivo: a da API, mais os jogos que ela ainda não contou e os rolando. */
  protected table = computed(() => {
    const base = this.standings();
    if (!base) return null;
    return liveStandings(base, this.liveGames(), this.finished());
  });
  protected row = computed(() => this.table()?.find((s) => s.team.id === this.teamId()) ?? null);
  protected team = computed<Team | null>(() => this.row()?.team ?? null);
  protected notFound = computed(() => !!this.table() && !this.row());
  protected zone = computed(() => {
    const table = this.table();
    const row = this.row();
    return table && row ? (positionZones(table)[row.rank - 1] ?? null) : null;
  });

  /**
   * Projeção: chance de terminar em cada posição, pela mesma simulação das chances do campeonato (os jogos
   * que faltam, os rolando com o placar atual). Só as posições com chance de 0,5% ou mais. `undefined`
   * carregando; `null` sem o que projetar (começo da temporada ou campeonato encerrado: o motivo em `projectionNote`).
   */
  protected projection = computed<ProjectionRow[] | null | undefined>(() => {
    const standings = this.standings();
    const remaining = this.remaining();
    if (!standings || !remaining) return undefined;
    if (medianPlayed(standings) < PROJECTION_MIN_GAMES) return null;
    const { table, matches } = seasonSimulation(standings, this.finished(), [...this.live.byId().values()], remaining);
    if (!matches.some((m) => m.home === this.teamId() || m.away === this.teamId())) return null;
    const positions = simulateChances(table, matches, []).get(this.teamId())?.positions;
    if (!positions) return null;
    const zones = positionZones(table);
    const best = Math.max(...positions);
    return positions
      .map((p, i) => ({ position: i + 1, chance: p, text: formatChance(p), width: (p / best) * 100, zone: zones[i]?.id ?? null, best: p === best }))
      .filter((r) => r.chance >= 0.005);
  });
  protected projectionNote = computed(() => {
    const standings = this.standings();
    return standings && medianPlayed(standings) < PROJECTION_MIN_GAMES
      ? `A projeção aparece depois que os times disputarem ${PROJECTION_MIN_GAMES} jogos.`
      : 'Campeonato encerrado para o time: a posição final já está definida.';
  });
  protected projectionSubtitle = `Chance de terminar em cada posição · ${formatNumber(SIMULATIONS)} simulações`;

  protected history = computed(() => {
    const f = this.finished();
    return f ? (positionHistory(f).get(this.teamId()) ?? []) : null;
  });

  /** Últimos 5 resultados, do mais antigo ao mais recente (com o jogo rolando no fim), como na classificação. */
  protected form = computed<Array<{ result: FormResult; live: boolean }> | null>(() => {
    const done = this.lastGames();
    if (!done) return null;
    const chips = [...done].reverse().map((f) => ({ result: this.resultOf(f), live: false }));
    for (const f of this.liveGames()) chips.push({ result: this.resultOf(f), live: true });
    return chips.slice(-FORM_GAMES);
  });

  /** Próximos jogos: o rolando agora primeiro, depois os que faltam, por data. */
  protected nextGames = computed(() => {
    const remaining = this.remaining();
    if (!remaining) return null;
    const upcoming = remaining.filter((f) => this.plays(f)).sort((a, b) => a.fixture.timestamp - b.fixture.timestamp);
    return [...this.liveGames(), ...upcoming].slice(0, GAMES);
  });

  /** Últimos jogos encerrados, do mais recente ao mais antigo. */
  protected lastGames = computed(() => {
    const finished = this.finished();
    if (!finished) return null;
    return finished
      .filter((f) => this.plays(f) && FINISHED.has(f.fixture.status.short))
      .sort((a, b) => b.fixture.timestamp - a.fixture.timestamp)
      .slice(0, GAMES);
  });

  /** Posição em cada estatística da temporada, entre os 20 (a mesma lista do card do time do coração). */
  protected ranks = computed(() => {
    const r = this.ratings();
    if (r === undefined) return null;
    return r?.season ? teamRanks(r.season, this.teamId()) : [];
  });

  /** Destaques do elenco: melhor nota (entre os regulares), artilheiro, garçom e quem mais jogou. */
  protected squad = computed<SquadLeader[] | null>(() => {
    const data = this.players();
    if (data === undefined || this.leaders() === undefined) return null;
    const list = (data?.players ?? []).filter((p) => p.team.id === this.teamId());
    const top = (rows: PlayerRow[], value: (p: PlayerRow) => number) =>
      [...rows].sort((a, b) => value(b) - value(a) || b.minutes - a.minutes)[0] ?? null;
    const games = (p: PlayerRow) => `${p.appearances} ${p.appearances === 1 ? 'jogo' : 'jogos'}`;
    const leaders: Array<SquadLeader | null> = [];
    const regulars = list.filter((p) => p.rating !== null && p.appearances >= (data?.minAppearances ?? 0));
    const best = top(regulars, (p) => p.rating!);
    leaders.push(best && { label: 'Melhor nota', player: best, value: formatRating(best.rating!), rating: best.rating, detail: games(best) });
    // Artilheiro e garçom: do ranking do Worker (em dia), se o do time estiver nele; senão, da temporada.
    const ranking = this.leaders();
    const fromRanking = (stats: PlayerStat[] | undefined, label: string, value: (s: PlayerStat['statistics'][number]) => number) => {
      const best = stats?.find((p) => p.statistics[0].team.id === this.teamId());
      if (!best) return null;
      const s = best.statistics[0];
      const apps = s.games.appearences ?? 0;
      const player = list.find((p) => p.id === best.player.id) ?? ({ ...best.player, appearances: apps } as PlayerRow);
      return { label, player, value: String(value(s)), rating: null, detail: `${apps} ${apps === 1 ? 'jogo' : 'jogos'}` };
    };
    const scorer = top(list.filter((p) => p.goals > 0), (p) => p.goals);
    leaders.push(
      fromRanking(ranking?.scorers, 'Artilheiro', (s) => s.goals.total ?? 0) ??
        (scorer && { label: 'Artilheiro', player: scorer, value: String(scorer.goals), rating: null, detail: games(scorer) }),
    );
    const assister = top(list.filter((p) => p.assists > 0), (p) => p.assists);
    leaders.push(
      fromRanking(ranking?.assists, 'Mais assistências', (s) => s.goals.assists ?? 0) ??
        (assister && { label: 'Mais assistências', player: assister, value: String(assister.assists), rating: null, detail: games(assister) }),
    );
    const minutes = top(list, (p) => p.minutes);
    leaders.push(minutes && { label: 'Mais minutos', player: minutes, value: `${minutes.minutes}'`, rating: null, detail: games(minutes) });
    return leaders.filter((l): l is SquadLeader => !!l);
  });

  protected isFavorite = computed(() => this.favorite.team()?.id === this.teamId());

  constructor() {
    this.api.standings().subscribe({ next: (s) => this.standings.set(s), error: () => this.failed.set(true) });
    this.api.finishedFixtures().subscribe({ next: (f) => this.finished.set(f), error: () => this.failed.set(true) });
    this.api.remainingFixtures().subscribe({ next: (f) => this.remaining.set(f), error: () => this.remaining.set([]) });
    this.live.start();

    const title = inject(Title);
    effect(() => {
      const team = this.team();
      if (team) title.setTitle(`${team.name} · Arquibancada`);
      else if (this.notFound()) title.setTitle('Time não encontrado · Arquibancada');
    });
  }

  protected toggleFavorite() {
    const team = this.team();
    if (team) this.favorite.set(this.isFavorite() ? null : team);
  }

  /** Dia do jogo, em cima de cada linha (as listas misturam semanas diferentes). */
  protected dayLabel(f: Fixture): string {
    const label = new Date(f.fixture.timestamp * 1000).toLocaleDateString('pt-BR', {
      timeZone: TZ,
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
    });
    return label[0].toUpperCase() + label.slice(1);
  }

  protected goalsDiff(s: Standing): string {
    return s.goalsDiff > 0 ? `+${s.goalsDiff}` : String(s.goalsDiff);
  }

  private plays(f: Fixture): boolean {
    return f.teams.home.id === this.teamId() || f.teams.away.id === this.teamId();
  }

  private resultOf(f: Fixture): FormResult {
    const home = f.teams.home.id === this.teamId();
    const [mine, theirs] = home ? [f.goals.home ?? 0, f.goals.away ?? 0] : [f.goals.away ?? 0, f.goals.home ?? 0];
    return mine > theirs ? 'V' : mine < theirs ? 'D' : 'E';
  }

  protected ratingClass = ratingClass;
  protected skeleton = Array.from({ length: GAMES }, (_, i) => i);
}

/** Linha da projeção: uma posição final e a chance de o time terminar nela. */
interface ProjectionRow {
  position: number;
  chance: number;
  text: string;
  /** Largura da barra (%), em relação à posição mais provável. */
  width: number;
  /** Zona da posição (cor da barra, como na classificação). */
  zone: string | null;
  best: boolean;
}

// Jogos da maioria dos times para a projeção aparecer (as mesmas das chances do campeonato).
const PROJECTION_MIN_GAMES = 5;

/** Jogos disputados pela maioria dos times (mediana): um jogo adiado não muda a conta. */
function medianPlayed(table: Standing[]): number {
  const played = table.map((s) => s.all.played).sort((a, b) => a - b);
  return played[Math.floor(played.length / 2)] ?? 0;
}
