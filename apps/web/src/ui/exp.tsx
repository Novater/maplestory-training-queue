// EXP on party rows, "Share my EXP", your session, and the summary when you finish.
// Every number here is the server's checked value.

import {SLOT_MS} from '@tq/protocol';
import {useEffect, useRef, useState} from 'preact/hooks';
import {signal} from '@preact/signals';
import type {ExpView} from '@tq/protocol';
import {
  soloExp,
  awaitReport,
  closeLastSession,
  dismissLastSession,
  expDone,
  expNote,
  expRows,
  lastSession,
  lastSessionDismissed,
  lastSessionGone,
  me,
  rowOf,
  serverNow,
  shown,
  toast,
} from '../lib/store';
import {MapSelect, mapName} from './maps';
import {
  correctLevel,
  learnLevel,
  levelDigitCount,
  teachLevel,
} from '../lib/expReader';
import {fanfare, grabFocus, loadSettings} from '../lib/platform';
import {detectedMap, mapManual, mapSeen} from '../lib/mapDetect';
import {partySeen, partySeenAt} from '../lib/partyDetect';
import {
  canShareScreen,
  fixLevel,
  setLevelHint,
  expBlank,
  expDiag,
  expPaused,
  expPeek,
  expPeekOn,
  expShare,
  resetExp,
  reshareExp,
  resumeExp,
  saveExpPicture,
  sendExpReport,
  startExpShare,
  stopExpShare,
  endExp,
  expEnded,
  newSession,
  setTrainAt,
  trainAt,
} from '../lib/expShare';
import {Beat, Gains, Roll, still} from './live';
import {copyText, playerLink, reportLink} from '../lib/copy';

/** Your own page on the website. */
export const myPage = () => playerLink(me.value?.profile?.ign ?? '');
const plusExp = (x: number) => `+${fmtExp(x)} EXP`;

/** A whole number with thousands separators (270,412): for reports and rankings, where exact matters. */
export const fmtFull = (n: number) => Math.round(n).toLocaleString('en-US');

export function fmtExp(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}
export const fmtRate = (n: number) => `${fmtExp(n)}/hr`;
export function fmtMin(m: number): string {
  if (m >= 48 * 60) return `${Math.round(m / 1440)}d`;
  if (m >= 60)
    return `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim();
  return `${Math.max(1, m)}m`;
}
export const pctText = (p: number) => `${(p / 100).toFixed(2)}%`;

/** Their shared EXP is going up: they're at the map, training (so not still "on the way"). */
export function earningExp(eid: string): boolean {
  const r = expRows.value[eid];
  return !!r && r.st === 'live' && (r.rate ?? 0) > 0;
}

/** Training / Idle 4m / Away 12m, worked out from their EXP (null when they don't share it). */
export type ExpStatus = {k: 'tr' | 'id' | 'aw' | 'pa'; label: string};
export function expStatus(r: ExpView | undefined): ExpStatus | null {
  if (!r) return null;
  if (r.held) {
    const m = Math.floor((serverNow() - r.held) / 60_000);
    return {k: 'pa', label: m >= 1 ? `Paused ${m}m` : 'Paused'};
  }
  if (r.st !== 'live') {
    const m = r.awayAt ? Math.floor((serverNow() - r.awayAt) / 60_000) : 0;
    return {k: 'aw', label: m >= 1 ? `Away ${m}m` : 'Away'};
  }
  if (r.idle) return {k: 'id', label: `Idle ${r.idle}m`};
  return {k: 'tr', label: 'Training'};
}
/** Time to the next level, as a short text: "41m", "~6m" (idle, at their last pace) or "—". */
export function ttlText(r: ExpView): {
  txt: string;
  faint: boolean;
  title: string;
} {
  const next = `Lv ${r.lv + 1}`;
  if (r.st !== 'live')
    return {txt: '—', faint: true, title: 'Not training right now'};
  if (r.idle)
    return r.lastEta
      ? {
          txt: `~${fmtMin(r.lastEta)}`,
          faint: true,
          title: `${next} in about ${fmtMin(r.lastEta)} at their pace before they stopped`,
        }
      : {txt: '—', faint: true, title: 'Not training right now'};
  return r.eta
    ? {
        txt: fmtMin(r.eta),
        faint: false,
        title: `${next} in ${fmtMin(r.eta)} at the current pace`,
      }
    : {
        txt: '—',
        faint: true,
        title: 'The first reading comes after about a minute',
      };
}

/** The status chip and "Lv 73 in 41m" chip on a party row's name line. */
export function ExpChips({eid}: {eid?: string}) {
  const r = eid ? expRows.value[eid] : undefined;
  const st = expStatus(r);
  if (!r || !st) return null;
  return (
    <span class={`xst xst--${st.k}`}>
      <i aria-hidden="true" />
      {st.label}
    </span>
  );
}

/** "Lv 73 in 41m": time to the next level, as a small yellow chip. */
export function TtlChip({r}: {r: ExpView}) {
  const t = ttlText(r);
  if (t.txt === '—') return null;
  return (
    <span
      class={`xttl${t.faint ? ' xttl--faint' : ''}`}
      title={t.title}
    >{`Lv ${r.lv + 1} in ${t.txt}`}</span>
  );
}

/** "Lv 72" before a name, when that player shares EXP. */
export function LvBadge({eid}: {eid?: string}) {
  const r = eid ? expRows.value[eid] : undefined;
  return r ? (
    <span class="lvb" title="Level (read from their game)">{`Lv ${r.lv}`}</span>
  ) : null;
}

/** The EXP line under a party row: progress, EXP/hr and time to the next level. */
export function ExpLine({eid}: {eid?: string}) {
  const r = eid ? expRows.value[eid] : undefined;
  if (!r) return null;
  const now = Date.now();
  const off = r.st !== 'live';
  return (
    <div
      class={`xp${off ? ' xp--off' : ''}`}
      title="EXP read from their game, checked by the server"
    >
      <span class="xp__bar">
        <i style={{width: `${Math.min(100, r.pct / 100)}%`}} />
      </span>
      <span class="xp__pct">{pctText(r.pct)}</span>
      <span
        class="xp__rate"
        title="EXP/hr over about the last 3 minutes (recent kills count most)"
      >
        {r.st === 'lost' ? (
          'Paused · game not visible'
        ) : r.st === 'paused' ? (
          'Paused'
        ) : r.now == null ? (
          '—'
        ) : (
          <>
            {fmtRate(r.now)}
            {r.eta ? (
              <span class="xp__eta">{` · Lv ${r.lv + 1} in ${fmtMin(r.eta)}`}</span>
            ) : null}
          </>
        )}
      </span>
      {r.died && now - r.died.at < 5 * 60_000 && (
        <span
          class="xp__died"
          title="EXP lost to a death isn't counted in the rate"
        >{`−${r.died.lostPct}% died`}</span>
      )}
      {r.up && now - r.up < 5 * 60_000 && !r.died && (
        <span class="xp__up">★ Lv up</span>
      )}
    </div>
  );
}

/** "now 310k": EXP/hr over the last minute, green when well above the steady rate, red when well below. */
export function NowPill({r}: {r: ExpView}) {
  if (
    r.st !== 'live' ||
    r.now === undefined ||
    r.now === null ||
    r.rate === null
  )
    return null;
  const cls =
    r.now >= r.rate * 1.1
      ? ' now--up'
      : r.now <= r.rate * 0.7
        ? ' now--dn'
        : '';
  return (
    <span class={`now${cls}`} title="EXP/hr over the last minute">
      <i aria-hidden="true" />
      {`last min ${fmtExp(r.now)}`}
    </span>
  );
}
const falling = (r: ExpView) =>
  r.st === 'live' &&
  r.rate !== null &&
  r.now !== undefined &&
  r.now !== null &&
  r.now <= r.rate * 0.7;

/** Overlay rows: the level and EXP/hr, a game-style EXP gauge with the %, and time to the next level. */
export function ExpGauge({eid, gz}: {eid?: string; gz?: string}) {
  const r = eid ? expRows.value[eid] : undefined;
  if (!r) return null;
  const now = Date.now();
  const off = r.st !== 'live';
  const up = !!r.up && now - r.up < 10 * 60_000;
  return (
    <div
      class={`xg${off ? ' xg--off' : ''}${up ? ' xg--up' : ''}${r.idle ? ' xg--quiet' : ''}`}
      title="EXP read from their game, checked by the server"
    >
      <span class="xg__bar" role="img" aria-label={`EXP ${pctText(r.pct)}`}>
        <i style={{width: `${Math.min(100, r.pct / 100)}%`}} />
        <span class="xp__pct">{pctText(r.pct)}</span>
      </span>
      <div class="xg__sub">
        <span class="xg__left">
          <span class="lvb">{`Lv ${r.lv}`}</span>
          {up && (
            <span class="xp__up" title="Levelled up in the last 10 minutes">
              ▲
            </span>
          )}
          {r.died && now - r.died.at < 5 * 60_000 && (
            <span
              class="xp__died"
              title="EXP lost to a death isn't counted in the rate"
            >{`−${r.died.lostPct}% died`}</span>
          )}
          {up && gz && (
            <button
              class="b b--mini"
              type="button"
              title="Copies a congrats to paste in game chat"
              onClick={() => copyGz(gz)}
            >
              GZ
            </button>
          )}
        </span>
        <span class="xg__right">
          <span
            class="xp__rate"
            title="EXP/hr over about the last 3 minutes (recent kills count most)"
          >
            {r.held
              ? r.me?.avg
                ? `paused · avg ${fmtExp(r.me.avg)}/hr`
                : 'paused'
              : r.st === 'lost'
                ? 'game not visible'
                : r.st === 'paused'
                  ? 'not sharing'
                  : r.now == null
                    ? '—'
                    : r.idle
                      ? '0/hr now'
                      : fmtRate(r.now)}
          </span>
          <TtlChip r={r} />
        </span>
      </div>
    </div>
  );
}

const copyGz = (name: string) => {
  void navigator.clipboard
    ?.writeText(`gz ${name}!`)
    .then(() => toast(`Copied “gz ${name}!” — paste it in game chat.`))
    .catch(() => undefined);
};

/** "7.4M EXP/hr together" for the Party header. */
export function PartyRate({eids}: {eids: Array<string | undefined>}) {
  let sum = 0;
  let n = 0;
  for (const id of eids) {
    const r = id ? expRows.value[id] : undefined;
    if (r && r.st === 'live' && r.now) {
      sum += r.now;
      n++;
    }
  }
  return n >= 2 ? (
    <span
      class="xp-total"
      title="Added up from everyone sharing EXP"
    >{`${fmtRate(sum).replace('/hr', ' EXP/hr')} together`}</span>
  ) : null;
}

/** Level-ups in the party right now, newest first (cleared after a while or when closed). */
export const levelUps = signal<
  Array<{id: string; name: string; lv: number; me: boolean; at: number}>
>([]);

/** A level-up in the party: a 🎉 banner and a fanfare for everyone watching. */
export function useLevelUps(
  nameOf: (eid: string) => string | undefined,
  mine?: string | null,
) {
  const seen = useRef<Record<string, number>>({});
  const rows = expRows.value;
  useEffect(() => {
    for (const [id, r] of Object.entries(rows)) {
      if (r.up && seen.current[id] !== r.up) {
        const first = seen.current[id] === undefined;
        seen.current[id] = r.up;
        if (!first || Date.now() - r.up < 15_000) {
          const n = nameOf(id);
          if (!n) continue;
          levelUps.value = [
            {
              id: `${id}:${r.up}`,
              name: n,
              lv: r.lv,
              me: id === mine,
              at: Date.now(),
            },
            ...levelUps.value,
          ].slice(0, 3);
          fanfare();
          const key = `${id}:${r.up}`;
          setTimeout(
            () => {
              levelUps.value = levelUps.value.filter(x => x.id !== key);
            },
            id === mine ? 8_000 : 20_000,
          );
        }
      }
    }
  }, [rows]);
}

/** The level-up moment. The website shows 🎉 banners; the overlay shows a glowing band with the new
 *  level, light rays and a golden maple leaf (an original drawing), and a GZ button for a teammate. */
export function LevelUpBanners({web, mini}: {web?: boolean; mini?: boolean}) {
  const list = levelUps.value;
  if (!list.length) return null;
  const close = (id: string) => {
    levelUps.value = levelUps.value.filter(y => y.id !== id);
  };
  if (web)
    return (
      <div class="lvup-stack lvup-stack--web" role="status">
        {list.map(x => (
          <div class="lvup" key={x.id}>
            <span class="lvup__burst" aria-hidden="true">
              🎉
            </span>
            <span class="grow">
              {x.me
                ? `You reached Lv ${x.lv}!`
                : `${x.name} reached Lv ${x.lv}!`}
            </span>
            {!x.me && (
              <button
                class="b b--acc"
                type="button"
                title="Copies a congrats to paste in game chat"
                onClick={() => copyGz(x.name)}
              >
                gz
              </button>
            )}
            <button
              class="ib"
              type="button"
              aria-label="Close"
              onClick={() => close(x.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    );
  const x = list[0];
  if (mini)
    return (
      <div
        class={`lvup-mini${x.me ? '' : ' lvup-mini--mate'}`}
        role="status"
        key={x.id}
      >
        <span class="lvup-mini__star" aria-hidden="true">
          ★
        </span>
        <span class="grow">
          <b>{`Level ${x.lv}!`}</b>
          {x.me ? ' Your level increased.' : ` ${x.name}’s level increased.`}
        </span>
        {!x.me && (
          <button
            class="b b--mini"
            type="button"
            title="Copies a congrats to paste in game chat"
            onClick={() => copyGz(x.name)}
          >
            gz
          </button>
        )}
        <button
          class="lvup__x"
          type="button"
          aria-label="Close"
          onClick={() => close(x.id)}
        >
          ×
        </button>
      </div>
    );
  return (
    <div
      class={`lvup-fx${x.me ? '' : ' lvup-fx--mate'}`}
      role="status"
      key={x.id}
    >
      <div class="lvup-fx__rays" aria-hidden="true" />
      <GoldLeaf />
      <div class="lvup">
        <span class="sr">
          {x.me ? `You reached Lv ${x.lv}!` : `${x.name} reached Lv ${x.lv}!`}
        </span>
        <div class="lvup__lvl" aria-hidden="true">{`Level ${x.lv}`}</div>
        <div class="lvup__gold" aria-hidden="true">
          {x.me ? 'Your level increased.' : `${x.name}’s level increased.`}
        </div>
        {!x.me && (
          <button
            class="b b--acc lvup__gz"
            type="button"
            title="Copies a congrats to paste in game chat"
            onClick={() => copyGz(x.name)}
          >{`gz ${x.name}! ▸`}</button>
        )}
        <button
          class="lvup__x"
          type="button"
          aria-label="Close"
          onClick={() => close(x.id)}
        >
          ×
        </button>
      </div>
    </div>
  );
}

const LEAF =
  'M57.8 72.7 C55.3 73.6 54.1 75.7 49.7 77.2 C45.3 78.8 39.7 80.2 35.9 80.3 C32.0 80.4 33.5 78.8 30.6 77.7 C27.6 76.7 22.0 77.2 21.2 75.1 C20.4 73.1 24.0 70.3 26.6 67.5 C29.2 64.8 36.1 64.4 34.4 61.3 C32.7 58.2 21.1 55.1 18.0 52.0 C15.0 48.9 19.9 49.8 19.1 45.8 C18.3 41.8 12.3 34.8 14.1 31.9 C15.9 28.9 24.5 32.2 28.1 31.0 C31.7 29.8 28.5 24.1 32.4 25.9 C36.2 27.8 44.6 41.2 47.4 40.3 C50.1 39.4 45.1 25.2 46.2 21.4 C47.2 17.5 49.6 23.7 52.4 21.0 C55.2 18.3 57.0 8.0 60.0 8.0 C63.0 8.0 64.8 18.3 67.6 21.0 C70.4 23.7 72.8 17.5 73.8 21.4 C74.9 25.2 69.9 39.4 72.6 40.3 C75.4 41.2 83.8 27.8 87.6 25.9 C91.5 24.1 88.3 29.8 91.9 31.0 C95.5 32.2 104.1 28.9 105.9 31.9 C107.7 34.8 101.7 41.8 100.9 45.8 C100.1 49.8 105.0 48.9 102.0 52.0 C98.9 55.1 87.3 58.2 85.6 61.3 C83.9 64.4 90.8 64.8 93.4 67.5 C96.0 70.3 99.6 73.1 98.8 75.1 C98.0 77.2 92.4 76.7 89.4 77.7 C86.5 78.8 88.0 80.4 84.1 80.3 C80.3 80.2 74.7 78.8 70.3 77.2 C65.9 75.7 64.7 73.6 62.2 72.7 C59.7 71.8 60.3 71.8 57.8 72.7 Z';
const VEINS =
  'M60 66 C60 50 60 36 60.0 19.2 M60 66 C68 58 76 50 95.8 38.9 M60 66 C52 58 44 50 24.2 38.9 M60 68 C68 68 76 70 90.1 72.6 M60 68 C52 68 44 70 29.9 72.6';
const STEM = 'M60 66 C60 84 58 98 50 112';
/** An original golden maple leaf, glowing. */
function GoldLeaf() {
  return (
    <svg class="lvup-fx__leaf" viewBox="-15 -10 150 150" aria-hidden="true">
      <defs>
        <radialGradient id="lvleaf" cx="50%" cy="58%" r="62%">
          <stop offset="0" stop-color="#ffffff" />
          <stop offset=".28" stop-color="#fffbe0" />
          <stop offset=".65" stop-color="#ffe27a" />
          <stop offset="1" stop-color="#f2a91a" />
        </radialGradient>
        <filter id="lvleafb" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <path
        d={LEAF}
        fill="#fff0a0"
        stroke="#fff0a0"
        stroke-width="9"
        stroke-linejoin="round"
        filter="url(#lvleafb)"
        opacity=".85"
      />
      <path
        d={STEM}
        stroke="#ffe27a"
        stroke-width="4.5"
        stroke-linecap="round"
        fill="none"
      />
      <path
        d={LEAF}
        fill="url(#lvleaf)"
        stroke="#fff6cf"
        stroke-width="2.5"
        stroke-linejoin="round"
      />
      <path
        d={VEINS}
        stroke="#ffffff"
        stroke-width="1.8"
        stroke-linecap="round"
        fill="none"
        opacity=".85"
      />
      <ellipse
        cx="60"
        cy="64"
        rx="20"
        ry="22"
        fill="#ffffff"
        opacity=".6"
        filter="url(#lvleafb)"
      />
    </svg>
  );
}

/** "Wrong level?": the player types the right one; the overlay relearns the digits and the session starts over. */
export function FixLevel({
  lv,
  startOpen,
  onDone,
}: {
  lv: number;
  startOpen?: boolean;
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(!!startOpen);
  const [v, setV] = useState('');
  const [msg, setMsg] = useState('');
  if (msg)
    return (
      <span class="small muted" style={{marginLeft: 'auto'}}>
        {msg}
      </span>
    );
  if (!open)
    return (
      <button
        class="linkish"
        type="button"
        style={{marginLeft: 'auto'}}
        onClick={() => setOpen(true)}
      >{`Not Lv ${lv}?`}</button>
    );
  const submit = () => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 99) {
      setMsg('');
      return;
    }
    if (n === lv) {
      setOpen(false);
      onDone?.();
      return;
    }
    correctLevel(n);
    fixLevel(n);
    setMsg(`Sent: Lv ${n}. Your session starts over from it.`);
    setTimeout(() => onDone?.(), 4000);
  };
  return (
    <form
      class="lvask__row"
      style={{marginLeft: 'auto'}}
      onSubmit={e => {
        e.preventDefault();
        void submit();
      }}
    >
      <input
        class="lvask__in"
        style={{width: '56px'}}
        onFocus={() => void grabFocus()}
        inputMode="numeric"
        maxLength={2}
        placeholder={String(lv)}
        aria-label="Your real level"
        value={v}
        onInput={e =>
          setV((e.target as HTMLInputElement).value.replace(/\D/g, ''))
        }
      />
      <button class="b b--acc" type="submit" disabled={!v}>
        Fix
      </button>
      <button
        class="linkish"
        type="button"
        onClick={() => {
          setOpen(false);
          onDone?.();
        }}
      >
        Cancel
      </button>
    </form>
  );
}

/** The level can't be read yet and the EXP number is hidden: ask once, then the overlay knows those digits. */
function LevelAsk() {
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  if (done) return <p class="small muted">Thanks! Reading your level now…</p>;
  const submit = async () => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 99) {
      setErr('Type your level, 1 to 99.');
      return;
    }
    // Learn the digit shapes when the level boxes can be seen; either way, use this level now.
    if (levelDigitCount() && !(await teachLevel(n))) {
      setErr(
        'That doesn’t match the level in your game. Check the number next to LV. and try again.',
      );
      return;
    }
    setLevelHint(n);
    setDone(true);
  };
  return (
    <form
      class="xp-card lvask"
      onSubmit={e => {
        e.preventDefault();
        submit();
      }}
    >
      <b>What level are you?</b>
      <p class="small">
        Your EXP number is hidden, so the overlay needs to learn your level’s
        digits once. After that it reads them by itself.
      </p>
      <div class="lvask__row">
        <input
          class="lvask__in"
          onFocus={() => void grabFocus()}
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={3}
          placeholder="e.g. 71"
          aria-label="Your level"
          value={v}
          onInput={e => {
            setV((e.target as HTMLInputElement).value.replace(/\D/g, ''));
            setErr('');
          }}
        />
        <button class="b b--acc" type="submit" disabled={!v}>
          Set level
        </button>
      </div>
      {err && <p class="small xp-warn">{err}</p>}
    </form>
  );
}

/** "Not now" for this stay in the party (asked again next time you're seated). */
const notNow = new Set<string>();
/** "Found your EXP bar" shows once each time you start sharing, not again when your card moves into a room. */
let foundShown = false;

/** Your own EXP: the share button, the one-time explanation, and your session. */
export function MyExp({eid}: {eid: string}) {
  // A phone can't read the game: it shows the card your computer is tracking (solo or in a room).
  if (!canShareScreen()) return <ExpMirror eid={eid} />;
  return <MyExpHere eid={eid} />;
}

function MyExpHere({eid}: {eid: string}) {
  const r = rowOf(eid) as ExpView;
  const solo = eid === 'solo';
  const st = expShare.value;
  // Sharing is on by default: in a party, the share card shows straight away (one tap), unless
  // the player turned it off in Settings or said "Not now" this time.
  const optIn = loadSettings().shareExp !== false;
  const [ask, setAsk] = useState(optIn && !notNow.has(eid));
  const [open, setOpen] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [found, setFound] = useState(false);
  const wasOn = useRef(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // Paused on the server (e.g. before a reload): stay paused here too until they resume.
  useEffect(() => {
    if (r?.held && !expPaused.value) expPaused.value = true;
  }, [!!r?.held]);
  // The first checked reading back from the server: "Found your EXP bar" for a few seconds.
  useEffect(() => {
    if (r && (st === 'finding' || st === 'on')) {
      if (st === 'finding') expShare.value = 'on';
      if (!wasOn.current) {
        wasOn.current = true;
        if (!foundShown) {
          foundShown = true;
          setFound(true);
          setTimeout(() => setFound(false), 5000);
        }
      }
    }
    if (st === 'off') {
      wasOn.current = false;
      foundShown = false;
    }
  }, [!!r, st]);
  // Each level the server confirms teaches the reader those level digits.
  useEffect(() => {
    if (r && st !== 'off') {
      learnLevel(r.lv);
      try {
        localStorage.setItem('tq.lastLv', String(r.lv));
      } catch {
        /* private mode */
      }
    }
  }, [r?.lv, st]);
  // (The website uses your last level to mark maps near it.)
  if (!canShareScreen()) return null;
  // After End: the window is still shared, ready for the next session.
  if (expEnded.value && st !== 'off' && st !== 'denied' && st !== 'closed')
    return <SessionDone ended />;
  if (st === 'off' || st === 'denied') {
    if (!ask && st !== 'denied')
      return (
        <button
          class="linkish xp-share"
          type="button"
          onClick={() => setAsk(true)}
        >
          {solo ? 'Track my EXP' : 'Share my EXP with the party'}
        </button>
      );
    return (
      <div class="xp-ask2">
        <span class="xp-ask2__row">
          <button
            class="b b--acc xp-ask2__go"
            type="button"
            title={
              solo
                ? 'Nobody sees your screen: the EXP bar is read on your computer. Your browser asks you to pick the game window.'
                : 'Nobody sees your screen: only your level and EXP % are shared with the party. Your browser asks you to pick the game window.'
            }
            onClick={() => {
              void startExpShare(true);
            }}
          >
            {solo ? 'Track my EXP' : 'Share my EXP'}
          </button>
        </span>
        {st === 'denied' && (
          <p class="small xp-warn">
            Nothing was shared. Try again and pick the game window.
          </p>
        )}
      </div>
    );
  }
  if (st === 'picking')
    return (
      <p class="small muted xp-share">
        Pick the game window in your browser’s box…
      </p>
    );
  if (st === 'closed')
    return (
      <div class="xp-warn-row">
        <span class="grow">The game window closed.</span>
        <button
          class="b b--out"
          type="button"
          onClick={() => {
            void startExpShare(true);
          }}
        >
          Share it again
        </button>
      </div>
    );
  if (!r)
    return (
      <>
        {expBlank.value && (
          <p class="small xp-warn">
            The game’s picture is black or frozen. In full-screen mode the
            browser can’t see the game: switch it to windowed (or borderless
            window) mode.
          </p>
        )}
        {expNote.value && st !== 'lost' && !expBlank.value && (
          <p class="small xp-warn">{`Not shown yet: ${expNote.value}.`}</p>
        )}
        {/level digits/.test(expNote.value) &&
          st !== 'lost' &&
          !expBlank.value && <LevelAsk />}
        <p class="small muted xp-share">
          {st === 'lost'
            ? 'Looking for your EXP bar…'
            : 'Finding your EXP bar…'}{' '}
          <button
            class="linkish"
            type="button"
            onClick={() => {
              expPeekOn.value = !expPeekOn.value;
            }}
          >
            {expPeekOn.value ? 'Hide what it sees' : 'What the overlay sees'}
          </button>{' '}
          ·{' '}
          <button
            class="linkish"
            type="button"
            title="Pick the game window again"
            onClick={() => {
              void reshareExp();
            }}
          >
            Share again
          </button>{' '}
          ·{' '}
          <button class="linkish" type="button" onClick={stopExpShare}>
            Stop
          </button>
        </p>
        {expPeekOn.value && <ExpPeek />}
        <ExpReport />
      </>
    );
  return (
    <>
      {found && (
        <div class="xp-found">
          {`✓ Found your EXP bar · Lv ${r.lv} · ${pctText(r.pct)}. ${solo ? 'Tracking your EXP.' : 'Sharing with the party.'}`}{' '}
          <button
            class="linkish"
            type="button"
            onClick={() => setFixing(true)}
          >{`Not Lv ${r.lv}?`}</button>
        </div>
      )}
      {st === 'lost' && <ExpReport />}
      {st === 'lost' && (
        <p class="small muted xp-share">
          <button
            class="linkish"
            type="button"
            style={{float: 'right'}}
            title="Pick the game window again"
            onClick={() => {
              void reshareExp();
            }}
          >
            Share again
          </button>
          {expBlank.value
            ? 'The game’s picture is black or frozen: full-screen mode can’t be shared. Switch the game to windowed (or borderless window) mode.'
            : 'Looking for your EXP bar… (game minimized or covered?)'}
        </p>
      )}
      {expDone.value?.reset && <ResetRecap />}
      {r.held && (
        <div class="xp-paused" role="status">
          <span class="grow">
            <b>
              {(() => {
                const m = Math.floor((serverNow() - r.held!) / 60_000);
                return m >= 1 ? `Paused ${fmtMin(m)}.` : 'Paused.';
              })()}
            </b>{' '}
            The clock and your averages are stopped; nothing is read from your
            game.
          </span>
        </div>
      )}
      {confirmReset && (
        <div
          class="xp-confirm"
          role="alertdialog"
          aria-label="Start a new session?"
        >
          <b>Start a new session?</b>
          <span>{`Your total (${r.me ? `+${fmtExp(r.me.g)}` : 'so far'}), graph, average and peak go back to zero. The party keeps seeing your level and bar.`}</span>
          <span class="brow">
            <button
              class="b b--err"
              type="button"
              onClick={() => {
                setConfirmReset(false);
                resetExp();
              }}
            >
              Start new
            </button>
            <button
              class="b b--out"
              type="button"
              onClick={() => setConfirmReset(false)}
            >
              Cancel
            </button>
          </span>
        </div>
      )}
      <div
        class={`xp-mine${r.held ? ' xp-mine--held' : ''}${paceOf(r).tone ? ` xp-mine--${paceOf(r).tone}` : ''}`}
        onClick={() => setOpen(!open)}
      >
        <span class="xm__top">
          <button
            class="lvb lvb--edit"
            type="button"
            title="Wrong level? Tap to fix it"
            aria-label={`Lv ${r.lv}. Wrong level? Fix it`}
            onClick={e => {
              e.stopPropagation();
              setFixing(!fixing);
            }}
          >
            {`Lv ${r.lv}`}
            <span class="lvb__pen" aria-hidden="true">
              ✎
            </span>
          </button>
          <span class="xm__lvbar" aria-hidden="true">
            <i style={{width: `${Math.min(100, Math.max(0, r.pct / 100))}%`}} />
          </span>
          <b class="xm__pct">
            <Roll v={r.pct} fmt={pctText} />
          </b>
          {!r.held && expShare.value === 'on' && <Beat />}
          <span class="xm__ctl" onClick={e => e.stopPropagation()}>
            {r.held && (
              <button
                class="xctl xctl--on"
                type="button"
                title="Carry on with this session"
                onClick={resumeExp}
              >
                ▶ Resume
              </button>
            )}
            <button
              class={`xctl${confirmReset ? ' xctl--on' : ''}`}
              type="button"
              title="Reset: start a new session"
              aria-label="Reset"
              onClick={() => setConfirmReset(!confirmReset)}
            >
              ↺
            </button>
            <button
              class="xctl xctl--finish"
              type="button"
              title="Finish this session and open its report"
              onClick={() => {
                setConfirmReset(false);
                awaitReport();
                endExp();
              }}
            >
              ✓ Finish
            </button>
          </span>
        </span>
        <Gains g={r.me?.g} fmt={fmtExp} />
        <PaceHero r={r} />
        <TrainingAt
          right={
            <button
              class="xm__more"
              type="button"
              aria-expanded={open}
              onClick={e => {
                e.stopPropagation();
                setOpen(!open);
              }}
            >
              {open ? 'Hide ▴' : 'Details ▾'}
            </button>
          }
        />
        <PartyHint eid={eid} />
        {r.quiet ? (
          <span class="xm__sub" onClick={e => e.stopPropagation()}>
            <span class="xp__quiet">{`No EXP for ${r.quiet} min`}</span>
          </span>
        ) : null}
        {fixing && (
          <span class="xm__fix" onClick={e => e.stopPropagation()}>
            <span class="small">
              Wrong level? Type the one next to LV. in your game:
            </span>
            <FixLevel lv={r.lv} startOpen onDone={() => setFixing(false)} />
          </span>
        )}
      </div>
      {open && <SessionLazy r={r} />}
      {r.st === 'live' && <PhoneTip />}
    </>
  );
}

/** "Not in a party" was pressed: don't ask again this session. */
const notPartied = signal(false);
let shareStart = 0;

/**
 * Someone else in your room is tracking too, but no party HP bars show: the game's Display HP is
 * probably off, so we can't tell who you're partied with. Ask (once you've been tracking a little).
 */
function PartyHint({eid}: {eid: string}) {
  const [, tick] = useState(0);
  useEffect(() => {
    shareStart = Date.now();
    notPartied.value = false;
    const t = setInterval(() => tick(n => n + 1), 5000);
    return () => clearInterval(t);
  }, []);
  const others = Object.keys(expRows.value).some(k => k !== eid);
  if (
    !shown.value?.state.settings.room ||
    !others ||
    partySeen.value ||
    notPartied.value
  )
    return null;
  // Seen a moment ago (a fade between maps), or only just started: wait.
  if (Date.now() - Math.max(shareStart, partySeenAt.value) < 30_000)
    return null;
  return (
    <span class="xm__party" onClick={e => e.stopPropagation()}>
      <b>Can’t see your party</b>
      <span>
        Partied in the game? Turn on <b>Display HP</b> so your party log knows
        who’s with you.
      </span>
      <button
        class="linkish"
        type="button"
        onClick={() => {
          notPartied.value = true;
        }}
      >
        Not in a party
      </button>
    </span>
  );
}

/** The map this session is on: read off your minimap, or picked; else the room's. */
function whereNow(): string {
  const st = shown.value?.state.settings;
  const d = detectedMap();
  return d !== null ? d : trainAt.value || (st?.room && st.mapId) || '';
}

const HIDDEN_HINT = {
  closed: 'Can’t see your minimap. Open it (M) so your map is found by itself.',
  nopanel:
    'Show the map’s name on your minimap so your map is found by itself.',
  unread: 'Can’t read your minimap’s name. Move windows off it.',
} as const;

/**
 * "Training at": the map read off your minimap ("auto"), in town, or one you pick by hand.
 * Picking by hand turns the minimap reader off until you move to another map.
 */
function TrainingAt({right}: {right?: preact.ComponentChildren}) {
  const [changing, setChanging] = useState(false);
  const s = mapSeen.value;
  const manual = mapManual.value;
  const st = shown.value?.state.settings;
  const pick = (id: string) => {
    setChanging(false);
    setTrainAt(id);
  };
  const select = (only?: string[], none = 'Pick a map for your report…') => (
    <MapSelect
      class={`xm__atsel${trainAt.value || only ? '' : ' xm__atsel--want'}`}
      label="Training at"
      none={none}
      only={only}
      value={only ? '' : changing ? whereNow() : trainAt.value}
      onChange={pick}
      focus={changing}
      onBlur={
        changing ? () => setTimeout(() => setChanging(false), 150) : undefined
      }
    />
  );
  let body;
  // Picking is a one-time fix: the list closes and auto stays on (your pick holds until you change maps).
  if (s.st === 'unsure' && !manual) body = select(s.ids, `Which ${s.name}?`);
  else if (
    changing ||
    s.st === 'off' ||
    s.st === 'broken' ||
    (s.st === 'hidden' && !trainAt.value)
  ) {
    body = select();
  } else if (s.st === 'looking')
    body = <span class="xm__atv xm__atv--soft">Finding your map…</span>;
  else if (s.st === 'town' && !trainAt.value)
    body = (
      <span
        class="xm__atv xm__atv--soft"
        title="Time in town doesn’t count towards any map"
      >{`${s.name === 'Not a training map' ? 'Not a training map' : `In town · ${s.name}`}`}</span>
    );
  else {
    const id = whereNow();
    body = (
      <>
        <span class="xm__atv">
          {mapName(id) || (st?.room && st.mapId ? mapName(st.mapId) : '')}
        </span>
        {s.st === 'map' && (
          <span
            class="xm__live"
            title={
              manual
                ? 'Your pick holds until you change maps; then it’s read off your minimap again'
                : 'Read off your game’s minimap'
            }
          >
            ● auto
          </span>
        )}
        <button
          class="linkish xm__chg"
          type="button"
          onClick={() => setChanging(true)}
        >
          change
        </button>
      </>
    );
  }
  return (
    <>
      <span class="xm__at" onClick={e => e.stopPropagation()}>
        {s.st === 'town' && !trainAt.value && <span class="xm__atl">Now</span>}
        {body}
        {right && <span class="xm__atr">{right}</span>}
      </span>
      {s.st === 'hidden' && !manual && (
        <span class="xm__athint small" onClick={e => e.stopPropagation()}>
          {HIDDEN_HINT[s.why]}
        </span>
      )}
      {s.st === 'broken' && (
        <span class="xm__athint small">
          Your map can’t be found by itself in this browser: pick it here.
        </span>
      )}
    </>
  );
}

/** How you're doing compared with your session average: up (5% or more faster), down, or about the same. */
function paceOf(r: ExpView) {
  const now = r.st === 'live' && !r.held ? (r.now ?? null) : null;
  const avg = r.me?.avg ?? null;
  if (now === null || !avg)
    return {now, avg, tone: '' as const, diff: null as number | null};
  const diff = now / avg - 1;
  return {
    now,
    avg,
    diff,
    tone:
      diff >= 0.05
        ? ('up' as const)
        : diff <= -0.05
          ? ('dn' as const)
          : ('eq' as const),
  };
}

/** The big number: EXP/hr over the last minute, coloured against your average, with a pace bar. */
/** The phone panel (QR code), loaded only when it's opened. */
/** Session details (graph, past sessions, Map wrong?): loaded when first opened. */
function SessionLazy({r}: {r: ExpView}) {
  const [C, setC] = useState<null | ((p: {r: ExpView}) => preact.JSX.Element)>(
    null,
  );
  useEffect(() => {
    void import('./sessionDetails').then(m => setC(() => m.Session));
  }, []);
  return C ? <C r={r} /> : null;
}

export function PhoneCodeLazy({onClose}: {onClose?: () => void}) {
  const [C, setC] = useState<
    null | ((p: {onClose?: () => void}) => preact.JSX.Element)
  >(null);
  useEffect(() => {
    void import('./phoneCode').then(m => setC(() => m.PhoneCode));
  }, []);
  return C ? <C onClose={onClose} /> : null;
}

const PHONE_TIP = 'tq.phoneTip';
/** "See this on your phone too": once you're tracking, until you close it (Settings has it after that). */
function PhoneTip() {
  const [gone, setGone] = useState(() => {
    try {
      return localStorage.getItem(PHONE_TIP) === 'off';
    } catch {
      return false;
    }
  });
  const [open, setOpen] = useState(false);
  if (gone && !open) return null;
  if (open) return <PhoneCodeLazy onClose={() => setOpen(false)} />;
  const close = () => {
    setGone(true);
    try {
      localStorage.setItem(PHONE_TIP, 'off');
    } catch {
      /* private mode */
    }
  };
  return (
    <div class="phtip">
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <rect x="6" y="2" width="12" height="20" rx="2" />
        <path d="M11 18h2" />
      </svg>
      <span class="grow">See this on your phone too</span>
      <button class="linkish" type="button" onClick={() => setOpen(true)}>
        Show me
      </button>
      <button
        class="ib phtip__x"
        type="button"
        aria-label="Don’t show this again"
        title="Don’t show this again (it’s in Settings)"
        onClick={close}
      >
        ×
      </button>
    </div>
  );
}

/**
 * On a phone: your EXP card as your computer tracks it, live and view only (a phone can't read the
 * game). Your inbox sends the session to every device you're signed in on.
 */
export function ExpMirror({eid = 'solo'}: {eid?: string}) {
  const r = rowOf(eid);
  if (!r) return null;
  const away = r.st === 'lost' || (r.st === 'paused' && !r.held);
  return (
    <div class={`xp-mine xp-mine--mirror${r.held ? ' xp-mine--held' : ''}`}>
      <span class="xm__top">
        <span class="lvb">{`Lv ${r.lv}`}</span>
        <span class="xm__lvbar" aria-hidden="true">
          <i style={{width: `${Math.min(100, Math.max(0, r.pct / 100))}%`}} />
        </span>
        <b class="xm__pct">{pctText(r.pct)}</b>
      </span>
      <Gains g={r.me?.g} fmt={fmtExp} />
      <PaceHero r={r} />
      {r.map && (
        <span class="xm__at">
          <span class="xm__atv">{mapName(r.map)}</span>
        </span>
      )}
      <span class={`xm__mirror${away ? ' xm__mirror--away' : ''}`}>
        <i aria-hidden="true" />
        {r.held
          ? 'Paused on your computer'
          : away
            ? 'Your computer stopped sending readings'
            : 'Tracking on your computer · updates live'}
      </span>
    </div>
  );
}

/**
 * Before the first minute's reading: a dim dash that breathes, and how long until the number shows
 * (a minute from the start of the session).
 */
function FirstReading({since}: {since?: number}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const left = since ? Math.ceil((since + 60_000 - serverNow()) / 1000) : null;
  return (
    <>
      <span
        class="xh__big xh__wait"
        aria-label="EXP per hour: first reading coming"
      >
        —
      </span>
      {left !== null && left > 0 && (
        <span class="xh__in">{`in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>
      )}
    </>
  );
}

function PaceHero({r}: {r: ExpView}) {
  const p = paceOf(r);
  const top = Math.max((p.avg ?? 0) * 1.6, (p.now ?? 0) * 1.05, 1);
  return (
    <span class="xh">
      <span class="xh__row">
        <span
          class="xh__l"
          title="EXP/hr over the last minute. Green: faster than your session average; red: slower."
        >
          {!r.held && p.now === null && r.st === 'live' ? (
            <FirstReading since={r.me?.since} />
          ) : (
            <span class={`xh__big xh--${p.tone}`}>
              {r.held ? (
                'paused'
              ) : p.now === null ? (
                '—'
              ) : (
                <Roll v={p.now} fmt={fmtExp} />
              )}
            </span>
          )}
          {p.now !== null && <span class="xh__u">/hr</span>}
        </span>
        <span
          class="xh__ttl"
          title="Time to your next level, at your pace over the last few minutes"
        >
          <b class={!r.held && r.eta ? '' : 'xdim'}>
            {!r.held && r.eta ? fmtMin(r.eta) : '—'}
          </b>
          <span>{`to Lv ${r.lv + 1}`}</span>
        </span>
      </span>
      {p.avg && (
        <span class="xpace" aria-hidden="true">
          <i
            class={`xh--${p.tone}`}
            style={{width: `${Math.min(100, ((p.now ?? 0) / top) * 100)}%`}}
          />
          <u style={{left: `${(p.avg / top) * 100}%`}} />
        </span>
      )}
      <span class="xh__under">
        <span class="xh__vs">
          {p.diff !== null ? (
            <>
              <b
                class={`xh--${p.tone}`}
              >{`${p.diff >= 0 ? '▲' : '▼'} ${Math.round(Math.abs(p.diff) * 100)}%`}</b>
              {` vs avg ${fmtExp(p.avg!)}`}
            </>
          ) : p.avg ? (
            `avg ${fmtExp(p.avg)}`
          ) : null}
        </span>
        {r.me && <SessionLine r={r} />}
      </span>
    </span>
  );
}

/** Minutes of this session (paused time left out). */
const sessionMin = (r: ExpView) =>
  r.me
    ? Math.max(0, Math.round(((r.held ?? serverNow()) - r.me.since) / 60_000))
    : 0;

const plusK = (n: number) => `+${fmtExp(n)}`;
/** This session in one line: EXP gained, % of a level gained, and time. */
function SessionLine({r}: {r: ExpView}) {
  const m = r.me!;
  const mins = sessionMin(r);
  return (
    <span
      class="xm__sess"
      title="This session (since you started, or since Reset). Deaths aren’t taken off."
    >
      <b>
        <Roll v={m.g} fmt={plusK} />
      </b>
      {' EXP · '}
      <b>{`+${m.gainedPct.toFixed(1)}%`}</b>
      {' · '}
      <b>{mins < 1 ? 'just started' : fmtMin(mins)}</b>
    </span>
  );
}

/** After Reset: the old session in one line, until closed. */
function ResetRecap() {
  const s = expDone.value!;
  return (
    <div class="xp-recap" role="status">
      <span class="grow">
        {'Last session: '}
        <b>{`+${fmtExp(s.g ?? 0)} EXP`}</b>
        {` · +${s.gainedPct.toFixed(1)}% · ${fmtMin(Math.round(s.ms / 60_000))}${s.avg ? ` · avg ${fmtExp(s.avg)}/hr` : ''}`}
      </span>
      <button
        class="ib"
        type="button"
        aria-label="Close"
        onClick={() => {
          expDone.value = null;
        }}
      >
        ×
      </button>
    </div>
  );
}

/** Gold for a better-than-average minute, grey worse, red under half. */
const barTone = (v: number, avg: number) =>
  v >= avg ? 'up' : v >= avg / 2 ? 'mid' : 'low';
let hatchN = 0;

/**
 * EXP/hr per minute, drawn around your session average: good minutes grow up from the average
 * line (gold), bad ones hang down (grey, red under half). The height is how far from average,
 * scaled to your own normal swings, so a steady grind never looks flat. A hatched gap is paused
 * or away; ✕ died, ★ levelled. Tap or hover a bar to see that minute.
 */
export function BarGraph({
  m,
  h,
  span = 15,
  labels = false,
  marks = true,
  tips = true,
}: {
  m: {
    bars: Array<number | null>;
    bars15?: Array<number | null>;
    barEnd: number;
    marks: Array<[number, 'd' | 'l']>;
    marks15?: Array<[number, 'd' | 'l']>;
    avg?: number | null;
    cur?: number | null;
  };
  h: number;
  span?: 15 | 60;
  labels?: boolean;
  marks?: boolean;
  tips?: boolean;
}) {
  const [tip, setTip] = useState<number | null>(null);
  const [pid] = useState(() => `xb${++hatchN}`);
  // 15 minutes: a bar every 30 seconds (30 bars); an hour: a bar a minute.
  const fine = span === 15 && !!m.bars15;
  const all = fine ? m.bars15! : m.bars;
  const step = fine ? SLOT_MS : 60_000;
  const count = fine ? Math.round((15 * 60_000) / SLOT_MS) : span;
  const allMarks = fine ? (m.marks15 ?? []) : m.marks;
  const avg = m.avg ?? null;
  if (!avg || all.filter(b => b !== null).length < 2)
    return (
      <div class="xgraph xgraph--empty" style={{height: `${h}px`}}>
        <span>The graph starts after a couple of minutes</span>
      </div>
    );
  // The 30-second view adds the slot that's still running, as a bar that grows live (where this
  // 30 s is heading, once it's 9 s in; until then it sits at the average).
  const skew = serverNow() - Date.now();
  const into = serverNow() - m.barEnd;
  const liveV =
    fine && m.cur != null && avg && into >= 0 && into < SLOT_MS
      ? into < 9000
        ? avg
        : (m.cur * 3_600_000) / into
      : null;
  const done = all.slice(-(liveV === null ? count : count - 1));
  const bars = liveV === null ? done : [...done, liveV];
  const n = done.length;
  const off = all.length - n; // index of bars[0] in the full list
  const slot0 = Math.round(m.barEnd / step) - n; // each bar's slot number, so bars keep their element and slide
  const w = 300;
  const bw = w / count;
  const x0 = (count - bars.length) * bw; // fewer bars than the span: they sit on the right
  const mid = h / 2;
  // Scale to this player's normal swings (90th percentile of the distance from average), so
  // ±10% fills the height; anything further gets a cap.
  const devs = bars
    .filter((b): b is number => b !== null)
    .map(b => Math.abs(b - avg))
    .sort((a, b) => a - b);
  const sw = Math.max(
    (devs[Math.floor(devs.length * 0.9)] ?? 0) * 1.15,
    avg * 0.04,
  );
  const dy = (v: number) =>
    Math.max(-1, Math.min(1, (v - avg) / sw)) * (mid - 3);
  const gap = bw > 6 ? 1.2 : bw > 3 ? 0.8 : 0.5;
  const at = (i: number) => new Date(m.barEnd - (n - i) * step - skew);
  const markAt = new Map<number, 'd' | 'l'>();
  for (const [i, k] of allMarks)
    if (i >= off) markAt.set(i - off, markAt.get(i - off) === 'd' ? 'd' : k);
  const pick = (ev: PointerEvent) => {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const i = Math.floor((((ev.clientX - r.left) / r.width) * w - x0) / bw);
    setTip(i >= 0 && i < bars.length ? i : null);
  };
  const pct = (px: number) => `${(px / w) * 100}%`;
  const tv = tip === null ? undefined : bars[tip];
  return (
    <div
      class="xgraph xbars"
      style={{height: `${h}px`}}
      role="img"
      aria-label="EXP per hour each minute, above or below your average"
      onPointerMove={tips ? pick : undefined}
      onPointerDown={
        tips
          ? ev => {
              ev.stopPropagation();
              pick(ev);
            }
          : undefined
      }
      onPointerLeave={tips ? () => setTip(null) : undefined}
      onClick={tips ? ev => ev.stopPropagation() : undefined}
    >
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id={pid}
            width="5"
            height="5"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="5" height="5" fill="#eef1f5" />
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="5"
              stroke="#c9d2de"
              stroke-width="2"
            />
          </pattern>
        </defs>
        {bars.map((v, i) => {
          if (v === null)
            return (
              <rect
                key={slot0 + i}
                x={x0 + i * bw}
                y="0"
                width={bw}
                height={h}
                fill={`url(#${pid})`}
              />
            );
          const d = dy(v),
            x = x0 + i * bw + gap / 2,
            y = d >= 0 ? mid - d : mid,
            hh = Math.max(1, Math.abs(d));
          return (
            <rect
              key={slot0 + i}
              x={x}
              y={y}
              width={Math.max(0.5, bw - gap)}
              height={hh}
              style={`x:${x}px;y:${y}px;height:${hh}px`}
              class={`xbars__b xbars__b--${i === n ? 'cur' : barTone(v, avg)}${tip === i ? ' xbars__b--on' : ''}`}
            />
          );
        })}
        {bars.map((v, i) =>
          v !== null && Math.abs(v - avg) > sw ? (
            <polygon
              key={`c${i}`}
              points={
                v > avg
                  ? `${x0 + i * bw + bw / 2 - 3},3 ${x0 + i * bw + bw / 2 + 3},3 ${x0 + i * bw + bw / 2},0`
                  : `${x0 + i * bw + bw / 2 - 3},${h - 3} ${x0 + i * bw + bw / 2 + 3},${h - 3} ${x0 + i * bw + bw / 2},${h}`
              }
              fill={v > avg ? '#a36a00' : '#a52b25'}
            />
          ) : null,
        )}
        <line
          x1="0"
          x2={w}
          y1={mid}
          y2={mid}
          class="xbars__avg"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      {labels && (
        <>
          <span
            class="xbars__lab xbars__lab--avg"
            style={{top: `${(mid / h) * 100}%`}}
          >{`avg ${fmtExp(avg)}`}</span>
          <span class="xbars__lab xbars__lab--up">better</span>
          <span class="xbars__lab xbars__lab--dn">worse</span>
        </>
      )}
      {marks &&
        [...markAt].map(([i, k]) => (
          <i
            key={`m${i}`}
            class={`xbars__m xbars__m--${k}`}
            style={{left: pct(x0 + i * bw + bw / 2)}}
            title={k === 'd' ? 'Died' : 'Levelled up'}
          >
            {k === 'd' ? '✕' : '★'}
          </i>
        ))}
      {tip !== null && tv !== undefined && (
        <span
          class="xbars__tip"
          style={{
            left: pct(x0 + tip * bw + bw / 2),
            ...(x0 + tip * bw + bw / 2 > w / 2
              ? {transform: 'translateX(calc(-100% - 6px))'}
              : {marginLeft: '6px'}),
          }}
        >
          {markAt.get(tip) === 'd' && <span class="xbars__tm">✕ Died · </span>}
          {markAt.get(tip) === 'l' && (
            <span class="xbars__tl">★ Level up · </span>
          )}
          {at(tip).toLocaleTimeString(
            [],
            fine
              ? {hour: 'numeric', minute: '2-digit', second: '2-digit'}
              : {hour: 'numeric', minute: '2-digit'},
          )}
          {tip === n ? (
            <>
              <br />
              this 30 s so far
            </>
          ) : null}
          {tv === null ? (
            <>
              <br />
              paused or away
            </>
          ) : (
            <>
              <br />
              <b>{fmtRate(tv)}</b>
              {` (${tv >= avg ? '+' : '−'}${Math.round((Math.abs(tv - avg) / avg) * 100)}%)`}
              <br />
              {fine
                ? `+${fmtExp(Math.round((tv * SLOT_MS) / 3_600_000))} EXP in those ${SLOT_MS / 1000} s`
                : `+${fmtExp(Math.round(tv / 60))} EXP that minute`}
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** Now, average and peak as three small tiles, keyed to the graph's marks. */
function StatTiles({r, small}: {r: ExpView; small?: boolean}) {
  const m = r.me;
  const live = r.st === 'live';
  // A new peak gets a moment: the tile flashes and says so.
  const pk = useRef(m?.best ?? null);
  const [peaked, setPeaked] = useState(false);
  useEffect(() => {
    const was = pk.current;
    pk.current = m?.best ?? null;
    if (!was || !m?.best || m.best <= was || still()) return;
    setPeaked(true);
    const t = setTimeout(() => setPeaked(false), 2400);
    return () => clearTimeout(t);
  }, [m?.best]);
  return (
    <span class={`tiles${small ? ' tiles--sm' : ''}`}>
      <span
        class={`tile${r.quiet ? ' tile--dn' : ''}`}
        title="EXP/hr over the last minute"
      >
        <span class="tile__k">
          <i class="sw sw--now" />
          last min
        </span>
        <b>
          {!live ? '—' : r.now == null ? '—' : <Roll v={r.now} fmt={fmtExp} />}
        </b>
      </span>
      <span
        class="tile"
        title="EXP/hr over this whole session (paused time left out)"
      >
        <span class="tile__k">
          <i class="sw sw--avg" />
          {small ? 'avg' : 'average'}
        </span>
        <b>{m?.avg ? <Roll v={m.avg} fmt={fmtExp} /> : '—'}</b>
      </span>
      <span
        class={`tile${peaked ? ' tile--peak' : ''}`}
        title="EXP/hr in your best 5 minutes this session"
      >
        <span class="tile__k">
          <i class="sw sw--pk" />
          peak
        </span>
        <b>{m?.best ? <Roll v={m.best} fmt={fmtExp} /> : '—'}</b>
        {peaked && !small && <span class="peakpill">New peak!</span>}
      </span>
    </span>
  );
}

/** The collapsed bar's second line: graph, EXP/hr now, average and best. */
export function MiniExpLine({eid}: {eid?: string | null}) {
  const r = rowOf(eid);
  if (!r) return null;
  const m = r.me;
  return (
    <div
      class={`mini-xp${paceOf(r).tone ? ` mini-xp--${paceOf(r).tone}` : ''}`}
      title="EXP/hr over the last minute, against your session average"
    >
      <div class="mini-xp__top">
        <span class="lvb">{`Lv ${r.lv}`}</span>
        {(() => {
          const p = paceOf(r);
          return (
            <>
              <b class={`mini-xp__big xh--${p.tone}`}>
                {r.st !== 'live' || r.held ? (
                  'paused'
                ) : p.now === null ? (
                  '—'
                ) : (
                  <Roll v={p.now} fmt={fmtExp} />
                )}
              </b>
              {p.now !== null && (
                <span class="mini-xp__u">
                  /hr
                  <br />
                  last min
                </span>
              )}
              <span class="grow" />
              <span class="mini-xp__side">
                {p.diff !== null && (
                  <>
                    <b
                      class={`xh--${p.tone}`}
                    >{`${p.diff >= 0 ? '▲' : '▼'} ${Math.round(Math.abs(p.diff) * 100)}%`}</b>
                    {' vs avg'}
                    <br />
                  </>
                )}
                {r.quiet
                  ? `no EXP ${r.quiet}m`
                  : r.eta
                    ? `Lv ${r.lv + 1} in ${fmtMin(r.eta)}`
                    : m
                      ? `+${fmtExp(m.g)} this session`
                      : ''}
              </span>
            </>
          );
        })()}
        {r.me && r.held && (
          <button
            class="xctl xctl--on mini-xp__q"
            type="button"
            title="Resume"
            aria-label="Resume"
            onClick={resumeExp}
          >
            ▶
          </button>
        )}
      </div>
    </div>
  );
}

const PIP = new URLSearchParams(location.search).get('pip') === '1';
/** How long a finished session's result shows in full before it shrinks to one line. */
const DONE_FULL_MS = 120_000;

/**
 * A finished session: its result for 2 minutes (a gold bar counts down), then one line with its
 * report. `ended`: just finished with the game window still shared (Start a new session is here).
 */
function SessionDone({ended}: {ended?: boolean}) {
  const s = lastSession.value;
  const [, tick] = useState(0);
  const left = s ? DONE_FULL_MS - (Date.now() - s.endedAt) : DONE_FULL_MS;
  useEffect(() => {
    if (left <= 0) return;
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, [left > 0]);
  const hide = () => {
    if (s) dismissLastSession();
  };
  // The always-on-top window can only get smaller just after a click, so there the result shrinks
  // to one line at your next click after its 2 minutes (not by itself, leaving empty space).
  const [poked, setPoked] = useState(!PIP);
  useEffect(() => {
    if (poked || left > 0) return;
    const on = () => setPoked(true);
    document.addEventListener('pointerdown', on, true);
    return () => document.removeEventListener('pointerdown', on, true);
  }, [poked, left > 0]);
  const short =
    !s || (left <= 0 && poked) || lastSessionDismissed.value === s.id;
  const mins = s ? Math.max(1, Math.round(s.act / 60_000)) : 0;
  const start = ended ? (
    <button class="linkish" type="button" onClick={newSession}>
      Start new
    </button>
  ) : null;
  if (!s)
    return (
      <div class="xp-card xp-ended">
        <b>Session saved</b>
        <span class="brow">
          <button class="b b--acc" type="button" onClick={newSession}>
            Start a new session
          </button>
          <button class="b b--out" type="button" onClick={stopExpShare}>
            Stop sharing
          </button>
        </span>
      </div>
    );
  if (short)
    return (
      <div class="xp-done xp-done--line" role="status">
        <span class="grow">{`Last session: +${fmtExp(s.g)} · ${fmtMin(mins)}`}</span>
        <a href={reportLink(s.id)} target="_blank" rel="noopener">
          Report ↗
        </a>
        {start}
        {!ended && (
          <button
            class="ib xp-last__x"
            type="button"
            aria-label="Dismiss"
            onClick={closeLastSession}
          >
            ×
          </button>
        )}
      </div>
    );
  const where = mapName(s.map) || s.place || '';
  const avg =
    s.avg ?? (s.act >= 60_000 ? Math.round((s.g / s.act) * 3_600_000) : null);
  return (
    <div class="xp-card xp-done" role="status">
      <span class="xp-last__top">
        <b>Last session</b>
        <span class="xp-last__when">
          {[fmtMin(mins), where].filter(Boolean).join(' · ')}
        </span>
        <button class="linkish xp-done__hide" type="button" onClick={hide}>
          Hide
        </button>
      </span>
      <span class="xp-done__big">
        <b>{`+${s.g.toLocaleString('en-US')}`}</b>
        <span>
          {[
            avg ? `${fmtExp(avg)}/hr` : '',
            s.toLv > s.fromLv ? `Lv ${s.fromLv} → ${s.toLv}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span class="grow" />
        <a href={reportLink(s.id)} target="_blank" rel="noopener">
          Open report ↗
        </a>
      </span>
      {ended && (
        <span class="brow">
          <button class="b b--acc" type="button" onClick={newSession}>
            Start a new session
          </button>
          <button class="b b--out" type="button" onClick={stopExpShare}>
            Stop sharing
          </button>
        </span>
      )}
      <span class="xp-done__clock" aria-hidden="true">
        <i
          style={{
            width: `${Math.max(0, Math.min(100, (left / DONE_FULL_MS) * 100))}%`,
          }}
        />
      </span>
    </div>
  );
}

/**
 * The last saved session, however it ended (End, Stop sharing, by itself after a quiet half hour,
 * leaving a queue): in full for 2 minutes, then one line, until a new session starts.
 */
export function LastSessionCard({eid}: {eid?: string | null} = {}) {
  const s = lastSession.value;
  const live = rowOf(eid)?.me && rowOf(eid)?.st === 'live';
  if (!s || live || expEnded.value || lastSessionGone.value === s.id)
    return null;
  return <SessionDone />;
}

/** What the reader sees and why it isn't working yet. The picture never leaves this computer. */
function ExpPeek() {
  const d = expDiag.value;
  const rd = d?.read;
  return (
    <div class="xp-card xp-peek">
      <b>What the overlay sees</b>
      {expPeek.value ? (
        <img src={expPeek.value} alt="The bottom of the shared window" />
      ) : (
        <p class="small muted">Waiting for a picture…</p>
      )}
      <p class="small">
        Window: {d?.size ?? '…'} · read {d?.reads ?? 0} times · sent{' '}
        {d?.sent ?? 0}
      </p>
      {d?.why ? <p class="small xp-warn">{`Not found: ${d.why}.`}</p> : null}
      {rd ? (
        <p class="small">{`Read: Lv ${rd.lv[0] ?? '?'} · ${rd.exp[0] ?? '(no number)'} · ${rd.pct[0] ?? '?'}%`}</p>
      ) : null}
      {rd && expNote.value ? (
        <p class="small">{`Server: ${expNote.value}.`}</p>
      ) : null}
      <p class="small muted">
        The bar should be along the bottom of this picture. If it shows
        something else, Stop and share the game window itself. This picture
        stays on your computer.
      </p>
      <button
        class="b b--acc"
        type="button"
        onClick={() => {
          void reshareExp();
        }}
      >
        Share again (pick the window)
      </button>
      <button
        class="linkish"
        type="button"
        onClick={saveExpPicture}
        title="Saves the exact picture the reader got, full size, to your computer (to send if it can't read it)"
      >
        Save this picture
      </button>
    </div>
  );
}

/** "Report a problem": one tap sends the picture and everything the reader saw to the developer. */
export function ExpReport() {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button
        class="linkish xp-report"
        type="button"
        onClick={() => setOpen(true)}
      >
        Report a problem
      </button>
    );
  return (
    <div class="xp-card">
      <b>Report a problem with EXP reading</b>
      <p class="small muted">
        Sends a picture of the bottom of your game window (the status bar, maybe
        chat above it), what the overlay read, and your window size and browser.
      </p>
      <textarea
        class="xp-note"
        rows={2}
        maxLength={1000}
        placeholder="What went wrong? (optional)"
        value={note}
        onInput={e => setNote((e.target as HTMLTextAreaElement).value)}
      />
      <div style={{display: 'flex', gap: '6px'}}>
        <button
          class="b b--acc"
          type="button"
          disabled={busy}
          style={{flex: 1}}
          onClick={async () => {
            setBusy(true);
            const ok = await sendExpReport(note.trim());
            setBusy(false);
            if (ok) {
              setOpen(false);
              setNote('');
              toast('Thanks! Report sent.');
            } else toast('Couldn’t send the report. Try again in a moment.');
          }}
        >
          {busy ? 'Sending…' : 'Send report'}
        </button>
        <button class="b b--out" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
