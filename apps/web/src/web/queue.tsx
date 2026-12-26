import {
  ExpLine,
  LevelUpBanners,
  LevelBadge,
  PartyRate,
  useLevelUps,
} from '../ui/exp';
import {awayLimit, entryOfUser, insideRoom} from '@tq/protocol';
import {useEffect, useState} from 'preact/hooks';
import {
  act,
  closeQueue,
  me,
  openQueue,
  queueConn,
  queueGone,
  serverNow,
  partyNames,
  shown,
  toast,
} from '../lib/store';
import {MushroomHouse, roomWhere} from '../ui/brand';
import {Button, IconButton, duration, useTick} from '../ui/kit';
import {go} from './router';
import {
  openOverlayWindow,
  overlayOpen,
  overlaySupported,
} from '../lib/overlay_window';

export function QueuePage({id}: {id: string}) {
  const autoJoin = new URLSearchParams(location.search).get('join') === '1';
  useEffect(() => {
    openQueue(id);
    return () => closeQueue();
  }, [id]);
  const view = shown.value;
  const [joined, setJoined] = useState(false);
  useEffect(() => {
    // One-tap join from the lobby: join as soon as the queue loads.
    if (
      autoJoin &&
      !joined &&
      view &&
      view.role === 'member' &&
      !view.state.me &&
      view.state.status === 'open' &&
      !me.value?.currentQueueId
    ) {
      setJoined(true);
      act({a: 'join'});
      history.replaceState(null, '', `/q/${id}`);
    }
  }, [view, autoJoin, joined]);

  if (queueGone.value)
    return (
      <div class="page">
        <div class="card empty">
          This room no longer exists. <a href="/">Back to home</a>
        </div>
      </div>
    );
  if (!view)
    return (
      <div class="page">
        <div class="card empty">Loading room…</div>
      </div>
    );
  if (view.state.settings.room)
    return (
      <>
        <WebRoom />
        <WebLevelUps />
      </>
    );
  return (
    <div class="page">
      <div class="card empty">
        Queues are gone: train together in a room. <a href="/">Back to home</a>
      </div>
    </div>
  );
}

/** 🎉 when someone in the party levels up (from their shared EXP). */
function WebLevelUps() {
  const v = shown.value;
  const mine =
    v && me.value
      ? v.role === 'leader'
        ? entryOfUser(v.state, me.value.userId)?.id
        : v.state.me?.id
      : null;
  useLevelUps(entryId => partyNames().get(entryId)?.ign, mine);
  return <LevelUpBanners web />;
}

/** While a queue is open here and the overlay isn't, offer it: that's where people should play from. */
function OverlayNudge({leader}: {leader: boolean}) {
  const [hidden, setHidden] = useState(false);
  if (hidden || overlayOpen.value || !overlaySupported()) return null;
  return (
    <div class="overlay-nudge" role="status">
      <div class="grow">
        <b>Keep this on top of the game</b>
        <div class="small">
          {leader
            ? 'Run your party from the overlay: call, seat and drag players without leaving the game.'
            : 'The overlay shows your place and alerts you when you’re called.'}
        </div>
      </div>
      <Button you onClick={() => void openOverlayWindow()}>
        Open overlay
      </Button>
      <IconButton
        small
        icon="close"
        label="Hide"
        onClick={() => setHidden(true)}
      />
    </div>
  );
}

function QueueHeader({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children?: preact.ComponentChildren;
}) {
  return (
    <header class="app-bar">
      <IconButton icon="back" label="Back to home" onClick={() => go('/')} />
      <div class="grow">
        <div class="app-bar-title ellipsis">{title}</div>
        <div class="app-bar-subtitle ellipsis">{sub}</div>
      </div>
      {children}
    </header>
  );
}

function StaleNotice() {
  const c = queueConn.value;
  useTick(!!c?.downSince.value, 2000);
  const since = c?.downSince.value;
  if (!since || Date.now() - since < 10_000) return null;
  return (
    <div class="stale" role="status">
      Connection lost. This may be out of date; reconnecting…
    </div>
  );
}

// ---------------- leader ----------------

/** A room on the website: who's inside, join or leave, and the host's controls. */
function WebRoom() {
  useTick(true, 15_000);
  const view = shown.value!;
  const userId = me.value?.userId;
  const settings = view.state.settings;
  const room = settings.room!;
  const host = view.role === 'leader';
  const all: {
    eid: string;
    ign: string;
    host: boolean;
    me: boolean;
    since: number | null;
    userId?: string | null;
    away?: number;
  }[] = host
    ? insideRoom(view.state).map(e => ({
        eid: e.id,
        ign: e.ign,
        host: e.userId === view.state.leaderId,
        me: e.userId === userId,
        since: e.seatedAt,
        userId: e.userId,
        away: e.awayAt,
      }))
    : (view.state.board?.inside ?? []).map(p => ({
        eid: p.eid,
        ign: p.ign,
        host: !!p.host,
        me: !!p.me,
        since: p.since,
        away: p.away,
      }));
  // Here first, then away people (they don't take a seat and leave after the room's limit).
  const inside = [...all.filter(p => !p.away), ...all.filter(p => p.away)];
  const nAway = all.filter(p => p.away).length;
  const nHere = all.length - nAway;
  const limit = awayLimit(room);
  const meIn = host ? inside.some(p => p.me) : !!view.state.me;
  const full = !!room.size && nHere >= room.size;
  const closed = view.state.status === 'closed';
  const now = serverNow();
  return (
    <>
      <QueueHeader
        title={room.name}
        sub={['Room', roomWhere(settings)].filter(Boolean).join(' · ')}
      >
        {host && !closed && (
          <Button
            kind="outlined"
            class="on-bar close-button"
            onClick={() => {
              if (confirm('Close the room for everyone?'))
                act({a: 'set_status', status: 'closed'});
            }}
          >
            Close room
          </Button>
        )}
      </QueueHeader>
      <StaleNotice />
      <div class="page stack">
        <section class="card room-card" aria-label="Inside the room">
          <div class="card-head">
            <h2>
              <MushroomHouse size={18} /> In the room
            </h2>
            <span class="small muted">
              <PartyRate eids={inside.map(p => p.eid)} />
              {nHere}
              {room.size ? ` of ${room.size}` : ''} here
              {nAway ? ` · ${nAway} away` : ''}
              {closed ? ' · closed' : ' · anyone can join'}
            </span>
          </div>
          {settings.note && (
            <p class="small muted" style={{padding: '0 16px 8px'}}>
              {settings.note}
            </p>
          )}
          {inside.map(person => (
            <div
              class={`party-row${person.me ? ' party-row-me' : ''}`}
              key={person.eid}
              style={person.away ? {opacity: 0.7} : undefined}
            >
              <span class="grow ellipsis">
                <LevelBadge eid={person.eid} />
                <b style={{fontWeight: 500}}>
                  {person.ign}
                  {person.me ? ' (you)' : ''}
                </b>
                {person.host && <span class="muted"> · host</span>}
                {person.away && <span class="muted"> · away</span>}
              </span>
              <span class="muted mono">
                {person.away
                  ? limit === null
                    ? `away ${duration(now - person.away)}`
                    : `leaves in ${Math.max(0, limit - Math.floor((now - person.away) / 60_000))} min`
                  : person.since
                    ? duration(now - person.since)
                    : ''}
              </span>
              {host && !person.me && person.userId && (
                <Button
                  kind="text"
                  onClick={() =>
                    act({a: 'transfer_leader', entryId: person.eid})
                  }
                >
                  Make host
                </Button>
              )}
              {host && !person.me && (
                <Button
                  kind="text"
                  onClick={() => act({a: 'remove', entryId: person.eid})}
                >
                  Remove
                </Button>
              )}
              <div class="party-row-exp">
                <ExpLine eid={person.eid} />
              </div>
            </div>
          ))}
        </section>
        <div class="row" style={{gap: '8px', flexWrap: 'wrap'}}>
          {meIn && !closed && (
            <Button kind="outlined" onClick={() => act({a: 'leave'})}>
              Leave room
            </Button>
          )}
          {!meIn && !closed && (
            <Button disabled={full} onClick={() => act({a: 'join'})}>
              {full ? 'Room is full' : 'Join room'}
            </Button>
          )}
          {host && !closed && (
            <Button
              kind="outlined"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(location.href)
                  .then(() => toast('Room link copied'))
              }
            >
              Copy invite link
            </Button>
          )}
          {host && !closed && room.size !== null && (
            <Button
              kind="text"
              disabled={room.size <= Math.max(2, nHere)}
              onClick={() => act({a: 'room_update', size: room.size! - 1})}
            >
              Size −
            </Button>
          )}
          {host && !closed && room.size !== null && (
            <Button
              kind="text"
              disabled={room.size >= 30}
              onClick={() => act({a: 'room_update', size: room.size! + 1})}
            >
              Size +
            </Button>
          )}
          {host && !closed && (
            <Button
              kind="text"
              onClick={() =>
                act({
                  a: 'room_update',
                  size: room.size === null ? Math.max(6, nHere) : null,
                })
              }
            >
              {room.size === null ? 'Set a size limit' : 'No size limit'}
            </Button>
          )}
          {host && !closed && (
            <label
              class="small muted row"
              style={{gap: '6px'}}
              title="Away = overlay and site closed for a few minutes, no EXP for an hour, or paused for 2 hours"
            >
              Away people leave after
              <select
                value={String(limit)}
                onChange={e => {
                  const x = (e.target as HTMLSelectElement).value;
                  act({
                    a: 'room_update',
                    awayMin: x === 'null' ? null : Number(x),
                  });
                }}
              >
                <option value="10">10 min</option>
                <option value="20">20 min</option>
                <option value="60">1 hour</option>
                <option value="null">Never</option>
              </select>
            </label>
          )}
          {closed && (
            <Button
              kind="outlined"
              onClick={() => {
                if (me.value) me.value = {...me.value, currentQueueId: null};
                go('/');
              }}
            >
              This room closed · Back
            </Button>
          )}
        </div>
      </div>
      <OverlayNudge leader={false} />
    </>
  );
}
