import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { ALERT_EVENTS, AlertEvent, DEFAULT_FILTER, PushFilter, validFilter } from '../utils/notification-prefs';
import { FavoriteTeam } from './favorite-team';

const STORAGE_KEY = 'arquibancada:notificacoes-filtro';

/** De quais times: todos, só o do coração ou os escolhidos na lista. */
export type TeamChoice = 'all' | 'favorite' | 'pick';

interface Stored {
  teams: TeamChoice;
  picked: number[];
  events: AlertEvent[];
}

/** Nome de cada lance na tela de notificações e no resumo. */
export const EVENT_LABELS: Record<AlertEvent, string> = {
  start: 'Início do jogo',
  half: 'Intervalo',
  end: 'Fim de jogo',
  goal: 'Gol',
  yellow: 'Cartão amarelo',
  red: 'Cartão vermelho',
  sub: 'Substituição',
  var: 'VAR',
};

/** Atalhos dos lances na tela de notificações. */
export const EVENT_PRESETS: Array<{ id: string; label: string; events: AlertEvent[] }> = [
  { id: 'goals', label: 'Só gols', events: ['goal'] },
  { id: 'main', label: 'Principais', events: ['start', 'end', 'goal', 'red', 'var'] },
  { id: 'all', label: 'Tudo', events: [...ALERT_EVENTS] },
];

/**
 * Preferências das notificações (tela de notificações): de quais times e de quais lances. Ficam no
 * navegador; o filtro (`filter`) vai para o Worker junto com a inscrição do push e também decide os
 * avisos que a própria página mostra no sistema. "Só o time do coração" acompanha o time escolhido.
 */
@Injectable({ providedIn: 'root' })
export class NotificationPrefs {
  private favorite = inject(FavoriteTeam);
  private stored = read();

  readonly teams = signal<TeamChoice>(this.stored.teams);
  readonly picked = signal<number[]>(this.stored.picked);
  readonly events = signal<AlertEvent[]>(this.stored.events);

  /** Filtro que vale agora (o do coração já como o id dele; sem time do coração, nenhum time). */
  readonly filter = computed<PushFilter>(() => {
    const choice = this.teams();
    const fav = this.favorite.team();
    const teams = choice === 'all' ? null : choice === 'favorite' ? (fav ? [fav.id] : []) : this.picked();
    return validFilter({ teams, events: this.events() }) ?? DEFAULT_FILTER;
  });

  /** Resumo do que chega, numa linha ("Gol e fim de jogo, só do Flamengo"). */
  readonly summary = computed(() => {
    const labels = ALERT_EVENTS.filter((e) => this.events().includes(e)).map((e) => EVENT_LABELS[e].toLowerCase());
    const what =
      labels.length === 0 ? 'nenhum lance' : labels.length === ALERT_EVENTS.length ? 'todos os lances' : labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} e ${labels.at(-1)}`;
    const choice = this.teams();
    const fav = this.favorite.team();
    const picked = this.picked();
    const who =
      choice === 'all'
        ? 'de todos os times'
        : choice === 'favorite'
          ? fav
            ? `só do ${fav.name}`
            : 'de nenhum time (escolha o time do coração)'
          : picked.length === 0
            ? 'de nenhum time (escolha pelo menos um)'
            : picked.length === 1
              ? 'de 1 time'
              : `de ${picked.length} times`;
    return `${what[0].toUpperCase()}${what.slice(1)}, ${who}`;
  });

  constructor() {
    effect(() => write({ teams: this.teams(), picked: this.picked(), events: this.events() }));
  }

  toggleEvent(e: AlertEvent) {
    this.events.update((list) => (list.includes(e) ? list.filter((x) => x !== e) : [...list, e]));
  }

  toggleTeam(id: number) {
    this.picked.update((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  }
}

function read(): Stored {
  const fallback: Stored = { teams: 'all', picked: [], events: [...DEFAULT_FILTER.events] };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Stored> | null;
    if (!raw) return fallback;
    const teams: TeamChoice = raw.teams === 'favorite' || raw.teams === 'pick' ? raw.teams : 'all';
    const valid = validFilter({ teams: Array.isArray(raw.picked) ? raw.picked : [], events: raw.events ?? [] });
    return valid ? { teams, picked: valid.teams ?? [], events: valid.events } : fallback;
  } catch {
    return fallback;
  }
}

function write(value: Stored) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Armazenamento bloqueado: vale só nesta visita.
  }
}
