import { Component, Injector, computed, inject, signal } from '@angular/core';
import { MatDialog, MatDialogClose } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { ApiFootball, Team } from '../../../api/api-football';
import { Crest } from '../../directives/crest';
import { BrowserNotifications } from '../../services/browser-notifications';
import { FavoriteTeam } from '../../services/favorite-team';
import { GoalSounds } from '../../services/goal-sounds';
import { EVENT_LABELS, EVENT_PRESETS, NotificationPrefs, TeamChoice } from '../../services/notification-prefs';
import { MatchAlert, notificationText } from '../../utils/goal-detect';
import { ALERT_EVENTS, AlertEvent } from '../../utils/notification-prefs';
import { Notice } from '../notice/notice';

/** Lances na tela, em dois grupos (como no protótipo): os da partida e os lances do jogo. */
const GROUPS: Array<{ label: string; events: AlertEvent[] }> = [
  { label: 'Partida', events: ['start', 'half', 'end'] },
  { label: 'Lances', events: ['goal', 'yellow', 'red', 'sub', 'var'] },
];

// Ícone de cada lance (cartões e VAR são desenhados, como no lance a lance).
const ICONS: Partial<Record<AlertEvent, string>> = {
  start: 'play_circle',
  half: 'pause_circle',
  end: 'sports_score',
  goal: 'sports_soccer',
  sub: 'swap_vert',
};

/**
 * Tela das notificações: liga/desliga, de quais times (todos, só o do coração ou os escolhidos), de quais
 * lances (com atalhos), o som dos avisos e um exemplo de como o aviso chega. Tudo vale na hora: as
 * escolhas ficam no navegador e vão para o Worker com a inscrição do push.
 */
@Component({
  selector: 'app-notification-settings',
  imports: [Crest, MatDialogClose, MatIcon, Notice],
  templateUrl: './notification-settings.html',
  styleUrl: './notification-settings.scss',
})
export class NotificationSettings {
  private readonly api = inject(ApiFootball);
  private readonly injector = inject(Injector);
  protected readonly notifications = inject(BrowserNotifications);
  protected readonly sounds = inject(GoalSounds);
  protected readonly prefs = inject(NotificationPrefs);
  protected readonly favorite = inject(FavoriteTeam);

  /** Clubes do campeonato (da classificação), em ordem alfabética, para "Escolher times". */
  private readonly loaded = signal<Team[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly teams = computed(() => this.loaded()?.slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')) ?? null);

  protected readonly groups = GROUPS.map((g) => ({ ...g, events: g.events.map((id) => ({ id, label: EVENT_LABELS[id], icon: ICONS[id] ?? null })) }));
  protected readonly presets = EVENT_PRESETS;

  /** Lance do exemplo "Como chega": o último ligado (o primeiro da lista, se nenhum foi ligado agora). */
  private readonly last = signal<AlertEvent | null>(null);

  /** Exemplo de cada lance com o texto de verdade dos avisos (o time do coração ou o primeiro escolhido). */
  protected readonly examples = computed(() => {
    const team = this.exampleTeam();
    const other = team === 'Palmeiras' ? 'Flamengo' : 'Palmeiras';
    const names = { home: team, away: other, team };
    const event = (type: string, detail: string, player: string, minute: number, assist: string | null = null) => ({
      time: { elapsed: minute, extra: null },
      team: { id: 0, name: team, logo: '' },
      player: { id: null, name: player },
      assist: { id: null, name: assist },
      type,
      detail,
    });
    const alerts: Record<AlertEvent, MatchAlert> = {
      start: { id: 'start', type: 'start' },
      half: { id: 'half', type: 'half' },
      end: { id: 'end', type: 'end' },
      goal: { id: 'goal', type: 'goal', event: event('Goal', 'Normal Goal', 'Pedro', 23, 'Arrascaeta') },
      yellow: { id: 'yellow', type: 'yellow', event: event('Card', 'Yellow Card', 'Pulgar', 41) },
      red: { id: 'red', type: 'red', event: event('Card', 'Red Card', 'Léo Ortiz', 67) },
      sub: { id: 'sub', type: 'sub', event: event('subst', 'Substitution 1', 'Plata', 70, 'Bruno Henrique') },
      var: { id: 'var', type: 'var', event: event('Var', 'Penalty confirmed', '', 80) },
    };
    const score: Record<AlertEvent, { home: number; away: number }> = {
      start: { home: 0, away: 0 },
      half: { home: 1, away: 0 },
      end: { home: 2, away: 1 },
      goal: { home: 1, away: 0 },
      yellow: { home: 1, away: 0 },
      red: { home: 1, away: 0 },
      sub: { home: 1, away: 0 },
      var: { home: 1, away: 0 },
    };
    return Object.fromEntries(ALERT_EVENTS.map((e) => [e, notificationText(alerts[e], names, score[e])])) as Record<AlertEvent, { title: string; body: string }>;
  });

  protected readonly preview = computed(() => {
    const events = this.prefs.events();
    const last = this.last();
    const shown = last && events.includes(last) ? last : ALERT_EVENTS.find((e) => events.includes(e));
    return shown ? this.examples()[shown] : null;
  });

  constructor() {
    this.load();
  }

  protected load() {
    this.failed.set(false);
    this.api.standings().subscribe({
      next: (rows) => this.loaded.set(rows.map((r) => r.team)),
      error: () => this.failed.set(true),
    });
  }

  protected setTeams(choice: TeamChoice) {
    this.prefs.teams.set(choice);
  }

  protected toggleEvent(e: AlertEvent) {
    const on = this.prefs.events().includes(e);
    this.prefs.toggleEvent(e);
    this.last.set(on ? null : e);
  }

  protected applyPreset(events: AlertEvent[]) {
    this.prefs.events.set([...events]);
    this.last.set(events.at(-1) ?? null);
  }

  protected presetActive(events: AlertEvent[]): boolean {
    const current = this.prefs.events();
    return current.length === events.length && events.every((e) => current.includes(e));
  }

  protected pickAll() {
    this.prefs.picked.set(this.teams()?.map((t) => t.id) ?? []);
  }

  /** Sem time do coração: abre a escolha dele (a modal dele vem por cima desta). */
  protected async chooseFavorite() {
    const { openFavoriteTeamDialog } = await import('../favorite-team-dialog/favorite-team-dialog');
    openFavoriteTeamDialog(this.injector).afterClosed().subscribe(() => {
      if (this.favorite.team()) this.prefs.teams.set('favorite');
    });
  }

  private exampleTeam(): string {
    const choice = this.prefs.teams();
    if (choice === 'favorite') return this.favorite.team()?.name ?? 'Flamengo';
    if (choice === 'pick') {
      const first = this.prefs.picked()[0];
      return this.teams()?.find((t) => t.id === first)?.name ?? 'Flamengo';
    }
    return this.favorite.team()?.name ?? 'Flamengo';
  }
}

/**
 * Abre a tela das notificações (item "Notificações" do menu de configurações). Recebe o injector: quem
 * chama importa este arquivo só no clique, e o código da tela fica fora do carregamento inicial do site.
 */
export function openNotificationSettings(injector: Injector) {
  return injector.get(MatDialog).open(NotificationSettings, {
    panelClass: 'favorite-dialog',
    width: '560px',
    maxWidth: 'calc(100vw - 16px)',
    maxHeight: 'calc(100dvh - 48px)',
    autoFocus: 'dialog',
    ariaLabelledBy: 'notifications-title',
  });
}
