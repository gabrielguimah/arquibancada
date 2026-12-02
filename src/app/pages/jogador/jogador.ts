import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, map, of, startWith, switchMap } from 'rxjs';
import { ApiFootball, PlayerGame, PlayerStats } from '../../api/api-football';
import { retryWhileBuilding } from '../../api/retry';
import { BackLink } from '../../shared/components/back-link/back-link';
import { Card } from '../../shared/components/card/card';
import { FiltersPanel } from '../../shared/components/filters-panel/filters-panel';
import { FormChip, FormResult } from '../../shared/components/form-chip/form-chip';
import { Notice, NoticeMessage } from '../../shared/components/notice/notice';
import { Pager } from '../../shared/components/pager/pager';
import { RankList } from '../../shared/components/rank-list/rank-list';
import { SectionTabs, TabOption } from '../../shared/components/section-tabs/section-tabs';
import { ToggleGroup, ToggleOption } from '../../shared/components/toggle-group/toggle-group';
import { Crest } from '../../shared/directives/crest';
import { PlayerPhoto, RetryImage } from '../../shared/directives/player-photo';
import { country } from '../../shared/utils/countries';
import { TZ } from '../../shared/utils/fixture-status';
import { formatNumber } from '../../shared/utils/number-format';
import { ACCUMULATIONS, Accumulation } from '../../shared/utils/player-columns';
import { playerName } from '../../shared/utils/player-name';
import { formatRating, ratingClass } from '../../shared/utils/rating';
import { RatingChart } from './rating-chart/rating-chart';
import { SectionDef, sectionRows, sectionsFor } from './utils/player-sections';
import { transferLines } from './utils/transfers';

const GAMES_PAGE = 5;

type Section = 'jogos' | 'estatisticas' | 'carreira';

const POSITIONS: Record<string, string> = { G: 'Goleiro', D: 'Defensor', M: 'Meio-campista', F: 'Atacante' };

/** Linha da lista de jogos: o jogo do ponto de vista do jogador. */
interface GameLine {
  game: PlayerGame;
  date: string;
  home: boolean;
  opponent: PlayerGame['home'];
  result: FormResult;
  score: string;
  /** "90'" (titular) ou "Entrou · 25'". */
  minutes: string;
}

/**
 * Página de um jogador (`/jogadores/:id`): foto, clube, posição, idade e país; os números da temporada
 * (somados jogo a jogo no Worker); a lista dos jogos (cada um leva à partida), 5 por página, com a nota em
 * cada jogo embaixo; as estatísticas por grupo, com a posição dele entre os regulares; e a carreira (as
 * transferências, numa tabela). No celular, em abas (Jogos, Estatísticas, Carreira).
 */
@Component({
  selector: 'app-jogador',
  imports: [BackLink, Card, Crest, FiltersPanel, FormChip, MatIcon, MatTooltip, NgTemplateOutlet, Notice, Pager, PlayerPhoto, RankList, RetryImage, RatingChart, RouterLink, SectionTabs, ToggleGroup],
  templateUrl: './jogador.html',
  styleUrl: './jogador.scss',
})
export class Jogador {
  private api = inject(ApiFootball);

  private id$ = inject(ActivatedRoute).paramMap.pipe(map((p) => Number(p.get('id'))));
  protected playerId = toSignal(this.id$, { initialValue: 0 });

  private stats = signal<PlayerStats | null>(null);
  protected statsMessage = signal<NoticeMessage | null>(null);
  /** Jogos do jogador: `undefined` carregando, `null` se falhou. */
  protected games = toSignal(
    this.id$.pipe(switchMap((id) => this.api.playerGames(id).pipe(catchError(() => of(null)), startWith(undefined)))),
    { initialValue: undefined },
  );
  protected profile = toSignal(this.id$.pipe(switchMap((id) => this.api.playerProfile(id).pipe(startWith(undefined)))), {
    initialValue: undefined,
  });

  /** Carreira: transferências, da mais recente à mais antiga; `undefined` carregando, `null` se falhou. */
  protected transfers = toSignal(
    this.id$.pipe(
      switchMap((id) =>
        this.api.playerTransfers(id).pipe(
          map(transferLines),
          catchError(() => of(null)),
          startWith(undefined),
        ),
      ),
    ),
    { initialValue: undefined },
  );
  /** Times do Brasileirão (os da tabela de jogadores): só eles têm página para o link da carreira levar. */
  protected leagueTeams = computed(() => new Set(this.stats()?.players.map((p) => p.team.id)));

  protected section = signal<Section>('jogos');
  protected sections: TabOption<Section>[] = [
    { id: 'jogos', label: 'Jogos' },
    { id: 'estatisticas', label: 'Estatísticas' },
    { id: 'carreira', label: 'Carreira' },
  ];

  protected mode = signal<Accumulation>('total');
  protected accumulations: ToggleOption<Accumulation>[] = ACCUMULATIONS;
  protected modeLabel = computed(() => ACCUMULATIONS.find((a) => a.id === this.mode())!.label);

  /** Linha do jogador na tabela de jogadores; `undefined` carregando, `null` se não jogou o Brasileirão. */
  protected row = computed(() => {
    const s = this.stats();
    if (!s) return undefined;
    return s.players.find((p) => p.id === this.playerId()) ?? null;
  });
  protected notFound = computed(() => this.row() === null && this.games() !== undefined && !this.games()?.length);

  protected name = computed(() => this.row()?.name ?? playerName(this.profile()?.name ?? null) ?? null);
  /** Nome completo do cadastro, embaixo do nome curto (quando é diferente dele). */
  protected fullName = computed(() => {
    const p = this.profile();
    const full = p ? [p.firstname, p.lastname].filter(Boolean).join(' ') : '';
    return full && full !== this.name() ? full : null;
  });
  protected photo = computed(() => this.row()?.photo ?? this.profile()?.photo ?? '');
  protected keeper = computed(() => this.row()?.position === 'G');

  /** País de nascimento: bandeira ao lado do nome (com o nome do país na dica). */
  protected country = computed(() => country(this.profile()?.nationality ?? null));

  /**
   * Posição, idade e altura, numa linha (o ponto fica preso à palavra de antes ao quebrar a linha). O país
   * vai na bandeira, ao lado do nome; só entra aqui, em texto, se não houver bandeira para ele.
   */
  protected meta = computed(() => {
    const c = this.country();
    const p = this.profile();
    const position = POSITIONS[this.row()?.position ?? ''];
    const height = p?.height ? Number.parseInt(p.height, 10) : NaN;
    return [
      position,
      p?.age ? `${p.age} anos` : null,
      c && !c.flag ? c.name : null,
      Number.isFinite(height) ? `${formatNumber(height / 100, 2)} m` : null,
    ]
      .filter(Boolean)
      .join('\u00a0· ');
  });

  protected starts = computed(() => {
    const g = this.games();
    return g ? g.filter((x) => !x.substitute).length : null;
  });

  /** Grupo de estatísticas escolhido (pílulas do card); volta ao Geral ao trocar de jogador. */
  protected statGroups = computed(() => {
    const row = this.row();
    return row ? sectionsFor(row) : [];
  });
  protected group = linkedSignal<SectionDef[], string>({ source: this.statGroups, computation: () => 'geral' });
  protected groupRows = computed(() => {
    const row = this.row();
    const s = this.stats();
    const def = this.statGroups().find((g) => g.id === this.group());
    if (!row || !s || !def) return null;
    return sectionRows(def, row, s.players, s.minAppearances, this.mode());
  });
  protected statsSubtitle = computed(() => {
    const row = this.row();
    const s = this.stats();
    if (!row || !s) return '';
    const what = { total: 'Totais', game: 'Médias por jogo', p90: 'Médias por 90 minutos' }[this.mode()];
    return row.appearances >= s.minAppearances
      ? `${what} · posição entre os regulares (${s.minAppearances}+ jogos)`
      : `${what} · sem posição: menos de ${s.minAppearances} jogos`;
  });

  /** Lista de jogos, do mais recente ao mais antigo, com paginação. */
  protected lines = computed<GameLine[] | null>(() => {
    const games = this.games();
    if (!games) return null;
    return games.map((g) => {
      const home = g.home.id === g.team;
      const [mine, theirs] = home ? [g.score.home, g.score.away] : [g.score.away, g.score.home];
      return {
        game: g,
        date: new Date(g.timestamp * 1000).toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }),
        home,
        opponent: home ? g.away : g.home,
        result: mine > theirs ? 'V' : mine < theirs ? 'D' : 'E',
        score: `${mine}–${theirs}`,
        minutes: g.substitute ? `Entrou · ${g.minutes}'` : `${g.minutes}'`,
      };
    });
  });
  protected page = linkedSignal({ source: this.playerId, computation: () => 1 });
  protected pages = computed(() => Math.max(1, Math.ceil((this.lines()?.length ?? 0) / GAMES_PAGE)));
  protected visibleLines = computed(() => {
    const start = (this.page() - 1) * GAMES_PAGE;
    return this.lines()?.slice(start, start + GAMES_PAGE) ?? null;
  });

  constructor() {
    this.loadStats();
    const title = inject(Title);
    effect(() => {
      const name = this.name();
      if (name) title.setTitle(`${name} · Arquibancada`);
      else if (this.notFound()) title.setTitle('Jogador não encontrado · Arquibancada');
    });
  }

  /** Tabela de jogadores, montada em segundo plano no Worker: enquanto não fica pronta, avisa e tenta de novo. */
  private loadStats() {
    this.api
      .playerStats()
      .pipe(
        retryWhileBuilding(() =>
          this.statsMessage.set({ kind: 'wait', text: 'Números dos jogadores sendo montados. Eles aparecem aqui em alguns minutos.' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe({
        next: (s) => {
          this.stats.set(s);
          this.statsMessage.set(null);
        },
        error: () => this.statsMessage.set({ kind: 'error', text: 'Não foi possível carregar os números do jogador.' }),
      });
  }

  protected ratingClass = ratingClass;
  protected formatRating = formatRating;
  protected skeleton = Array.from({ length: GAMES_PAGE }, (_, i) => i);
}
