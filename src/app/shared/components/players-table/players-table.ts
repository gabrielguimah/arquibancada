import { Component, ElementRef, computed, effect, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { ApiFootball, PlayerRow, PlayerStats } from '../../../api/api-football';
import { retryWhileBuilding } from '../../../api/retry';
import { Card } from '../card/card';
import { Notice, NoticeMessage } from '../notice/notice';
import { Crest } from '../../directives/crest';
import { PlayerPhoto } from '../../directives/player-photo';
import { Pager } from '../pager/pager';
import { NO_RATING_CLASS, NO_RATING_LABEL, NO_RATING_TITLE, ratingClass } from '../../utils/rating';
import {
  Accumulation,
  PLAYER_TABS,
  PlayerColumn,
  PlayerTab,
  columnValue,
  formatValue,
} from '../../utils/player-columns';

export const PAGE_SIZE = 10;

interface Sort {
  column: string;
  ascending: boolean;
}

interface Line {
  rank: number;
  player: PlayerRow;
  cells: Array<{ column: PlayerColumn; value: number | null; text: string }>;
}

/**
 * Grade de jogadores: abas por tipo de estatística, totais ou médias (por jogo, por 90 minutos),
 * ordenação por qualquer coluna, busca pelo nome (lupa no título) e paginação no rodapé. Os filtros vêm da
 * página: Regulares/Todos e o acumulado na de jogadores; na página de um time, só o acumulado, com o elenco
 * todo daquele time.
 */
@Component({
  selector: 'app-players-table',
  host: { '[class.one-team]': 'team() !== null' },
  imports: [Card, Crest, MatIcon, Notice, Pager, MatTooltip, PlayerPhoto, RouterLink],
  templateUrl: './players-table.html',
  styleUrl: './players-table.scss',
})
export class PlayersTable {
  private api = inject(ApiFootball);

  protected tabs = PLAYER_TABS;
  protected skeleton = Array.from({ length: 10 }, (_, i) => i);

  /** Só jogadores regulares (mínimo de jogos); `false` mostra todos. */
  regulars = input(true);
  /** Totais da temporada ou médias (por jogo, por 90 minutos): o filtro da página. */
  mode = input<Accumulation>('total');
  /** Só o elenco deste time (sem a coluna do escudo); `null` mostra o campeonato todo. */
  team = input<number | null>(null);
  heading = input('Jogadores');

  /** Subtítulo do card: totais ou médias, e de quem (ex.: "Médias por jogo, só dos regulares"). */
  protected subtitle = computed(() => {
    const what = { total: 'Totais da temporada', game: 'Médias por jogo', p90: 'Médias por 90 minutos' }[this.mode()];
    const who = this.team() !== null ? 'do elenco todo' : this.regulars() ? 'só dos regulares' : 'de todos os jogadores';
    return `${what}, ${who}`;
  });

  private data = signal<PlayerStats | null>(null);
  protected message = signal<NoticeMessage | null>(null);
  protected tab = signal<PlayerTab>(PLAYER_TABS[0]);
  protected sort = signal<Sort>({ column: PLAYER_TABS[0].sort, ascending: false });
  /** Busca pelo nome: o campo aparece pela lupa do título; fechar limpa a busca. */
  protected searchOpen = signal(false);
  protected query = signal('');
  private searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  // Volta para a primeira página quando muda o filtro, a aba, o modo, a ordenação ou a busca.
  protected page = linkedSignal({
    source: () => [this.regulars(), this.team(), this.tab(), this.mode(), this.sort(), this.query()],
    computation: () => 1,
  });

  /** Linhas que a tabela mostra: as do filtro, com a busca por cima (cada uma mantém a posição na ordenação). */
  private lines = computed<Line[] | null>(() => {
    const ranked = this.ranked();
    const q = normalize(this.query());
    // Pelo nome da tela ("B. Henrique") e pelo da API ("Bruno Henrique"): o primeiro nome também acha.
    return q && ranked ? ranked.filter((l) => normalize(`${l.player.name} ${l.player.apiName ?? ''}`).includes(q)) : ranked;
  });

  /** Mensagem da tabela vazia: o filtro, ou a busca sem resultado (com o lembrete dos regulares). */
  protected emptyText = computed(() => {
    const q = this.query().trim();
    if (!q) return 'Nenhum jogador neste filtro.';
    const hint = this.team() === null && this.regulars() ? ' entre os regulares (em Filtros, escolha Todos para ver quem jogou pouco)' : '';
    return `Nenhum jogador com "${q}"${hint}.`;
  });

  /** Todas as linhas do filtro, ordenadas e numeradas (a busca e a paginação recortam daqui). */
  private ranked = computed<Line[] | null>(() => {
    const d = this.data();
    if (!d) return null;
    const tab = this.tab();
    const mode = this.mode();
    const { column, ascending } = this.sort();
    const sortColumn = tab.columns.find((c) => c.id === column) ?? tab.columns[0];

    const team = this.team();
    const players = d.players.filter(
      (p) =>
        (team === null || p.team.id === team) &&
        (!this.regulars() || p.appearances >= d.minAppearances) &&
        (!tab.goalkeepers || p.position === 'G'),
    );
    const sorted = players
      .map((p) => ({ p, key: columnValue(sortColumn, p, mode) }))
      .sort((a, b) => {
        // Sem valor fica sempre no fim; empate desempata pela nota e pelo nome.
        if (a.key === null || b.key === null) return a.key === null ? (b.key === null ? 0 : 1) : -1;
        return (
          (ascending ? a.key - b.key : b.key - a.key) ||
          (b.p.rating ?? 0) - (a.p.rating ?? 0) ||
          a.p.name.localeCompare(b.p.name)
        );
      });
    return sorted.map(({ p }, i) => ({
      rank: i + 1,
      player: p,
      cells: tab.columns.map((c) => {
        const value = columnValue(c, p, mode);
        return { column: c, value, text: formatValue(c, value, mode) };
      }),
    }));
  });

  protected pages = computed(() => Math.max(1, Math.ceil((this.lines()?.length ?? 0) / PAGE_SIZE)));
  protected visible = computed(() => {
    const start = (this.page() - 1) * PAGE_SIZE;
    return this.lines()?.slice(start, start + PAGE_SIZE) ?? null;
  });
  protected empty = computed(() => this.lines()?.length === 0);

  constructor() {
    // Campo da busca aberto: o cursor já vai para ele.
    effect(() => {
      if (this.searchOpen()) this.searchInput()?.nativeElement.focus();
    });
    // A tabela é montada em segundo plano no Worker; enquanto não fica pronta, avisa e tenta de novo.
    this.api
      .playerStats()
      .pipe(
        retryWhileBuilding(() => this.message.set({ kind: 'wait', text: 'Tabela de jogadores sendo montada. Ela aparece aqui em alguns minutos.' })),
        takeUntilDestroyed(),
      )
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.message.set(null);
        },
        error: () => this.message.set({ kind: 'error', text: 'Não foi possível carregar.' }),
      });
  }

  protected toggleSearch() {
    if (this.searchOpen()) this.closeSearch();
    else this.searchOpen.set(true);
  }

  protected closeSearch() {
    this.searchOpen.set(false);
    this.query.set('');
  }

  protected clearSearch() {
    this.query.set('');
    this.searchInput()?.nativeElement.focus();
  }

  protected selectTab(tab: PlayerTab) {
    this.tab.set(tab);
    this.sort.set({ column: tab.sort, ascending: false });
  }

  /** Clique no cabeçalho: ordena pela coluna; de novo na mesma, inverte a ordem. */
  protected sortBy(c: PlayerColumn) {
    const current = this.sort();
    this.sort.set(
      current.column === c.id ? { column: c.id, ascending: !current.ascending } : { column: c.id, ascending: !!c.ascending },
    );
  }

  protected ariaSort(c: PlayerColumn): 'ascending' | 'descending' | null {
    const s = this.sort();
    return s.column === c.id ? (s.ascending ? 'ascending' : 'descending') : null;
  }

  protected ratingClass = ratingClass;
  protected noRating = { class: NO_RATING_CLASS, label: NO_RATING_LABEL, title: NO_RATING_TITLE };
}

/** Nome para a busca: sem acento, sem pontuação e em minúsculas ("M. Pereira" e "m pereira" batem). */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}
