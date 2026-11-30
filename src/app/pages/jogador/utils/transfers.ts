import { Team, Transfer } from '../../../api/api-football';
import { formatNumber } from '../../../shared/utils/number-format';

/** Uma transferência na tabela da aba Carreira. */
export interface TransferLine {
  key: string;
  /** "15/07/2019". */
  date: string;
  year: string;
  from: Team;
  to: Team;
  /** Valor pago ("€ 10,5 mi"); `null` se não houve ou a API não diz. */
  fee: string | null;
  /** Como foi ("Transferência", "Empréstimo", "Fim de empréstimo", "Custo zero", "Troca"); `null` se não diz. */
  tag: string | null;
}

// O que a API manda quando não sabe.
const UNKNOWN = /^(n\/a|-|\?|unknown)$/i;
const UNITS: Record<string, string> = { m: 'mi', k: 'mil' };

/**
 * O que a API diz da transferência ("€ 10.5M", "Loan", "Free"…), em português: como foi (transferência,
 * empréstimo, fim de empréstimo, custo zero, troca) e o valor pago ("€ 10,5 mi"), quando houver. Valor pago é
 * transferência definitiva. Sem informação, nenhum dos dois.
 */
export function transferValue(type: string | null): { fee: string | null; tag: string | null } {
  const t = type?.trim() ?? '';
  const tag = (tag: string) => ({ fee: null, tag });
  if (!t || UNKNOWN.test(t)) return { fee: null, tag: null };
  if (/^transfer$/i.test(t)) return tag('Transferência');
  if (/^loan$/i.test(t)) return tag('Empréstimo');
  if (/(back|return).*loan|end of loan/i.test(t)) return tag('Fim de empréstimo');
  if (/^free/i.test(t)) return tag('Custo zero');
  if (/swap/i.test(t)) return tag('Troca');
  // Valor: "€ 15M", "€ 1.5M", "€ 500K", "$ 2M".
  const fee = /^([€$£])\s*([\d.,]+)\s*([mk])?$/i.exec(t);
  if (fee) {
    const [, currency, amount, unit] = fee;
    const value = Number(amount.replace(',', '.'));
    if (Number.isFinite(value)) return { fee: `${currency} ${formatNumber(value, 0, 2)}${unit ? ` ${UNITS[unit.toLowerCase()]}` : ''}`, tag: 'Transferência' };
  }
  return tag(t);
}

const informative = (t: Transfer) => {
  const v = transferValue(t.type);
  return v.fee !== null || v.tag !== null;
};

/**
 * Transferências da aba Carreira, da mais recente à mais antiga. A API repete algumas (a mesma ida, às
 * vezes com o tipo só numa delas) e traz registros sem sentido (do time para ele mesmo): ficam de fora,
 * guardando a versão que diz como foi.
 */
export function transferLines(transfers: Transfer[]): TransferLine[] {
  const byKey = new Map<string, Transfer>();
  for (const t of transfers) {
    if (!t.date || t.from.id === t.to.id) continue;
    const key = `${t.date}|${t.from.id}|${t.to.id}`;
    const seen = byKey.get(key);
    if (!seen || (!informative(seen) && informative(t))) byKey.set(key, t);
  }
  return [...byKey.entries()]
    .sort(([, a], [, b]) => b.date.localeCompare(a.date))
    .map(([key, t]) => {
      const [year, month, day] = t.date.slice(0, 10).split('-');
      return { key, date: `${day}/${month}/${year}`, year, from: t.from, to: t.to, ...transferValue(t.type) };
    });
}
