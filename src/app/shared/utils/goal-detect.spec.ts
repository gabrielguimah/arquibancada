import { GoalEvent, GoalFixture, MatchAlert, WatchState, detectAlerts, detectGoals, notificationText } from './goal-detect';

const home = { id: 130, name: 'Grêmio', logo: '' };
const away = { id: 131, name: 'Corinthians', logo: '' };

const goal = (min: number, team: GoalEvent['team'], name: string, detail = 'Normal Goal'): GoalEvent => ({
  time: { elapsed: min, extra: null },
  team,
  player: { id: null, name },
  assist: { id: null, name: null },
  type: 'Goal',
  detail,
});
const varCancel = (e: GoalEvent): GoalEvent => ({ ...e, type: 'Var', detail: 'Goal Disallowed - offside' });
const fx = (events: GoalEvent[], h: number, a: number): GoalFixture => ({ fixture: { id: 1 }, goals: { home: h, away: a }, events });

/** Aplica as verificações em sequência e devolve os avisos de cada uma. */
function run(...checks: GoalFixture[]): string[][] {
  let state: WatchState | undefined;
  return checks.map((f) => {
    const r = detectGoals(state, f);
    state = r.state;
    return r.alerts.map((a) => `${a.type} ${a.event.player.name} ${a.event.time.elapsed}'`);
  });
}

describe('detectGoals: cada aviso uma vez só', () => {
  it('não avisa os gols que já existiam na primeira olhada, e avisa o gol novo uma vez', () => {
    const a = goal(10, home, 'A');
    const b = goal(30, away, 'B', 'Penalty');
    expect(run(fx([a], 1, 0), fx([a, b], 1, 1), fx([a, b], 1, 1))).toEqual([[], ["goal B 30'"], []]);
  });

  it('gol corrigido pela API (outro minuto ou autor) não é avisado de novo', () => {
    const a = goal(10, home, 'A');
    expect(run(fx([], 0, 0), fx([a], 1, 0), fx([goal(11, home, 'A')], 1, 0), fx([goal(11, home, 'Autor certo')], 1, 0))).toEqual([
      [],
      ["goal A 10'"],
      [],
      [],
    ]);
  });

  it('gol anulado: uma vez, venha do VAR e depois o gol sumindo da lista', () => {
    const c = goal(50, home, 'C');
    expect(run(fx([], 0, 0), fx([c], 1, 0), fx([c, varCancel(c)], 1, 0), fx([], 0, 0))).toEqual([[], ["goal C 50'"], ["cancelled C 50'"], []]);
  });

  it('gol e anulação na mesma verificação: só a anulação', () => {
    const c = goal(50, home, 'C');
    expect(run(fx([], 0, 0), fx([c, varCancel(c)], 1, 0))).toEqual([[], ["cancelled C 50'"]]);
  });

  it('lista vazia por falha da API (placar igual) não vira gol anulado', () => {
    const a = goal(10, home, 'A');
    expect(run(fx([], 0, 0), fx([a], 1, 0), fx([], 1, 0), fx([a], 1, 0))).toEqual([[], ["goal A 10'"], [], []]);
  });

  it('dois gols novos do mesmo time na mesma verificação: os dois', () => {
    expect(run(fx([], 0, 0), fx([goal(20, home, 'A'), goal(22, home, 'B')], 2, 0))).toEqual([[], ["goal A 20'", "goal B 22'"]]);
  });
});

describe('notificationText', () => {
  const names = { home: 'Flamengo', away: 'Palmeiras', team: 'Flamengo' };
  const event: GoalEvent = { ...goal(23, { id: 127, name: 'Flamengo', logo: '' }, 'Pedro'), assist: { id: null, name: 'Arrascaeta' } };

  it('gol: placar no título; autor, minuto e assistência no texto', () => {
    expect(notificationText({ id: 'x', type: 'goal', event }, names, { home: 1, away: 0 })).toEqual({
      title: '⚽ Flamengo 1 × 0 Palmeiras',
      body: "Gol do Flamengo! Pedro 23'\nAssistência: Arrascaeta",
    });
  });

  it('gol anulado: placar já corrigido no título e o motivo do VAR', () => {
    expect(notificationText({ id: 'x', type: 'cancelled', event: varCancel(event), reason: 'impedimento' }, names, { home: 0, away: 0 })).toEqual({
      title: '🚫 Flamengo 0 × 0 Palmeiras',
      body: "Gol anulado do Flamengo — Pedro 23'\nAnulado pelo VAR: impedimento",
    });
  });
});

describe('detectAlerts: início, intervalo, fim, cartões, substituições e VAR', () => {
  const ev = (min: number, type: string, detail: string, name: string, assist: string | null = null, team = home): GoalEvent => ({
    time: { elapsed: min, extra: null },
    team,
    player: { id: null, name },
    assist: { id: null, name: assist },
    type,
    detail,
  });
  const at = (status: string, events: GoalEvent[], h = 0, a = 0): GoalFixture => ({ fixture: { id: 7, status: { short: status } }, goals: { home: h, away: a }, events });
  const label = (a: MatchAlert) => (a.event ? `${a.type} ${a.event.player.name}` : a.type);

  function play(...checks: GoalFixture[]): string[][] {
    let state: WatchState | undefined;
    return checks.map((f) => {
      const r = detectAlerts(state, f);
      state = r.state;
      return r.alerts.map(label);
    });
  }

  it('apito inicial, intervalo e fim pela situação do jogo; cada um uma vez', () => {
    expect(play(at('NS', []), at('1H', []), at('1H', []), at('HT', []), at('2H', []), at('FT', []), at('FT', []))).toEqual([
      [],
      ['start'],
      [],
      ['half'],
      [],
      ['end'],
      [],
    ]);
  });

  it('cartões (segundo amarelo é vermelho), substituição e VAR, cada um uma vez; gol anulado continua com os gols', () => {
    const gol = goal(20, home, 'A');
    const yellow = ev(30, 'Card', 'Yellow Card', 'B');
    const second = ev(60, 'Card', 'Second Yellow card', 'B');
    const sub = ev(62, 'subst', 'Substitution 1', 'Sai', 'Entra');
    const penalty = ev(70, 'Var', 'Penalty confirmed', 'C');
    expect(
      play(at('1H', []), at('1H', [gol, yellow], 1, 0), at('2H', [gol, yellow, second, sub, penalty], 1, 0), at('2H', [gol, yellow, second, sub, penalty, varCancel(gol)], 0, 0)),
    ).toEqual([[], ['goal A', 'yellow B'], ['red B', 'sub Sai', 'var C'], ['cancelled A']]);
  });

  it('a primeira olhada não avisa nada (o jogo já estava rolando quando o acompanhamento começou)', () => {
    expect(play(at('2H', [ev(30, 'Card', 'Yellow Card', 'B')]))).toEqual([[]]);
  });

  it('textos: placar no título e o lance no corpo', () => {
    const names = { home: 'Grêmio', away: 'Corinthians', team: 'Grêmio' };
    expect(notificationText({ id: '1', type: 'end' }, names, { home: 2, away: 1 })).toEqual({ title: '🏁 Grêmio 2 × 1 Corinthians', body: 'Fim de jogo: vitória do Grêmio' });
    expect(notificationText({ id: '2', type: 'sub', event: ev(62, 'subst', 'Substitution 1', 'Sai Fulano', 'Entra Ciclano') }, names, { home: 0, away: 0 }).body).toBe(
      "Substituição no Grêmio 62': entra E. Ciclano, sai S. Fulano",
    );
    expect(notificationText({ id: '3', type: 'red', event: ev(60, 'Card', 'Second Yellow card', 'Beltrano') }, names, { home: 0, away: 0 }).body).toBe(
      "Expulso (segundo amarelo): Beltrano 60' (Grêmio)",
    );
    expect(notificationText({ id: '4', type: 'var', event: ev(70, 'Var', 'Penalty confirmed', '') }, names, { home: 0, away: 0 }).body).toBe("VAR: Pênalti confirmado 70' (Grêmio)");
  });
});
