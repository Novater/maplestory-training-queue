// EXP on party rows, "Share my EXP", your session, and the summary when you finish.
// Every number here is the server's checked value.

import {SLOT_MS} from '@tq/protocol';
import {useEffect, useRef, useState} from 'preact/hooks';
import {signal} from '@preact/signals';
import type {ExpView} from '@tq/protocol';
import {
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
} from '../lib/exp_reader';
import {fanfare, grabFocus, loadSettings} from '../lib/platform';
import {detectedMap, mapManual, mapSeen} from '../lib/map_detect';
import {partySeen, partySeenAt} from '../lib/party_detect';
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
} from '../lib/exp_share';
import {Beat, Gains, Roll} from './live';
import {playerLink, reportLink} from '../lib/copy';

/** Your own page on the website. */
export const myPage = () => playerLink(me.value?.profile?.ign ?? '');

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
export const percentText = (p: number) => `${(p / 100).toFixed(2)}%`;
/** Training / Idle 4m / Away 12m, worked out from their EXP (null when they don't share it). */
export type ExpStatus = {k: 'tr' | 'id' | 'aw' | 'pa'; label: string};
export function expStatus(view: ExpView | undefined): ExpStatus | null {
  if (!view) return null;
  if (view.held) {
    const m = Math.floor((serverNow() - view.held) / 60_000);
    return {k: 'pa', label: m >= 1 ? `Paused ${m}m` : 'Paused'};
  }
  if (view.st !== 'live') {
    const m = view.awayAt
      ? Math.floor((serverNow() - view.awayAt) / 60_000)
      : 0;
    return {k: 'aw', label: m >= 1 ? `Away ${m}m` : 'Away'};
  }
  if (view.idle) return {k: 'id', label: `Idle ${view.idle}m`};
  return {k: 'tr', label: 'Training'};
}
/** Time to the next level, as a short text: "41m", "~6m" (idle, at their last pace) or "—". */
export function ttlText(view: ExpView): {
  txt: string;
  faint: boolean;
  title: string;
} {
  const next = `Lv ${view.lv + 1}`;
  if (view.st !== 'live')
    return {txt: '—', faint: true, title: 'Not training right now'};
  if (view.idle)
    return view.lastEta
      ? {
          txt: `~${fmtMin(view.lastEta)}`,
          faint: true,
          title: `${next} in about ${fmtMin(view.lastEta)} at their pace before they stopped`,
        }
      : {txt: '—', faint: true, title: 'Not training right now'};
  return view.eta
    ? {
        txt: fmtMin(view.eta),
        faint: false,
        title: `${next} in ${fmtMin(view.eta)} at the current pace`,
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
  const status = expStatus(r);
  if (!r || !status) return null;
  return (
    <span class={`exp-status exp-status-${status.k}`}>
      <i class="exp-status-dot" aria-hidden="true" />
      {status.label}
    </span>
  );
}

/** "Lv 73 in 41m": time to the next level, as a small yellow chip. */
function TtlChip({r}: {r: ExpView}) {
  const t = ttlText(r);
  if (t.txt === '—') return null;
  return (
    <span
      class={`exp-time-to-level${t.faint ? ' exp-time-to-level-faint' : ''}`}
      title={t.title}
    >{`Lv ${r.lv + 1} in ${t.txt}`}</span>
  );
}

/** "Lv 72" before a name, when that player shares EXP. */
export function LevelBadge({eid}: {eid?: string}) {
  const r = eid ? expRows.value[eid] : undefined;
  return r ? (
    <span
      class="level-badge"
      title="Level (read from their game)"
    >{`Lv ${r.lv}`}</span>
  ) : null;
}

/** The EXP line under a party row: progress, EXP/hr and time to the next level. */
export function ExpLine({eid}: {eid?: string}) {
  const view = eid ? expRows.value[eid] : undefined;
  if (!view) return null;
  const now = Date.now();
  const off = view.st !== 'live';
  return (
    <div
      class={`exp-panel${off ? ' exp-panel-off' : ''}`}
      title="EXP read from their game, checked by the server"
    >
      <span class="exp-panel-bar">
        <i
          class="exp-panel-bar-fill"
          style={{width: `${Math.min(100, view.pct / 100)}%`}}
        />
      </span>
      <span class="exp-panel-percent">{percentText(view.pct)}</span>
      <span
        class="exp-panel-rate"
        title="EXP/hr over about the last 3 minutes (recent kills count most)"
      >
        {view.st === 'lost' ? (
          'Paused · game not visible'
        ) : view.st === 'paused' ? (
          'Paused'
        ) : view.now == null ? (
          '—'
        ) : (
          <>
            {fmtRate(view.now)}
            {view.eta ? (
              <span class="exp-panel-eta">{` · Lv ${view.lv + 1} in ${fmtMin(view.eta)}`}</span>
            ) : null}
          </>
        )}
      </span>
      {view.died && now - view.died.at < 5 * 60_000 && (
        <span
          class="exp-panel-died"
          title="EXP lost to a death isn't counted in the rate"
        >{`−${view.died.lostPct}% died`}</span>
      )}
      {view.up && now - view.up < 5 * 60_000 && !view.died && (
        <span class="exp-panel-up">★ Lv up</span>
      )}
    </div>
  );
}

/** Overlay rows: the level and EXP/hr, a game-style EXP gauge with the %, and time to the next level. */
export function ExpGauge({eid, gz}: {eid?: string; gz?: string}) {
  const view = eid ? expRows.value[eid] : undefined;
  if (!view) return null;
  const now = Date.now();
  const off = view.st !== 'live';
  const leveledRecently = !!view.up && now - view.up < 10 * 60_000;
  return (
    <div
      class={`exp-gauge${off ? ' exp-gauge-off' : ''}${leveledRecently ? ' exp-gauge-up' : ''}${view.idle ? ' exp-gauge-quiet' : ''}`}
      title="EXP read from their game, checked by the server"
    >
      <span
        class="exp-gauge-bar"
        role="img"
        aria-label={`EXP ${percentText(view.pct)}`}
      >
        <i
          class="exp-gauge-fill"
          style={{width: `${Math.min(100, view.pct / 100)}%`}}
        />
        <span class="exp-panel-percent">{percentText(view.pct)}</span>
      </span>
      <div class="exp-gauge-subtitle">
        <span class="exp-gauge-left">
          <span class="level-badge">{`Lv ${view.lv}`}</span>
          {leveledRecently && (
            <span
              class="exp-panel-up"
              title="Levelled up in the last 10 minutes"
            >
              ▲
            </span>
          )}
          {view.died && now - view.died.at < 5 * 60_000 && (
            <span
              class="exp-panel-died"
              title="EXP lost to a death isn't counted in the rate"
            >{`−${view.died.lostPct}% died`}</span>
          )}
          {leveledRecently && gz && (
            <button
              class="button button-mini"
              type="button"
              title="Copies a congrats to paste in game chat"
              onClick={() => copyCongrats(gz)}
            >
              GZ
            </button>
          )}
        </span>
        <span class="exp-gauge-right">
          <span
            class="exp-panel-rate"
            title="EXP/hr over about the last 3 minutes (recent kills count most)"
          >
            {view.held
              ? view.me?.avg
                ? `paused · avg ${fmtExp(view.me.avg)}/hr`
                : 'paused'
              : view.st === 'lost'
                ? 'game not visible'
                : view.st === 'paused'
                  ? 'not sharing'
                  : view.now == null
                    ? '—'
                    : view.idle
                      ? '0/hr now'
                      : fmtRate(view.now)}
          </span>
          <TtlChip r={view} />
        </span>
      </div>
    </div>
  );
}

const copyCongrats = (name: string) => {
  void navigator.clipboard
    ?.writeText(`gz ${name}!`)
    .then(() => toast(`Copied “gz ${name}!” — paste it in game chat.`))
    .catch(() => undefined);
};

/** "7.4M EXP/hr together" for the Party header. */
export function PartyRate({eids}: {eids: Array<string | undefined>}) {
  let sum = 0;
  let count = 0;
  for (const id of eids) {
    const r = id ? expRows.value[id] : undefined;
    if (r && r.st === 'live' && r.now) {
      sum += r.now;
      count++;
    }
  }
  return count >= 2 ? (
    <span
      class="exp-panel-total"
      title="Added up from everyone sharing EXP"
    >{`${fmtRate(sum).replace('/hr', ' EXP/hr')} together`}</span>
  ) : null;
}

/** Level-ups in the party right now, newest first (cleared after a while or when closed). */
const levelUps = signal<
  Array<{id: string; name: string; lv: number; me: boolean; at: number}>
>([]);

/** A level-up in the party: a 🎉 banner and a fanfare for everyone watching. */
export function useLevelUps(
  nameOf: (entryId: string) => string | undefined,
  mine?: string | null,
) {
  const seen = useRef<Record<string, number>>({});
  const rows = expRows.value;
  useEffect(() => {
    for (const [id, view] of Object.entries(rows)) {
      if (view.up && seen.current[id] !== view.up) {
        const first = seen.current[id] === undefined;
        seen.current[id] = view.up;
        if (!first || Date.now() - view.up < 15_000) {
          const name = nameOf(id);
          if (!name) continue;
          levelUps.value = [
            {
              id: `${id}:${view.up}`,
              name: name,
              lv: view.lv,
              me: id === mine,
              at: Date.now(),
            },
            ...levelUps.value,
          ].slice(0, 3);
          fanfare();
          const key = `${id}:${view.up}`;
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
      <div class="level-up-stack level-up-stack-web" role="status">
        {list.map(x => (
          <div class="level-up" key={x.id}>
            <span class="level-up-burst" aria-hidden="true">
              🎉
            </span>
            <span class="grow">
              {x.me
                ? `You reached Lv ${x.lv}!`
                : `${x.name} reached Lv ${x.lv}!`}
            </span>
            {!x.me && (
              <button
                class="button button-accent"
                type="button"
                title="Copies a congrats to paste in game chat"
                onClick={() => copyCongrats(x.name)}
              >
                gz
              </button>
            )}
            <button
              class="icon-button"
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
        class={`level-up-mini${x.me ? '' : ' level-up-mini-mate'}`}
        role="status"
        key={x.id}
      >
        <span class="level-up-mini-star" aria-hidden="true">
          ★
        </span>
        <span class="grow">
          <b class="level-up-mini-title">{`Level ${x.lv}!`}</b>
          {x.me ? ' Your level increased.' : ` ${x.name}’s level increased.`}
        </span>
        {!x.me && (
          <button
            class="button button-mini"
            type="button"
            title="Copies a congrats to paste in game chat"
            onClick={() => copyCongrats(x.name)}
          >
            gz
          </button>
        )}
        <button
          class="level-up-close"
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
      class={`level-up-effect${x.me ? '' : ' level-up-effect-mate'}`}
      role="status"
      key={x.id}
    >
      <div class="level-up-effect-rays" aria-hidden="true" />
      <GoldLeaf />
      <div class="level-up">
        <span class="screen-reader">
          {x.me ? `You reached Lv ${x.lv}!` : `${x.name} reached Lv ${x.lv}!`}
        </span>
        <div class="level-up-level" aria-hidden="true">{`Level ${x.lv}`}</div>
        <div class="level-up-gold" aria-hidden="true">
          {x.me ? 'Your level increased.' : `${x.name}’s level increased.`}
        </div>
        {!x.me && (
          <button
            class="button button-accent level-up-congrats"
            type="button"
            title="Copies a congrats to paste in game chat"
            onClick={() => copyCongrats(x.name)}
          >{`gz ${x.name}! ▸`}</button>
        )}
        <button
          class="level-up-close"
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
    <svg
      class="level-up-effect-leaf"
      viewBox="-15 -10 150 150"
      aria-hidden="true"
    >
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
  const [value, setValue] = useState('');
  const [message, setMessage] = useState('');
  if (message)
    return (
      <span class="small muted" style={{marginLeft: 'auto'}}>
        {message}
      </span>
    );
  if (!open)
    return (
      <button
        class="link-style"
        type="button"
        style={{marginLeft: 'auto'}}
        onClick={() => setOpen(true)}
      >{`Not Lv ${lv}?`}</button>
    );
  const submit = () => {
    const level = Number(value);
    if (!Number.isInteger(level) || level < 1 || level > 99) {
      setMessage('');
      return;
    }
    if (level === lv) {
      setOpen(false);
      onDone?.();
      return;
    }
    correctLevel(level);
    fixLevel(level);
    setMessage(`Sent: Lv ${level}. Your session starts over from it.`);
    setTimeout(() => onDone?.(), 4000);
  };
  return (
    <form
      class="level-ask-row"
      style={{marginLeft: 'auto'}}
      onSubmit={e => {
        e.preventDefault();
        void submit();
      }}
    >
      <input
        class="level-ask-in"
        style={{width: '56px'}}
        onFocus={() => void grabFocus()}
        inputMode="numeric"
        maxLength={2}
        placeholder={String(lv)}
        aria-label="Your real level"
        value={value}
        onInput={e =>
          setValue((e.target as HTMLInputElement).value.replace(/\D/g, ''))
        }
      />
      <button class="button button-accent" type="submit" disabled={!value}>
        Fix
      </button>
      <button
        class="link-style"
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
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  if (done) return <p class="small muted">Thanks! Reading your level now…</p>;
  const submit = async () => {
    const level = Number(value);
    if (!Number.isInteger(level) || level < 1 || level > 99) {
      setError('Type your level, 1 to 99.');
      return;
    }
    // Learn the digit shapes when the level boxes can be seen; either way, use this level now.
    if (levelDigitCount() && !(await teachLevel(level))) {
      setError(
        'That doesn’t match the level in your game. Check the number next to LV. and try again.',
      );
      return;
    }
    setLevelHint(level);
    setDone(true);
  };
  return (
    <form
      class="exp-panel-card level-ask"
      onSubmit={e => {
        e.preventDefault();
        void submit();
      }}
    >
      <b>What level are you?</b>
      <p class="exp-panel-note small">
        Your EXP number is hidden, so the overlay needs to learn your level’s
        digits once. After that it reads them by itself.
      </p>
      <div class="level-ask-row">
        <input
          class="level-ask-in"
          onFocus={() => void grabFocus()}
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={3}
          placeholder="e.g. 71"
          aria-label="Your level"
          value={value}
          onInput={e => {
            setValue((e.target as HTMLInputElement).value.replace(/\D/g, ''));
            setError('');
          }}
        />
        <button class="button button-accent" type="submit" disabled={!value}>
          Set level
        </button>
      </div>
      {error && <p class="exp-panel-note small exp-panel-warn">{error}</p>}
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
  const view = rowOf(eid) as ExpView;
  const solo = eid === 'solo';
  const shareState = expShare.value;
  // Sharing is on by default: in a party, the share card shows straight away (one tap), unless
  // the player turned it off in Settings or said "Not now" this time.
  const optedIn = loadSettings().shareExp !== false;
  const [ask, setAsk] = useState(optedIn && !notNow.has(eid));
  const [open, setOpen] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [found, setFound] = useState(false);
  const wasOn = useRef(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // Paused on the server (e.g. before a reload): stay paused here too until they resume.
  useEffect(() => {
    if (view?.held && !expPaused.value) expPaused.value = true;
  }, [!!view?.held]);
  // The first checked reading back from the server: "Found your EXP bar" for a few seconds.
  useEffect(() => {
    if (view && (shareState === 'finding' || shareState === 'on')) {
      if (shareState === 'finding') expShare.value = 'on';
      if (!wasOn.current) {
        wasOn.current = true;
        if (!foundShown) {
          foundShown = true;
          setFound(true);
          setTimeout(() => setFound(false), 5000);
        }
      }
    }
    if (shareState === 'off') {
      wasOn.current = false;
      foundShown = false;
    }
  }, [!!view, shareState]);
  // Each level the server confirms teaches the reader those level digits.
  useEffect(() => {
    if (view && shareState !== 'off') {
      learnLevel(view.lv);
      try {
        localStorage.setItem('tq.lastLv', String(view.lv));
      } catch {
        /* private mode */
      }
    }
  }, [view?.lv, shareState]);
  // (The website uses your last level to mark maps near it.)
  if (!canShareScreen()) return null;
  // After End: the window is still shared, ready for the next session.
  if (
    expEnded.value &&
    shareState !== 'off' &&
    shareState !== 'denied' &&
    shareState !== 'closed'
  )
    return <SessionDone ended />;
  if (shareState === 'off' || shareState === 'denied') {
    if (!ask && shareState !== 'denied')
      return (
        <button
          class="link-style exp-panel-share"
          type="button"
          onClick={() => setAsk(true)}
        >
          {solo ? 'Track my EXP' : 'Share my EXP with the party'}
        </button>
      );
    return (
      <div class="exp-ask">
        <span class="exp-ask-row">
          <button
            class="button button-accent exp-ask-go"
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
        {shareState === 'denied' && (
          <p class="small exp-panel-warn">
            Nothing was shared. Try again and pick the game window.
          </p>
        )}
      </div>
    );
  }
  if (shareState === 'picking')
    return (
      <p class="small muted exp-panel-share">
        Pick the game window in your browser’s box…
      </p>
    );
  if (shareState === 'closed')
    return (
      <div class="exp-panel-warn-row">
        <span class="grow">The game window closed.</span>
        <button
          class="button button-out"
          type="button"
          onClick={() => {
            void startExpShare(true);
          }}
        >
          Share it again
        </button>
      </div>
    );
  if (!view)
    return (
      <>
        {expBlank.value && (
          <p class="small exp-panel-warn">
            The game’s picture is black or frozen. In full-screen mode the
            browser can’t see the game: switch it to windowed (or borderless
            window) mode.
          </p>
        )}
        {expNote.value && shareState !== 'lost' && !expBlank.value && (
          <p class="small exp-panel-warn">{`Not shown yet: ${expNote.value}.`}</p>
        )}
        {/level digits/.test(expNote.value) &&
          shareState !== 'lost' &&
          !expBlank.value && <LevelAsk />}
        <p class="small muted exp-panel-share">
          {shareState === 'lost'
            ? 'Looking for your EXP bar…'
            : 'Finding your EXP bar…'}{' '}
          <button
            class="link-style"
            type="button"
            onClick={() => {
              expPeekOn.value = !expPeekOn.value;
            }}
          >
            {expPeekOn.value ? 'Hide what it sees' : 'What the overlay sees'}
          </button>{' '}
          ·{' '}
          <button
            class="link-style"
            type="button"
            title="Pick the game window again"
            onClick={() => {
              void reshareExp();
            }}
          >
            Share again
          </button>{' '}
          ·{' '}
          <button class="link-style" type="button" onClick={stopExpShare}>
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
        <div class="exp-found">
          {`✓ Found your EXP bar · Lv ${view.lv} · ${percentText(view.pct)}. ${solo ? 'Tracking your EXP.' : 'Sharing with the party.'}`}{' '}
          <button
            class="link-style"
            type="button"
            onClick={() => setFixing(true)}
          >{`Not Lv ${view.lv}?`}</button>
        </div>
      )}
      {shareState === 'lost' && <ExpReport />}
      {shareState === 'lost' && (
        <p class="small muted exp-panel-share">
          <button
            class="link-style"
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
      {view.held && (
        <div class="exp-panel-paused" role="status">
          <span class="grow">
            <b>
              {(() => {
                const m = Math.floor((serverNow() - view.held!) / 60_000);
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
          class="exp-panel-confirm"
          role="alertdialog"
          aria-label="Start a new session?"
        >
          <b>Start a new session?</b>
          <span>{`Your total (${view.me ? `+${fmtExp(view.me.g)}` : 'so far'}), graph, average and peak go back to zero. The party keeps seeing your level and bar.`}</span>
          <span class="page-eyebrow">
            <button
              class="button button-error"
              type="button"
              onClick={() => {
                setConfirmReset(false);
                resetExp();
              }}
            >
              Start new
            </button>
            <button
              class="button button-out"
              type="button"
              onClick={() => setConfirmReset(false)}
            >
              Cancel
            </button>
          </span>
        </div>
      )}
      <div
        class={`exp-mine${view.held ? ' exp-mine-held' : ''}${paceOf(view).tone ? ` exp-mine-${paceOf(view).tone}` : ''}`}
        onClick={() => setOpen(!open)}
      >
        <span class="exp-meter-top">
          <button
            class="level-badge level-badge-edit"
            type="button"
            title="Wrong level? Tap to fix it"
            aria-label={`Lv ${view.lv}. Wrong level? Fix it`}
            onClick={e => {
              e.stopPropagation();
              setFixing(!fixing);
            }}
          >
            {`Lv ${view.lv}`}
            <span class="level-badge-pen" aria-hidden="true">
              ✎
            </span>
          </button>
          <span class="exp-meter-level-bar" aria-hidden="true">
            <i
              class="exp-meter-level-bar-fill"
              style={{width: `${Math.min(100, Math.max(0, view.pct / 100))}%`}}
            />
          </span>
          <b class="exp-meter-percent">
            <Roll v={view.pct} fmt={percentText} />
          </b>
          {!view.held && expShare.value === 'on' && <Beat />}
          <span class="exp-meter-controls" onClick={e => e.stopPropagation()}>
            {view.held && (
              <button
                class="exp-control exp-control-on"
                type="button"
                title="Carry on with this session"
                onClick={resumeExp}
              >
                ▶ Resume
              </button>
            )}
            <button
              class={`exp-control${confirmReset ? ' exp-control-on' : ''}`}
              type="button"
              title="Reset: start a new session"
              aria-label="Reset"
              onClick={() => setConfirmReset(!confirmReset)}
            >
              ↺
            </button>
            <button
              class="exp-control exp-control-finish"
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
        <Gains g={view.me?.g} fmt={fmtExp} />
        <PaceHero r={view} />
        <TrainingAt
          right={
            <button
              class="exp-meter-more"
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
        {view.quiet ? (
          <span class="exp-meter-subtitle" onClick={e => e.stopPropagation()}>
            <span class="exp-panel-quiet">{`No EXP for ${view.quiet} min`}</span>
          </span>
        ) : null}
        {fixing && (
          <span class="exp-meter-fix" onClick={e => e.stopPropagation()}>
            <span class="small">
              Wrong level? Type the one next to LV. in your game:
            </span>
            <FixLevel lv={view.lv} startOpen onDone={() => setFixing(false)} />
          </span>
        )}
      </div>
      {open && <SessionLazy r={view} />}
      {view.st === 'live' && <PhoneTip />}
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
    <span class="exp-meter-party" onClick={e => e.stopPropagation()}>
      <b class="exp-meter-party-emphasis">Can’t see your party</b>
      <span>
        Partied in the game? Turn on{' '}
        <b class="exp-meter-party-emphasis">Display HP</b> so your party log
        knows who’s with you.
      </span>
      <button
        class="link-style"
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
  const settings = shown.value?.state.settings;
  const d = detectedMap();
  return d !== null
    ? d
    : trainAt.value || (settings?.room && settings.mapId) || '';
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
  const seenMap = mapSeen.value;
  const manual = mapManual.value;
  const settings = shown.value?.state.settings;
  const pick = (id: string) => {
    setChanging(false);
    setTrainAt(id);
  };
  const select = (only?: string[], none = 'Pick a map for your report…') => (
    <MapSelect
      class={`exp-meter-location-select${trainAt.value || only ? '' : ' exp-meter-location-select-want'}`}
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
  if (seenMap.st === 'unsure' && !manual)
    body = select(seenMap.ids, `Which ${seenMap.name}?`);
  else if (
    changing ||
    seenMap.st === 'off' ||
    seenMap.st === 'broken' ||
    (seenMap.st === 'hidden' && !trainAt.value)
  ) {
    body = select();
  } else if (seenMap.st === 'looking')
    body = (
      <span class="exp-meter-location-value exp-meter-location-value-soft">
        Finding your map…
      </span>
    );
  else if (seenMap.st === 'town' && !trainAt.value)
    body = (
      <span
        class="exp-meter-location-value exp-meter-location-value-soft"
        title="Time in town doesn’t count towards any map"
      >{`${seenMap.name === 'Not a training map' ? 'Not a training map' : `In town · ${seenMap.name}`}`}</span>
    );
  else {
    const id = whereNow();
    body = (
      <>
        <span class="exp-meter-location-value">
          {mapName(id) ||
            (settings?.room && settings.mapId ? mapName(settings.mapId) : '')}
        </span>
        {seenMap.st === 'map' && (
          <span
            class="exp-meter-live"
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
          class="link-style exp-meter-change"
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
      <span class="exp-meter-location" onClick={e => e.stopPropagation()}>
        {seenMap.st === 'town' && !trainAt.value && (
          <span class="exp-meter-location-label">Now</span>
        )}
        {body}
        {right && <span class="exp-meter-location-right">{right}</span>}
      </span>
      {seenMap.st === 'hidden' && !manual && (
        <span
          class="exp-meter-location-hint small"
          onClick={e => e.stopPropagation()}
        >
          {HIDDEN_HINT[seenMap.why]}
        </span>
      )}
      {seenMap.st === 'broken' && (
        <span class="exp-meter-location-hint small">
          Your map can’t be found by itself in this browser: pick it here.
        </span>
      )}
    </>
  );
}

/** How you're doing compared with your session average: up (5% or more faster), down, or about the same. */
function paceOf(view: ExpView) {
  const now = view.st === 'live' && !view.held ? (view.now ?? null) : null;
  const average = view.me?.avg ?? null;
  if (now === null || !average)
    return {now, avg: average, tone: '' as const, diff: null as number | null};
  const diff = now / average - 1;
  return {
    now,
    avg: average,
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
  const [LoadedComponent, setLoadedComponent] = useState<
    null | ((p: {r: ExpView}) => preact.JSX.Element)
  >(null);
  useEffect(() => {
    void import('./session_details').then(m =>
      setLoadedComponent(() => m.Session),
    );
  }, []);
  return LoadedComponent ? <LoadedComponent r={r} /> : null;
}

export function PhoneCodeLazy({onClose}: {onClose?: () => void}) {
  const [LoadedComponent, setLoadedComponent] = useState<
    null | ((p: {onClose?: () => void}) => preact.JSX.Element)
  >(null);
  useEffect(() => {
    void import('./phone_code').then(m =>
      setLoadedComponent(() => m.PhoneCode),
    );
  }, []);
  return LoadedComponent ? <LoadedComponent onClose={onClose} /> : null;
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
    <div class="phone-tip">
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
      <button class="link-style" type="button" onClick={() => setOpen(true)}>
        Show me
      </button>
      <button
        class="icon-button phone-tip-close"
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
  const view = rowOf(eid);
  if (!view) return null;
  const away = view.st === 'lost' || (view.st === 'paused' && !view.held);
  return (
    <div class={`exp-mine exp-mine-mirror${view.held ? ' exp-mine-held' : ''}`}>
      <span class="exp-meter-top">
        <span class="level-badge">{`Lv ${view.lv}`}</span>
        <span class="exp-meter-level-bar" aria-hidden="true">
          <i
            class="exp-meter-level-bar-fill"
            style={{width: `${Math.min(100, Math.max(0, view.pct / 100))}%`}}
          />
        </span>
        <b class="exp-meter-percent">{percentText(view.pct)}</b>
      </span>
      <Gains g={view.me?.g} fmt={fmtExp} />
      <PaceHero r={view} />
      {view.map && (
        <span class="exp-meter-location">
          <span class="exp-meter-location-value">{mapName(view.map)}</span>
        </span>
      )}
      <span class={`exp-meter-mirror${away ? ' exp-meter-mirror-away' : ''}`}>
        <i class="exp-meter-mirror-mark" aria-hidden="true" />
        {view.held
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
        class="exp-hero-big exp-hero-wait"
        aria-label="EXP per hour: first reading coming"
      >
        —
      </span>
      {left !== null && left > 0 && (
        <span class="exp-hero-in">{`in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>
      )}
    </>
  );
}

function PaceHero({r}: {r: ExpView}) {
  const pace = paceOf(r);
  const top = Math.max((pace.avg ?? 0) * 1.6, (pace.now ?? 0) * 1.05, 1);
  return (
    <span class="exp-hero">
      <span class="exp-hero-row">
        <span
          class="exp-hero-label"
          title="EXP/hr over the last minute. Green: faster than your session average; red: slower."
        >
          {!r.held && pace.now === null && r.st === 'live' ? (
            <FirstReading since={r.me?.since} />
          ) : (
            <span class={`exp-hero-big exp-hero-${pace.tone}`}>
              {r.held ? (
                'paused'
              ) : pace.now === null ? (
                '—'
              ) : (
                <Roll v={pace.now} fmt={fmtExp} />
              )}
            </span>
          )}
          {pace.now !== null && <span class="exp-hero-unit">/hr</span>}
        </span>
        <span
          class="exp-hero-time-to-level"
          title="Time to your next level, at your pace over the last few minutes"
        >
          <b
            class={`exp-hero-time-to-level-value ${!r.held && r.eta ? '' : 'exp-dim'}`}
          >
            {!r.held && r.eta ? fmtMin(r.eta) : '—'}
          </b>
          <span class="exp-hero-time-to-level-label">{`to Lv ${r.lv + 1}`}</span>
        </span>
      </span>
      {pace.avg && (
        <span class="pace-bar" aria-hidden="true">
          <i
            class={`pace-bar-fill exp-hero-${pace.tone}`}
            style={{width: `${Math.min(100, ((pace.now ?? 0) / top) * 100)}%`}}
          />
          <u
            class="pace-bar-average"
            style={{left: `${(pace.avg / top) * 100}%`}}
          />
        </span>
      )}
      <span class="exp-hero-under">
        <span class="exp-hero-versus">
          {pace.diff !== null ? (
            <>
              <b
                class={`exp-hero-change exp-hero-${pace.tone}`}
              >{`${pace.diff >= 0 ? '▲' : '▼'} ${Math.round(Math.abs(pace.diff) * 100)}%`}</b>
              {` vs avg ${fmtExp(pace.avg!)}`}
            </>
          ) : pace.avg ? (
            `avg ${fmtExp(pace.avg)}`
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
  const mine = r.me!;
  const mins = sessionMin(r);
  return (
    <span
      class="exp-meter-session"
      title="This session (since you started, or since Reset). Deaths aren’t taken off."
    >
      <b class="exp-meter-session-value">
        <Roll v={mine.g} fmt={plusK} />
      </b>
      {' EXP · '}
      <b class="exp-meter-session-value">{`+${mine.gainedPct.toFixed(1)}%`}</b>
      {' · '}
      <b class="exp-meter-session-value">
        {mins < 1 ? 'just started' : fmtMin(mins)}
      </b>
    </span>
  );
}

/** After Reset: the old session in one line, until closed. */
function ResetRecap() {
  const finished = expDone.value!;
  return (
    <div class="exp-panel-recap" role="status">
      <span class="grow">
        {'Last session: '}
        <b>{`+${fmtExp(finished.g ?? 0)} EXP`}</b>
        {` · +${finished.gainedPct.toFixed(1)}% · ${fmtMin(Math.round(finished.ms / 60_000))}${finished.avg ? ` · avg ${fmtExp(finished.avg)}/hr` : ''}`}
      </span>
      <button
        class="icon-button"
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
const barTone = (v: number, average: number) =>
  v >= average ? 'up' : v >= average / 2 ? 'mid' : 'low';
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
  const [patternId] = useState(() => `xb${++hatchN}`);
  // 15 minutes: a bar every 30 seconds (30 bars); an hour: a bar a minute.
  const fine = span === 15 && !!m.bars15;
  const all = fine ? m.bars15! : m.bars;
  const step = fine ? SLOT_MS : 60_000;
  const count = fine ? Math.round((15 * 60_000) / SLOT_MS) : span;
  const allMarks = fine ? (m.marks15 ?? []) : m.marks;
  const average = m.avg ?? null;
  if (!average || all.filter(b => b !== null).length < 2)
    return (
      <div class="exp-graph exp-graph-empty" style={{height: `${h}px`}}>
        <span class="exp-graph-empty-text">
          The graph starts after a couple of minutes
        </span>
      </div>
    );
  // The 30-second view adds the slot that's still running, as a bar that grows live (where this
  // 30 s is heading, once it's 9 s in; until then it sits at the average).
  const skew = serverNow() - Date.now();
  const into = serverNow() - m.barEnd;
  const liveV =
    fine && m.cur != null && average && into >= 0 && into < SLOT_MS
      ? into < 9000
        ? average
        : (m.cur * 3_600_000) / into
      : null;
  const done = all.slice(-(liveV === null ? count : count - 1));
  const bars = liveV === null ? done : [...done, liveV];
  const barCount = done.length;
  const off = all.length - barCount; // index of bars[0] in the full list
  const slot0 = Math.round(m.barEnd / step) - barCount; // each bar's slot number, so bars keep their element and slide
  const chartWidth = 300;
  const barWidth = chartWidth / count;
  const x0 = (count - bars.length) * barWidth; // fewer bars than the span: they sit on the right
  const mid = h / 2;
  // Scale to this player's normal swings (90th percentile of the distance from average), so
  // ±10% fills the height; anything further gets a cap.
  const devs = bars
    .filter((b): b is number => b !== null)
    .map(b => Math.abs(b - average))
    .sort((a, b) => a - b);
  const swingScale = Math.max(
    (devs[Math.floor(devs.length * 0.9)] ?? 0) * 1.15,
    average * 0.04,
  );
  const dy = (v: number) =>
    Math.max(-1, Math.min(1, (v - average) / swingScale)) * (mid - 3);
  const gap = barWidth > 6 ? 1.2 : barWidth > 3 ? 0.8 : 0.5;
  const timeAt = (i: number) =>
    new Date(m.barEnd - (barCount - i) * step - skew);
  const markAt = new Map<number, 'd' | 'l'>();
  for (const [i, kind] of allMarks)
    if (i >= off) markAt.set(i - off, markAt.get(i - off) === 'd' ? 'd' : kind);
  const pick = (event: PointerEvent) => {
    const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const i = Math.floor(
      (((event.clientX - r.left) / r.width) * chartWidth - x0) / barWidth,
    );
    setTip(i >= 0 && i < bars.length ? i : null);
  };
  const percentOf = (px: number) => `${(px / chartWidth) * 100}%`;
  const tipValue = tip === null ? undefined : bars[tip];
  return (
    <div
      class="exp-graph exp-bars"
      style={{height: `${h}px`}}
      role="img"
      aria-label="EXP per hour each minute, above or below your average"
      onPointerMove={tips ? pick : undefined}
      onPointerDown={
        tips
          ? event => {
              event.stopPropagation();
              pick(event);
            }
          : undefined
      }
      onPointerLeave={tips ? () => setTip(null) : undefined}
      onClick={tips ? event => event.stopPropagation() : undefined}
    >
      <svg
        viewBox={`0 0 ${chartWidth} ${h}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id={patternId}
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
        {bars.map((value, i) => {
          if (value === null)
            return (
              <rect
                key={slot0 + i}
                x={x0 + i * barWidth}
                y="0"
                width={barWidth}
                height={h}
                fill={`url(#${patternId})`}
              />
            );
          const offset = dy(value),
            x = x0 + i * barWidth + gap / 2,
            y = offset >= 0 ? mid - offset : mid,
            barHeight = Math.max(1, Math.abs(offset));
          return (
            <rect
              key={slot0 + i}
              x={x}
              y={y}
              width={Math.max(0.5, barWidth - gap)}
              height={barHeight}
              style={`x:${x}px;y:${y}px;height:${barHeight}px`}
              class={`exp-bars-bar exp-bars-bar-${i === barCount ? 'current' : barTone(value, average)}${tip === i ? ' exp-bars-bar-on' : ''}`}
            />
          );
        })}
        {bars.map((value, i) =>
          value !== null && Math.abs(value - average) > swingScale ? (
            <polygon
              key={`c${i}`}
              points={
                value > average
                  ? `${x0 + i * barWidth + barWidth / 2 - 3},3 ${x0 + i * barWidth + barWidth / 2 + 3},3 ${x0 + i * barWidth + barWidth / 2},0`
                  : `${x0 + i * barWidth + barWidth / 2 - 3},${h - 3} ${x0 + i * barWidth + barWidth / 2 + 3},${h - 3} ${x0 + i * barWidth + barWidth / 2},${h}`
              }
              fill={value > average ? '#a36a00' : '#a52b25'}
            />
          ) : null,
        )}
        <line
          x1="0"
          x2={chartWidth}
          y1={mid}
          y2={mid}
          class="exp-bars-average"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      {labels && (
        <>
          <span
            class="exp-bars-label exp-bars-label-average"
            style={{top: `${(mid / h) * 100}%`}}
          >{`avg ${fmtExp(average)}`}</span>
          <span class="exp-bars-label exp-bars-label-up">better</span>
          <span class="exp-bars-label exp-bars-label-down">worse</span>
        </>
      )}
      {marks &&
        [...markAt].map(([i, k]) => (
          <i
            key={`m${i}`}
            class={`exp-bars-mark exp-bars-mark-${k}`}
            style={{left: percentOf(x0 + i * barWidth + barWidth / 2)}}
            title={k === 'd' ? 'Died' : 'Levelled up'}
          >
            {k === 'd' ? '✕' : '★'}
          </i>
        ))}
      {tip !== null && tipValue !== undefined && (
        <span
          class="exp-bars-tip"
          style={{
            left: percentOf(x0 + tip * barWidth + barWidth / 2),
            ...(x0 + tip * barWidth + barWidth / 2 > chartWidth / 2
              ? {transform: 'translateX(calc(-100% - 6px))'}
              : {marginLeft: '6px'}),
          }}
        >
          {markAt.get(tip) === 'd' && (
            <span class="exp-bars-died-tip">✕ Died · </span>
          )}
          {markAt.get(tip) === 'l' && (
            <span class="exp-bars-level-up-tip">★ Level up · </span>
          )}
          {timeAt(tip).toLocaleTimeString(
            [],
            fine
              ? {hour: 'numeric', minute: '2-digit', second: '2-digit'}
              : {hour: 'numeric', minute: '2-digit'},
          )}
          {tip === barCount ? (
            <>
              <br />
              this 30 s so far
            </>
          ) : null}
          {tipValue === null ? (
            <>
              <br />
              paused or away
            </>
          ) : (
            <>
              <br />
              <b>{fmtRate(tipValue)}</b>
              {` (${tipValue >= average ? '+' : '−'}${Math.round((Math.abs(tipValue - average) / average) * 100)}%)`}
              <br />
              {fine
                ? `+${fmtExp(Math.round((tipValue * SLOT_MS) / 3_600_000))} EXP in those ${SLOT_MS / 1000} s`
                : `+${fmtExp(Math.round(tipValue / 60))} EXP that minute`}
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** The collapsed bar's second line: graph, EXP/hr now, average and best. */
export function MiniExpLine({eid}: {eid?: string | null}) {
  const view = rowOf(eid);
  if (!view) return null;
  const mine = view.me;
  return (
    <div
      class={`mini-exp${paceOf(view).tone ? ` mini-exp-${paceOf(view).tone}` : ''}`}
      title="EXP/hr over the last minute, against your session average"
    >
      <div class="mini-exp-top">
        <span class="level-badge">{`Lv ${view.lv}`}</span>
        {(() => {
          const pace = paceOf(view);
          return (
            <>
              <b class={`mini-exp-big exp-hero-${pace.tone}`}>
                {view.st !== 'live' || view.held ? (
                  'paused'
                ) : pace.now === null ? (
                  '—'
                ) : (
                  <Roll v={pace.now} fmt={fmtExp} />
                )}
              </b>
              {pace.now !== null && (
                <span class="mini-exp-unit">
                  /hr
                  <br />
                  last min
                </span>
              )}
              <span class="grow" />
              <span class="mini-exp-side">
                {pace.diff !== null && (
                  <>
                    <b
                      class={`mini-exp-change exp-hero-${pace.tone}`}
                    >{`${pace.diff >= 0 ? '▲' : '▼'} ${Math.round(Math.abs(pace.diff) * 100)}%`}</b>
                    {' vs avg'}
                    <br />
                  </>
                )}
                {view.quiet
                  ? `no EXP ${view.quiet}m`
                  : view.eta
                    ? `Lv ${view.lv + 1} in ${fmtMin(view.eta)}`
                    : mine
                      ? `+${fmtExp(mine.g)} this session`
                      : ''}
              </span>
            </>
          );
        })()}
        {view.me && view.held && (
          <button
            class="exp-control exp-control-on mini-exp-control"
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

const IS_PIP_WINDOW = new URLSearchParams(location.search).get('pip') === '1';
/** How long a finished session's result shows in full before it shrinks to one line. */
const DONE_FULL_MS = 120_000;

/**
 * A finished session: its result for 2 minutes (a gold bar counts down), then one line with its
 * report. `ended`: just finished with the game window still shared (Start a new session is here).
 */
function SessionDone({ended}: {ended?: boolean}) {
  const session = lastSession.value;
  const [, tick] = useState(0);
  const left = session
    ? DONE_FULL_MS - (Date.now() - session.endedAt)
    : DONE_FULL_MS;
  useEffect(() => {
    if (left <= 0) return;
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, [left > 0]);
  const hide = () => {
    if (session) dismissLastSession();
  };
  // The always-on-top window can only get smaller just after a click, so there the result shrinks
  // to one line at your next click after its 2 minutes (not by itself, leaving empty space).
  const [poked, setPoked] = useState(!IS_PIP_WINDOW);
  useEffect(() => {
    if (poked || left > 0) return;
    const poke = () => setPoked(true);
    document.addEventListener('pointerdown', poke, true);
    return () => document.removeEventListener('pointerdown', poke, true);
  }, [poked, left > 0]);
  const short =
    !session ||
    (left <= 0 && poked) ||
    lastSessionDismissed.value === session.id;
  const mins = session ? Math.max(1, Math.round(session.act / 60_000)) : 0;
  const start = ended ? (
    <button class="link-style" type="button" onClick={newSession}>
      Start new
    </button>
  ) : null;
  if (!session)
    return (
      <div class="exp-panel-card exp-ended">
        <b>Session saved</b>
        <span class="page-eyebrow">
          <button
            class="button button-accent"
            type="button"
            onClick={newSession}
          >
            Start a new session
          </button>
          <button
            class="button button-out"
            type="button"
            onClick={stopExpShare}
          >
            Stop sharing
          </button>
        </span>
      </div>
    );
  if (short)
    return (
      <div class="exp-done exp-done-line" role="status">
        <span class="grow">{`Last session: +${fmtExp(session.g)} · ${fmtMin(mins)}`}</span>
        <a href={reportLink(session.id)} target="_blank" rel="noopener">
          Report ↗
        </a>
        {start}
        {!ended && (
          <button
            class="icon-button exp-last-close"
            type="button"
            aria-label="Dismiss"
            onClick={closeLastSession}
          >
            ×
          </button>
        )}
      </div>
    );
  const where = mapName(session.map) || session.place || '';
  const average =
    session.avg ??
    (session.act >= 60_000
      ? Math.round((session.g / session.act) * 3_600_000)
      : null);
  return (
    <div class="exp-panel-card exp-done" role="status">
      <span class="exp-last-top">
        <b class="exp-last-title">Last session</b>
        <span class="exp-last-when">
          {[fmtMin(mins), where].filter(Boolean).join(' · ')}
        </span>
        <button class="link-style exp-done-hide" type="button" onClick={hide}>
          Hide
        </button>
      </span>
      <span class="exp-done-big">
        <b class="exp-done-gained">{`+${session.g.toLocaleString('en-US')}`}</b>
        <span>
          {[
            average ? `${fmtExp(average)}/hr` : '',
            session.toLv > session.fromLv
              ? `Lv ${session.fromLv} → ${session.toLv}`
              : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span class="grow" />
        <a href={reportLink(session.id)} target="_blank" rel="noopener">
          Open report ↗
        </a>
      </span>
      {ended && (
        <span class="page-eyebrow">
          <button
            class="button button-accent"
            type="button"
            onClick={newSession}
          >
            Start a new session
          </button>
          <button
            class="button button-out"
            type="button"
            onClick={stopExpShare}
          >
            Stop sharing
          </button>
        </span>
      )}
      <span class="exp-done-clock" aria-hidden="true">
        <i
          class="exp-done-clock-fill"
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
  const diagnostics = expDiag.value;
  const read = diagnostics?.read;
  return (
    <div class="exp-panel-card exp-panel-peek">
      <b>What the overlay sees</b>
      {expPeek.value ? (
        <img src={expPeek.value} alt="The bottom of the shared window" />
      ) : (
        <p class="exp-panel-note small muted">Waiting for a picture…</p>
      )}
      <p class="exp-panel-note small">
        Window: {diagnostics?.size ?? '…'} · read {diagnostics?.reads ?? 0}{' '}
        times · sent {diagnostics?.sent ?? 0}
      </p>
      {diagnostics?.why ? (
        <p class="exp-panel-note small exp-panel-warn">{`Not found: ${diagnostics.why}.`}</p>
      ) : null}
      {read ? (
        <p class="exp-panel-note small">{`Read: Lv ${read.lv[0] ?? '?'} · ${read.exp[0] ?? '(no number)'} · ${read.pct[0] ?? '?'}%`}</p>
      ) : null}
      {read && expNote.value ? (
        <p class="exp-panel-note small">{`Server: ${expNote.value}.`}</p>
      ) : null}
      <p class="exp-panel-note small muted">
        The bar should be along the bottom of this picture. If it shows
        something else, Stop and share the game window itself. This picture
        stays on your computer.
      </p>
      <button
        class="button button-accent"
        type="button"
        onClick={() => {
          void reshareExp();
        }}
      >
        Share again (pick the window)
      </button>
      <button
        class="link-style"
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
        class="link-style exp-panel-report"
        type="button"
        onClick={() => setOpen(true)}
      >
        Report a problem
      </button>
    );
  return (
    <div class="exp-panel-card">
      <b>Report a problem with EXP reading</b>
      <p class="exp-panel-note small muted">
        Sends a picture of the bottom of your game window (the status bar, maybe
        chat above it), what the overlay read, and your window size and browser.
      </p>
      <textarea
        class="exp-panel-note"
        rows={2}
        maxLength={1000}
        placeholder="What went wrong? (optional)"
        value={note}
        onInput={e => setNote((e.target as HTMLTextAreaElement).value)}
      />
      <div style={{display: 'flex', gap: '6px'}}>
        <button
          class="button button-accent"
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
        <button
          class="button button-out"
          type="button"
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
