// Preferências das notificações: de quais times e de quais lances. Sem Angular: o Worker importa este
// arquivo para filtrar o push de cada inscrição com as mesmas regras do site.

/** Lances que a pessoa pode escolher, na ordem da tela de notificações. */
export const ALERT_EVENTS = ['start', 'half', 'end', 'goal', 'yellow', 'red', 'sub', 'var'] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];

/** Tipo de cada aviso: os lances escolhíveis e o gol anulado (vai para quem recebe gol ou VAR). */
export type AlertType = AlertEvent | 'cancelled';

/**
 * Filtro que o Worker guarda com a inscrição: os times (`null`: todos) e os lances. A escolha "só o time
 * do coração" chega já como a lista com ele (o site manda de novo quando o time muda).
 */
export interface PushFilter {
  teams: number[] | null;
  events: AlertEvent[];
}

/** Padrão: todos os times, só gols (o que as notificações faziam antes de dar para escolher). */
export const DEFAULT_FILTER: PushFilter = { teams: null, events: ['goal'] };

/**
 * O aviso interessa a quem tem este filtro? Time: o jogo tem que ser de um dos times escolhidos (os dois
 * lados do jogo contam: quem segue um time quer saber do gol do adversário também). Gol anulado: vai
 * para quem recebe gol (para desfazer o aviso do gol) e para quem recebe VAR.
 */
export function wantsAlert(filter: PushFilter, type: AlertType, teams: readonly number[]): boolean {
  if (filter.teams && !teams.some((t) => filter.teams!.includes(t))) return false;
  if (type === 'cancelled') return filter.events.includes('goal') || filter.events.includes('var');
  return filter.events.includes(type);
}

/** Filtro recebido do site, conferido; `null` se inválido. Times: até 40 ids inteiros. */
export function validFilter(input: unknown): PushFilter | null {
  if (!input || typeof input !== 'object') return null;
  const { teams, events } = input as { teams?: unknown; events?: unknown };
  if (!Array.isArray(events) || events.length > ALERT_EVENTS.length) return null;
  if (!events.every((e) => (ALERT_EVENTS as readonly unknown[]).includes(e))) return null;
  if (teams !== null) {
    if (!Array.isArray(teams) || teams.length > 40) return null;
    if (!teams.every((t) => Number.isInteger(t) && t > 0)) return null;
  }
  return { teams: teams === null ? null : [...new Set(teams as number[])].sort((a, b) => a - b), events: ALERT_EVENTS.filter((e) => events.includes(e)) };
}

/** Mesmo filtro? (Para não reenviar nem regravar à toa.) */
export function sameFilter(a: PushFilter, b: PushFilter): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
