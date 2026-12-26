// A party log: partyquest.gg/party/<id>. Players who trained in the same in-game party, laid out like
// a Warcraft Logs report with several players: the groups (party members on the same map, each
// with its parse), who was where, each player's numbers, and an EXP/hr graph. Clicking a group or
// a player filters the page.

import {type ExpRecord, mapById, parseTier} from '@tq/protocol';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {toast} from '../lib/store';
import {copyText} from '../lib/copy';
import {fmtFull} from '../ui/exp';

interface Group {
  who: string[];
  map: string;
  name: string;
  parts: Array<[number, number]>;
  mins: number;
  best: number | null;
  bestAt: number | null;
  parse: number | null;
  n: number;
}
interface Player {
  slug: string;
  ign: string;
  start: number;
  lv: number;
  toLv: number;
  deaths: number;
  g: number;
  mins: number;
  best: {
    p: number | null;
    map: string;
    name: string;
    size: number;
    best: number;
  } | null;
}
interface Log {
  id: string;
  from: number;
  to: number;
  minute: number;
  lead: string | null;
  others: string[];
  sessions: Array<{slug: string; ign: string; start: number; rec: ExpRecord}>;
  groups: Group[];
  players: Player[];
}

/** Player colours, like class colours (never purple or red). */
const PCOL = ['#69ccf0', '#f0ebe0', '#abd473', '#f58cba', '#fff569', '#ff9c3a'];
/** Map colours, in order of first appearance. */
const MCOL = [
  '#4fb3bf',
  '#e0a85a',
  '#7d9cff',
  '#8fbf6a',
  '#c98a6b',
  '#d6c35a',
  '#5fc9a0',
  '#9fb0c4',
];
const durationLabel = (m: number) => {
  const h = Math.floor(m / 60),
    x = m % 60;
  return h ? `${h} h${x ? ` ${x} min` : ''}` : `${x} min`;
};
const clock = (i: number) =>
  `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`;
const sizeName = (n: number) => (n >= 4 ? '4–6' : n >= 2 ? '2–3' : 'solo');

export function PartyPage({id}: {id: string}) {
  const [log, setLog] = useState<Log | null | undefined>(undefined);
  useEffect(() => {
    void api<Log>(`/api/party/${id}`).then(setLog, () => setLog(null));
  }, [id]);
  useEffect(() => {
    if (log)
      document.title = `${log.lead ?? log.players[0]?.ign ?? 'A'}’s party · partyquest.gg`;
  }, [log]);
  if (log === undefined)
    return (
      <div class="page page-site">
        <p class="muted">Loading the party log…</p>
      </div>
    );
  if (log === null)
    return (
      <div class="page page-site report">
        <h1 class="phone-h1">Party log not found</h1>
        <p class="phone-lead">This link doesn’t match a saved party log.</p>
      </div>
    );
  return <PartyBody d={log} id={id} />;
}

type Selection = {t: 'g'; v: number} | {t: 'p'; v: string} | null;

function PartyBody({d, id}: {d: Log; id: string}) {
  const [selection, setSelection] = useState<Selection>(null);
  const minuteMs = d.minute;
  const firstMinute = Math.floor(d.from / minuteMs),
    minuteCount = Math.max(1, Math.floor(d.to / minuteMs) - firstMinute);
  const sessions = d.sessions;
  const col = useMemo(
    () => new Map(sessions.map((s, i) => [s.slug, PCOL[i % PCOL.length]])),
    [d],
  );
  const nameOf = new Map(sessions.map(s => [s.slug, s.ign]));
  /** A player's map and EXP at log minute k (wall minute m0 + k). */
  const sessionAt = (s: Log['sessions'][number], k: number) => {
    const i = firstMinute + k - Math.floor(s.start / minuteMs);
    if (i < 0 || i >= s.rec.mn.length) return null;
    let mapName = '';
    for (const [a, x] of s.rec.mp ?? []) {
      if (a <= i) mapName = x;
      else break;
    }
    return {map: mapName, exp: s.rec.mn[i]};
  };
  const mcol = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sessions)
      for (const [, x] of s.rec.mp ?? [])
        if (x && !m.has(x)) m.set(x, MCOL[m.size % MCOL.length]);
    return m;
  }, [d]);
  const groups = d.groups.map((g, i) => ({
    ...g,
    tag: String.fromCharCode(65 + i),
  }));
  const groupAt = (slug: string, k: number) =>
    groups.find(
      g =>
        g.who.includes(slug) &&
        g.parts.some(([a, b]) => firstMinute + k >= a && firstMinute + k < b),
    );
  const inSelection = (slug: string, k: number) =>
    !selection ||
    (selection.t === 'p'
      ? selection.v === slug
      : groupAt(slug, k) === groups[selection.v]);
  const toggle = (s: Selection) =>
    setSelection(
      selection && s && selection.t === s.t && selection.v === s.v ? null : s,
    );

  const total = d.players.reduce((a, p) => a + p.g, 0);
  const groupedMins = new Set<number>();
  groups.forEach(g =>
    g.parts.forEach(([a, b]) => {
      for (let m = a; m < b; m++) groupedMins.add(m);
    }),
  );
  const topGroup = groups.reduce<(typeof groups)[number] | null>(
    (b, g) => (g.parse !== null && (!b || g.parse > (b.parse ?? -1)) ? g : b),
    null,
  );
  const date = new Date(d.from).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
  const time = new Date(d.from).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  const lead = d.lead ?? sessions[0]?.ign;
  const link = `${location.origin}/party/${id}`;
  const copy = async () =>
    toast(
      (await copyText(link))
        ? 'Link copied: paste it anywhere'
        : `Couldn’t copy. The link is ${link}`,
    );
  const maxG = Math.max(1, ...d.players.map(p => p.g));
  const soloWho = sessions
    .filter(s =>
      Array.from({length: minuteCount}, (_, k) => k).some(k => {
        const a = sessionAt(s, k);
        return a && a.map && !groupAt(s.slug, k);
      }),
    )
    .map(s => s.ign);

  return (
    <div class="page page-site report">
      <div class="report-crumb">
        <a href="/">partyquest.gg</a> › Party logs
      </div>
      <div class="report-head">
        <div>
          <h1 class="report-h1">{`${lead}’s party`}</h1>
          <div class="report-meta">{`${date}, ${time} · ${durationLabel(minuteCount)} · ${sessions.length + d.others.length} in the party${d.others.length ? ` · ${sessions.length} on partyquest.gg` : ''} · ${groups.length} group${groups.length === 1 ? '' : 's'}`}</div>
        </div>
        <button class="report-button" type="button" onClick={copy}>
          Copy link
        </button>
      </div>
      <div class="parse-roster">
        <span>In-game party:</span>
        {sessions.map(session => (
          <a
            key={session.slug}
            class="parse-who"
            href={`/s/${session.slug}`}
            style={{color: col.get(session.slug)}}
            title={`${session.ign}’s own report`}
          >
            {session.ign}
          </a>
        ))}
        {d.others.map(o => (
          <span key={o} class="parse-who parse-who-off">
            {o}
            <small class="parse-who-note">not on partyquest.gg</small>
          </span>
        ))}
        <span class="parse-source">From the game’s party HP bars</span>
      </div>

      <div class="report-tiles">
        <div class="report-key">
          <i class="report-key-label">Party EXP</i>
          <b class="report-key-value">{`+${fmtFull(total)}`}</b>
          <s class="report-key-note">{`${d.players.reduce((a, p) => a + (p.toLv - p.lv), 0)} level-ups · ${d.players.reduce((a, p) => a + p.deaths, 0)} deaths`}</s>
        </div>
        <div class="report-key">
          <i class="report-key-label">Best group</i>
          {topGroup ? (
            <b class={`report-key-value parse-${parseTier(topGroup.parse!)}`}>
              {topGroup.parse}
            </b>
          ) : (
            <b class="report-key-value">–</b>
          )}
          <s class="report-key-note">
            {topGroup
              ? `${topGroup.who.length} together at ${topGroup.name}`
              : 'no group parse yet'}
          </s>
        </div>
        <div class="report-key">
          <i class="report-key-label">Grouped up</i>
          <b class="report-key-value">{durationLabel(groupedMins.size)}</b>
          <s class="report-key-note">{`of ${durationLabel(minuteCount)} · ${groups.length} group${groups.length === 1 ? '' : 's'}`}</s>
        </div>
        <div class="report-key">
          <i class="report-key-label">Players</i>
          <b class="report-key-value">
            {sessions.length}
            {d.others.length ? (
              <span class="parse-plus">{` +${d.others.length}`}</span>
            ) : null}
          </b>
          <s class="report-key-note">
            {d.others.length
              ? `${d.others.join(', ')} not on partyquest.gg`
              : 'all on partyquest.gg'}
          </s>
        </div>
      </div>

      <div class="parse-header">
        <span class="report-h2">Groups</span>
        <span class="muted small">
          Any stretch where 2 or more of the party trained on the same map
        </span>
      </div>
      <div class="report-table parse-groups">
        <div class="report-row-header">
          <span>Parse</span>
          <span>Who</span>
          <span>When</span>
          <span class="count">Best 10 min</span>
          <span class="count report-hide">Time</span>
        </div>
        {groups.map((group, i) => (
          <div
            key={i}
            class={`report-row${selection?.t === 'g' && selection.v === i ? ' is-selected' : ''}`}
            onClick={() => toggle({t: 'g', v: i})}
          >
            {group.parse !== null ? (
              <span
                class={`report-parse parse-${parseTier(group.parse)}`}
                title={`Better than ${group.parse}% of ${group.n} groups of ${sizeName(group.who.length)} on this map`}
              >
                {group.parse}
              </span>
            ) : (
              <span
                class="report-parse-number"
                title={
                  group.best === null
                    ? 'Never 10 minutes in a row together'
                    : 'Fewer than 5 other groups this size here yet'
                }
              >
                –
              </span>
            )}
            <span class="report-name">
              <span class="parse-tag">{group.tag}</span>
              <span class="parse-names">
                <span class="parse-people">
                  {group.who.map((w, j) => (
                    <span key={w}>
                      {j ? <span class="parse-plus-more"> + </span> : null}
                      <b class="parse-people-name" style={{color: col.get(w)}}>
                        {nameOf.get(w)}
                      </b>
                    </span>
                  ))}
                </span>
                <small
                  class="report-name-detail parse-names-map"
                  style={{color: mcol.get(group.map)}}
                >
                  {group.name}
                </small>
              </span>
            </span>
            <span class="report-amount">
              <span class="report-bar">
                {group.parts.map(([a, b]) => (
                  <u
                    class="report-bar-segment"
                    key={a}
                    style={{
                      left: `${((a - firstMinute) / minuteCount) * 100}%`,
                      width: `${((b - a) / minuteCount) * 100}%`,
                      background: mcol.get(group.map),
                    }}
                  />
                ))}
              </span>
              <span class="report-value">
                {group.parts.length > 1
                  ? `${group.parts.length} visits`
                  : `${clock(group.parts[0][0] - firstMinute)}–${clock(group.parts[0][1] - firstMinute)}`}
              </span>
            </span>
            <span class="count">
              {group.best !== null ? (
                fmtFull(group.best)
              ) : (
                <span class="report-dim">–</span>
              )}
            </span>
            <span class="count report-hide">{durationLabel(group.mins)}</span>
          </div>
        ))}
        {!groups.length && (
          <div class="report-row report-row-off">
            <span class="report-parse-number">–</span>
            <span class="report-name">
              Never on the same map for 10 minutes
            </span>
            <span />
            <span />
            <span />
          </div>
        )}
        {soloWho.length > 0 && (
          <div class="report-row report-row-off">
            <span class="report-parse-number">–</span>
            <span class="report-name">
              Solo stretches
              <small class="report-name-detail">{soloWho.join(', ')}</small>
            </span>
            <span class="report-amount">
              <span class="report-value">
                each alone, counted on their own report
              </span>
            </span>
            <span />
            <span />
          </div>
        )}
      </div>

      <div class="report-title-line parse-who-where">
        <span class="report-h2">Who was where</span>
        {sessions.map(session => {
          const segs: Array<[number, number, string, string | undefined]> = [];
          for (let minute = 0; minute < minuteCount; minute++) {
            const spot = sessionAt(session, minute);
            const mapName = spot === null ? null : spot.map;
            const groupTag = groupAt(session.slug, minute)?.tag;
            const last = segs[segs.length - 1];
            if (mapName === null) continue;
            if (
              last &&
              last[1] === minute &&
              last[2] === mapName &&
              last[3] === groupTag
            )
              last[1] = minute + 1;
            else segs.push([minute, minute + 1, mapName, groupTag]);
          }
          return (
            <div
              key={session.slug}
              class="parse-lane-row"
              onClick={() => toggle({t: 'p', v: session.slug})}
            >
              <span
                class="parse-lane-count"
                style={{color: col.get(session.slug)}}
              >
                {session.ign}
              </span>
              <span class="parse-lane">
                {segs.map(([start, end, mapName, groupTag]) => (
                  <u
                    key={start}
                    class={`parse-lane-segment${mapName ? '' : ' parse-lane-segment-no-map'}${groupTag ? '' : ' parse-lane-segment-alone'}${selection && !inSelection(session.slug, start) ? ' is-faded' : ''}`}
                    style={{
                      left: `${(start / minuteCount) * 100}%`,
                      width: `${((end - start) / minuteCount) * 100}%`,
                      ...(mapName ? {background: mcol.get(mapName)} : {}),
                    }}
                    title={`${mapName ? (mapById(mapName)?.name ?? mapName) : 'Town or no map'}${groupTag ? ` · group ${groupTag}` : mapName ? ' · alone' : ''}`}
                  >
                    {groupTag && (end - start) / minuteCount > 0.06 ? (
                      <span class="parse-lane-label">{groupTag}</span>
                    ) : null}
                  </u>
                ))}
              </span>
            </div>
          );
        })}
        {d.others.map(other => (
          <div key={other} class="parse-lane-row">
            <span class="parse-lane-count muted">{other}</span>
            <span class="parse-lane">
              <u
                class="parse-lane-segment parse-lane-segment-external"
                style={{left: 0, width: '100%'}}
                title="In the party, not on partyquest.gg (map unknown)"
              />
            </span>
          </div>
        ))}
        <div class="parse-legend">
          {[...mcol.entries()].map(([mapName, c]) => (
            <span key={mapName}>
              <i class="parse-legend-swatch" style={{background: c}} />
              {mapById(mapName)?.name ?? mapName}
            </span>
          ))}
          <span>
            <i
              class="parse-legend-swatch parse-legend-swatch-alone"
              style={{background: '#7d9cff'}}
            />
            Paler: alone on that map
          </span>
          <span>
            <i class="parse-legend-swatch parse-legend-swatch-no-map" />
            Town
          </span>
        </div>
      </div>

      <div class="parse-header">
        <span class="report-h2">Players</span>
      </div>
      <div class="report-table parse-players">
        <div class="report-row-header">
          <span>Parse</span>
          <span>Player</span>
          <span>EXP gained</span>
          <span class="count">Best 10 min</span>
          <span class="count report-hide">Time</span>
        </div>
        {[...d.players]
          .sort((a, b) => b.g - a.g)
          .map(player => (
            <div
              key={player.slug}
              class={`report-row${selection?.t === 'p' && selection.v === player.slug ? ' is-selected' : ''}`}
              onClick={() => toggle({t: 'p', v: player.slug})}
            >
              {player.best?.p != null ? (
                <span
                  class={`report-parse parse-${parseTier(player.best.p)}`}
                  title={`Their best parse that night: ${player.best.size === 1 ? 'solo' : `in a party of ${sizeName(player.best.size)}`} at ${player.best.name}`}
                >
                  {player.best.p}
                </span>
              ) : (
                <span class="report-parse-number">–</span>
              )}
              <span class="report-name">
                <a
                  href={`/s/${player.slug}`}
                  style={{color: col.get(player.slug)}}
                  onClick={e => e.stopPropagation()}
                  title={`${player.ign}’s own report`}
                >
                  {player.ign}
                </a>
                <small class="report-name-detail">{`Lv ${player.lv}${player.toLv > player.lv ? ` → ${player.toLv}` : ''}${player.deaths ? ` · ${player.deaths} death${player.deaths === 1 ? '' : 's'}` : ''}`}</small>
              </span>
              <span class="report-amount">
                <span class="report-bar">
                  <u
                    class="report-bar-segment"
                    style={{
                      left: 0,
                      width: `${(player.g / maxG) * 100}%`,
                      background: col.get(player.slug),
                    }}
                  />
                </span>
                <span class="report-value">
                  {`+${fmtFull(player.g)}`}
                  <s class="report-value-share">
                    {total ? `${((player.g / total) * 100).toFixed(0)}%` : ''}
                  </s>
                </span>
              </span>
              <span class="count">
                {player.best ? (
                  fmtFull(player.best.best)
                ) : (
                  <span class="report-dim">–</span>
                )}
              </span>
              <span class="count report-hide">
                {durationLabel(player.mins)}
              </span>
            </div>
          ))}
        {d.others.map(other => (
          <div key={other} class="report-row report-row-off">
            <span class="report-parse-number">–</span>
            <span class="report-name">
              {other}
              <small class="report-name-detail">not on partyquest.gg</small>
            </span>
            <span class="report-amount">
              <span class="report-value">not tracked</span>
            </span>
            <span />
            <span />
          </div>
        ))}
      </div>

      <div class="report-graph">
        <div class="report-legend">
          {sessions.map(session => (
            <span
              key={session.slug}
              style={{
                cursor: 'pointer',
                opacity:
                  !selection ||
                  (selection.t === 'p' && selection.v === session.slug) ||
                  (selection.t === 'g' &&
                    groups[selection.v].who.includes(session.slug))
                    ? 1
                    : 0.4,
              }}
              onClick={() => toggle({t: 'p', v: session.slug})}
            >
              <i
                class="report-line"
                style={{background: col.get(session.slug)}}
              />
              {session.ign}
            </span>
          ))}
          {selection?.t === 'g' ? (
            <>
              <span>
                <i
                  class="report-line"
                  style={{background: '#ffd400', height: '3px'}}
                />
                {`Group ${groups[selection.v].tag} combined`}
              </span>
              <span>
                <i class="report-line report-line-best" />
                Best 10 minutes
              </span>
            </>
          ) : (
            <span class="muted">Pick a group to see its combined line</span>
          )}
        </div>
        <PartyGraph
          n={minuteCount}
          m0={firstMinute}
          ss={sessions}
          col={col}
          at={sessionAt}
          sel={selection}
          groups={groups}
          perHr={3_600_000 / minuteMs}
        />
      </div>

      <p class="report-foot">
        Who’s in the party comes from the game’s party HP bars: a player with
        Display HP off still counts when the others’ bars show them. A group is
        2 or more of the party on the same map for 10 minutes or more (the same
        people back on the same map are one group); its parse compares its
        combined best 10 minutes with other groups of that size there (2–3 or
        4–6). Each player’s parse is their best that night, compared with
        players in the same party size.
      </p>
    </div>
  );
}

const GRAPH_WIDTH = 1000,
  GRAPH_HEIGHT = 260,
  PAD_LEFT = 64,
  PAD_TOP = 14,
  PAD_BOTTOM = 26,
  PLOT_WIDTH = GRAPH_WIDTH - PAD_LEFT - 8,
  PLOT_HEIGHT = GRAPH_HEIGHT - PAD_TOP - PAD_BOTTOM;
function PartyGraph({
  n,
  m0,
  ss,
  col,
  at,
  sel,
  groups,
  perHr,
}: {
  perHr: number;
  n: number;
  m0: number;
  ss: Log['sessions'];
  col: Map<string, string>;
  at: (
    s: Log['sessions'][number],
    k: number,
  ) => {map: string; exp: number | null} | null;
  sel: Selection;
  groups: Array<Group & {tag: string}>;
}) {
  const [tip, setTip] = useState<number | null>(null);
  const series = useMemo(
    () =>
      ss.map(session => {
        const raw = Array.from({length: n}, (_, k) => {
          const a = at(session, k);
          return a && a.map && a.exp !== null && a.exp !== undefined
            ? a.exp * perHr
            : null;
        });
        return raw.map((value, minute) => {
          if (value === null) return null;
          let t = 0,
            c = 0;
          for (let j = minute - 1; j <= minute + 1; j++) {
            const x = raw[j];
            if (x === null || x === undefined) continue;
            t += x;
            c++;
          }
          return t / c;
        });
      }),
    [ss, n, perHr],
  );
  const selectedGroup = sel?.t === 'g' ? groups[sel.v] : null;
  const gline = selectedGroup
    ? Array.from({length: n}, (_, k) =>
        selectedGroup.parts.some(([a, b]) => m0 + k >= a && m0 + k < b)
          ? selectedGroup.who.reduce((t, w) => {
              const i = ss.findIndex(s => s.slug === w);
              return t + (series[i]?.[k] ?? 0);
            }, 0)
          : null,
      )
    : null;
  const values = [...series.flat(), ...(gline ?? [])].filter(
    (v): v is number => v !== null,
  );
  if (!values.length)
    return <p class="muted small">Not enough minutes for a graph.</p>;
  const raw = Math.max(...values) * 1.12;
  const magnitude = 10 ** Math.floor(Math.log10(raw / 4));
  const step =
    [1, 2, 2.5, 5, 10].map(k => k * magnitude).find(s => raw / s <= 5) ??
    magnitude * 10;
  const ymax = Math.ceil(raw / step) * step;
  const xOf = (k: number) => PAD_LEFT + ((k + 0.5) / n) * PLOT_WIDTH,
    yOf = (v: number) => PAD_TOP + PLOT_HEIGHT - (v / ymax) * PLOT_HEIGHT;
  const path = (seriesValues: Array<number | null>) => {
    let pathData = '';
    let run: number[] = [];
    const out = () => {
      if (run.length >= 2)
        pathData += run
          .map(
            (k, j) =>
              `${j ? 'L' : 'M'}${xOf(k).toFixed(1)},${yOf(seriesValues[k]!).toFixed(1)}`,
          )
          .join(' ');
      else if (run.length === 1)
        pathData += `M${(xOf(run[0]) - 4).toFixed(1)},${yOf(seriesValues[run[0]]!).toFixed(1)} L${(xOf(run[0]) + 4).toFixed(1)},${yOf(seriesValues[run[0]]!).toFixed(1)}`;
      run = [];
    };
    seriesValues.forEach((v, k) => {
      if (v === null) out();
      else run.push(k);
    });
    out();
    return pathData;
  };
  const grid: number[] = [];
  for (let value = 0; value <= ymax + 1; value += step) grid.push(value);
  const ticks = [
    0,
    ...Array.from({length: 4}, (_, i) => Math.round(((i + 1) * n) / 5)),
    n,
  ];
  const shortNumber = (v: number) =>
    v >= 1e6
      ? `${(v / 1e6).toLocaleString()}M`
      : `${(v / 1e3).toLocaleString()}k`;
  return (
    <div class="report-graph-wrap" onMouseLeave={() => setTip(null)}>
      <svg
        viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`}
        role="img"
        aria-label="EXP per hour for each player"
        onMouseMove={e => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const k = Math.floor(
            ((((e.clientX - r.left) / r.width) * GRAPH_WIDTH - PAD_LEFT) /
              PLOT_WIDTH) *
              n,
          );
          setTip(k >= 0 && k < n ? k : null);
        }}
      >
        {selectedGroup && selectedGroup.bestAt !== null && (
          <rect
            x={PAD_LEFT + ((selectedGroup.bestAt - m0) / n) * PLOT_WIDTH}
            y={PAD_TOP}
            width={(10 / n) * PLOT_WIDTH}
            height={PLOT_HEIGHT}
            fill="#1e2a6b"
            opacity={0.85}
          />
        )}
        {grid.map(value => (
          <g key={value}>
            <line
              x1={PAD_LEFT}
              x2={GRAPH_WIDTH - 8}
              y1={yOf(value)}
              y2={yOf(value)}
              stroke="#2e2e2e"
            />
            <text x={PAD_LEFT - 6} y={yOf(value) + 4} text-anchor="end">
              {shortNumber(value)}
            </text>
          </g>
        ))}
        <text
          transform={`translate(14 ${PAD_TOP + PLOT_HEIGHT / 2}) rotate(-90)`}
          text-anchor="middle"
          class="report-graph-y-axis"
        >
          EXP per hour
        </text>
        {ticks.map(t => (
          <text
            key={t}
            x={Math.min(PAD_LEFT + (t / n) * PLOT_WIDTH, GRAPH_WIDTH - 22)}
            y={GRAPH_HEIGHT - 6}
            text-anchor="middle"
          >
            {clock(t)}
          </text>
        ))}
        {ss.map((session, i) => {
          const isSelected =
            !sel ||
            (sel.t === 'p'
              ? sel.v === session.slug
              : selectedGroup!.who.includes(session.slug));
          return (
            <path
              key={session.slug}
              d={path(series[i])}
              fill="none"
              stroke={col.get(session.slug)}
              stroke-width={sel?.t === 'p' && isSelected ? 2.6 : 1.7}
              opacity={isSelected ? 0.95 : 0.12}
              stroke-linejoin="round"
            />
          );
        })}
        {gline && (
          <path
            d={path(gline)}
            fill="none"
            stroke="#ffd400"
            stroke-width={2.6}
          />
        )}
        {tip !== null && (
          <line
            x1={xOf(tip)}
            x2={xOf(tip)}
            y1={PAD_TOP}
            y2={PAD_TOP + PLOT_HEIGHT}
            stroke="#fff"
            opacity={0.4}
          />
        )}
      </svg>
      {tip !== null && (
        <div
          class="report-tip"
          style={{left: `${(xOf(tip) / GRAPH_WIDTH) * 100}%`}}
        >
          <b>{clock(tip)}</b>
          {ss.map(session => {
            const spot = at(session, tip);
            return (
              <div class="report-tip-row" key={session.slug}>
                <span style={{color: col.get(session.slug)}}>
                  {session.ign}
                </span>{' '}
                {spot === null ? (
                  <span class="muted">not tracking</span>
                ) : !spot.map ? (
                  <span class="muted">town</span>
                ) : (
                  <>
                    {fmtFull((spot.exp ?? 0) * perHr)}
                    <span class="muted">{` · ${mapById(spot.map)?.name ?? ''}`}</span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
