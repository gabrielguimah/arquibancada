import { Injectable, computed, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';

/** Página por onde a pessoa passou no site: endereço e o nome para o "Voltar". */
export interface HistoryEntry {
  /** Id da navegação que abriu a página (é o que o navegador devolve ao voltar para ela). */
  id: number;
  url: string;
  /** Nome da página para o botão ("Times", "Flamengo", "Botafogo x São Paulo"…). */
  label: string;
}

// Nome das páginas de lista, pelo endereço.
const LIST_PAGES: Record<string, string> = { '/': 'Campeonato', '/times': 'Times', '/jogadores': 'Jogadores' };
// Nome genérico das páginas de detalhe (quando o título ainda não tem o nome do time, jogador ou partida).
const DETAIL_PAGES: Array<[RegExp, string]> = [
  [/^\/times\/\d+/, 'Time'],
  [/^\/jogadores\/\d+/, 'Jogador'],
  [/^\/partida\/\d+/, 'Partida'],
];
const SUFFIX = ' · Arquibancada';

/**
 * Caminho da pessoa dentro do site (como a pilha do navegador): cada navegação empilha a página; o voltar
 * do navegador desempilha até ela. Serve ao "Voltar" das páginas de time, jogador e partida, que volta para
 * a página de onde a pessoa veio (com o nome dela) em vez de sempre para o mesmo lugar. Entrou direto na
 * página (link, nova aba, recarregou): não há anterior, e o "Voltar" usa o destino padrão da página.
 */
@Injectable({ providedIn: 'root' })
export class NavigationHistory {
  private router = inject(Router);
  private title = inject(Title);
  private stack = signal<HistoryEntry[]>([]);
  /** Navegação em andamento (empilha ao terminar; cancelada ou com erro, some). */
  private pending: { id: number; replace: boolean } | null = null;

  /** Página anterior no site; `null` se a pessoa entrou direto nesta. */
  readonly previous = computed(() => {
    const s = this.stack();
    return s.length > 1 ? s[s.length - 2] : null;
  });

  constructor() {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart) this.start(e);
      else if (e instanceof NavigationEnd) this.end(e);
      else if (e instanceof NavigationCancel || e instanceof NavigationError) this.pending = null;
    });
  }

  private start(e: NavigationStart) {
    // O título da página que está saindo já tem o nome (do time, jogador, partida): guarda para o botão.
    this.stack.update((s) => (s.length ? [...s.slice(0, -1), { ...s[s.length - 1], label: labelFor(s[s.length - 1].url, this.title.getTitle()) }] : s));
    const restored = e.restoredState?.navigationId;
    if (e.navigationTrigger === 'popstate' && restored !== undefined) {
      // Voltar (ou avançar) do navegador: se a página já está na pilha, desempilha até ela.
      const index = this.stack().findIndex((x) => x.id === restored);
      if (index >= 0) {
        this.stack.update((s) => s.slice(0, index + 1));
        this.pending = null;
        return;
      }
      this.pending = { id: restored, replace: false };
      return;
    }
    this.pending = { id: e.id, replace: !!this.router.getCurrentNavigation()?.extras.replaceUrl };
  }

  private end(e: NavigationEnd) {
    if (!this.pending) return;
    const entry: HistoryEntry = { id: this.pending.id, url: e.urlAfterRedirects, label: labelFor(e.urlAfterRedirects, '') };
    const replace = this.pending.replace;
    this.pending = null;
    this.stack.update((s) => (replace && s.length ? [...s.slice(0, -1), entry] : [...s, entry]));
  }
}

/** Nome da página para o "Voltar": o da lista pelo endereço; nas de detalhe, o do título (sem o nome do site). */
function labelFor(url: string, title: string): string {
  const path = url.split(/[?#]/)[0] || '/';
  if (LIST_PAGES[path]) return LIST_PAGES[path];
  const generic = DETAIL_PAGES.find(([pattern]) => pattern.test(path))?.[1] ?? 'Voltar';
  const name = title.endsWith(SUFFIX) ? title.slice(0, -SUFFIX.length).trim() : '';
  // Título ainda o da rota ("Time · Arquibancada") ou de página não encontrada: o nome genérico.
  return name && name !== generic && !/não encontrad/i.test(name) ? name : generic;
}
