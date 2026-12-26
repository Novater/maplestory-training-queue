import {
  ExpLine,
  LevelUpBanners,
  LvBadge,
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
} from '../lib/overlayWindow';

export function QueuePage({id}: {id: string}) {
  const autoJoin = new URLSearchParams(location.search).get('join') === '1';
  useEffect(() => {
    openQueue(id);
    return () => closeQueue();
  }, [id]);
  const v = shown.value;
  const [joined, setJoined] = useState(false);
  useEffect(() => {
    // One-tap join from the lobby: join as soon as the queue loads.
    if (
      autoJoin &&
      !joined &&
      v &&
      v.role === 'member' &&
      !v.state.me &&
      v.state.status === 'open' &&
      !me.value?.currentQueueId
    ) {
      setJoined(true);
      act({a: 'join'});
      history.replaceState(null, '', `/q/${id}`);
    }
  }, [v, autoJoin, joined]);

  if (queueGone.value)
    return (
      <div class="page">
        <div class="card empty">
          This room no longer exists. <a href="/">Back to home</a>
        </div>
      </div>
    );
  if (!v)
    return (
      <div class="page">
        <div class="card empty">Loading room…</div>
      </div>
    );
  if (v.state.settings.room)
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
  useLevelUps(eid => partyNames().get(eid)?.ign, mine);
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

export function QueueHeader({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children?: preact.ComponentChildren;
}) {
  return (
    <header class="appbar">
      <IconButton icon="back" label="Back to home" onClick={() => go('/')} />
      <div class="grow">
        <div class="appbar__title ellipsis">{title}</div>
        <div class="appbar__sub ellipsis">{sub}</div>
      </div>
      {children}
    </header>
  );
}

export function StaleNotice() {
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
  const v = shown.value!;
  const uid = me.value?.userId;
  const st = v.state.settings;
  const room = st.room!;
  const host = v.role === 'leader';
  const all: {
    eid: string;
    ign: string;
    host: boolean;
    me: boolean;
    since: number | null;
    userId?: string | null;
    away?: number;
  }[] = host
    ? insideRoom(v.state).map(e => ({
        eid: e.id,
        ign: e.ign,
        host: e.userId === v.state.leaderId,
        me: e.userId === uid,
        since: e.seatedAt,
        userId: e.userId,
        away: e.awayAt,
      }))
    : (v.state.board?.inside ?? []).map(p => ({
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
  const lim = awayLimit(room);
  const meIn = host ? inside.some(p => p.me) : !!v.state.me;
  const full = !!room.size && nHere >= room.size;
  const closed = v.state.status === 'closed';
  const now = serverNow();
  return (
    <>
      <QueueHeader
        title={room.name}
        sub={['Room', roomWhere(st)].filter(Boolean).join(' · ')}
      >
        {host && !closed && (
          <Button
            kind="outlined"
            class="on-bar close-btn"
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
          <div class="card__head">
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
          {st.note && (
            <p class="small muted" style={{padding: '0 16px 8px'}}>
              {st.note}
            </p>
          )}
          {inside.map(p => (
            <div
              class={`party-row${p.me ? ' party-row--me' : ''}`}
              key={p.eid}
              style={p.away ? {opacity: 0.7} : undefined}
            >
              <span class="grow ellipsis">
                <LvBadge eid={p.eid} />
                <b style={{fontWeight: 500}}>
                  {p.ign}
                  {p.me ? ' (you)' : ''}
                </b>
                {p.host && <span class="muted"> · host</span>}
                {p.away && <span class="muted"> · away</span>}
              </span>
              <span class="muted mono">
                {p.away
                  ? lim === null
                    ? `away ${duration(now - p.away)}`
                    : `leaves in ${Math.max(0, lim - Math.floor((now - p.away) / 60_000))} min`
                  : p.since
                    ? duration(now - p.since)
                    : ''}
              </span>
              {host && !p.me && p.userId && (
                <Button
                  kind="text"
                  onClick={() => act({a: 'transfer_leader', entryId: p.eid})}
                >
                  Make host
                </Button>
              )}
              {host && !p.me && (
                <Button
                  kind="text"
                  onClick={() => act({a: 'remove', entryId: p.eid})}
                >
                  Remove
                </Button>
              )}
              <div class="party-row__xp">
                <ExpLine eid={p.eid} />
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
                value={String(lim)}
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
