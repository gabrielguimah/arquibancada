import { Standing } from '../../api/api-football';

/** Faixa da classificação (vaga continental ou rebaixamento), pela descrição da API. */
export interface Zone {
  id: 'libertadores' | 'pre-libertadores' | 'sulamericana' | 'rebaixamento';
  label: string;
}

export const CONTINENTAL = new Set<Zone['id']>(['libertadores', 'pre-libertadores', 'sulamericana']);

export function zoneOf(s: Standing): Zone | null {
  const d = s.description ?? '';
  if (d.includes('Libertadores') && d.includes('Qualification')) return { id: 'pre-libertadores', label: 'Pré-Libertadores' };
  if (d.includes('Libertadores')) return { id: 'libertadores', label: 'Libertadores' };
  if (d.includes('Sudamericana')) return { id: 'sulamericana', label: 'Sul-Americana' };
  if (d.includes('Relegation')) return { id: 'rebaixamento', label: 'Rebaixamento' };
  return null;
}

/**
 * Zona de cada posição, de cima para baixo (na ordem da tabela). Vagas continentais só no bloco do topo:
 * a API marca também quem se classificou por fora (ex.: campeão de copa no meio da tabela), mas a zona
 * vai com a posição, não com o time.
 */
export function positionZones(table: Standing[]): Array<Zone | null> {
  let continental = true;
  return table.map((s) => {
    const zone = zoneOf(s);
    if (!zone || !CONTINENTAL.has(zone.id)) continental = false;
    else if (!continental) return null;
    return zone;
  });
}

/** Faixas seguidas de posições na mesma zona (ex.: 1º a 4º Libertadores), para o gráfico. */
export function zoneBands(table: Standing[]): Array<{ zone: Zone; from: number; to: number }> {
  const bands: Array<{ zone: Zone; from: number; to: number }> = [];
  positionZones(table).forEach((zone, i) => {
    if (!zone) return;
    const last = bands.at(-1);
    if (last && last.zone.id === zone.id && last.to === i) last.to = i + 1;
    else bands.push({ zone, from: i + 1, to: i + 1 });
  });
  return bands;
}
