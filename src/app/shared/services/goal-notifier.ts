import { Injectable, inject, signal } from '@angular/core';
import { Fixture, FixtureEvent } from '../../api/api-football';
import { BrowserNotifications, SystemNotification } from './browser-notifications';
import { MatchAlert, WatchState, detectAlerts, minuteLabel, notificationText } from '../utils/goal-detect';
import { wantsAlert } from '../utils/notification-prefs';
import { NotificationPrefs } from './notification-prefs';
import { GoalSounds } from './goal-sounds';
import { LiveFixtures } from './live-fixtures';

// Aviso some sozinho depois deste tempo.
const TOAST_MS = 10_000;
// Intervalo máximo entre duas verificações para os gols novos ainda virarem aviso. Com o site aberto,
// LiveFixtures verifica a cada 15 s (aba em segundo plano: o navegador atrasa até 1 min). Mais que isso,
// a aba ou o app ficou congelado: ao voltar, os gols de minutos atrás pareceriam novos (o push já
// avisou na hora). Aí a verificação só atualiza o que já foi visto, sem aviso nem som.
const MAX_GAP_MS = 90_000;

export interface GoalToast {
  id: string;
  /** `cancelled`: gol anulado (evento do VAR ou gol que sumiu da lista da API). */
  type: 'goal' | 'cancelled';
  fixture: Fixture;
  goal: FixtureEvent;
  minute: string;
  kind: 'normal' | 'penalty' | 'own';
  /** Só em gol anulado, quando a API informa: impedimento, mão na bola, falta. */
  reason?: string;
}

/**
 * Avisa os lances dos jogos do dia, a cada atualização de LiveFixtures. Na tela, os gols (todos os jogos,
 * com som); no sistema (site em segundo plano, sem push), os lances e times escolhidos na tela de
 * notificações. Os lances que já existiam quando o site abriu (ou quando o jogo entrou no acompanhamento)
 * não geram aviso; só os novos. Nem os que saíram com a aba ou o app congelado em segundo plano (ver
 * MAX_GAP_MS).
 */
@Injectable({ providedIn: 'root' })
export class GoalNotifier {
  private live = inject(LiveFixtures);
  private system = inject(BrowserNotifications);
  private sounds = inject(GoalSounds);
  private prefs = inject(NotificationPrefs);
  // O que já foi visto de cada jogo (regras em goal-detect, as mesmas do push do Worker).
  private states = new Map<number, WatchState<FixtureEvent>>();
  // Avisos que já tocaram o som (o mesmo gol chega pela página e pelo push, com o mesmo id).
  private played = new Set<string>();

  // Última verificação (para notar a volta de uma aba ou app congelado).
  private lastCheck: number | null = null;

  readonly toasts = signal<GoalToast[]>([]);

  constructor() {
    this.live.onUpdate((fixtures) => {
      const now = Date.now();
      const silent = this.lastCheck !== null && now - this.lastCheck > MAX_GAP_MS;
      this.lastCheck = now;
      fixtures.forEach((f) => this.check(f, silent));
    });
    // Push recebido pelo service worker (sw.js avisa as abas abertas): toca o som do site, mesmo com a
    // aba em segundo plano. O push costuma chegar antes da busca da própria página.
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
        const d = e.data as { source?: string; tag?: string; sound?: string } | null;
        if (d?.source === 'arquibancada-push' && d.tag && (d.sound === 'goal' || d.sound === 'cancelled')) this.pushArrived(d.tag, d.sound);
      });
      // Com `addEventListener`, as mensagens ficam na fila até isto (o Safari não libera sozinho).
      navigator.serviceWorker.startMessages();
    }
  }

  /** Aviso que chegou por push com o site aberto: só o som (a notificação o sistema já mostrou). */
  pushArrived(id: string, type: GoalToast['type']) {
    this.playOnce(id, type);
  }

  start() {
    this.live.start();
  }

  dismiss(id: string) {
    this.toasts.update((t) => t.filter((x) => x.id !== id));
  }

  /** `silent`: só guarda o que há agora (gols de quando a aba estava congelada não viram aviso). */
  private check(f: Fixture, silent = false) {
    const { state, alerts } = detectAlerts(this.states.get(f.fixture.id), f);
    this.states.set(f.fixture.id, state);
    if (silent) return;
    for (const a of alerts) {
      if (a.type === 'goal' || a.type === 'cancelled') {
        this.show({ id: a.id, type: a.type, fixture: f, goal: a.event, minute: minuteLabel(a.event), kind: kind(a.event), reason: a.reason });
      } else {
        this.notify(f, a);
      }
    }
  }

  /** Lance que não é gol: só a notificação do sistema, se a pessoa escolheu esse lance e esse time. */
  private notify(f: Fixture, a: MatchAlert<FixtureEvent>) {
    if (!wantsAlert(this.prefs.filter(), a.type, [f.teams.home.id, f.teams.away.id])) return;
    const { home, away } = f.teams;
    const text = notificationText(a, { home: home.name, away: away.name, team: a.event?.team.name ?? '' }, f.goals);
    void this.system.show({ ...text, icon: a.event?.team.logo ?? home.logo, tag: a.id });
  }

  private playOnce(id: string, type: GoalToast['type']) {
    if (this.played.has(id)) return;
    this.played.add(id);
    this.sounds.play(type);
  }

  private show(toast: GoalToast) {
    this.toasts.update((t) => [...t, toast]);
    // Com o site aberto, o som do site toca sempre (no PC, a notificação do sistema pode vir muda).
    this.playOnce(toast.id, toast.type);
    const { home, away } = toast.fixture.teams;
    if (wantsAlert(this.prefs.filter(), toast.type, [home.id, away.id])) void this.system.show(systemNotification(toast));
    setTimeout(() => this.dismiss(toast.id), TOAST_MS);
  }
}

/** Notificação do sistema (popup no PC, notificação no celular): mesmo texto do push (goal-detect). */
function systemNotification(t: GoalToast): SystemNotification {
  const { home, away } = t.fixture.teams;
  const alert = { id: t.id, type: t.type, event: t.goal, reason: t.reason };
  return {
    ...notificationText(alert, { home: home.name, away: away.name, team: t.goal.team.name }, t.fixture.goals),
    icon: t.goal.team.logo,
    tag: t.id,
  };
}

function kind(e: FixtureEvent): GoalToast['kind'] {
  return e.detail === 'Penalty' ? 'penalty' : e.detail === 'Own Goal' ? 'own' : 'normal';
}
