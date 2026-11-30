import { Fixture, Team } from '../../../api/api-football';

/** Situação de um time ao fim de uma rodada. */
export interface RoundPosition {
  round: number;
  rank: number;
  points: number;
  played: number;
}

// Jogo disputado mais longe que isto do meio da sua rodada é adiado (ou antecipado): conta na
// classificação quando foi jogado, não no fim da rodada dele.
const OFF_SCHEDULE_S = 4 * 24 * 3600;

interface Row {
  team: Team;
  points: number;
  wins: number;
  goalsFor: number;
  goalsAgainst: number;
  played: number;
}

/**
 * Posição de cada time ao fim de cada rodada, como a tabela estava naquele momento: entram os jogos
 * disputados até o último jogo da rodada (o adiado entra quando foi jogado). Mesmos critérios da
 * classificação ao vivo: pontos, vitórias, saldo e gols marcados (empate total: ordem alfabética).
 */
export function positionHistory(finished: Fixture[]): Map<number, RoundPosition[]> {
  const games = finished.filter((f) => f.goals.home != null && f.goals.away != null && roundOf(f) > 0);
  const teams = new Map<number, Team>();
  const byRound = new Map<number, number[]>();
  for (const f of games) {
    teams.set(f.teams.home.id, f.teams.home);
    teams.set(f.teams.away.id, f.teams.away);
    const r = roundOf(f);
    byRound.set(r, [...(byRound.get(r) ?? []), f.fixture.timestamp]);
  }

  const history = new Map<number, RoundPosition[]>([...teams.keys()].map((id) => [id, []]));
  for (const round of [...byRound.keys()].sort((a, b) => a - b)) {
    const end = roundEnd(byRound.get(round)!);
    const table = new Map<number, Row>(
      [...teams.values()].map((team) => [team.id, { team, points: 0, wins: 0, goalsFor: 0, goalsAgainst: 0, played: 0 }]),
    );
    for (const f of games) {
      if (f.fixture.timestamp > end) continue;
      add(table.get(f.teams.home.id)!, f.goals.home!, f.goals.away!);
      add(table.get(f.teams.away.id)!, f.goals.away!, f.goals.home!);
    }
    const ranked = [...table.values()].sort(
      (a, b) =>
        b.points - a.points ||
        b.wins - a.wins ||
        b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) ||
        b.goalsFor - a.goalsFor ||
        a.team.name.localeCompare(b.team.name),
    );
    ranked.forEach((row, i) => history.get(row.team.id)!.push({ round, rank: i + 1, points: row.points, played: row.played }));
  }
  return history;
}

/**
 * Início do último jogo da rodada disputado na data dela (sem os adiados e antecipados). A data da rodada
 * é a que tem mais jogos em volta (com poucos jogos, a mediana podia cair justo no adiado).
 */
function roundEnd(timestamps: number[]): number {
  const near = (t: number) => timestamps.filter((u) => Math.abs(u - t) <= OFF_SCHEDULE_S);
  const anchor = [...timestamps].sort((a, b) => near(b).length - near(a).length || a - b)[0];
  return Math.max(...near(anchor));
}

function add(row: Row, scored: number, conceded: number) {
  row.played += 1;
  row.goalsFor += scored;
  row.goalsAgainst += conceded;
  if (scored > conceded) {
    row.points += 3;
    row.wins += 1;
  } else if (scored === conceded) {
    row.points += 1;
  }
}

function roundOf(f: Fixture): number {
  return Number(f.league?.round.match(/(\d+)$/)?.[1] ?? 0);
}
