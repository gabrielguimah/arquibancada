import { Component, input, output } from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';
import { RANKED_METRICS, TeamMetric, TeamRank } from '../utils/team-metrics';

/**
 * Posição de um time em cada estatística, entre os times do campeonato: nome, valor e a posição numa
 * pílula (1º no azul do melhor da partida; 3 melhores na cor de vitória; 3 piores em vermelho). `null`:
 * esqueleto com as mesmas linhas. Com `pickable`, cada linha é um botão (`pick`: abrir na tabela).
 */
@Component({
  selector: 'app-team-ranks',
  imports: [MatTooltip],
  template: `
    @if (ranks(); as list) {
      <ul class="ranks">
        @for (r of list; track r.metric.id) {
          <li>
            @if (pickable()) {
              <button type="button" class="row" (click)="pick.emit(r.metric.id)" [matTooltip]="'Ver ' + r.metric.title.toLowerCase() + ' na tabela'">
                <span class="label">{{ r.label }}</span>
                <span class="value">{{ r.text }}</span>
                <span class="rank" [class]="r.tone ?? ''">{{ r.rank }}º</span>
              </button>
            } @else {
              <span class="row">
                <span class="label">{{ r.label }}</span>
                <span class="value">{{ r.text }}</span>
                <span class="rank" [class]="r.tone ?? ''">{{ r.rank }}º</span>
              </span>
            }
          </li>
        }
      </ul>
    } @else {
      <ul class="ranks" aria-busy="true">
        @for (i of skeleton; track i) {
          <li aria-hidden="true">
            <span class="row">
              <span class="sk sk-label"></span>
              <span class="sk sk-num"></span>
              <span class="sk sk-pill"></span>
            </span>
          </li>
        }
      </ul>
    }
  `,
  styleUrl: './team-ranks.scss',
})
export class TeamRanks {
  ranks = input<TeamRank[] | null>(null);
  pickable = input(false);
  pick = output<TeamMetric['id']>();

  protected skeleton = RANKED_METRICS.map((_, i) => i);
}
