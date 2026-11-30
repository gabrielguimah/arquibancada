import { PlayerRow } from '../../../api/api-football';
import { RankRow } from '../../../shared/components/rank-list/rank-list';
import { Accumulation, PLAYER_COLUMNS, PlayerColumn, columnValue, formatValue } from '../../../shared/utils/player-columns';

type ColumnId = keyof typeof PLAYER_COLUMNS;

/** Grupo de estatísticas da página do jogador (as abas da tabela de jogadores, em lista). */
export interface SectionDef {
  id: string;
  label: string;
  columns: ColumnId[];
  /** Só para goleiros (e, para eles, no lugar dos gols e assistências do Geral). */
  keepers?: boolean;
  /** Sem posição: em cartões e faltas, ser o 1º não é destaque. */
  unranked?: boolean;
}

export const SECTIONS: SectionDef[] = [
  { id: 'geral', label: 'Geral', columns: ['apps', 'minutes', 'goals', 'assists', 'rating'] },
  { id: 'ataque', label: 'Ataque', columns: ['goals', 'shots', 'shotsOn', 'conversion', 'dribblesWon', 'penaltiesScored'] },
  { id: 'passe', label: 'Passe', columns: ['assists', 'keyPasses', 'passes', 'passAccuracy'] },
  { id: 'defesa', label: 'Defesa', columns: ['tackles', 'interceptions', 'blocks', 'duelsWon', 'duelsPct'] },
  { id: 'goleiro', label: 'Goleiro', keepers: true, columns: ['saves', 'conceded', 'penaltiesSaved'] },
  {
    id: 'disciplina',
    label: 'Disciplina',
    unranked: true,
    columns: ['yellow', 'red', 'foulsCommitted', 'foulsDrawn', 'penaltiesCommitted'],
  },
];

/** Geral do goleiro: defesas e gols sofridos no lugar de gols e assistências. */
const KEEPER_GENERAL: ColumnId[] = ['apps', 'minutes', 'saves', 'conceded', 'rating'];

/** Grupos que valem para o jogador (o de goleiro só para goleiros). */
export function sectionsFor(player: PlayerRow): SectionDef[] {
  const keeper = player.position === 'G';
  return SECTIONS.filter((s) => !s.keepers || keeper).map((s) => (s.id === 'geral' && keeper ? { ...s, columns: KEEPER_GENERAL } : s));
}

/**
 * Linhas de um grupo: valor no acumulado escolhido e a posição do jogador entre os regulares (o mínimo
 * de jogos da tabela; nas de goleiro, entre os goleiros regulares). Abaixo do mínimo, sem posição.
 */
export function sectionRows(
  section: SectionDef,
  player: PlayerRow,
  all: PlayerRow[],
  minAppearances: number,
  mode: Accumulation,
): RankRow[] {
  const regular = player.appearances >= minAppearances;
  return section.columns.map((id) => {
    const c: PlayerColumn = PLAYER_COLUMNS[id];
    const value = columnValue(c, player, mode);
    const keeperStat = ['saves', 'conceded', 'penaltiesSaved'].includes(id);
    let rank: number | null = null;
    if (value !== null && regular && !section.unranked) {
      const pool = all.filter((p) => p.appearances >= minAppearances && (!keeperStat || p.position === 'G'));
      rank =
        1 +
        pool.filter((p) => {
          const v = columnValue(c, p, mode);
          return v !== null && (c.ascending ? v < value : v > value);
        }).length;
    }
    const tone = rank === 1 ? 'first' : rank !== null && rank <= 3 ? 'top' : null;
    // "Menos gols sofridos" só com a posição (o 1º é quem sofreu menos); sem ela, o nome simples.
    const label = c.ascending && rank !== null ? `Menos ${c.title[0].toLowerCase()}${c.title.slice(1)}` : c.title;
    return { id, title: c.title, label, text: formatValue(c, value, mode), rank, tone };
  });
}
