// Maps: which maps people train on (/m), and each map's rankings and statistics (/m/<id>), like
// Warcraft Logs' pages for a boss. Open to everyone.

import {MAPS, REGIONS, mapById, parseTier} from '@tq/protocol';
import {me} from '../lib/store';
import {useEffect, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {fmtExp, fmtFull, fmtMin} from '../ui/exp';
import {MapSelect, ParseNumber} from '../ui/maps';
import {go} from './router';

interface Played {
  map: string;
  name: string;
  street: string;
  region: string;
  players: number;
  median: number;
  best: number;
  top: string | null;
  lvMin: number;
  lvMax: number;
  lvMid: number;
  last: number;
}

const SIZES = [
  [1, 'Solo'],
  [2, 'Party of 2–3'],
  [4, 'Party of 4–6'],
] as const;
const TIMES = [
  [28, '4 weeks'],
  [0, 'All time'],
] as const;
const qnum = (k: string, ok: number[], dflt: number) => {
  const v = Number(new URLSearchParams(location.search).get(k));
  return new URLSearchParams(location.search).has(k) && ok.includes(v)
    ? v
    : dflt;
};

/**
 * All maps, like a raid tier's boss list on Warcraft Logs: regions down the side, maps grouped by the
 * levels people train at there, with party size and time as filters. Each row opens its rankings.
 */
export function MapsIndex() {
  const [list, setList] = useState<Played[] | null>(null);
  const [size, setSize] = useState(qnum('size', [1, 2, 4], 1));
  const [days, setDays] = useState(qnum('days', [0, 28], 28));
  const [region, setRegion] = useState(
    new URLSearchParams(location.search).get('region') ?? '',
  );
  useEffect(() => {
    document.title = 'Maps · partyquest.gg';
  }, []);
  useEffect(() => {
    setList(null);
    api<{maps: Played[]}>(`/api/maps/played?size=${size}&days=${days}`).then(
      r => setList(r.maps),
      () => setList([]),
    );
  }, [size, days]);
  const set = (z: number, d: number, r: string) => {
    setSize(z);
    setDays(d);
    setRegion(r);
    const q = new URLSearchParams();
    if (z !== 1) q.set('size', String(z));
    if (d !== 28) q.set('days', String(d));
    if (r) q.set('region', r);
    history.replaceState(null, '', `/m${String(q) ? `?${q}` : ''}`);
  };
  const shown = (list ?? []).filter(m => !region || m.region === region);
  // Bands of 10 levels by the level most people train there at, highest first.
  const bands = new Map<number, Played[]>();
  for (const played of shown) {
    const b = Math.floor(played.lvMid / 10) * 10;
    bands.set(b, [...(bands.get(b) ?? []), played]);
  }
  const myLevel = me.value?.profile ? lastLevel() : null;
  const count = (r: string) =>
    (list ?? []).filter(m => !r || m.region === r).length;
  return (
    <div class="page page-site map-page maps-page">
      <aside class="maps-page-side" aria-label="Regions">
        <span class="maps-page-label">Region</span>
        {['', ...REGIONS].map(regionName => (
          <button
            key={regionName || 'all'}
            type="button"
            class={`maps-page-region${region === regionName ? ' is-selected' : ''}`}
            aria-pressed={region === regionName}
            onClick={() => set(size, days, regionName)}
          >
            <span>{regionName || 'All maps'}</span>
            {list && <span class="maps-page-count">{count(regionName)}</span>}
          </button>
        ))}
        {myLevel !== null && (
          <p class="maps-page-mine">
            {`You’re Lv ${myLevel}: maps people train at near your level are marked `}
            <span class="maps-page-dot" aria-hidden="true">
              ●
            </span>
          </p>
        )}
        <MapSelect
          class="map-page-pick maps-page-pick"
          label="Go to a map"
          none={`Any of the ${MAPS.length} maps…`}
          value=""
          onChange={id => id && go(`/m/${id}`)}
        />
      </aside>
      <div class="maps-page-main">
        <div class="phone-panel">
          <div>
            <h1 class="phone-h1">{region || 'Maps'}</h1>
            <p class="phone-lead">{`Best 10 minutes in a row, in EXP/hr, ${days ? 'last 4 weeks' : 'all time'}. Pick a map for its rankings.`}</p>
          </div>
        </div>
        <div class="map-page-filter maps-page-filter">
          {SIZES.map(([sizeOption, label]) => (
            <button
              key={sizeOption}
              type="button"
              aria-pressed={size === sizeOption}
              class={`chip${size === sizeOption ? ' is-selected' : ''}`}
              onClick={() => set(sizeOption, days, region)}
            >
              {label}
            </button>
          ))}
          <span class="maps-page-gap" />
          {TIMES.map(([daysOption, label]) => (
            <button
              key={daysOption}
              type="button"
              aria-pressed={days === daysOption}
              class={`chip${days === daysOption ? ' is-selected' : ''}`}
              onClick={() => set(size, daysOption, region)}
            >
              {label}
            </button>
          ))}
        </div>
        {list === null ? (
          <p class="muted">Loading…</p>
        ) : !shown.length ? (
          <div class="list">
            <div class="list-empty">
              {list.length
                ? 'Nobody trained in this region with these filters yet.'
                : days
                  ? 'No sessions in the last 4 weeks with these filters. Try All time.'
                  : 'No sessions yet. Track your EXP: the overlay finds your map by itself, and it shows up here.'}
            </div>
          </div>
        ) : (
          [...bands.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([bucket, ms]) => (
              <section
                key={bucket}
                class="maps-page-band"
                aria-label={`Level ${bucket} to ${bucket + 9}`}
              >
                <h2 class="maps-page-bucket-heading">{`Lv ${bucket}–${bucket + 9}`}</h2>
                <div class="maps-page-wrap">
                  <table class="leaderboard">
                    <thead>
                      <tr>
                        <th>Map</th>
                        <th class="count">Level</th>
                        <th class="count">Players</th>
                        <th class="count">Median</th>
                        <th class="count">Fastest</th>
                        <th class="hide">Top player</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ms.map(played => (
                        <tr
                          key={played.map}
                          onClick={() =>
                            go(
                              `/m/${played.map}${size !== 1 || days !== 28 ? `?${new URLSearchParams({...(size !== 1 ? {size: String(size)} : {}), ...(days !== 28 ? {days: String(days)} : {})})}` : ''}`,
                            )
                          }
                        >
                          <td>
                            <a
                              class="maps-page-map"
                              href={`/m/${played.map}`}
                              onClick={e => e.stopPropagation()}
                            >
                              {myLevel !== null &&
                                myLevel >= played.lvMin - 2 &&
                                myLevel <= played.lvMax + 2 && (
                                  <span
                                    class="maps-page-dot"
                                    aria-label="Near your level"
                                  >
                                    ●{' '}
                                  </span>
                                )}
                              {played.name}
                            </a>
                            <span class="maps-page-status">
                              {played.street}
                            </span>
                          </td>
                          <td class="count">
                            {played.lvMin === played.lvMax
                              ? played.lvMin
                              : `${played.lvMin}–${played.lvMax}`}
                          </td>
                          <td class="count">{played.players}</td>
                          <td class="count">{fmtFull(played.median)}</td>
                          <td class="count">{fmtFull(played.best)}</td>
                          <td class="hide">
                            {played.top ? (
                              <a
                                class="leaderboard-name parse-gold"
                                href={`/p/${encodeURIComponent(played.top)}`}
                                onClick={e => e.stopPropagation()}
                              >
                                {played.top}
                              </a>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))
        )}
      </div>
    </div>
  );
}

/** Your level, from your last session on this browser (the overlay keeps it). */
function lastLevel(): number | null {
  try {
    const v = Number(localStorage.getItem('tq.lastLv'));
    return v >= 1 && v <= 200 ? v : null;
  } catch {
    return null;
  }
}

interface Bucket {
  lv: number | null;
  n: number;
  players: number;
  median: number;
  p75: number;
  best: number;
  hist: {lo: number; hi: number; n: number[]};
}
interface Top {
  id: string;
  ign: string | null;
  best: number;
  avg: number;
  mins: number;
  g: number;
  lv: number;
  at: number;
  parse: number | null;
}
interface MapData {
  map: {id: string; name: string; street: string; region: string};
  lv: number | null;
  sessions: number;
  players?: number;
  overall: Bucket | null;
  buckets: Bucket[];
  top: Top[];
  you?: (Top & {rank: number}) | null;
}

export function MapPage({id}: {id: string}) {
  const levelParam = new URLSearchParams(location.search).get('lv');
  const [level, setLevel] = useState<number | null>(
    levelParam && /^\d+$/.test(levelParam) ? Number(levelParam) : null,
  );
  const sizeParam = Number(new URLSearchParams(location.search).get('size'));
  const [size, setSize] = useState<number>(
    [2, 4].includes(sizeParam) ? sizeParam : 1,
  );
  const [days, setDays] = useState(qnum('days', [0, 28], 28));
  const [find, setFind] = useState('');
  const mine = me.value?.profile?.ign ?? '';
  const [tab, setTab] = useState<'rank' | 'stats'>('rank');
  const [mapData, setMapData] = useState<MapData | null | undefined>(undefined);
  useEffect(() => {
    const q = new URLSearchParams();
    if (level !== null) q.set('lv', String(level));
    if (size !== 1) q.set('size', String(size));
    q.set('days', String(days));
    if (mine) q.set('me', mine);
    setMapData(undefined);
    api<MapData>(`/api/maps/${id}/page?${q}`).then(setMapData, () =>
      setMapData(null),
    );
  }, [id, level, size, days, mine]);
  const gameMap = mapById(id);
  useEffect(() => {
    document.title = `${gameMap?.name ?? 'Map'} · partyquest.gg`;
  }, [id]);
  if (!gameMap || mapData === null)
    return (
      <div class="page page-site">
        <h1 class="phone-h1">Map not found</h1>
        <p class="phone-lead">
          <a href="/m">See all maps</a>
        </p>
      </div>
    );
  const url = (b: number | null, z: number, dayCount = days) => {
    const q = new URLSearchParams();
    if (b !== null) q.set('lv', String(b));
    if (z !== 1) q.set('size', String(z));
    if (dayCount !== 28) q.set('days', String(dayCount));
    return `/m/${id}${String(q) ? `?${q}` : ''}`;
  };
  const pickLevel = (b: number | null) => {
    setLevel(b);
    history.replaceState(null, '', url(b, size));
  };
  const pickSize = (z: number) => {
    setSize(z);
    setLevel(null);
    history.replaceState(null, '', url(null, z));
  };
  const pickDays = (dayCount: number) => {
    setDays(dayCount);
    history.replaceState(null, '', url(level, size, dayCount));
  };
  const top = mapData
    ? find.trim()
      ? mapData.top.filter(t =>
          (t.ign ?? '').toLowerCase().includes(find.trim().toLowerCase()),
        )
      : mapData.top
    : [];
  const current = mapData
    ? mapData.lv === null
      ? mapData.overall
      : mapData.buckets.find(b => b.lv === mapData.lv)
    : undefined;
  const range =
    mapData?.lv == null ? 'all levels' : `Lv ${mapData.lv}–${mapData.lv + 4}`;
  return (
    <div class="page page-site map-page">
      <div class="player-page-crumb">
        <a href="/m">Maps</a> › {gameMap.region} › {gameMap.street}
      </div>
      <div class="map-page-head">
        <h1 class="phone-h1">{gameMap.name}</h1>
        <span class="map-page-meta">
          {mapData
            ? `${mapData.players !== undefined ? `${mapData.players} player${mapData.players === 1 ? '' : 's'} · ` : ''}${mapData.sessions} session${mapData.sessions === 1 ? '' : 's'}`
            : ''}
        </span>
      </div>
      <nav class="map-page-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'rank'}
          class={tab === 'rank' ? 'is-selected' : ''}
          onClick={() => setTab('rank')}
        >
          Rankings
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stats'}
          class={tab === 'stats' ? 'is-selected' : ''}
          onClick={() => setTab('stats')}
        >
          Statistics
        </button>
      </nav>
      <div
        class="map-page-filter map-page-size"
        role="radiogroup"
        aria-label="Party size"
      >
        {(
          [
            [1, 'Solo'],
            [2, 'Party of 2–3'],
            [4, 'Party of 4–6'],
          ] as const
        ).map(([sizeOption, label]) => (
          <button
            key={sizeOption}
            type="button"
            role="radio"
            aria-checked={size === sizeOption}
            class={`chip${size === sizeOption ? ' is-selected' : ''}`}
            onClick={() => pickSize(sizeOption)}
          >
            {label}
          </button>
        ))}
        <span class="maps-page-gap" />
        {TIMES.map(([dayCount, label]) => (
          <button
            key={dayCount}
            type="button"
            aria-pressed={days === dayCount}
            class={`chip${days === dayCount ? ' is-selected' : ''}`}
            onClick={() => pickDays(dayCount)}
          >
            {label}
          </button>
        ))}
        {tab === 'rank' && mapData && mapData.top.length > 5 && (
          <input
            class="maps-page-find"
            type="search"
            placeholder="Find a player here"
            aria-label="Find a player in this ranking"
            value={find}
            onInput={e => setFind((e.target as HTMLInputElement).value)}
          />
        )}
      </div>
      {mapData === undefined ? (
        <p class="muted">Loading…</p>
      ) : !mapData.buckets.length ? (
        <div class="list">
          <div class="list-empty">
            {size === 1
              ? 'No one has trained 10 minutes in a row here yet. Track your EXP here: the overlay finds the map by itself.'
              : `No party of ${size === 2 ? '2–3' : '4–6'} has trained 10 minutes in a row here yet.`}
          </div>
        </div>
      ) : tab === 'rank' ? (
        <>
          <LevelChips d={mapData} pick={pickLevel} />
          {mapData.you && (
            <div class="maps-page-you">
              <b class="maps-page-you-label">You</b>
              <span>{`#${mapData.you.rank} of ${mapData.players ?? mapData.top.length}`}</span>
              {mapData.you.parse !== null ? (
                <ParseNumber p={mapData.you.parse} />
              ) : null}
              <span class="muted">{`best 10 min ${fmtFull(mapData.you.best)} · ${new Date(mapData.you.at).toLocaleDateString([], {month: 'short', day: 'numeric'})}`}</span>
              <span class="grow" />
              <a href={`/s/${mapData.you.id}`}>Your report ↗</a>
            </div>
          )}
          <table class="leaderboard">
            <thead>
              <tr>
                <th class="leaderboard-row">#</th>
                <th>Parse</th>
                <th>Name</th>
                <th class="count">Best 10 min</th>
                <th class="count hide">Average</th>
                <th class="count hide">Time here</th>
                <th class="count">Level</th>
                <th class="count hide">Date</th>
              </tr>
            </thead>
            <tbody>
              {top.map(topEntry => (
                <tr
                  key={topEntry.id}
                  class={
                    mine &&
                    (topEntry.ign ?? '').toLowerCase() === mine.toLowerCase()
                      ? 'is-selected'
                      : ''
                  }
                  onClick={() => go(`/s/${topEntry.id}`)}
                >
                  <td class="leaderboard-row">
                    {mapData.top.indexOf(topEntry) + 1}
                  </td>
                  <td>
                    {topEntry.parse !== null ? (
                      <ParseNumber p={topEntry.parse} />
                    ) : (
                      <span class="muted">–</span>
                    )}
                  </td>
                  <td>
                    {topEntry.ign ? (
                      <a
                        href={`/p/${encodeURIComponent(topEntry.ign)}`}
                        class={`leaderboard-name parse-${topEntry.parse !== null ? parseTier(topEntry.parse) : 'grey'}`}
                        onClick={e => e.stopPropagation()}
                      >
                        {topEntry.ign}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td class="count">
                    <a
                      href={`/s/${topEntry.id}`}
                      onClick={e => e.stopPropagation()}
                    >
                      {fmtFull(topEntry.best)}
                    </a>
                  </td>
                  <td class="count hide">{fmtFull(topEntry.avg)}</td>
                  <td class="count hide">{fmtMin(topEntry.mins)}</td>
                  <td class="count">{topEntry.lv}</td>
                  <td class="count hide">
                    {new Date(topEntry.at).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="player-page-foot">
            {size !== 1
              ? `Each player’s best 10 minutes here while in a party of ${size === 2 ? '2–3' : '4–6'} (from the game’s party HP bars), compared only with players in parties that size. `
              : ''}
            {mapData.lv === null
              ? 'Each player’s best 10 minutes in a row here, in EXP/hr. The parse is how it ranks against everyone’s best 10 minutes on this map (100 is the fastest). Pick a level range to compare only players near that level.'
              : `Each player’s best 10 minutes here at ${range}. The parse here compares only players at ${range}.`}
          </p>
        </>
      ) : (
        <>
          <LevelChips d={mapData} pick={pickLevel} />
          <div class="player-page-tiles map-page-tiles">
            <div class="player-page-key">
              <i class="player-page-key-label">Median</i>
              <b class="player-page-key-value">
                {current ? fmtFull(current.median) : '—'}
              </b>
              <s class="player-page-key-note">{`EXP/hr, ${range}`}</s>
            </div>
            <div class="player-page-key">
              <i class="player-page-key-label">Top 25%</i>
              <b class="player-page-key-value">
                {current ? fmtFull(current.p75) : '—'}
              </b>
              <s class="player-page-key-note">EXP/hr or faster</s>
            </div>
            <div class="player-page-key">
              <i class="player-page-key-label">Fastest</i>
              <b class="player-page-key-value">
                {current ? fmtFull(current.best) : '—'}
              </b>
              <s class="player-page-key-note">EXP/hr</s>
            </div>
            <div class="player-page-key">
              <i class="player-page-key-label">Sessions</i>
              <b class="player-page-key-value">{current?.n ?? 0}</b>
              <s class="player-page-key-note">{`${current?.players ?? 0} player${current?.players === 1 ? '' : 's'}`}</s>
            </div>
          </div>
          {current && (
            <div class="player-page-box">
              <h2 class="player-page-h2">How fast people go here</h2>
              <span class="player-page-subtitle">{`Best 10 minutes in EXP/hr, ${range}`}</span>
              <Hist h={current.hist} />
            </div>
          )}
          <div class="player-page-box">
            <h2 class="player-page-h2">By level</h2>
            <table class="leaderboard leaderboard-plain">
              <thead>
                <tr>
                  <th>Levels</th>
                  <th class="count">Sessions</th>
                  <th class="count">Players</th>
                  <th class="count">Median EXP/hr</th>
                  <th class="count">Top 25%</th>
                  <th class="count">Fastest</th>
                </tr>
              </thead>
              <tbody>
                {mapData.buckets.map(bucket => (
                  <tr
                    key={bucket.lv}
                    class={bucket.lv === mapData.lv ? 'is-selected' : ''}
                    onClick={() => pickLevel(bucket.lv)}
                  >
                    <td>{`${bucket.lv}–${(bucket.lv ?? 0) + 4}`}</td>
                    <td class="count">{bucket.n}</td>
                    <td class="count">{bucket.players}</td>
                    <td class="count">{fmtFull(bucket.median)}</td>
                    <td class="count">{fmtFull(bucket.p75)}</td>
                    <td class="count">{fmtFull(bucket.best)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function LevelChips({d, pick}: {d: MapData; pick: (b: number | null) => void}) {
  return (
    <div class="map-page-filter">
      <span class="muted small">Compare with</span>
      <button
        type="button"
        class={`chip${d.lv === null ? ' is-selected' : ''}`}
        onClick={() => pick(null)}
      >
        All levels<span class="chip-count">{d.sessions}</span>
      </button>
      {d.buckets.map(bucket => (
        <button
          type="button"
          key={bucket.lv}
          class={`chip${bucket.lv === d.lv ? ' is-selected' : ''}`}
          onClick={() => pick(bucket.lv)}
        >
          {`Lv ${bucket.lv}–${(bucket.lv ?? 0) + 4}`}
          <span class="chip-count">{bucket.n}</span>
        </button>
      ))}
    </div>
  );
}

function Hist({h}: {h: Bucket['hist']}) {
  const top = Math.max(1, ...h.n);
  const width = (h.hi - h.lo) / 10;
  return (
    <div class="map-page-history">
      {h.n.map((k, i) => (
        <div
          class="map-page-header-bar"
          key={i}
          title={`${fmtExp(h.lo + i * width)}–${fmtExp(h.lo + (i + 1) * width)}/hr: ${k} session${k === 1 ? '' : 's'}`}
        >
          <i
            class="map-page-header-bar-fill"
            style={{height: `${(k / top) * 100}%`}}
          />
        </div>
      ))}
      <div class="map-page-header-extra">
        <span>{`${fmtExp(h.lo)}/hr`}</span>
        <span>{`${fmtExp(h.hi)}/hr`}</span>
      </div>
    </div>
  );
}
