// The web home page: a launcher for the overlay, which is where players should play from.
// The full queue list lives at /queues, behind a small link at the bottom.
import { useEffect } from 'preact/hooks';
import { openOverlayWindow, overlayOpen, overlaySupported } from '../lib/overlayWindow';
import { lobby, me, useLobbyFeed } from '../lib/store';
import { Button, Icon } from '../ui/kit';
import { GuideLinks } from './GuidePage';

export function Home() {
  useEffect(() => useLobbyFeed(), []);
  const m = me.value!;
  const open = overlayOpen.value;
  const supported = overlaySupported();
  const mine = m.currentQueueId ? lobby.value.get(m.currentQueueId) : undefined;
  const openCount = [...lobby.value.values()].filter((x) => x.status === 'open').length;
  return (
    <div class="page page--narrow home">
      <div class="home__card">
        <div class="home__icon"><Icon name="expand" /></div>
        {open ? (
          <>
            <h1 class="home__title">The overlay is open</h1>
            <p class="home__lead">Join a queue, see your place and get called from the small window on top of the game. You can minimize this tab.</p>
            <Button kind="outlined" onClick={() => void openOverlayWindow()}>Show the overlay</Button>
          </>
        ) : (
          <>
            <h1 class="home__title">Play from the overlay</h1>
            <p class="home__lead">A small window that stays on top of the game. Join queues, see your place in line, get called and run your party without alt-tabbing.</p>
            <Button you icon="expand" class="home__cta" onClick={() => void openOverlayWindow()}>Open overlay</Button>
            {!supported && <p class="small home__note">For it to stay on top of the game, open this site in <b>Chrome or Edge</b> on your gaming PC.</p>}
            <p class="small home__note">Play the game in windowed or borderless mode.</p>
          </>
        )}
        <div class="home__status small">
          {mine ? <>{mine.room ? 'You’re in a room' : 'You’re in a queue'}: <b>{mine.room ? mine.room.name : `${mine.mapName} · Ch ${mine.channel}`}</b></> : m.currentQueueId ? 'You’re in a queue.' : `${openCount} open ${openCount === 1 ? 'queue' : 'queues'} right now`}
        </div>
      </div>
      <GuideLinks />
      <p class="small muted home__alt">
        Can’t use the overlay? <a href="/queues">Browse queues in the browser</a>
        {m.currentQueueId && <> · <a href={`/q/${m.currentQueueId}`}>open your queue here</a></>}
      </p>
    </div>
  );
}
