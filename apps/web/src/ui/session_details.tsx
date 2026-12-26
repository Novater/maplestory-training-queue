// Your session's details, opened from your card: the graph, past sessions, and "Map wrong?".
// Loaded on demand, so the overlay starts smaller.
import {useEffect, useState} from 'preact/hooks';
import type {ExpView} from '@tq/protocol';
import {api} from '../lib/api';
import {toast} from '../lib/store';
import {mapSeen} from '../lib/map_detect';
import {reshareExp, sendMapReport, stopExpShare} from '../lib/exp_share';
import {reportLink} from '../lib/copy';
import {
  BarGraph,
  ExpReport,
  FixLevel,
  fmtExp,
  fmtMin,
  fmtRate,
  myPage,
} from './exp';

/** "Map wrong?": send the developer a picture of the game window and what the map reader saw. */
function MapReport() {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const stop = (e: Event) => e.stopPropagation();
  if (!open)
    return (
      <button
        class="link-style exp-meter-report"
        type="button"
        onClick={e => {
          stop(e);
          setOpen(true);
        }}
      >
        Map wrong?
      </button>
    );
  const send = async () => {
    setBusy(true);
    const ok = await sendMapReport(note.trim());
    setBusy(false);
    if (ok) {
      setOpen(false);
      setNote('');
      toast('Report sent. Thanks!');
    } else toast('Couldn’t send it. Try again in a moment.');
  };
  return (
    <span class="exp-meter-report-box" onClick={stop}>
      <textarea
        class="exp-meter-report-note"
        rows={2}
        maxLength={1000}
        placeholder="What’s wrong? (optional) e.g. my minimap is open but it says it can’t see it"
        value={note}
        onInput={e => setNote((e.target as HTMLTextAreaElement).value)}
      />
      <span class="small muted">
        Sends a picture of your whole game window (it can show names and chat)
        and what the map reader saw. Only the partyquest.gg developer sees it.
      </span>
      <span class="page-eyebrow">
        <button
          class="button button-accent"
          type="button"
          disabled={busy}
          onClick={() => {
            void send();
          }}
        >
          {busy ? 'Sending…' : 'Send report'}
        </button>
        <button class="link-style" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </span>
    </span>
  );
}

interface PastSession {
  startedAt: number;
  endedAt: number;
  act: number;
  g: number;
  gainedPct: number;
  fromLv: number;
  toLv: number;
  deaths: number;
  place: string;
  id?: string | null;
}
/** Your finished sessions, newest first; each opens its report, newest first; fetched when opened. */
function PastSessions() {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PastSession[] | null>(null);
  useEffect(() => {
    if (open && !list)
      api<{sessions: PastSession[]}>('/api/exp/sessions').then(
        r => setList(r.sessions),
        () => setList([]),
      );
  }, [open]);
  const day = (t: number) => {
    const d = new Date(t),
      now = new Date();
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    if (d.toDateString() === now.toDateString()) return `Today ${time}`;
    return `${d.toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'})} ${time}`;
  };
  return (
    <div class="exp-past">
      <button
        class="link-style"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide past sessions' : 'Past sessions'}
      </button>
      {open &&
        (list === null ? (
          <span class="small muted">Loading…</span>
        ) : !list.length ? (
          <span class="small muted">
            No finished sessions yet. They’re kept for a year, each with its own
            report.
          </span>
        ) : (
          <div class="exp-past-list">
            {list.slice(0, 12).map(session => (
              <a
                class="exp-past-item"
                key={session.endedAt}
                href={session.id ? reportLink(session.id) : undefined}
                target="_blank"
                rel="noopener"
              >
                <b>{day(session.startedAt)}</b>
                <span class="exp-past-place">{session.place}</span>
                <span class="exp-past-row">{`${fmtMin(Math.max(1, Math.round(session.act / 60_000)))} · +${fmtExp(session.g)}${session.act >= 60_000 ? ` · ${fmtExp(Math.round((session.g / session.act) * 3_600_000))}/hr` : ''}`}</span>
                {session.id && (
                  <span class="exp-past-go" aria-hidden="true">
                    ↗
                  </span>
                )}
              </a>
            ))}
            <a
              class="exp-past-all"
              href={myPage()}
              target="_blank"
              rel="noopener"
            >
              All my sessions and parses ↗
            </a>
          </div>
        ))}
    </div>
  );
}

export function Session({r}: {r: ExpView}) {
  const mine = r.me;
  const [span, setSpan] = useState<15 | 60>(60);
  return (
    <div class="exp-panel-card">
      <div class="exp-stats-bar">
        <span class="exp-stats-segmented" role="group" aria-label="Graph range">
          {([15, 60] as const).map(n => (
            <button
              type="button"
              class={span === n ? 'is-selected' : ''}
              aria-pressed={span === n}
              onClick={() => setSpan(n)}
            >
              {n === 15 ? '15m' : '1h'}
            </button>
          ))}
        </span>
        <span class="exp-stats-key">
          <i class="exp-stats-key-swatch key-up" />
          better than avg <i class="exp-stats-key-swatch key-mid" />
          worse <i class="exp-stats-key-swatch key-low" />
          under half
        </span>
      </div>
      <div class="exp-panel-stats exp-panel-stats-3">
        <div class="exp-panel-stat">
          <b class="exp-panel-stat-value">
            {r.now == null ? '—' : fmtRate(r.now)}
          </b>
          <span class="exp-panel-stat-label">last minute</span>
        </div>
        <div class="exp-panel-stat">
          <b class="exp-panel-stat-value">
            {mine?.avg ? fmtRate(mine.avg) : '—'}
          </b>
          <span class="exp-panel-stat-label">average</span>
        </div>
        <div class="exp-panel-stat">
          <b class="exp-panel-stat-value">
            {mine?.best ? fmtRate(mine.best) : '—'}
          </b>
          <span class="exp-panel-stat-label">best 5 min</span>
        </div>
        <div class="exp-panel-stat">
          <b class="exp-panel-stat-value">
            {mine ? `+${mine.gainedPct.toFixed(1)}%` : '—'}
          </b>
          <span class="exp-panel-stat-label">
            {mine
              ? `gained · ${fmtMin(Math.round((Date.now() - mine.since) / 60_000))}`
              : 'gained'}
          </span>
        </div>
        <div class="exp-panel-stat">
          <b class="exp-panel-stat-value">{r.eta ? fmtMin(r.eta) : '—'}</b>
          <span class="exp-panel-stat-label">{`to Lv ${r.lv + 1}`}</span>
        </div>
      </div>
      {mine && <BarGraph m={mine} h={88} span={span} labels />}
      <PastSessions />
      <div style={{display: 'flex', gap: '12px'}}>
        <button
          class="link-style"
          type="button"
          onClick={() => {
            void reshareExp();
          }}
        >
          Share again
        </button>
        <button class="link-style" type="button" onClick={stopExpShare}>
          Stop sharing
        </button>
        <FixLevel lv={r.lv} />
      </div>
      {mapSeen.value.st !== 'off' && <MapReport />}
      <ExpReport />
    </div>
  );
}
