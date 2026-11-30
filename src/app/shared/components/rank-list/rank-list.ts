import { Component, input, output } from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';

/** Linha da lista: a estatística, o valor e a posição entre os comparados (time ou jogador). */
export interface RankRow {
  id: string;
  /** Nome da estatística no tooltip do clique ("Ver gols marcados na tabela"). */
  title: string;
  /** Nome na linha: onde menor é melhor, "Menos …" (o 1º é quem tem menos). */
  label: string;
  text: string;
  /** `null`: sem posição (ex.: jogador abaixo do mínimo de jogos); a linha fica só com o valor. */
  rank: number | null;
  /** 1º lugar (azul do melhor da partida), entre os 3 melhores ou os 3 piores; senão, sem destaque. */
  tone: 'first' | 'top' | 'bottom' | null;
}

/**
 * Posição em cada estatística (de um time entre os times, de um jogador entre os jogadores): nome, valor
 * e a posição numa pílula (1º no azul do melhor da partida; 3 melhores na cor de vitória; 3 piores em
 * vermelho). `null`: esqueleto com `rows` linhas. Com `pickable`, cada linha é um botão (`pick`: o id da
 * estatística, para abrir na tabela).
 */
@Component({
  selector: 'app-rank-list',
  imports: [MatTooltip],
  template: `
    @if (ranks(); as list) {
      <ul class="ranks">
        @for (r of list; track r.id) {
          <li>
            @if (pickable()) {
              <button type="button" class="row" (click)="pick.emit(r.id)" [matTooltip]="'Ver ' + r.title.toLowerCase() + ' na tabela'">
                <span class="label">{{ r.label }}</span>
                <span class="value">{{ r.text }}</span>
                @if (r.rank !== null) {
                  <span class="rank" [class]="r.tone ?? ''">{{ r.rank }}º</span>
                }
              </button>
            } @else {
              <span class="row">
                <span class="label">{{ r.label }}</span>
                <span class="value">{{ r.text }}</span>
                @if (r.rank !== null) {
                  <span class="rank" [class]="r.tone ?? ''">{{ r.rank }}º</span>
                }
              </span>
            }
          </li>
        }
      </ul>
    } @else {
      <ul class="ranks" aria-busy="true">
        @for (i of skeleton(); track i) {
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
  styleUrl: './rank-list.scss',
})
export class RankList {
  ranks = input<RankRow[] | null>(null);
  pickable = input(false);
  /** Linhas do esqueleto (o card carregado fica do mesmo tamanho). */
  rows = input(11);
  pick = output<string>();

  protected skeleton = () => Array.from({ length: this.rows() }, (_, i) => i);
}
