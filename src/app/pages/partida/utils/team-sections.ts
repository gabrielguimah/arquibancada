import { signal } from '@angular/core';

/**
 * Listas que abrem e fecham em cada time (reservas, desfalques), abaixo do campo.
 *
 * - Times lado a lado (duas colunas): abrir a lista de um abre a do outro, para as colunas seguirem
 *   alinhadas.
 * - Um embaixo do outro (celular): abre só a lista tocada, do time tocado (senão a tela enche com as
 *   quatro listas de uma vez).
 *
 * `columns`: os blocos de cada time, para saber se estão lado a lado (mesma altura na tela).
 */
export class TeamSections {
  private open = signal(new Set<string>());

  constructor(private columns: () => HTMLElement[]) {}

  isOpen(team: number, list: string): boolean {
    return this.open().has(`${team}:${list}`);
  }

  set(team: number, list: string, value: boolean, teams: number[]) {
    const targets = this.sideBySide() ? teams : [team];
    this.open.update((current) => {
      const next = new Set(current);
      for (const t of targets) {
        if (value) next.add(`${t}:${list}`);
        else next.delete(`${t}:${list}`);
      }
      return next;
    });
  }

  private sideBySide(): boolean {
    const blocks = this.columns();
    return blocks.length > 1 && blocks.every((b) => b.offsetTop === blocks[0].offsetTop);
  }
}
