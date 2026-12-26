// Rooms in the overlay: no spots and no waiting line. Anyone can walk in (up to the room's size),
// and everyone inside sees everyone's EXP. Purple marks rooms; queues stay blue.

import {useEffect, useRef, useState} from 'preact/hooks';
import {signal} from '@preact/signals';
import {
  awayLimit,
  insideRoom,
  type MemberView,
  type QueueState,
  type RoomInfo,
} from '@tq/protocol';
import {
  act,
  closeQueue,
  copyName,
  expRows,
  me,
  serverNow,
  shown,
  soloExp,
  toast,
} from '../lib/store';
import {ExpChips, ExpGauge, MyExp, expStatus, fmtExp, fmtMin} from '../ui/exp';
import {expShare} from '../lib/exp_share';

/** Join, bringing the session you trained on your own (the room takes it from your inbox). */
function joinWithSession() {
  const said = broughtNote();
  act({a: 'join'});
  said();
}
/** Before joining a room: what to say once in ("You brought your session: 42 min, +188k EXP."). */
export function broughtNote() {
  const s = soloExp.value?.me;
  return () => {
    if (s && s.g > 0)
      toast(
        `You brought your session: ${fmtMin(Math.max(1, Math.round((serverNow() - s.since) / 60_000)))}, +${fmtExp(s.g)} EXP.`,
      );
  };
}
/** Leave; if you're sharing, your session carries on, on your own. */
function leaveRoom() {
  act({a: 'leave'});
  if (expShare.value !== 'off')
    toast('You left the room. Your session keeps going.');
}
import {RoomPeople} from './meter';
import {StatusDot} from '../ui/kit';
import {MapSelect} from '../ui/maps';

const fmtFor = (since: number | null) => {
  if (!since) return '';
  const m = Math.max(0, Math.round((Date.now() - since) / 60_000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

// Folding, remembered: everyone here (tap the room strip) and the away people (start folded).
const remembered = (k: string, dflt: boolean) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? dflt : v === '1';
  } catch {
    return dflt;
  }
};
const foldHere = signal(remembered('tq.room.foldHere', false));
const awayOpen = signal(remembered('tq.room.awayOpen', false));
/** Host: size, away limit and invite, folded out of the way of the EXP (remembered). */
const hostOpen = signal(false);
const flip = (foldSignal: typeof foldHere, k: string) => {
  foldSignal.value = !foldSignal.value;
  try {
    localStorage.setItem(k, foldSignal.value ? '1' : '0');
  } catch {
    /* private mode */
  }
};

const AWAY_LABEL: Array<[number | null, string]> = [
  [10, '10 min'],
  [20, '20 min'],
  [60, '1 hour'],
  [null, 'Never'],
];
/** Right side of an away row: how long until they're moved out (or how long they've been gone). */
function awayRight(room: RoomInfo, at: number) {
  const limit = awayLimit(room);
  const gone = Math.max(0, Math.floor((serverNow() - at) / 60_000));
  if (limit === null) return `away ${gone}m`;
  const left = Math.max(0, limit - gone);
  return left < 1 ? 'leaving now' : `leaves in ${left} min`;
}

/** The purple strip at the top of a room: name, map, who's here. */
/** Names only (folded): a status dot each, green training, yellow idle, hollow not sharing, grey away. */
function NameChips({
  people,
}: {
  people: Array<{eid: string; ign: string; you?: boolean; away?: boolean}>;
}) {
  return (
    <div class="nchips">
      {people.map(p => {
        const k = p.away ? 'aw' : (expStatus(expRows.value[p.eid])?.k ?? 'off');
        return (
          <span
            key={p.eid}
            class={`name-chip${p.away ? ' name-chip-away' : ''}`}
          >
            <i class={`name-chip-dot name-chip-dot-${k}`} />
            {p.ign}
            {p.you ? ' (you)' : ''}
          </span>
        );
      })}
    </div>
  );
}

/** The "Away · N" heading (tap to fold) and what's under it. */
function AwaySection({
  room,
  n,
  children,
  chips,
}: {
  room: RoomInfo;
  n: number;
  children: preact.ComponentChildren;
  chips: preact.ComponentChildren;
}) {
  if (!n) return null;
  const limit = awayLimit(room);
  const open = awayOpen.value;
  return (
    <>
      <button
        class="away-section"
        type="button"
        aria-expanded={open}
        onClick={() => flip(awayOpen, 'tq.room.awayOpen')}
      >
        <span class="away-section-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        Away <span class="away-section-count">· {n}</span>
        <span class="away-section-hint">
          {limit === null
            ? 'stay until they leave'
            : `out after ${limit === 60 ? '1 hour' : `${limit} min`}`}
        </span>
      </button>
      {open ? children : chips}
    </>
  );
}

/** Host: how long people can be away before they're moved out. */
function AwaySetting({room}: {room: RoomInfo}) {
  const current = awayLimit(room);
  return (
    <div class="room-controls">
      <span
        class="room-controls-label"
        title="Away = overlay and site closed for a few minutes, no EXP for an hour, or paused for 2 hours"
      >
        Away for
      </span>
      <span
        class="exp-stats-segmented"
        role="group"
        aria-label="Move people out after they’re away for"
      >
        {AWAY_LABEL.map(([minutes, label]) => (
          <button
            key={label}
            type="button"
            class={current === minutes ? 'is-selected' : ''}
            aria-pressed={current === minutes}
            onClick={() =>
              current !== minutes && act({a: 'room_update', awayMin: minutes})
            }
          >
            {label}
          </button>
        ))}
      </span>
    </div>
  );
}

/** One person inside: a number (★ for the host), their name and EXP. */
function InsideRow({
  eid,
  ign,
  host,
  you,
  since,
  on,
  menu,
  right,
}: {
  eid: string;
  ign: string;
  host?: boolean;
  you?: boolean;
  since: number | null;
  on?: import('@tq/protocol').OnStatus;
  menu?: preact.ComponentChildren;
  right?: string;
}) {
  return (
    <div
      class={`lobby-row${you ? ' lobby-row-me' : ''}${right ? ' lobby-row-away' : ''}`}
    >
      <div class="lobby-row-main">
        <div class="lobby-row-name">
          {host && (
            <span class="room-star" title="Host" aria-label="Host">
              ★
            </span>
          )}
          <span class="lobby-row-ign">
            {ign}
            {you ? ' (you)' : ''}
          </span>
          {!you && !expRows.value[eid] && <StatusDot on={on} dot />}
          <ExpChips eid={eid} />
        </div>
        <ExpGauge eid={eid} gz={you ? undefined : ign} />
      </div>
      <span class="lobby-row-right">{right ?? fmtFor(since)}</span>
      {menu}
    </div>
  );
}

/** Someone in a room (not the host). */
export function RoomMember({v}: {v: MemberView}) {
  const room = v.settings.room!;
  const inside = v.board?.inside ?? [];
  const meIn = !!v.me;
  const here = inside.filter(p => !p.away);
  const away = inside.filter(p => p.away);
  const full = !!room.size && here.length >= room.size;
  const back = () => {
    closeQueue();
    if (me.value) me.value = {...me.value, currentQueueId: null};
  };
  return (
    <>
      {meIn && <MyExp eid={v.me!.id} />}
      <RoomPeople
        size={room.size}
        people={here.map(p => ({
          eid: p.eid,
          ign: p.ign,
          host: p.host,
          you: p.me,
        }))}
        folded={foldHere.value}
        onFold={() => flip(foldHere, 'tq.room.foldHere')}
        chips={
          <NameChips
            people={here.map(p => ({eid: p.eid, ign: p.ign, you: p.me}))}
          />
        }
      />
      <AwaySection
        room={room}
        n={away.length}
        chips={
          <NameChips
            people={away.map(p => ({
              eid: p.eid,
              ign: p.ign,
              you: p.me,
              away: true,
            }))}
          />
        }
      >
        {away.map(person => (
          <InsideRow
            key={person.eid}
            eid={person.eid}
            ign={person.ign}
            host={person.host}
            you={person.me}
            since={person.since}
            right={awayRight(room, person.away!)}
          />
        ))}
      </AwaySection>
      {!meIn && (
        <div class="page-eyebrow">
          {v.status === 'open' ? (
            <>
              <button
                class="button button-room"
                type="button"
                disabled={full}
                title={full ? 'The room is full' : undefined}
                onClick={joinWithSession}
              >
                {full
                  ? 'Room is full'
                  : soloExp.value?.me?.g
                    ? 'Join with my session'
                    : 'Join room'}
              </button>
              <button class="button button-out" type="button" onClick={back}>
                Back
              </button>
            </>
          ) : (
            <button class="button button-out" type="button" onClick={back}>
              This room closed · Back
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** The host's view: size, invite link, make host, remove, close. */
export function RoomHost({s}: {s: QueueState}) {
  const room = s.settings.room!;
  const inside = insideRoom(s);
  const here = inside.filter(e => !e.awayAt);
  const away = inside.filter(e => e.awayAt);
  const userId = me.value?.userId;
  const mine = inside.find(e => e.userId === userId);
  const [menu, setMenu] = useState<string | null>(null);
  const setSize = (size: number | null) => act({a: 'room_update', size});
  const link = `${location.origin}/q/${s.id}`;
  return (
    <>
      {!s.settings.mapId && (
        <div class="room-no-map" role="status">
          <span>
            ⚠ <b class="room-no-map-title">Set the room’s map</b> for everyone’s
            reports and the map rankings.
          </span>
          <MapSelect
            class="exp-meter-location-select exp-meter-location-select-want"
            label="Set the room’s map"
            none="Pick map…"
            value=""
            onChange={mapId => mapId && act({a: 'room_update', mapId})}
          />
        </div>
      )}
      {hostOpen.value && (
        <>
          <div class="room-set-header">
            <b>Room settings</b>
            <button
              class="link-style"
              type="button"
              onClick={() => {
                hostOpen.value = false;
              }}
            >
              Done
            </button>
          </div>
          <div class="room-controls">
            <span class="room-controls-label">Map</span>
            <MapSelect
              class="exp-meter-location-select room-controls-map"
              label="Room map"
              none="No map"
              value={s.settings.mapId}
              onChange={mapId => act({a: 'room_update', mapId})}
            />
          </div>
          <div class="room-controls">
            <span class="room-controls-label">Size</span>
            <span class="party-size" title="Most people inside">
              <button
                class="party-size-button"
                type="button"
                aria-label="Smaller room"
                disabled={!room.size || room.size <= Math.max(2, here.length)}
                onClick={() => setSize((room.size ?? here.length + 1) - 1)}
              >
                −
              </button>
              <b
                class="party-size-number"
                aria-label={room.size ? `${room.size} people` : 'No limit'}
              >
                {room.size ?? '∞'}
              </b>
              <button
                class="party-size-button"
                type="button"
                aria-label="Bigger room"
                disabled={room.size === null}
                onClick={() =>
                  setSize(room.size! + 1 > 30 ? null : room.size! + 1)
                }
              >
                +
              </button>
            </span>
            <button
              class="link-style"
              type="button"
              onClick={() =>
                setSize(room.size ? null : Math.max(6, here.length))
              }
            >
              {room.size ? 'No limit' : 'Set a limit'}
            </button>
            <span class="grow" />
            <button
              class="button button-mini"
              type="button"
              title="Copy a link that opens this room"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(link)
                  .then(() => toast('Room link copied'))
                  .catch(() => undefined)
              }
            >
              Copy invite
            </button>
          </div>
          <AwaySetting room={room} />
        </>
      )}
      {mine && <MyExp eid={mine.id} />}
      <RoomPeople
        size={room.size}
        people={here.map(e => ({
          eid: e.id,
          ign: e.ign,
          host: e.userId === s.leaderId,
          you: e.userId === userId,
        }))}
        folded={foldHere.value}
        onFold={() => flip(foldHere, 'tq.room.foldHere')}
        chips={
          <NameChips
            people={here.map(e => ({
              eid: e.id,
              ign: e.ign,
              you: e.userId === userId,
            }))}
          />
        }
        menu={entryId => {
          const entry = s.entries[entryId];
          return entry && entry.userId !== userId ? (
            <button
              class="icon-button meter-more"
              type="button"
              aria-label={`More for ${entry.ign}`}
              aria-expanded={menu === entryId}
              onClick={() => setMenu(menu === entryId ? null : entryId)}
            >
              ⋯
            </button>
          ) : null;
        }}
        under={entryId => menuFor(s.entries[entryId])}
      />
      <AwaySection
        room={room}
        n={away.length}
        chips={
          <NameChips
            people={away.map(e => ({
              eid: e.id,
              ign: e.ign,
              you: e.userId === userId,
              away: true,
            }))}
          />
        }
      >
        {away.map(e => row(e))}
      </AwaySection>
    </>
  );
  function menuFor(entry: (typeof inside)[number] | undefined) {
    if (!entry || menu !== entry.id) return null;
    return (
      <div class="row-menu">
        <button
          class="button button-out"
          type="button"
          onClick={() => copyName(entry.ign, 'w')}
        >
          Copy /w
        </button>
        {entry.userId && (
          <button
            class="button button-out"
            type="button"
            onClick={() => {
              setMenu(null);
              act({a: 'transfer_leader', entryId: entry.id});
            }}
          >
            Make host
          </button>
        )}
        <button
          class="button button-error"
          type="button"
          onClick={() => {
            setMenu(null);
            act({a: 'remove', entryId: entry.id});
          }}
        >
          Remove from room
        </button>
      </div>
    );
  }
  function row(entry: (typeof inside)[number]) {
    return (
      <div key={entry.id}>
        <InsideRow
          eid={entry.id}
          ign={entry.ign}
          host={entry.userId === s.leaderId}
          you={entry.userId === userId}
          since={entry.seatedAt}
          right={entry.awayAt ? awayRight(room, entry.awayAt) : undefined}
          menu={
            entry.userId !== userId ? (
              <button
                class="icon-button"
                type="button"
                aria-label={`More for ${entry.ign}`}
                aria-expanded={menu === entry.id}
                onClick={() => setMenu(menu === entry.id ? null : entry.id)}
              >
                ⋯
              </button>
            ) : undefined
          }
        />
        {menu === entry.id && (
          <div class="row-menu">
            <button
              class="button button-out"
              type="button"
              onClick={() => copyName(entry.ign, 'w')}
            >
              Copy /w
            </button>
            {entry.userId && (
              <button
                class="button button-out"
                type="button"
                onClick={() => {
                  setMenu(null);
                  act({a: 'transfer_leader', entryId: entry.id});
                }}
              >
                Make host
              </button>
            )}
            <button
              class="button button-error"
              type="button"
              onClick={() => {
                setMenu(null);
                act({a: 'remove', entryId: entry.id});
              }}
            >
              Remove from room
            </button>
          </div>
        )}
      </div>
    );
  }
}

/**
 * The title bar's Room menu: the room's settings (host), its invite link, Leave, and Close for
 * everyone (host; a second tap confirms). Only for someone inside the room.
 */
export function RoomMenu() {
  const view = shown.value;
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) {
      setArmed(false);
      return;
    }
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  if (!view?.state.settings.room || view.state.status === 'closed') return null;
  const userId = me.value?.userId;
  const host = view.role === 'leader' && view.state.leaderId === userId;
  const inside = host || !!(view.state as MemberView).me;
  if (!inside) return null;
  const many = host ? insideRoom(view.state as QueueState).length > 1 : true;
  const pick = (f: () => void) => () => {
    setOpen(false);
    f();
  };
  return (
    <span class="room-menu" ref={box}>
      <button
        class="button button-mini room-menu-button"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Room ▾
      </button>
      {open && (
        <span class="room-menu-list" role="menu">
          {host && (
            <button
              type="button"
              role="menuitem"
              onClick={pick(() => {
                hostOpen.value = true;
              })}
            >
              Room settings
              {(() => {
                const r = view.state.settings.room!;
                const l = awayLimit(r);
                return (
                  <small class="room-menu-detail">{`${r.size ? `${r.size} people` : 'No size limit'} · away ${l === null ? 'never' : l === 60 ? '1 h' : `${l} min`}`}</small>
                );
              })()}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={pick(() => {
              void navigator.clipboard
                ?.writeText(`${location.origin}/q/${view.state.id}`)
                .then(() => toast('Room link copied'))
                .catch(() => undefined);
            })}
          >
            Copy invite link
          </button>
          <i class="room-menu-sep" />
          <button
            type="button"
            role="menuitem"
            title={
              host
                ? many
                  ? 'Whoever has been inside longest (and is here) becomes the host'
                  : 'You’re the only one inside: the room closes'
                : undefined
            }
            onClick={pick(leaveRoom)}
          >
            Leave room
          </button>
          {host &&
            (armed ? (
              <button
                type="button"
                role="menuitem"
                class="room-menu-close"
                aria-live="polite"
                onClick={pick(() => act({a: 'set_status', status: 'closed'}))}
              >
                Close for everyone?
                <small class="room-menu-detail">Tap again to close it</small>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                class="room-menu-close"
                onClick={() => setArmed(true)}
              >
                Close room<small class="room-menu-detail">for everyone</small>
              </button>
            ))}
        </span>
      )}
    </span>
  );
}
