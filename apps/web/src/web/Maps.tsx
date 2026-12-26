// Maps: which maps people train on (/m), and each map's rankings and statistics (/m/<id>), like
// Warcraft Logs' pages for a boss. Open to everyone.

import {MAPS, REGIONS, mapById, parseTier} from '@tq/protocol';
import {me} from '../lib/store';
import {useEffect, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {fmtExp, fmtFull, fmtMin} from '../ui/exp';
import {MapSelect, ParseNum} from '../ui/maps';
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
  for (const m of shown) {
    const b = Math.floor(m.lvMid / 10) * 10;
    bands.set(b, [...(bands.get(b) ?? []), m]);
  }
  const myLv = me.value?.profile ? lastLevel() : null;
  const count = (r: string) =>
    (list ?? []).filter(m => !r || m.region === r).length;
  return (
    <div class="page page--site mp mpx">
      <aside class="mpx__side" aria-label="Regions">
        <span class="mpx__lab">Region</span>
        {['', ...REGIONS].map(r => (
          <button
            key={r || 'all'}
            type="button"
            class={`mpx__reg${region === r ? ' on' : ''}`}
            aria-pressed={region === r}
            onClick={() => set(size, days, r)}
          >
            <span>{r || 'All maps'}</span>
            {list && <span class="mpx__n">{count(r)}</span>}
          </button>
        ))}
        {myLv !== null && (
          <p class="mpx__mine">
            {`You’re Lv ${myLv}: maps people train at near your level are marked `}
            <span class="mpx__dot" aria-hidden="true">
              ●
            </span>
          </p>
        )}
        <MapSelect
          class="mp__pick mpx__pick"
          label="Go to a map"
          none={`Any of the ${MAPS.length} maps…`}
          value=""
          onChange={id => id && go(`/m/${id}`)}
        />
      </aside>
      <div class="mpx__main">
        <div class="ph">
          <div>
            <h1 class="ph__h1">{region || 'Maps'}</h1>
            <p class="ph__lead">{`Best 10 minutes in a row, in EXP/hr, ${days ? 'last 4 weeks' : 'all time'}. Pick a map for its rankings.`}</p>
          </div>
        </div>
        <div class="mp__filt mpx__filt">
          {SIZES.map(([z, t]) => (
            <button
              key={z}
              type="button"
              aria-pressed={size === z}
              class={`chip${size === z ? ' on' : ''}`}
              onClick={() => set(z, days, region)}
            >
              {t}
            </button>
          ))}
          <span class="mpx__gap" />
          {TIMES.map(([d, t]) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              class={`chip${days === d ? ' on' : ''}`}
              onClick={() => set(size, d, region)}
            >
              {t}
            </button>
          ))}
        </div>
        {list === null ? (
          <p class="muted">Loading…</p>
        ) : !shown.length ? (
          <div class="list">
            <div class="list__empty">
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
            .map(([b, ms]) => (
              <section
                key={b}
                class="mpx__band"
                aria-label={`Level ${b} to ${b + 9}`}
              >
                <h2 class="mpx__bh">{`Lv ${b}–${b + 9}`}</h2>
                <div class="mpx__wrap">
                  <table class="lb">
                    <thead>
                      <tr>
                        <th>Map</th>
                        <th class="n">Level</th>
                        <th class="n">Players</th>
                        <th class="n">Median</th>
                        <th class="n">Fastest</th>
                        <th class="hide">Top player</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ms.map(m => (
                        <tr
                          key={m.map}
                          onClick={() =>
                            go(
                              `/m/${m.map}${size !== 1 || days !== 28 ? `?${new URLSearchParams({...(size !== 1 ? {size: String(size)} : {}), ...(days !== 28 ? {days: String(days)} : {})})}` : ''}`,
                            )
                          }
                        >
                          <td>
                            <a
                              class="mpx__map"
                              href={`/m/${m.map}`}
                              onClick={e => e.stopPropagation()}
                            >
                              {myLv !== null &&
                                myLv >= m.lvMin - 2 &&
                                myLv <= m.lvMax + 2 && (
                                  <span
                                    class="mpx__dot"
                                    aria-label="Near your level"
                                  >
                                    ●{' '}
                                  </span>
                                )}
                              {m.name}
                            </a>
                            <span class="mpx__st">{m.street}</span>
                          </td>
                          <td class="n">
                            {m.lvMin === m.lvMax
                              ? m.lvMin
                              : `${m.lvMin}–${m.lvMax}`}
                          </td>
                          <td class="n">{m.players}</td>
                          <td class="n">{fmtFull(m.median)}</td>
                          <td class="n">{fmtFull(m.best)}</td>
                          <td class="hide">
                            {m.top ? (
                              <a
                                class="lb__name pq--gold"
                                href={`/p/${encodeURIComponent(m.top)}`}
                                onClick={e => e.stopPropagation()}
                              >
                                {m.top}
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
  const lvq = new URLSearchParams(location.search).get('lv');
  const [lv, setLv] = useState<number | null>(
    lvq && /^\d+$/.test(lvq) ? Number(lvq) : null,
  );
  const szq = Number(new URLSearchParams(location.search).get('size'));
  const [size, setSize] = useState<number>([2, 4].includes(szq) ? szq : 1);
  const [days, setDays] = useState(qnum('days', [0, 28], 28));
  const [find, setFind] = useState('');
  const mine = me.value?.profile?.ign ?? '';
  const [tab, setTab] = useState<'rank' | 'stats'>('rank');
  const [d, setD] = useState<MapData | null | undefined>(undefined);
  useEffect(() => {
    const q = new URLSearchParams();
    if (lv !== null) q.set('lv', String(lv));
    if (size !== 1) q.set('size', String(size));
    q.set('days', String(days));
    if (mine) q.set('me', mine);
    setD(undefined);
    api<MapData>(`/api/maps/${id}/page?${q}`).then(setD, () => setD(null));
  }, [id, lv, size, days, mine]);
  const m = mapById(id);
  useEffect(() => {
    document.title = `${m?.name ?? 'Map'} · partyquest.gg`;
  }, [id]);
  if (!m || d === null)
    return (
      <div class="page page--site">
        <h1 class="ph__h1">Map not found</h1>
        <p class="ph__lead">
          <a href="/m">See all maps</a>
        </p>
      </div>
    );
  const url = (b: number | null, z: number, dd = days) => {
    const q = new URLSearchParams();
    if (b !== null) q.set('lv', String(b));
    if (z !== 1) q.set('size', String(z));
    if (dd !== 28) q.set('days', String(dd));
    return `/m/${id}${String(q) ? `?${q}` : ''}`;
  };
  const pickLv = (b: number | null) => {
    setLv(b);
    history.replaceState(null, '', url(b, size));
  };
  const pickSize = (z: number) => {
    setSize(z);
    setLv(null);
    history.replaceState(null, '', url(null, z));
  };
  const pickDays = (dd: number) => {
    setDays(dd);
    history.replaceState(null, '', url(lv, size, dd));
  };
  const top = d
    ? find.trim()
      ? d.top.filter(t =>
          (t.ign ?? '').toLowerCase().includes(find.trim().toLowerCase()),
        )
      : d.top
    : [];
  const cur = d
    ? d.lv === null
      ? d.overall
      : d.buckets.find(b => b.lv === d.lv)
    : undefined;
  const range = d?.lv == null ? 'all levels' : `Lv ${d.lv}–${d.lv + 4}`;
  return (
    <div class="page page--site mp">
      <div class="rp__crumb">
        <a href="/m">Maps</a> › {m.region} › {m.street}
      </div>
      <div class="mp__head">
        <h1 class="ph__h1">{m.name}</h1>
        <span class="mp__meta">
          {d
            ? `${d.players !== undefined ? `${d.players} player${d.players === 1 ? '' : 's'} · ` : ''}${d.sessions} session${d.sessions === 1 ? '' : 's'}`
            : ''}
        </span>
      </div>
      <nav class="mp__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'rank'}
          class={tab === 'rank' ? 'on' : ''}
          onClick={() => setTab('rank')}
        >
          Rankings
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stats'}
          class={tab === 'stats' ? 'on' : ''}
          onClick={() => setTab('stats')}
        >
          Statistics
        </button>
      </nav>
      <div class="mp__filt mp__size" role="radiogroup" aria-label="Party size">
        {(
          [
            [1, 'Solo'],
            [2, 'Party of 2–3'],
            [4, 'Party of 4–6'],
          ] as const
        ).map(([z, t]) => (
          <button
            key={z}
            type="button"
            role="radio"
            aria-checked={size === z}
            class={`chip${size === z ? ' on' : ''}`}
            onClick={() => pickSize(z)}
          >
            {t}
          </button>
        ))}
        <span class="mpx__gap" />
        {TIMES.map(([dd, t]) => (
          <button
            key={dd}
            type="button"
            aria-pressed={days === dd}
            class={`chip${days === dd ? ' on' : ''}`}
            onClick={() => pickDays(dd)}
          >
            {t}
          </button>
        ))}
        {tab === 'rank' && d && d.top.length > 5 && (
          <input
            class="mpx__find"
            type="search"
            placeholder="Find a player here"
            aria-label="Find a player in this ranking"
            value={find}
            onInput={e => setFind((e.target as HTMLInputElement).value)}
          />
        )}
      </div>
      {d === undefined ? (
        <p class="muted">Loading…</p>
      ) : !d.buckets.length ? (
        <div class="list">
          <div class="list__empty">
            {size === 1
              ? 'No one has trained 10 minutes in a row here yet. Track your EXP here: the overlay finds the map by itself.'
              : `No party of ${size === 2 ? '2–3' : '4–6'} has trained 10 minutes in a row here yet.`}
          </div>
        </div>
      ) : tab === 'rank' ? (
        <>
          <LvChips d={d} pick={pickLv} />
          {d.you && (
            <div class="mpx__you">
              <b>You</b>
              <span>{`#${d.you.rank} of ${d.players ?? d.top.length}`}</span>
              {d.you.parse !== null ? <ParseNum p={d.you.parse} /> : null}
              <span class="muted">{`best 10 min ${fmtFull(d.you.best)} · ${new Date(d.you.at).toLocaleDateString([], {month: 'short', day: 'numeric'})}`}</span>
              <span class="grow" />
              <a href={`/s/${d.you.id}`}>Your report ↗</a>
            </div>
          )}
          <table class="lb">
            <thead>
              <tr>
                <th class="lb__r">#</th>
                <th>Parse</th>
                <th>Name</th>
                <th class="n">Best 10 min</th>
                <th class="n hide">Average</th>
                <th class="n hide">Time here</th>
                <th class="n">Level</th>
                <th class="n hide">Date</th>
              </tr>
            </thead>
            <tbody>
              {top.map(t => (
                <tr
                  key={t.id}
                  class={
                    mine && (t.ign ?? '').toLowerCase() === mine.toLowerCase()
                      ? 'on'
                      : ''
                  }
                  onClick={() => go(`/s/${t.id}`)}
                >
                  <td class="lb__r">{d.top.indexOf(t) + 1}</td>
                  <td>
                    {t.parse !== null ? (
                      <ParseNum p={t.parse} />
                    ) : (
                      <span class="muted">–</span>
                    )}
                  </td>
                  <td>
                    {t.ign ? (
                      <a
                        href={`/p/${encodeURIComponent(t.ign)}`}
                        class={`lb__name pq--${t.parse !== null ? parseTier(t.parse) : 'grey'}`}
                        onClick={e => e.stopPropagation()}
                      >
                        {t.ign}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td class="n">
                    <a href={`/s/${t.id}`} onClick={e => e.stopPropagation()}>
                      {fmtFull(t.best)}
                    </a>
                  </td>
                  <td class="n hide">{fmtFull(t.avg)}</td>
                  <td class="n hide">{fmtMin(t.mins)}</td>
                  <td class="n">{t.lv}</td>
                  <td class="n hide">
                    {new Date(t.at).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="rp__foot">
            {size !== 1
              ? `Each player’s best 10 minutes here while in a party of ${size === 2 ? '2–3' : '4–6'} (from the game’s party HP bars), compared only with players in parties that size. `
              : ''}
            {d.lv === null
              ? 'Each player’s best 10 minutes in a row here, in EXP/hr. The parse is how it ranks against everyone’s best 10 minutes on this map (100 is the fastest). Pick a level range to compare only players near that level.'
              : `Each player’s best 10 minutes here at ${range}. The parse here compares only players at ${range}.`}
          </p>
        </>
      ) : (
        <>
          <LvChips d={d} pick={pickLv} />
          <div class="rp__tiles mp__tiles">
            <div class="rp__k">
              <i>Median</i>
              <b>{cur ? fmtFull(cur.median) : '—'}</b>
              <s>{`EXP/hr, ${range}`}</s>
            </div>
            <div class="rp__k">
              <i>Top 25%</i>
              <b>{cur ? fmtFull(cur.p75) : '—'}</b>
              <s>EXP/hr or faster</s>
            </div>
            <div class="rp__k">
              <i>Fastest</i>
              <b>{cur ? fmtFull(cur.best) : '—'}</b>
              <s>EXP/hr</s>
            </div>
            <div class="rp__k">
              <i>Sessions</i>
              <b>{cur?.n ?? 0}</b>
              <s>{`${cur?.players ?? 0} player${cur?.players === 1 ? '' : 's'}`}</s>
            </div>
          </div>
          {cur && (
            <div class="rp__box">
              <h2 class="rp__h2">How fast people go here</h2>
              <span class="rp__sub">{`Best 10 minutes in EXP/hr, ${range}`}</span>
              <Hist h={cur.hist} />
            </div>
          )}
          <div class="rp__box">
            <h2 class="rp__h2">By level</h2>
            <table class="lb lb--plain">
              <thead>
                <tr>
                  <th>Levels</th>
                  <th class="n">Sessions</th>
                  <th class="n">Players</th>
                  <th class="n">Median EXP/hr</th>
                  <th class="n">Top 25%</th>
                  <th class="n">Fastest</th>
                </tr>
              </thead>
              <tbody>
                {d.buckets.map(b => (
                  <tr
                    key={b.lv}
                    class={b.lv === d.lv ? 'on' : ''}
                    onClick={() => pickLv(b.lv)}
                  >
                    <td>{`${b.lv}–${(b.lv ?? 0) + 4}`}</td>
                    <td class="n">{b.n}</td>
                    <td class="n">{b.players}</td>
                    <td class="n">{fmtFull(b.median)}</td>
                    <td class="n">{fmtFull(b.p75)}</td>
                    <td class="n">{fmtFull(b.best)}</td>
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

function LvChips({d, pick}: {d: MapData; pick: (b: number | null) => void}) {
  return (
    <div class="mp__filt">
      <span class="muted small">Compare with</span>
      <button
        type="button"
        class={`chip${d.lv === null ? ' on' : ''}`}
        onClick={() => pick(null)}
      >
        All levels<span class="chip__n">{d.sessions}</span>
      </button>
      {d.buckets.map(b => (
        <button
          type="button"
          key={b.lv}
          class={`chip${b.lv === d.lv ? ' on' : ''}`}
          onClick={() => pick(b.lv)}
        >
          {`Lv ${b.lv}–${(b.lv ?? 0) + 4}`}
          <span class="chip__n">{b.n}</span>
        </button>
      ))}
    </div>
  );
}

function Hist({h}: {h: Bucket['hist']}) {
  const top = Math.max(1, ...h.n);
  const w = (h.hi - h.lo) / 10;
  return (
    <div class="mp__hist">
      {h.n.map((k, i) => (
        <div
          class="mp__hb"
          key={i}
          title={`${fmtExp(h.lo + i * w)}–${fmtExp(h.lo + (i + 1) * w)}/hr: ${k} session${k === 1 ? '' : 's'}`}
        >
          <i style={{height: `${(k / top) * 100}%`}} />
        </div>
      ))}
      <div class="mp__hx">
        <span>{`${fmtExp(h.lo)}/hr`}</span>
        <span>{`${fmtExp(h.hi)}/hr`}</span>
      </div>
    </div>
  );
}
