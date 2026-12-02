import { Component, ElementRef, Injector, computed, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIcon } from '@angular/material/icon';
import { Card } from '../../../shared/components/card/card';
import { Coach, Fixture, Injury } from '../../../api/api-football';
import { absences } from '../utils/absences';
import { MatchAbsences } from './match-absences/match-absences';
import { MatchCoach } from './match-coach/match-coach';
import { Crest } from '../../../shared/directives/crest';
import { isLive } from '../../../shared/components/fixture-card/fixture-card';
import { PlayerPhoto } from '../../../shared/directives/player-photo';
import { MatchBench } from './match-bench/match-bench';
import { NO_RATING_CLASS, NO_RATING_LABEL, NO_RATING_TITLE, formatRating, ratingClass } from '../../../shared/utils/rating';
import { lineups, pitchPositions, playerTip } from '../utils/lineups';
import { TeamSections } from '../utils/team-sections';
import { MatTooltip } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { Notice } from '../../../shared/components/notice/notice';
import { openMatchPlayerLazy } from '../match-player/open-match-player';

const NOT_STARTED = new Set(['TBD', 'NS', 'PST', 'CANC']);

/**
 * Escalações no campo, com nota, gols, assistências, cartões e substituições de cada jogador; reservas e
 * técnicos embaixo (MatchBench). Campo horizontal no computador (mandante à esquerda), vertical no
 * celular (mandante em cima).
 */
@Component({
  selector: 'app-match-lineups',
  imports: [Notice, MatTooltip, Card, Crest, MatchAbsences, MatchBench, MatchCoach, MatIcon, NgTemplateOutlet, PlayerPhoto, RouterLink],
  templateUrl: './match-lineups.html',
  styleUrl: './match-lineups.scss',
})
export class MatchLineups {
  fixture = input.required<Fixture>();
  /** Desfalques da partida: embaixo dos reservas de cada time ou, sem escalação, no lugar dela. */
  injuries = input<Injury[]>([]);

  /** Técnico atual de cada time (pelo id): não depende da partida, aparece mesmo sem escalação. */
  coaches = input<Record<number, Coach | null>>({});
  /** Técnicos e desfalques ainda carregando: sem escalação, mostra o esqueleto dessa parte. */
  extrasLoading = input(false);

  /** Antes da escalação: técnico e desfalques de cada time; time sem nenhum dos dois fica de fora. */
  protected before = computed(() => {
    const { home, away } = this.fixture().teams;
    return [home, away]
      .map((team) => ({ team, coach: this.coaches()[team.id] ?? null, absences: absences(this.injuries(), team.id) }))
      .filter((b) => b.coach || b.absences.length > 0);
  });

  protected sides = ['home', 'away'] as const;
  protected data = computed(() => lineups(this.fixture()));
  /** Titulares de cada time com a posição no campo (ver `pitchPositions`). */
  protected placed = computed(() => {
    const d = this.data();
    return d ? { home: pitchPositions(d.home.lines), away: pitchPositions(d.away.lines) } : null;
  });

  protected ratingClass = ratingClass;
  protected formatRating = formatRating;
  protected noRating = { class: NO_RATING_CLASS, label: NO_RATING_LABEL, title: NO_RATING_TITLE };
  /** Bola já rolou? Antes disso (escalação divulgada, jogo adiado ou cancelado), o campo fica sem selo de nota. */
  // Desfalques antes da escalação: fechados. Lado a lado, abrem os dois times juntos; um embaixo do outro
  // (celular), só o do time tocado.
  private host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  protected sections = new TeamSections(() => [...this.host.querySelectorAll<HTMLElement>('.before-team')]);
  protected beforeTeamIds = computed(() => this.before().map((b) => b.team.id));
  /** Jogo em andamento: o título fica no azul do ao vivo, com a bolinha (como nos outros cards). */
  protected live = computed(() => isLive(this.fixture()));
  protected started = computed(() => !NOT_STARTED.has(this.fixture().fixture.status.short));

  protected tip = playerTip;

  private injector = inject(Injector);
  /** Detalhes do jogador na partida (a janela acompanha as atualizações da partida). */
  protected openPlayer(key: string) {
    openMatchPlayerLazy(this.injector, this.fixture, key);
  }
}
