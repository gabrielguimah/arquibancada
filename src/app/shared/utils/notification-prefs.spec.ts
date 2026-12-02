import { DEFAULT_FILTER, validFilter, wantsAlert } from './notification-prefs';

describe('Filtro das notificações', () => {
  it('padrão: gols (e gols anulados) de todos os times; nada mais', () => {
    expect(wantsAlert(DEFAULT_FILTER, 'goal', [1, 2])).toBe(true);
    expect(wantsAlert(DEFAULT_FILTER, 'cancelled', [1, 2])).toBe(true);
    expect(wantsAlert(DEFAULT_FILTER, 'yellow', [1, 2])).toBe(false);
    expect(wantsAlert(DEFAULT_FILTER, 'end', [1, 2])).toBe(false);
  });

  it('times escolhidos: jogos de qualquer um deles (os dois lados do jogo contam)', () => {
    const filter = { teams: [127], events: ['goal' as const, 'end' as const] };
    expect(wantsAlert(filter, 'goal', [121, 127])).toBe(true);
    expect(wantsAlert(filter, 'end', [127, 130])).toBe(true);
    expect(wantsAlert(filter, 'goal', [121, 130])).toBe(false);
    // Gol anulado vai também para quem só quer VAR.
    expect(wantsAlert({ teams: null, events: ['var'] }, 'cancelled', [1, 2])).toBe(true);
    expect(wantsAlert({ teams: [], events: ['goal'] }, 'goal', [1, 2])).toBe(false);
  });

  it('filtro recebido pelo Worker: confere e põe em ordem; recusa o que não reconhece', () => {
    expect(validFilter({ teams: [127, 121, 127], events: ['var', 'goal'] })).toEqual({ teams: [121, 127], events: ['goal', 'var'] });
    expect(validFilter({ teams: null, events: [] })).toEqual({ teams: null, events: [] });
    expect(validFilter({ teams: null, events: ['gol'] })).toBeNull();
    expect(validFilter({ teams: [1.5], events: ['goal'] })).toBeNull();
    expect(validFilter({ teams: 'all', events: ['goal'] })).toBeNull();
    expect(validFilter(null)).toBeNull();
  });
});
