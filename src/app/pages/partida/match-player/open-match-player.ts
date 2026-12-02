import { Injector, Signal } from '@angular/core';
import { Fixture } from '../../../api/api-football';

/**
 * Abre os detalhes do jogador na partida (escalações e lance a lance da página da partida). A janela é carregada só no
 * primeiro toque: o código dela (com a biblioteca de diálogos) fica fora da página da partida.
 */
export async function openMatchPlayerLazy(injector: Injector, fixture: Signal<Fixture>, key: string) {
  const { openMatchPlayer } = await import('./match-player');
  openMatchPlayer(injector, { fixture, key });
}

/** Jogador do time da rodada: a janela busca o jogo do time dele na rodada (ver `openRoundPlayer`). */
export async function openRoundPlayerLazy(injector: Injector, round: string, teamId: number, playerId: number) {
  const { openRoundPlayer } = await import('./match-player');
  openRoundPlayer(injector, round, teamId, playerId);
}
