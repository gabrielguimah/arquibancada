import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { Standing, Team } from '../../../api/api-football';
import { Card } from '../../../shared/components/card/card';
import { zoneBands } from '../../../shared/utils/zones';
import { RoundPosition } from './position-history';

// Altura do gráfico e respiros em volta da área das linhas (rótulos dos eixos e da posição final).
const HEIGHT = 240;
const PAD = { top: 12, right: 40, bottom: 26, left: 34 };
// Rodadas marcadas no eixo de baixo (e a última da temporada).
const ROUND_TICK_STEP = 5;
// Abaixo desta largura, metade dos rótulos de rodada.
const NARROW_PX = 480;
// Posições com linha de grade e rótulo (1º, 5º, 10º…), além da última.
const RANK_TICKS = [1, 5, 10, 15];

interface Point extends RoundPosition {
  x: number;
  y: number;
}

/**
 * Evolução na tabela (página do time): a posição do time ao fim de cada rodada, numa linha (1º no alto),
 * com as faixas da classificação ao fundo (Libertadores, Sul-Americana, rebaixamento). Passar o dedo ou o
 * mouse mostra a rodada; as setas do teclado também. Sem `positions` (ainda carregando): esqueleto.
 */
@Component({
  selector: 'app-position-chart',
  imports: [Card],
  templateUrl: './position-chart.html',
  styleUrl: './position-chart.scss',
})
export class PositionChart {
  team = input<Team | null>(null);
  /** Posição ao fim de cada rodada; `null` enquanto carrega. */
  history = input<RoundPosition[] | null>(null);
  /** Classificação (as faixas das zonas e o número de times). */
  standings = input<Standing[] | null>(null);

  protected loading = computed(() => !this.history() || !this.standings());
  protected positions = computed(() => this.history() ?? []);
  /** Quantos times (as posições do eixo) e quantas rodadas tem a temporada (turno e returno). */
  private teamCount = computed(() => Math.max(2, this.standings()?.length ?? 20));
  private totalRounds = computed(() => Math.max((this.teamCount() - 1) * 2, this.positions().at(-1)?.round ?? 0));

  // Largura do gráfico (acompanha o card): desenhado no tamanho real, sem esticar linhas e pontos.
  private plot = viewChild<ElementRef<HTMLElement>>('plot');
  protected width = signal(0);
  protected readonly height = HEIGHT;
  protected readonly pad = PAD;

  private x = (round: number) => PAD.left + ((round - 1) / Math.max(1, this.totalRounds() - 1)) * (this.width() - PAD.left - PAD.right);
  private y = (rank: number) => PAD.top + ((rank - 1) / (this.teamCount() - 1)) * (HEIGHT - PAD.top - PAD.bottom);

  protected points = computed<Point[]>(() => {
    if (!this.width()) return [];
    return this.positions().map((p) => ({ ...p, x: this.x(p.round), y: this.y(p.rank) }));
  });
  protected path = computed(() =>
    this.points()
      .map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' '),
  );

  /** Faixas da classificação ao fundo (meia linha acima e abaixo de cada posição). */
  protected bands = computed(() => {
    if (!this.width() || !this.standings()) return [];
    const step = (HEIGHT - PAD.top - PAD.bottom) / (this.teamCount() - 1);
    return zoneBands(this.standings()!).map((b) => ({
      id: b.zone.id,
      y: Math.max(0, this.y(b.from) - step / 2),
      height: Math.min(HEIGHT - PAD.bottom + step / 2, this.y(b.to) + step / 2) - Math.max(0, this.y(b.from) - step / 2),
    }));
  });

  protected rankTicks = computed(() =>
    this.width() ? [...RANK_TICKS, this.teamCount()].map((rank) => ({ rank, y: this.y(rank) })) : [],
  );
  protected roundTicks = computed(() => {
    if (!this.width()) return [];
    const total = this.totalRounds();
    // Celular: de 10 em 10, para os números não se encostarem; nenhum colado no da última rodada.
    const step = this.width() < NARROW_PX ? ROUND_TICK_STEP * 2 : ROUND_TICK_STEP;
    const rounds = [1];
    for (let r = step; r <= total - step / 2; r += step) rounds.push(r);
    rounds.push(total);
    return rounds.map((round) => ({ round, x: this.x(round) }));
  });

  /** Melhor e pior posição na temporada, no subtítulo. */
  protected subtitle = computed(() => {
    const list = this.positions();
    if (!list.length) return 'Posição ao fim de cada rodada';
    const ranks = list.map((p) => p.rank);
    return `Posição ao fim de cada rodada · melhor ${Math.min(...ranks)}º, pior ${Math.max(...ranks)}º`;
  });

  /** Rodada em foco (mouse, dedo ou teclado): linha vertical, ponto e a caixinha com a posição. */
  protected focused = signal<number | null>(null);
  protected focusPoint = computed(() => {
    const i = this.focused();
    return i === null ? null : (this.points()[i] ?? null);
  });
  protected last = computed(() => this.points().at(-1) ?? null);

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
    // Trocou o time (outra página de time): tira o foco da rodada.
    effect(() => {
      this.team();
      this.focused.set(null);
    });
  }

  /** Rodada mais perto do ponteiro (o alvo é a coluna inteira, não a linha de 2 px). */
  protected track(event: PointerEvent) {
    const points = this.points();
    if (!points.length) return;
    const left = (event.currentTarget as Element).getBoundingClientRect().left;
    const x = event.clientX - left;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i].x - x) < Math.abs(points[best].x - x)) best = i;
    this.focused.set(best);
  }

  protected key(event: KeyboardEvent) {
    const n = this.points().length;
    if (!n) return;
    const current = this.focused() ?? n - 1;
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: n - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.focused.set(Math.max(0, Math.min(n - 1, next)));
  }

  /** Caixinha à esquerda do ponto na metade direita do gráfico (para não sair do card). */
  protected tipLeft = computed(() => {
    const p = this.focusPoint();
    return !!p && p.x > this.width() / 2;
  });
}
