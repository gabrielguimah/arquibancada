import { Component, computed, input } from '@angular/core';
import { Team } from '../../../api/api-football';
import { Card } from '../../../shared/components/card/card';
import { Crest } from '../../../shared/directives/crest';
import { MatchChances, formatChance } from '../../campeonato/utils/chances';

/**
 * Chances de vitória de cada time e de empate, logo abaixo do placar: os números com o time ao lado e uma
 * barra dividida nas três partes (mandante em azul, empate em cinza, visitante em laranja). Vêm do mesmo
 * modelo das chances do campeonato; com a bola rolando, contam o placar e o tempo que falta.
 */
@Component({
  selector: 'app-match-odds',
  imports: [Card, Crest],
  template: `
    <app-card icon="casino" heading="Chances de vitória" [subtitle]="subtitle()" [loading]="!view()" [live]="live()">
      @if (view(); as v) {
        <div class="labels">
          <span class="side home">
            <img crest [src]="v.home.logo" alt="" width="20" height="20" />
            <span class="team">{{ v.home.name }}</span>
            <strong>{{ format(v.chances.home) }}</strong>
          </span>
          <span class="side draw">Empate <strong>{{ format(v.chances.draw) }}</strong></span>
          <span class="side away">
            <strong>{{ format(v.chances.away) }}</strong>
            <span class="team">{{ v.away.name }}</span>
            <img crest [src]="v.away.logo" alt="" width="20" height="20" />
          </span>
        </div>
        <div class="bar" role="img" [attr.aria-label]="label()">
          <span class="part home" [style.flex-grow]="v.chances.home"></span>
          <span class="part draw" [style.flex-grow]="v.chances.draw"></span>
          <span class="part away" [style.flex-grow]="v.chances.away"></span>
        </div>
      } @else {
        <!-- Esqueleto: a classificação (base do cálculo) ou a própria partida ainda carregando. -->
        <div class="labels" aria-hidden="true">
          <span class="sk sk-side"></span>
          <span class="sk sk-draw"></span>
          <span class="sk sk-side"></span>
        </div>
        <span class="sk sk-bar" aria-hidden="true"></span>
      }
    </app-card>
  `,
  styles: `
    :host {
      display: block;
      // Azul e laranja: distintos também para daltônicos, nos dois modos (claro e escuro).
      --odds-home: light-dark(#2563eb, #3b82f6);
      --odds-away: light-dark(#ea580c, #f26a1b);
    }

    .labels {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      align-items: center;
      gap: 8px;
      font-size: 0.85rem;
    }

    .side {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;

      img {
        flex: none;
        object-fit: contain;
      }

      strong {
        font-size: 1rem;
        font-variant-numeric: tabular-nums;
      }
    }

    .away {
      justify-content: flex-end;
    }

    .draw {
      color: var(--muted);

      strong {
        color: var(--text);
      }
    }

    .team {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 600;
    }

    // Barra nas três partes, com um respiro entre elas e as pontas arredondadas.
    .bar {
      display: flex;
      gap: 2px;
      height: 10px;
      margin-top: 10px;
    }

    .part {
      min-width: 2px;
      flex-basis: 0;

      &:first-child {
        border-radius: 5px 0 0 5px;
      }

      &:last-child {
        border-radius: 0 5px 5px 0;
      }
    }

    .part.home {
      background: var(--odds-home);
    }

    .part.draw {
      background: var(--subtle);
    }

    .part.away {
      background: var(--odds-away);
    }

    // Celular: só o escudo e o número de cada time (o nome não cabe ao lado).
    @media (max-width: 560px) {
      .side .team {
        display: none;
      }
    }

    .sk-side {
      width: 110px;
      max-width: 100%;
      height: 16px;

      &:last-child {
        justify-self: end;
      }
    }

    .sk-draw {
      width: 80px;
      height: 14px;
    }

    .sk-bar {
      display: block;
      height: 10px;
      margin-top: 10px;
      border-radius: 5px;
    }

    // Celular: o esqueleto de cada time no tamanho do escudo com o número.
    @media (max-width: 560px) {
      .sk-side {
        width: 60px;
      }
    }
  `,
})
export class MatchOdds {
  /** Sem os times (a partida ainda carregando): só o esqueleto do card. */
  home = input<Team | null>(null);
  away = input<Team | null>(null);
  /** Times e chances, quando os dois chegaram; sem eles, o esqueleto. */
  protected view = computed(() => {
    const home = this.home();
    const away = this.away();
    const chances = this.chances();
    return home && away && chances ? { home, away, chances } : null;
  });
  /** `null` enquanto a classificação (base do cálculo) carrega. */
  chances = input<MatchChances | null>(null);
  /** Jogo em andamento: as chances já contam o placar e o tempo que falta. */
  live = input(false);

  protected subtitle = computed(() =>
    this.live() ? 'Ao vivo: com o placar e o tempo que faltam' : 'Pelos gols da temporada e o mando de campo',
  );
  protected label = computed(() => {
    const v = this.view();
    if (!v) return '';
    const { home, away, chances: c } = v;
    return `${home.name} ${this.format(c.home)}, empate ${this.format(c.draw)}, ${away.name} ${this.format(c.away)}`;
  });
  protected format = formatChance;
}
