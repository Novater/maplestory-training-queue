import type { QueueSummary } from '@tq/protocol';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { leftRoom, lobby, me, roomCount, roomFull, roomHere, setLeftRoom, setSubscribed, useLobbyFeed } from '../lib/store';
import { Button, Icon, IconButton, TextField } from '../ui/kit';
import { openOverlayWindow, overlayOpen, overlaySupported } from '../lib/overlayWindow';
import { NewQueueDialog } from '../ui/shared';
import { MushroomHouse } from '../ui/brand';
import { go } from './router';

type Filter = 'all' | 'rooms' | 'open-slot' | 'subscribed';

export function Lobby() {
  useEffect(() => useLobbyFeed(), []);
  const [creating, setCreating] = useState<false | 'queue' | 'room'>(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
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
  const subscribed = all.filter((x) => m.subscriptions.includes(x.id));

  return (
    <div class="page">
      <OverlayHero />
      {!m.currentQueueId && <LeftRoomCard />}
      {m.currentQueueId && (
        <div class="your-queue">
          <div class="grow">
            <div style={{ fontWeight: 500 }}>{mine?.room ? `Your room: ${mine.room.name}` : `Your queue${mine ? `: ${mine.mapName} · Ch ${mine.channel}` : ''}`}</div>
            <div class="small muted">You can be in one queue or room at a time.</div>
          </div>
          <Button you href={`/q/${m.currentQueueId}`}>Open</Button>
        </div>
      )}
      <div class="lobby-grid">
        <div class="stack">
          <div class="card card__pad stack" style={{ gap: '12px' }}>
            <div>
              <h2 class="section-title">Start something</h2>
              <p class="small muted">A <b>queue</b> has spots and a waiting line. A <b>room</b> has no line: anyone can walk in and train together.</p>
            </div>
            {m.currentQueueId ? (() => {
              // In a queue already: say which one and how to get to it, not just a greyed-out button.
              const q = lobby.value.get(m.currentQueueId!);
              return (
                <div class="stack" style={{ gap: '6px' }}>
                  <p class="small">{q ? `You’re in ${q.room ? `the room “${q.room.name}”` : `${q.mapName} · Ch ${q.channel}`}${q.leaderIgn === m.profile?.ign ? ' (you lead it)' : ''}.` : 'You’re in a queue already.'} Close or leave it to open a new one.</p>
                  <Button icon="arrow" onClick={() => go(`/q/${m.currentQueueId}`)}>Open it</Button>
                </div>
              );
            })() : <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}><Button icon="plus" onClick={() => setCreating('queue')}>New queue</Button><Button kind="outlined" onClick={() => setCreating('room')}><MushroomHouse size={16} /> New room</Button></div>}
          </div>
          <div class="card">
            <div class="card__head"><h2>Subscribed</h2></div>
            <p class="small muted" style={{ padding: '0 16px 8px' }}>You get a ping when these leaders need someone to fill a spot.</p>
            {subscribed.length === 0 && <p class="small muted" style={{ padding: '0 16px 16px' }}>Tap the bell on a queue to follow it without joining.</p>}
            {subscribed.map((x) => (
              <div class="row" style={{ padding: '4px 4px 4px 16px', borderTop: '1px solid rgba(0,0,0,.08)' }}>
                <span class="grow ellipsis">{x.mapName} · Ch {x.channel}</span>
                <Button kind="text" onClick={() => void setSubscribed(x.id, false)}>Stop</Button>
              </div>
            ))}
          </div>
        </div>
        <div class="card">
          <div class="card__head" style={{ flexWrap: 'wrap' }}>
            <h2>Open now</h2>
            <IconButton icon={searching ? 'close' : 'search'} on={searching} label={searching ? 'Close search' : 'Search'} onClick={() => { if (searching) setQ(''); setSearching(!searching); }} />
            {(['all', 'rooms', 'open-slot', 'subscribed'] as const).map((f) => (
              <button type="button" class={`filter${filter === f ? ' on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'rooms' ? 'Rooms' : f === 'open-slot' ? 'Has open spot' : 'Subscribed'}
              </button>
            ))}
          </div>
          {searching && (
            <div class="wsbox">
              <Icon name="search" small />
              <input ref={(el) => { if (el && !el.dataset.f) { el.dataset.f = '1'; el.focus(); } }} type="search" aria-label="Search map, channel, room or leader" placeholder="Map, channel, room or leader" value={q}
                onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Escape') { setSearching(false); setQ(''); } }} />
            </div>
          )}
          {list.length === 0 && <div class="empty">{all.length ? 'Nothing matches.' : 'Nothing open yet. Start a queue or a room!'}</div>}
          {list.map((x) => <QueueRow key={x.id} q={x} subscribed={m.subscriptions.includes(x.id)} mine={m.currentQueueId === x.id} />)}
        </div>
      </div>
      <p class="small muted" style={{ marginTop: '8px' }}>The list updates live. Queues with no activity for 2 hours drop off.</p>
      {creating && <NewQueueDialog lobby={all} startRoom={creating === 'room'} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); if (overlaySupported()) void openOverlayWindow(); go(`/q/${id}`); }} />}
    </div>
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

/** The overlay is the main way to use the app, so the lobby leads with it. */
function OverlayHero() {
  const open = overlayOpen.value;
  if (!overlaySupported()) {
    return (
      <div class="overlay-hero overlay-hero--muted">
        <div class="grow">
          <div class="overlay-hero__title">Play with the overlay</div>
          <div class="small muted">{/Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent) ? 'Safari can’t keep the overlay on top of the game. ' : 'This browser can’t keep the overlay on top of the game. '}Open this site in <b>Chrome or Edge</b> to get a small window that stays on top.</div>
        </div>
      </div>
    );
  }
  return (
    <div class={`overlay-hero${open ? ' overlay-hero--on' : ''}`}>
      <Icon name="expand" />
      <div class="grow">
        <div class="overlay-hero__title">{open ? 'The overlay is open' : 'Play with the overlay'}</div>
        <div class="small">{open
          ? 'Join a queue, see your place and get called right from the small window on top of the game. You can close this tab.'
          : 'Join queues and rooms, see your place and get called in a small window that stays on top of the game. Play in windowed or borderless mode.'}</div>
      </div>
      <Button you={!open} kind={open ? 'outlined' : 'contained'} onClick={() => void openOverlayWindow()}>{open ? 'Show overlay' : 'Open overlay'}</Button>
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
