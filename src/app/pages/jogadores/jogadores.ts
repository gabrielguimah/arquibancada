import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiFootball, Fixture, PlayerStat, RatedPlayer, Team, TopRated } from '../../api/api-football';
import { LiveFixtures } from '../../shared/services/live-fixtures';
import { withLiveEvents } from './utils/live-leaders';
import { Card } from '../../shared/components/card/card';
import { PlayerPhoto } from '../../shared/directives/player-photo';
import { Notice, NoticeMessage } from '../../shared/components/notice/notice';
import { Crest } from '../../shared/directives/crest';
import { FiltersPanel } from '../../shared/components/filters-panel/filters-panel';
import { ACCUMULATIONS, Accumulation } from '../../shared/utils/player-columns';
import { Pager } from '../../shared/components/pager/pager';
import { SectionTabs, TabOption } from '../../shared/components/section-tabs/section-tabs';
import { ToggleGroup, ToggleOption } from '../../shared/components/toggle-group/toggle-group';
import { RoundTeamCard } from './round-team/round-team';
import { PlayersTable } from '../../shared/components/players-table/players-table';
import { formatRating, ratingClass } from '../../shared/utils/rating';

// Linhas por página de cada quadro (a altura dos quadros).
const PAGE_SIZE = 10;
// Fração dos jogos de quem mais jogou exigida no filtro "Regulares".
const REGULAR_FRACTION = 0.5;
// O ranking de notas é montado em segundo plano no Worker; enquanto não fica pronto, tenta de novo.
const RATED_RETRY_MS = 60_000;
// Com jogo a contar (rolando, ou que acabou e o Worker ainda não somou), busca a artilharia de novo neste
// intervalo; os lances dos jogos rolando entram na hora, pelos jogos ao vivo (a cada 15 s).
const LEADERS_REFRESH_MS = 60_000;

type Filter = 'todos' | 'regulares';

const FAILED: NoticeMessage = { kind: 'error', text: 'Não foi possível carregar.' };

/** Linha de um ranking, no mesmo formato para gols, assistências e notas. */
interface Leader {
  id: number;
  rank: number;
  name: string;
  photo: string;
  team: Team;
  value: number;
  appearances: number;
  detail: string;
}

/** Quadro da página (aba no celular). */
type Section = 'scorers' | 'assists' | 'team' | 'rated' | 'players';

interface Board {
  /** Lugar do quadro na grade da página (grid-area). */
  id: 'scorers' | 'assists' | 'rated';
  /** Ícone do título (Material Symbols) ou, no lugar dele, um SVG registrado (chuteira). */
  icon: string | null;
  svgIcon: string | null;
  title: string;
  subtitle: string;
  unit: string;
  rating: boolean;
  rows: Leader[];
  loading: boolean;
  message: NoticeMessage | null;
}

/** Dados de um ranking como chegaram da API, antes do filtro. */
interface Source<T> {
  data: T | null;
  message: NoticeMessage | null;
}

@Component({
  selector: 'app-jogadores',
  imports: [Card, RouterLink, PlayerPhoto, Crest, Notice, FiltersPanel, Pager, PlayersTable, RoundTeamCard, SectionTabs, ToggleGroup],
  templateUrl: './jogadores.html',
  styleUrl: './jogadores.scss',
})
export class Jogadores {
  private api = inject(ApiFootball);
  private retry?: ReturnType<typeof setTimeout>;

  protected filter = signal<Filter>('regulares');

  /** Celular e tela média: o quadro à mostra (no computador, todos na grade). */
  // Abas com o ícone do título de cada quadro (bola, chuteira, time, estrela); a tabela de jogadores,
  // sem ícone, fica com o nome. O nome vai também no aria-label e no tooltip das abas de ícone.
  protected sections: TabOption<Section>[] = [
    { id: 'scorers', label: 'Artilheiros', icon: 'sports_soccer' },
    { id: 'assists', label: 'Assistências', svgIcon: 'chuteira' },
    { id: 'team', label: 'Time da rodada', icon: 'groups', filled: true },
    { id: 'rated', label: 'Melhores notas', icon: 'star', filled: true },
    { id: 'players', label: 'Estatísticas' },
  ];
  protected section = signal<Section>('scorers');


  // Página atual de cada quadro, pelo título.
  private pages = signal<Record<string, number>>({});

  // Artilharia e assistências: o ranking do Worker (com os jogos que ele já somou) e, por cima, os lances
  // dos jogos que ele ainda não somou, vistos ao vivo nesta visita.
  private live = inject(LiveFixtures);
  private ranking = signal<{ counted: Set<number>; scorers: PlayerStat[]; assists: PlayerStat[] } | null>(null);
  private rankingMessage = signal<NoticeMessage | null>(null);
  private seenLive = signal(new Map<number, Fixture>());
  private uncounted = computed(() => {
    const counted = this.ranking()?.counted ?? new Set<number>();
    return [...this.seenLive().values()].filter((f) => !counted.has(f.fixture.id));
  });
  private scorers = computed<Source<Leader[]>>(() => {
    const r = this.ranking();
    if (!r) return { data: null, message: this.rankingMessage() };
    const players = withLiveEvents(r.scorers, this.uncounted(), 'goals');
    return { data: fromStats(players, (s) => s.goals.total ?? 0, scorerDetail), message: null };
  });
  private assists = computed<Source<Leader[]>>(() => {
    const r = this.ranking();
    if (!r) return { data: null, message: this.rankingMessage() };
    const players = withLiveEvents(r.assists, this.uncounted(), 'assists');
    return { data: fromStats(players, (s) => s.goals.assists ?? 0, gamesDetail), message: null };
  });
  private rated = signal<Source<TopRated>>({ data: null, message: null });

  /** Mínimo de jogos do filtro "Regulares": metade dos jogos de quem mais jogou no campeonato. */
  protected minAppearances = computed(() => {
    const rated = this.rated().data;
    if (rated) return rated.minAppearances;
    const apps = [...(this.scorers().data ?? []), ...(this.assists().data ?? [])].map((r) => r.appearances);
    return apps.length ? Math.ceil(Math.max(...apps) * REGULAR_FRACTION) : 0;
  });

  /** Acumulado da tabela de jogadores: totais da temporada ou médias. */
  protected mode = signal<Accumulation>('total');
  protected accumulations: ToggleOption<Accumulation>[] = ACCUMULATIONS;
  /** O que está escolhido, no botão Filtros (ex.: "Regulares · Por jogo"). */
  protected filtersSummary = computed(() => {
    const who = this.filter() === 'regulares' ? 'Regulares' : 'Todos os jogadores';
    return `${who} · ${ACCUMULATIONS.find((a) => a.id === this.mode())!.label}`;
  });

  /** Regulares / Todos (no botão Filtros), com a regra no ícone de informação. */
  protected filterOptions = computed<ToggleOption<Filter>[]>(() => [
    { id: 'regulares', label: 'Regulares', info: this.regularTip() },
    { id: 'todos', label: 'Todos os jogadores' },
  ]);

  protected regularTip = computed(() => {
    const min = this.minAppearances();
    return `Pelo menos metade dos jogos de quem mais jogou${min ? `: mínimo de ${min} jogos` : ''}.`;
  });

  protected boards = computed<Board[]>(() => {
    // O filtro Regulares/Todos vale só para as notas; artilharia e assistências mostram todos.
    const regulars = this.filter() === 'regulares';
    const rated = this.rated();
    return [
      board('scorers', 'sports_soccer', 'Artilheiros', 'Gols marcados', 'Gols', false, this.scorers(), withRanks),
      board('assists', 'svg:chuteira', 'Assistências', 'Passes para gol', 'Assist.', false, this.assists(), withRanks),
      // O subtítulo diz quem entra no ranking (o filtro da página).
      board('rated', 'star', 'Melhores notas', `Nota média na temporada, ${regulars ? 'só dos regulares' : 'de todos os jogadores'}`, 'Nota', true, {
        data: rated.data ? (regulars ? rated.data.response : rated.data.all).map(fromRated) : null,
        message: rated.message,
      }, withRanks),
    ];
  });

  constructor() {
    // Jogos ao vivo (os mesmos do placar da página do campeonato): guarda os vistos nesta visita, para os
    // gols não sumirem do ranking entre o apito final e o Worker somar o jogo.
    this.live.start();
    effect(() => {
      const live = this.live.byId();
      if (live.size) this.seenLive.update((seen) => new Map([...seen, ...live]));
    });
    const refresh = setInterval(() => {
      if (this.live.byId().size || this.uncounted().length) this.loadLeaders();
    }, LEADERS_REFRESH_MS);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.retry);
      clearInterval(refresh);
    });

    this.loadLeaders();
    this.loadRated();
  }

  /** Artilharia e assistências do Worker; sem ela (ainda montando), os rankings prontos da API. */
  private loadLeaders() {
    this.api.leaders().subscribe({
      next: (l) => this.ranking.set({ counted: new Set(l.fixtures), scorers: l.scorers, assists: l.assists }),
      error: () => {
        // Atualização que falhou: fica a que já está na tela.
        if (this.ranking()) return;
        forkJoin([this.api.topScorers(), this.api.topAssists()]).subscribe({
          next: ([scorers, assists]) => this.ranking.set({ counted: new Set(), scorers, assists }),
          error: () => this.rankingMessage.set(FAILED),
        });
      },
    });
  }

  private loadRated() {
    this.api.topRated().subscribe({
      next: (data) => this.rated.set({ data, message: null }),
      error: (err: HttpErrorResponse) => {
        if (err.status === 503) {
          this.rated.set({ data: null, message: { kind: 'wait', text: 'Ranking de notas sendo montado. Ele aparece aqui em alguns minutos.' } });
          this.retry = setTimeout(() => this.loadRated(), RATED_RETRY_MS);
        } else {
          this.rated.set({ data: null, message: FAILED });
        }
      },
    });
  }

  protected pagesOf(b: Board): number {
    return Math.max(1, Math.ceil(b.rows.length / PAGE_SIZE));
  }

  /** Página do quadro; se o filtro encolheu a lista, volta para a última que existe. */
  protected pageOf(b: Board): number {
    return Math.min(this.pages()[b.title] ?? 1, this.pagesOf(b));
  }

  protected setPage(b: Board, page: number) {
    this.pages.update((p) => ({ ...p, [b.title]: page }));
  }

  protected visible(b: Board): Leader[] {
    const start = (this.pageOf(b) - 1) * PAGE_SIZE;
    return b.rows.slice(start, start + PAGE_SIZE);
  }

  protected ratingClass = ratingClass;
  protected formatRating = formatRating;
}

function board(
  id: Board['id'],
  icon: string,
  title: string,
  subtitle: string,
  unit: string,
  rating: boolean,
  source: Source<Leader[]>,
  shape: (rows: Leader[]) => Leader[],
): Board {
  const rows = source.data ? shape(source.data) : [];
  const message = source.message ?? (source.data && !rows.length ? { kind: 'empty' as const, text: 'Nenhum jogador neste filtro.' } : null);
  const svg = icon.startsWith('svg:') ? icon.slice(4) : null;
  return {
    id,
    icon: svg ? null : icon,
    svgIcon: svg,
    title,
    subtitle,
    unit,
    rating,
    rows,
    loading: !source.data && !source.message,
    message,
  };
}

function fromStats(
  players: PlayerStat[],
  value: (s: PlayerStat['statistics'][number]) => number,
  detail: (s: PlayerStat['statistics'][number]) => string,
): Leader[] {
  return players.map((p) => {
    const s = p.statistics[0];
    return {
      id: p.player.id,
      rank: 0,
      name: p.player.name,
      photo: p.player.photo,
      team: s.team,
      value: value(s),
      appearances: s.games.appearences ?? 0,
      detail: detail(s),
    };
  });
}

function fromRated(p: RatedPlayer): Leader {
  return {
    id: p.player.id,
    rank: 0,
    name: p.player.name,
    photo: p.player.photo,
    team: p.team,
    value: p.rating,
    appearances: p.appearances,
    detail: `${p.appearances} jogos · ${p.goals} G · ${p.assists} A`,
  };
}

function scorerDetail(s: PlayerStat['statistics'][number]): string {
  const pens = s.penalty.scored ?? 0;
  return gamesDetail(s) + (pens ? ` · ${pens} de pênalti` : '');
}

function gamesDetail(s: PlayerStat['statistics'][number]): string {
  return `${s.games.appearences ?? 0} jogos`;
}

/** Posição de cada linha (empate não repete número). */
function withRanks(rows: Leader[]): Leader[] {
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}
