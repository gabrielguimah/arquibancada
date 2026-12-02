import { Component, Injector, Signal, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogClose } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { map, of, switchMap } from 'rxjs';
import { ApiFootball, Fixture } from '../../../api/api-football';
import { FINISHED } from '../../../shared/utils/fixture-status';
import { isLive } from '../../../shared/components/fixture-card/fixture-card';
import { Notice } from '../../../shared/components/notice/notice';
import { Crest } from '../../../shared/directives/crest';
import { PlayerPhoto } from '../../../shared/directives/player-photo';
import { NO_RATING_CLASS, NO_RATING_LABEL, formatRating, ratingClass } from '../../../shared/utils/rating';
import { playerKey } from '../utils/lineups';
import { playerMatch } from '../utils/player-match';

export interface MatchPlayerData {
  /**
   * A partida: na página dela, a janela acompanha as atualizações (ao vivo, a cada 15 s). Fora dela (time da
   * rodada), `null` enquanto a partida carrega.
   */
  fixture: Signal<Fixture | null>;
  /** Chave do jogador na partida (`playerKey`). */
  key: string;
  /** Fora da página da partida: mostra qual foi o jogo, com o link para ele. */
  showMatch?: boolean;
  /** A partida não pôde ser carregada. */
  failed?: Signal<boolean>;
}

/**
 * Detalhes do jogador na partida (toque no jogador do campo ou dos reservas): nota, minutos, lances
 * (gols, assistências, cartões, substituição) e os números da API em grupos (ataque, passe, defesa,
 * disciplina; goleiro no lugar do ataque). Com a bola rolando, atualiza junto com a página.
 */
@Component({
  selector: 'app-match-player',
  imports: [Crest, MatDialogClose, MatIcon, NgTemplateOutlet, Notice, PlayerPhoto, RouterLink],
  templateUrl: './match-player.html',
  styleUrl: './match-player.scss',
})
export class MatchPlayer {
  private data = inject<MatchPlayerData>(MAT_DIALOG_DATA);
  protected fixture = this.data.fixture;
  protected showMatch = !!this.data.showMatch;
  protected failed = computed(() => this.data.failed?.() ?? false);
  protected player = computed(() => {
    const f = this.fixture();
    return f ? playerMatch(f, this.data.key) : null;
  });
  protected live = computed(() => {
    const f = this.fixture();
    return !!f && isLive(f);
  });

  protected ratingClass = ratingClass;
  protected formatRating = formatRating;
  protected noRating = { class: NO_RATING_CLASS, label: NO_RATING_LABEL };
}

/**
 * Detalhes de um jogador do time da rodada: acha o jogo do time dele na rodada (encerrado; se houver mais de
 * um, o que tem o jogador), busca a partida completa e mostra a janela, com o jogo no alto. Esqueleto
 * enquanto carrega.
 */
export function openRoundPlayer(injector: Injector, round: string, teamId: number, playerId: number) {
  const api = injector.get(ApiFootball);
  const fixture = signal<Fixture | null>(null);
  const failed = signal(false);
  const key = `id:${playerId}`;
  api
    .fixtures(round)
    .pipe(
      map((list) => list.filter((f) => FINISHED.has(f.fixture.status.short) && [f.teams.home.id, f.teams.away.id].includes(teamId))),
      switchMap((games) => (games.length ? api.fixturesByIds(games.map((f) => f.fixture.id)) : of([]))),
    )
    .subscribe({
      next: (games) => {
        const game =
          games.find((f) => f.players?.some((t) => t.players.some((p) => playerKey(p.player) === key))) ?? games[0];
        if (game) fixture.set(game);
        else failed.set(true);
      },
      error: () => failed.set(true),
    });
  return openMatchPlayer(injector, { fixture, key, showMatch: true, failed });
}

/** Abre os detalhes do jogador na partida. */
export function openMatchPlayer(injector: Injector, data: MatchPlayerData) {
  return injector.get(MatDialog).open(MatchPlayer, {
    data,
    panelClass: 'match-player-dialog',
    width: '440px',
    maxWidth: 'calc(100vw - 16px)',
    maxHeight: 'calc(100dvh - 48px)',
    autoFocus: 'dialog',
    ariaLabelledBy: 'match-player-title',
  });
}
