import { Component, Injector, computed, inject, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { NgTemplateOutlet } from '@angular/common';
import { Card } from '../../../shared/components/card/card';
import { Fixture } from '../../../api/api-football';
import { isLive } from '../../../shared/components/fixture-card/fixture-card';
import { RUNNING } from '../../../shared/utils/fixture-status';
import { timeline } from './timeline';
import { lineups } from '../utils/lineups';
import { openMatchPlayerLazy } from '../match-player/open-match-player';
import { MatTooltip } from '@angular/material/tooltip';
import { Notice } from '../../../shared/components/notice/notice';

/** Lance a lance: mandante à esquerda, visitante à direita, do primeiro lance (em cima) ao último. */
@Component({
  selector: 'app-match-timeline',
  imports: [Notice, MatTooltip, Card, MatIcon, NgTemplateOutlet],
  templateUrl: './match-timeline.html',
  styleUrl: './match-timeline.scss',
})
export class MatchTimeline {
  fixture = input.required<Fixture>();

  protected items = computed(() => timeline(this.fixture()));
  /** Com o jogo rolando, o título fica no azul do ao vivo, com a bolinha piscando. */
  protected live = computed(() => isLive(this.fixture()));
  /** Bola rolando: a última linha é a dos três pontinhos (vem mais lance por aí). */
  protected running = computed(() => RUNNING.has(this.fixture().fixture.status.short));

  /** Jogadores da escalação (pelo id): só eles abrem os detalhes na partida; os outros ficam só no nome. */
  private inLineup = computed(() => {
    const d = lineups(this.fixture());
    return new Set(d ? [d.home, d.away].flatMap((t) => [...t.lines.flat(), ...t.substitutes]).map((p) => p.id) : []);
  });
  protected canOpen = (id: number | null) => id !== null && this.inLineup().has(id);

  private injector = inject(Injector);
  /** Toque no nome: detalhes do jogador na partida, como na escalação. */
  protected openPlayer(id: number) {
    openMatchPlayerLazy(this.injector, this.fixture, `id:${id}`);
  }

  protected readonly labels: Record<string, string> = {
    goal: 'Gol',
    'missed-penalty': 'Pênalti perdido',
    yellow: 'Cartão amarelo',
    red: 'Cartão vermelho',
    'second-yellow': 'Segundo amarelo',
    sub: 'Substituição',
    var: 'VAR',
  };
}
