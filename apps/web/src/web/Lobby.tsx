import type { QueueSummary } from '@tq/protocol';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { QUEUES_SOON, leftRoom, lobby, me, queuesOn, roomCount, roomFull, roomHere, setLeftRoom, setSubscribed, toast, useLobbyFeed } from '../lib/store';
import { Button, Icon, IconButton } from '../ui/kit';
import { openOverlayWindow, overlaySupported } from '../lib/overlayWindow';
import { NewQueueDialog } from '../ui/shared';
import { MushroomHouse } from '../ui/brand';
import { go } from './router';

type Filter = 'all' | 'rooms' | 'open-slot' | 'subscribed';

export function Lobby() {
  useEffect(() => useLobbyFeed(), []);
  const [creating, setCreating] = useState<false | 'queue' | 'room'>(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const m = me.value!;
  const all = [...lobby.value.values()];
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all
      .filter((x) => x.status !== 'closed')
      .filter((x) => filter !== 'rooms' || !!x.room)
      .filter((x) => filter !== 'open-slot' || (x.room ? !roomFull(x) : x.party < x.slots))
      .filter((x) => filter !== 'subscribed' || m.subscriptions.includes(x.id))
      .filter((x) => !needle || x.mapName.toLowerCase().includes(needle) || x.leaderIgn.toLowerCase().includes(needle) || (x.room?.name.toLowerCase().includes(needle) ?? false) || `ch ${x.channel}` === needle || String(x.channel) === needle)
      .sort((a, b) => a.channel - b.channel || a.mapName.localeCompare(b.mapName));
  }, [lobby.value, filter, q, m.subscriptions]);
  const mine = m.currentQueueId ? lobby.value.get(m.currentQueueId) : undefined;

  const soon = !queuesOn.value;
  return (
    <main class="page page--site">
      {!m.currentQueueId && <LeftRoomCard />}
      {mine && (
        <div class="your-queue">
          <div class="grow">
            <div style={{ fontWeight: 600 }}>{mine.room ? `Your room: ${mine.room.name}` : `Your queue: ${mine.mapName} · Ch ${mine.channel}`}</div>
            <div class="small muted">You can be in one queue or room at a time.</div>
          </div>
          <Button kind="outlined" href={`/q/${m.currentQueueId}`}>Open</Button>
        </div>
      )}
      <div class="ph">
        <div class="grow">
          <h1 class="ph__h1">Find a party</h1>
          <p class="ph__lead">Rooms open right now. Join from the overlay to see everyone’s EXP.</p>
        </div>
        <Button disabled={!!m.currentQueueId} title={m.currentQueueId ? 'Leave your room or queue first' : undefined} onClick={() => setCreating('room')}><MushroomHouse size={16} /> New room</Button>
        {soon
          ? <button type="button" class="btn-soon" aria-disabled="true" title={QUEUES_SOON} onClick={() => toast(QUEUES_SOON)}>New queue <span class="soon">Soon</span></button>
          : <Button kind="outlined" disabled={!!m.currentQueueId} onClick={() => setCreating('queue')}>New queue</Button>}
      </div>
      <div class="ph__tools">
        <label class="search"><Icon name="search" small /><input type="search" aria-label="Search map, channel, room or leader" placeholder="Search by room, map or host" value={q}
          onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); }} /></label>
        {(['all', 'open-slot', ...(soon && !all.some((x) => !x.room) ? [] : ['rooms']), 'subscribed'] as Filter[]).map((f) => (
          <button type="button" class={`filter${filter === f ? ' on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'rooms' ? 'Rooms' : f === 'open-slot' ? 'Has space' : 'Following'}
          </button>
        ))}
      </div>
      <section class="list">
        {list.length === 0 && <div class="list__empty">{all.length ? 'Nothing matches.' : 'Nothing open yet. Start a room!'}</div>}
        {list.map((x) => <QueueRow key={x.id} q={x} subscribed={m.subscriptions.includes(x.id)} mine={m.currentQueueId === x.id} />)}
      </section>
      <p class="small muted ph__foot">{soon ? 'Training queues (spots and a waiting line) are coming soon. ' : ''}The list updates live. Rooms with no activity for 2 hours close by themselves.</p>
      {creating && <NewQueueDialog lobby={all} startRoom={creating === 'room'} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); if (overlaySupported()) void openOverlayWindow(); go(`/q/${id}`); }} />}
    </main>
  );
}

function QueueRow({ q, subscribed, mine }: { q: QueueSummary; subscribed: boolean; mine: boolean }) {
  if (q.room) {
    const full = roomFull(q);
    return (
      <div class="qrow qrow--room">
        <span class="qrow__ch qrow__ch--room">{q.channel ? `Ch ${q.channel}` : <MushroomHouse size={22} />}</span>
        <a class="qrow__main" href={`/q/${q.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
          <div class="qrow__name ellipsis"><span class="room-tag"><MushroomHouse size={11} />Room</span>{q.room.name}</div>
          <div class="qrow__meta ellipsis">{[q.mapName, `host ${q.leaderIgn}`].filter(Boolean).join(' · ')}</div>
        </a>
        <div class="qrow__slots">
          {roomCount(q)}
          {q.room.size && <div class="bar bar--room"><span style={{ width: `${Math.min(100, (100 * roomHere(q)) / q.room.size)}%` }} /></div>}
        </div>
        <div class="qrow__wait">No line</div>
        {mine
          ? <Button kind="outlined" href={`/q/${q.id}`}>Open</Button>
          : <Button disabled={full} title="Walk in and open the overlay on top of the game" onClick={() => { if (overlaySupported()) void openOverlayWindow(); go(`/q/${q.id}?join=1`); }}>{full ? 'Full' : 'Join'}</Button>}
      </div>
    );
  }
  return (
    <div class="qrow">
      <span class="qrow__ch">Ch {q.channel}</span>
      <a class="qrow__main" href={`/q/${q.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
        <div class="qrow__name ellipsis">{q.mapName}{q.status === 'paused' && <span class="chip chip--status-paused" style={{ marginLeft: '8px' }}>Paused</span>}</div>
        <div class="qrow__meta ellipsis">Led by {q.leaderIgn}</div>
      </a>
      <div class="qrow__slots">
        {q.party}/{q.slots} spots filled
        <div class="bar"><span style={{ width: `${(100 * q.party) / Math.max(1, q.slots)}%` }} /></div>
      </div>
      <div class="qrow__wait">{q.waiting} waiting</div>
      {mine
        ? <Button kind="outlined" href={`/q/${q.id}`}>Open</Button>
        : <Button title="Joins the line and opens the overlay on top of the game" onClick={() => { if (overlaySupported()) void openOverlayWindow(); go(`/q/${q.id}${(q.types?.length ?? 0) > 1 ? '' : '?join=1'}`); }}>Join</Button>}
      <IconButton icon={subscribed ? 'bell-on' : 'bell'} on={subscribed} label={subscribed ? `Unsubscribe from ${q.mapName} Ch ${q.channel}` : `Subscribe to ${q.mapName} Ch ${q.channel} for fill pings`} onClick={() => void setSubscribed(q.id, !subscribed)} />
    </div>
  );
}

/** "You left X after 20 min away" and Rejoin, while that room is still open. */
function LeftRoomCard() {
  const l = leftRoom.value;
  if (!l) return null;
  const q = lobby.value.get(l.id);
  const open = q?.status === 'open';
  return (
    <div class="your-queue your-queue--left">
      <div class="grow">
        <div style={{ fontWeight: 500 }}>You left the room “{l.name}” after {l.away === 60 ? '1 hour' : `${l.away} min`} away</div>
        <div class="small muted">{open ? `Still open · ${roomCount(q!)}` : 'That room has closed.'}</div>
      </div>
      {open && <Button disabled={roomFull(q!)} onClick={() => { setLeftRoom(null); if (overlaySupported()) void openOverlayWindow(); go(`/q/${l.id}?join=1`); }}>{roomFull(q!) ? 'Full' : 'Rejoin'}</Button>}
      <IconButton icon="close" label="Dismiss" onClick={() => setLeftRoom(null)} />
    </div>
  );
}
