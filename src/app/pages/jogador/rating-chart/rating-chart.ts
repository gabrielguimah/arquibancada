import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { PlayerGame } from '../../../api/api-football';
import { Card } from '../../../shared/components/card/card';
import { TZ } from '../../../shared/utils/fixture-status';
import { formatRating } from '../../../shared/utils/rating';

// Altura do gráfico e respiros em volta das barras (rótulos dos eixos).
const HEIGHT = 200;
const PAD = { top: 10, right: 4, bottom: 24, left: 26 };
// Escala de 0 a 10 (barra começa no zero), com grade de 2 em 2.
const MAX = 10;
const TICKS = [0, 2, 4, 6, 8, 10];
const MAX_BAR = 22;
// Espaço mínimo entre os números das rodadas embaixo.
const LABEL_GAP_PX = 30;

interface Bar {
  game: PlayerGame;
  x: number;
  width: number;
  y: number;
  height: number;
  /** Décimo da nota (cor da paleta de notas); `null` sem nota. */
  tenth: number | null;
}

/**
 * Nota do jogador em cada jogo (página do jogador): uma barra por jogo, na ordem da temporada, com a cor do
 * selo de nota. Passar o dedo ou o mouse mostra o jogo; as setas do teclado também. `null`: esqueleto.
 */
@Component({
  selector: 'app-rating-chart',
  imports: [Card],
  templateUrl: './rating-chart.html',
  styleUrl: './rating-chart.scss',
})
export class RatingChart {
  /** Jogos do jogador (em qualquer ordem); `null` enquanto carrega. */
  games = input<PlayerGame[] | null>(null);

  protected loading = computed(() => this.games() === null);
  /** Na ordem da temporada (o mais antigo à esquerda). */
  protected ordered = computed(() => [...(this.games() ?? [])].sort((a, b) => a.timestamp - b.timestamp));

  private plot = viewChild<ElementRef<HTMLElement>>('plot');
  protected width = signal(0);
  protected readonly height = HEIGHT;
  protected readonly pad = PAD;

  protected y = (v: number) => PAD.top + (1 - v / MAX) * (HEIGHT - PAD.top - PAD.bottom);

  protected bars = computed<Bar[]>(() => {
    const list = this.ordered();
    const w = this.width();
    if (!w || !list.length) return [];
    const slot = (w - PAD.left - PAD.right) / list.length;
    // Barras finas, com 2 px de fundo entre elas.
    const width = Math.max(2, Math.min(MAX_BAR, slot - 2));
    return list.map((game, i) => {
      const rating = game.rating;
      const top = rating === null ? this.y(0) - 3 : this.y(rating);
      return {
        game,
        x: PAD.left + slot * i + (slot - width) / 2,
        width,
        y: top,
        height: this.y(0) - top,
        tenth: rating === null ? null : Math.min(100, Math.max(50, Math.floor(rating * 10 + 1e-9))),
      };
    });
  });

  protected ticks = computed(() => (this.width() ? TICKS.map((v) => ({ v, y: this.y(v) })) : []));

  /** Rodadas embaixo: espaçadas para não se encostarem, sempre com a última. */
  protected roundLabels = computed(() => {
    const bars = this.bars();
    if (!bars.length) return [];
    const slot = bars.length > 1 ? bars[1].x - bars[0].x : LABEL_GAP_PX;
    const every = Math.max(1, Math.ceil(LABEL_GAP_PX / slot));
    const last = bars.length - 1;
    return bars
      .map((b, i) => ({ i, round: b.game.round, x: b.x + b.width / 2 }))
      .filter(({ i }) => (last - i) % every === 0);
  });

  protected subtitle = computed(() => {
    const rated = this.ordered().filter((g) => g.rating !== null);
    if (!rated.length) return 'Notas em cada jogo';
    const ratings = rated.map((g) => g.rating!);
    const minutes = rated.reduce((t, g) => t + g.minutes, 0);
    const average = rated.reduce((t, g) => t + g.rating! * g.minutes, 0) / minutes;
    return `Notas em cada jogo · média ${formatRating(average)}, melhor ${formatRating(Math.max(...ratings))}`;
  });

  /** Jogo em foco (mouse, dedo ou teclado): barra em destaque e a caixinha com o jogo. */
  protected focused = signal<number | null>(null);
  protected focusBar = computed(() => {
    const i = this.focused();
    return i === null ? null : (this.bars()[i] ?? null);
  });
  protected tipLeft = computed(() => {
    const b = this.focusBar();
    return !!b && b.x > this.width() / 2;
  });

  constructor() {
    // Sem ResizeObserver (testes), lê a largura uma vez.
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => this.width.set(Math.round(entry.contentRect.width)));
    effect(() => {
      const el = this.plot()?.nativeElement;
      observer?.disconnect();
      if (el && observer) observer.observe(el);
      else if (el) this.width.set(el.clientWidth);
    });
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
    // Outro jogador (navegou de uma página de jogador para outra): tira o foco.
    effect(() => {
      this.games();
      this.focused.set(null);
    });
  }

  /** Jogo mais perto do ponteiro (o alvo é a coluna inteira, não só a barra). */
  protected track(event: PointerEvent) {
    const bars = this.bars();
    if (!bars.length) return;
    const x = event.clientX - (event.currentTarget as Element).getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < bars.length; i++) {
      if (Math.abs(bars[i].x + bars[i].width / 2 - x) < Math.abs(bars[best].x + bars[best].width / 2 - x)) best = i;
    }
    this.focused.set(best);
  }

  protected key(event: KeyboardEvent) {
    const n = this.bars().length;
    if (!n) return;
    const current = this.focused() ?? n - 1;
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: n - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.focused.set(Math.max(0, Math.min(n - 1, next)));
  }

  /** Jogo com o placar ("Flamengo 2 × 1 Palmeiras"). */
  protected matchLabel(g: PlayerGame): string {
    return `${g.home.name} ${g.score.home} × ${g.score.away} ${g.away.name}`;
  }

  protected detail(g: PlayerGame): string {
    const parts = [g.rating === null ? 'Sem nota' : `Nota ${formatRating(g.rating)}`, `${g.minutes}'`];
    if (g.goals) parts.push(`${g.goals} ${g.goals === 1 ? 'gol' : 'gols'}`);
    if (g.assists) parts.push(`${g.assists} ${g.assists === 1 ? 'assistência' : 'assistências'}`);
    return parts.join(' · ');
  }

  protected date(g: PlayerGame): string {
    return new Date(g.timestamp * 1000).toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
  }

  protected formatRating = formatRating;
}
