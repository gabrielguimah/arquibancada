import { Location } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { NavigationHistory } from '../../services/navigation-history';

/**
 * "Voltar" do topo das páginas de time, jogador e partida: volta para a página do site de onde a pessoa
 * veio, com o nome dela ("‹ Flamengo", "‹ Botafogo x São Paulo"), como o voltar do navegador (a página
 * anterior volta como estava). Sem página anterior no site (entrou direto, por link ou nova aba), leva ao
 * destino padrão (`fallback`, com o nome `fallbackLabel`).
 */
@Component({
  selector: 'app-back-link',
  imports: [MatIcon, RouterLink],
  template: `
    @if (history.previous(); as p) {
      <a class="back-link" [href]="p.url" (click)="back($event)"><mat-icon aria-hidden="true">chevron_left</mat-icon><span class="label">{{ p.label }}</span></a>
    } @else {
      <a class="back-link" [routerLink]="fallback()"><mat-icon aria-hidden="true">chevron_left</mat-icon><span class="label">{{ fallbackLabel() }}</span></a>
    }
  `,
  styles: `
    :host {
      display: block;
    }

    // Nome longo (partida) não estica a página: corta com "…".
    .back-link {
      max-width: 100%;

      mat-icon {
        flex: none;
      }
    }

    .label {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
})
export class BackLink {
  protected history = inject(NavigationHistory);
  private location = inject(Location);

  /** Destino sem página anterior no site (ex.: `/times`). */
  fallback = input.required<string>();
  fallbackLabel = input.required<string>();

  protected back(event: MouseEvent) {
    // Ctrl/Cmd/Shift/botão do meio: deixa o navegador abrir o endereço (nova aba ou janela).
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.location.back();
  }
}
