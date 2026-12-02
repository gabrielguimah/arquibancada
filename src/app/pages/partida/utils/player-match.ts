import { Fixture, FixtureTeamPlayers, LineupPlayer, Team } from '../../../api/api-football';
import { formatPercent } from '../../../shared/utils/number-format';
import { TimelineEvent, TimelineKind, timeline } from '../match-timeline/timeline';
import { LineupSpot, lineups, playerKey } from './lineups';

type Stats = FixtureTeamPlayers['players'][number]['statistics'][number];

/** Um número do jogador na partida ("27/34", com "79%" ao lado e a barra, nos de acerto). */
export interface PlayerMatchStat {
  label: string;
  value: string;
  /** Texto menor ao lado do valor ("79%", "2 no gol"). */
  detail: string | null;
  /** Só nos de acerto: fração de 0 a 1, para a barrinha embaixo. */
  ratio: number | null;
}

export interface PlayerMatchGroup {
  id: string;
  label: string;
  stats: PlayerMatchStat[];
}

export type PlayerMatchEventKind = TimelineKind | 'assist' | 'sub-in' | 'sub-out';

/** Lance do jogador na partida, na ordem do jogo. */
export interface PlayerMatchEvent {
  minute: string;
  kind: PlayerMatchEventKind;
  label: string;
  /** Em cinza: motivo do cartão, para quem foi a assistência, quem entrou/saiu… */
  detail: string | null;
  /** Só nos gols: o placar depois dele. */
  score: string | null;
}

/** Os números do jogador na partida, para a janela de detalhes. */
export interface PlayerMatch {
  spot: LineupSpot;
  team: Team;
  /** "Goleiro", "Defensor", "Meio-campista", "Atacante" (ou `null` se a API não disser). */
  position: string | null;
  keeper: boolean;
  starter: boolean;
  /** Entrou em campo (titular ou reserva que entrou). */
  played: boolean;
  /** "Titular · saiu aos 70'", "Entrou aos 62'", "Reserva, não entrou"… */
  status: string;
  /** Destaques no alto: minutos, gols e assistências (goleiro: defesas e gols sofridos). */
  facts: Array<{ label: string; value: string }>;
  /** Grupos de números; vazio sem estatísticas da API (antes do jogo ou reserva que não entrou). */
  groups: PlayerMatchGroup[];
  events: PlayerMatchEvent[];
}

const POSITIONS: Record<string, string> = { G: 'Goleiro', D: 'Defensor', M: 'Meio-campista', F: 'Atacante' };

/** Detalhes do jogador (pela chave de `playerKey`) na partida; `null` se ele não estiver na escalação. */
export function playerMatch(f: Fixture, key: string): PlayerMatch | null {
  const data = lineups(f);
  if (!data) return null;
  for (const side of ['home', 'away'] as const) {
    const t = data[side];
    const starters = t.lines.flat();
    const spot = [...starters, ...t.substitutes].find((s) => s.key === key);
    if (!spot) continue;

    const lineup = f.lineups?.find((l) => l.team.id === t.team.id);
    const raw: LineupPlayer | undefined = [...(lineup?.startXI ?? []), ...(lineup?.substitutes ?? [])]
      .map((p) => p.player)
      .find((p) => playerKey(p) === key);
    const stats = f.players
      ?.find((p) => p.team.id === t.team.id)
      ?.players.find((p) => playerKey(p.player) === key)?.statistics[0];

    const code = raw?.pos ?? stats?.games.position ?? null;
    const keeper = code === 'G';
    const starter = starters.includes(spot);
    const played = starter ? spot.minutes > 0 || spot.rating !== null || !!spot.subOut : spot.subIn !== null;
    const hasStats = !!stats && (stats.games.minutes ?? 0) > 0;
    const plays = timeline(f).filter((i): i is TimelineEvent => i.type === 'event');
    // Gols sofridos do goleiro: a API costuma mandar vazio; conta os gols do adversário com ele em campo.
    const conceded = keeper ? concededOnPitch(plays, side, spot, starter) : 0;

    return {
      spot,
      team: t.team,
      position: code ? (POSITIONS[code] ?? null) : null,
      keeper,
      starter,
      played,
      status: status(spot, starter),
      facts: facts(spot, stats, keeper, conceded),
      groups: hasStats ? groups(stats!, keeper, conceded) : [],
      events: playerEvents(plays, spot),
    };
  }
  return null;
}

function status(spot: LineupSpot, starter: boolean): string {
  const parts = [starter ? 'Titular' : spot.subIn ? `Entrou aos ${spot.subIn}` : 'Reserva, não entrou'];
  if (spot.subOut) parts.push(`saiu aos ${spot.subOut}`);
  if (spot.captain) parts.push('capitão');
  return parts.join(' · ');
}

/** Minuto do lance como número ("45+2'" → 45,02), para comparar. */
function minuteOf(text: string): number {
  const [elapsed, extra] = text.replace("'", '').split('+').map(Number);
  return (elapsed || 0) + (extra || 0) / 100;
}

/** Gols do adversário entre a entrada e a saída do jogador (titular: desde o início). */
function concededOnPitch(plays: TimelineEvent[], side: 'home' | 'away', spot: LineupSpot, starter: boolean): number {
  if (!starter && !spot.subIn) return 0;
  const from = starter ? 0 : minuteOf(spot.subIn!);
  const to = spot.subOut ? minuteOf(spot.subOut) : Infinity;
  return plays.filter((e) => e.kind === 'goal' && e.side !== side && minuteOf(e.minute) >= from && minuteOf(e.minute) <= to).length;
}

function facts(spot: LineupSpot, s: Stats | undefined, keeper: boolean, conceded: number): PlayerMatch['facts'] {
  const minutes = { label: 'Minutos', value: s?.games.minutes != null ? `${s.games.minutes}'` : '–' };
  if (keeper) {
    return [
      minutes,
      { label: 'Defesas', value: String(s?.goals?.saves ?? 0) },
      { label: 'Gols sofridos', value: String(conceded) },
    ];
  }
  return [minutes, { label: 'Gols', value: String(spot.goals) }, { label: 'Assist.', value: String(spot.assists) }];
}

const n = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);

/** Número simples, com um texto ao lado se houver ("2 no gol"). */
function count(label: string, value: number | null | undefined, detail: string | null = null): PlayerMatchStat {
  return { label, value: String(n(value)), detail, ratio: null };
}

/** "certos/tentados", com a porcentagem e a barrinha (sem tentativas, só "0"). */
function ratio(label: string, part: number | string | null | undefined, whole: number | null | undefined): PlayerMatchStat {
  const p = n(part);
  const w = n(whole);
  if (!w) return { label, value: '0', detail: null, ratio: null };
  return { label, value: `${p}/${w}`, detail: formatPercent((p / w) * 100, 0), ratio: p / w };
}

function groups(s: Stats, keeper: boolean, conceded: number): PlayerMatchGroup[] {
  // Lances raros só aparecem quando acontecem.
  const rare = (stat: PlayerMatchStat) => (stat.value === '0' ? [] : [stat]);
  const keeperGroup: PlayerMatchGroup = {
    id: 'goleiro',
    label: 'Goleiro',
    // Defesas e gols sofridos já estão nos destaques: aqui, quanto dos chutes no gol ele defendeu.
    stats: [
      ratio('Chutes defendidos', s.goals?.saves, n(s.goals?.saves) + conceded),
      ...rare(count('Pênaltis defendidos', s.penalty?.saved)),
    ],
  };
  const attack: PlayerMatchGroup = {
    id: 'ataque',
    label: 'Ataque',
    stats: [
      count('Finalizações', s.shots?.total, n(s.shots?.total) ? `${n(s.shots?.on)} no gol` : null),
      ratio('Dribles certos', s.dribbles?.success, s.dribbles?.attempts),
      ...rare(count('Impedimentos', s.offsides)),
      ...rare(count('Pênaltis sofridos', s.penalty?.won)),
      ...rare(count('Pênaltis perdidos', s.penalty?.missed)),
    ],
  };
  const passing: PlayerMatchGroup = {
    id: 'passe',
    label: 'Passe',
    stats: [ratio('Passes certos', s.passes?.accuracy, s.passes?.total), count('Passes decisivos', s.passes?.key)],
  };
  const defense: PlayerMatchGroup = {
    id: 'defesa',
    label: 'Defesa',
    stats: [
      ratio('Duelos ganhos', s.duels?.won, s.duels?.total),
      count('Desarmes', s.tackles?.total),
      count('Interceptações', s.tackles?.interceptions),
      ...rare(count('Chutes bloqueados', s.tackles?.blocks)),
      ...rare(count('Dribles sofridos', s.dribbles?.past)),
    ],
  };
  const discipline: PlayerMatchGroup = {
    id: 'disciplina',
    label: 'Disciplina',
    stats: [
      count('Faltas cometidas', s.fouls?.committed),
      count('Faltas sofridas', s.fouls?.drawn),
      ...rare(count('Pênaltis cometidos', s.penalty?.commited)),
    ],
  };
  return keeper ? [keeperGroup, passing, defense, discipline] : [attack, passing, defense, discipline];
}

const CARD_LABELS: Partial<Record<TimelineKind, string>> = {
  yellow: 'Cartão amarelo',
  red: 'Cartão vermelho',
  'second-yellow': 'Segundo amarelo',
};

/** Lances do jogador, a partir do lance a lance da partida (mesmos nomes, minutos e placar). */
function playerEvents(plays: TimelineEvent[], spot: LineupSpot): PlayerMatchEvent[] {
  // Pelo id; jogador sem cadastro, pelo nome (vem igual na escalação e nos eventos).
  const is = (id: number | null, name: string | null) => (spot.id !== null ? id === spot.id : name === spot.name);
  const result: PlayerMatchEvent[] = [];
  for (const e of plays) {
    const base = { minute: e.minute, score: null };
    const main = is(e.mainId, e.main);
    const secondary = is(e.secondaryId, e.secondary);
    switch (e.kind) {
      case 'goal':
        if (main) {
          const label = e.secondary === 'Gol contra' ? 'Gol contra' : e.secondary === 'Pênalti' ? 'Gol de pênalti' : 'Gol';
          result.push({ ...base, kind: 'goal', label, detail: e.assist ? `Assistência de ${e.secondary}` : null, score: e.score ?? null });
        } else if (e.assist && secondary) {
          result.push({ ...base, kind: 'assist', label: 'Assistência', detail: `Gol de ${e.main}`, score: e.score ?? null });
        }
        break;
      case 'missed-penalty':
        if (main) result.push({ ...base, kind: e.kind, label: 'Pênalti perdido', detail: null });
        break;
      case 'yellow':
      case 'red':
      case 'second-yellow':
        if (main) result.push({ ...base, kind: e.kind, label: CARD_LABELS[e.kind]!, detail: e.secondary });
        break;
      case 'sub':
        if (main) result.push({ ...base, kind: 'sub-in', label: 'Entrou', detail: e.secondary ? `No lugar de ${e.secondary}` : null });
        else if (secondary) result.push({ ...base, kind: 'sub-out', label: 'Saiu', detail: `Entrou ${e.main}` });
        break;
      case 'var':
        if (main && e.secondary) result.push({ ...base, kind: 'var', label: 'VAR', detail: e.secondary });
        break;
    }
  }
  return result;
}
