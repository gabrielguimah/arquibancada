import { Transfer } from '../../../api/api-football';
import { transferLines, transferValue } from './transfers';

const team = (id: number, name: string) => ({ id, name, logo: '' });
const flu = team(124, 'Fluminense');
const fio = team(502, 'Fiorentina');
const fla = team(127, 'Flamengo');

const t = (date: string, from: ReturnType<typeof team>, to: ReturnType<typeof team>, type: string | null): Transfer => ({ date, from, to, type });

describe('Carreira: transferências', () => {
  it('como foi (tag) e o valor pago, em português; valor pago é transferência; sem informação, nada', () => {
    const tag = (t: string) => transferValue(t).tag;
    const fee = (t: string) => transferValue(t).fee;
    expect(transferValue('Loan')).toEqual({ fee: null, tag: 'Empréstimo' });
    expect(tag('Back from Loan')).toBe('Fim de empréstimo');
    expect(tag('Return from loan')).toBe('Fim de empréstimo');
    expect(tag('Free')).toBe('Custo zero');
    expect(tag('Free Transfer')).toBe('Custo zero');
    expect(tag('Player Swap')).toBe('Troca');
    expect(transferValue('€ 15M')).toEqual({ fee: '€ 15 mi', tag: 'Transferência' });
    expect(transferValue('Transfer')).toEqual({ fee: null, tag: 'Transferência' });
    expect(fee('€ 10.5M')).toBe('€ 10,5 mi');
    expect(fee('€ 500K')).toBe('€ 500 mil');
    for (const unknown of ['N/A', '-']) expect(transferValue(unknown)).toEqual({ fee: null, tag: null });
    expect(transferValue(null)).toEqual({ fee: null, tag: null });
  });

  it('da mais recente à mais antiga, sem repetidas (fica a que diz o tipo) e sem as do time para ele mesmo', () => {
    const lines = transferLines([
      t('2019-08-01', flu, fio, 'N/A'),
      t('2020-01-31', fio, fla, '€ 14M'),
      t('2019-08-01', flu, fio, '€ 11M'),
      t('2018-01-01', flu, flu, null),
    ]);
    expect(lines.map((l) => [l.date, l.from.name, l.to.name, l.fee])).toEqual([
      ['31/01/2020', 'Fiorentina', 'Flamengo', '€ 14 mi'],
      ['01/08/2019', 'Fluminense', 'Fiorentina', '€ 11 mi'],
    ]);
  });
});
