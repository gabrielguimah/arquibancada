import { Component, Injector, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { SEASON } from './api/api-football';
import { BrowserNotifications } from './shared/services/browser-notifications';
import { Crest } from './shared/directives/crest';
import { FavoriteTeam } from './shared/services/favorite-team';
import { GoalNotifier } from './shared/services/goal-notifier';
import { GoalToasts } from './shared/components/goal-toasts/goal-toasts';
import { ThemeService } from './shared/services/theme';
import { NavigationHistory } from './shared/services/navigation-history';
import { NotificationPrefs } from './shared/services/notification-prefs';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatIcon, MatMenu, MatMenuItem, MatMenuTrigger, MatTooltip, GoalToasts, Crest],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  protected readonly season = SEASON;
  protected readonly theme = inject(ThemeService);
  protected readonly notifications = inject(BrowserNotifications);
  protected readonly prefs = inject(NotificationPrefs);
  protected readonly favorite = inject(FavoriteTeam);
  private readonly injector = inject(Injector);
  // Começa com o site, para guardar desde a primeira página (o "Voltar" das páginas de detalhe usa).
  private readonly history = inject(NavigationHistory);

  /** A modal (e a biblioteca de diálogos) só é baixada no primeiro clique: fica fora do carregamento inicial. */
  protected async openFavorite() {
    const { openFavoriteTeamDialog } = await import('./shared/components/favorite-team-dialog/favorite-team-dialog');
    openFavoriteTeamDialog(this.injector);
  }

  /** Tela das notificações: baixada só no primeiro clique (fora do carregamento inicial). */
  protected async openNotifications() {
    const { openNotificationSettings } = await import('./shared/components/notification-settings/notification-settings');
    openNotificationSettings(this.injector);
  }

  constructor() {
    // Avisos de gol valem para o site todo, em qualquer página.
    inject(GoalNotifier).start();
  }
}
