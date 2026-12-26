// The web home page: a launcher for the overlay, which is where players play from.
// A short list of open rooms sits underneath; the full list lives at /queues.
import {useEffect} from 'preact/hooks';
import {
  openOverlayWindow,
  overlayOpen,
  overlaySupported,
} from '../lib/overlay_window';
import {lobby, me, roomCount, useLobbyFeed} from '../lib/store';
import {Button} from '../ui/kit';
import {MushroomHouse} from '../ui/brand';
import {HeroArt} from './account';
import {go} from './router';
import {isPhone} from '../lib/platform';

export function Home() {
  useEffect(() => useLobbyFeed(), []);
  const account = me.value!;
  const open = overlayOpen.value;
  const supported = overlaySupported();
  const mine = account.currentQueueId
    ? lobby.value.get(account.currentQueueId)
    : undefined;
  const rooms = [...lobby.value.values()]
    .filter(x => x.status === 'open')
    .sort((a, b) => (b.room ? 1 : 0) - (a.room ? 1 : 0))
    .slice(0, 4);
  const roomList = (
    <section class="list home__list" aria-label="Open rooms">
      <div class="list__head">
        <b>Open now</b>
        <span class="grow" />
        <span class="muted small">join from the overlay</span>
      </div>
      {rooms.length === 0 && (
        <div class="list__empty">
          Nothing open right now. Start a room from the overlay.
        </div>
      )}
      {rooms.map(x => (
        <a
          class="prow"
          key={x.id}
          href={`/q/${x.id}`}
          onClick={e => {
            e.preventDefault();
            go(`/q/${x.id}`);
          }}
        >
          {x.room ? (
            <MushroomHouse size={20} />
          ) : (
            <span class="prow__ch">{`Ch ${x.channel}`}</span>
          )}
          <b class="prow__name">{x.room ? x.room.name : x.mapName}</b>
          <span class="prow__host">{`★ ${x.leaderIgn}`}</span>
          <span class="grow" />
          <span class="prow__n">
            {x.room ? roomCount(x) : `${x.party}/${x.slots} spots`}
          </span>
          <span class="prow__go">Open →</span>
        </a>
      ))}
    </section>
  );
  // On a phone there's no game to put an overlay over: the overlay view (made for a phone) is one tap away.
  if (isPhone())
    return (
      <main class="hero hero--home hero--phone">
        <div class="hero__text">
          <h1 class="hero__h1 hero__h1--md">{`Welcome back, ${account.profile!.ign}`}</h1>
          <a class="home__ovcard" href="/overlay">
            <span class="grow">
              <b>Overlay view</b>
              <span>Your EXP and your room, live, made for a phone</span>
            </span>
            <span class="home__ovgo">Open →</span>
          </a>
          {mine && (
            <p class="hero__note">
              {mine.room ? 'You’re in the room ' : 'You’re in '}
              <a href={`/q/${mine.id}`}>
                {mine.room
                  ? `“${mine.room.name}”`
                  : `${mine.mapName} · Ch ${mine.channel}`}
              </a>
            </p>
          )}
          {roomList}
          <nav class="home__links" aria-label="More">
            <a href="/m">Maps →</a>
            <a href={`/p/${encodeURIComponent(account.profile!.ign)}`}>
              My sessions →
            </a>
          </nav>
        </div>
      </main>
    );
  return (
    <main class="hero hero--home">
      <div class="hero__text">
        <span class="hero__hi">{`Welcome back, ${account.profile!.ign}`}</span>
        <h1 class="hero__h1 hero__h1--md">
          {open ? 'Your overlay is open.' : 'Your overlay is ready.'}
        </h1>
        <p class="hero__lead">
          {open
            ? 'Put it over the game and track your EXP. Keep this tab open: closing it closes the overlay too.'
            : 'Open it, put it over the game, and track your EXP. Keep this tab open while you play: closing it closes the overlay too.'}
        </p>
        <div class="hero__cta">
          <Button
            icon="expand"
            class="btn-big"
            onClick={() => void openOverlayWindow()}
          >
            {open ? 'Show the overlay' : 'Open the overlay'}
          </Button>
          <span class="hero__fine">
            {supported
              ? 'Play the game in windowed or borderless mode.'
              : 'Use Chrome or Edge so it stays on top of the game.'}
          </span>
        </div>
        {mine && (
          <p class="hero__note">
            {mine.room ? 'You’re in the room ' : 'You’re in '}
            <a href={`/q/${mine.id}`}>
              {mine.room
                ? `“${mine.room.name}”`
                : `${mine.mapName} · Ch ${mine.channel}`}
            </a>
          </p>
        )}
        <PhoneSteps />
        {roomList}
      </div>
      <HeroArt small />
    </main>
  );
}

/** How to see your EXP on your phone, in three real screenshots (the code itself is in the overlay). */
function PhoneSteps() {
  const step = (number: number, source: string, text: string) => (
    <figure class="phs__step">
      <span class="phs__pic">
        <img src={source} alt="" loading="lazy" />
      </span>
      <figcaption>
        <b>{number}</b>
        {` ${text}`}
      </figcaption>
    </figure>
  );
  return (
    <section class="phs" aria-label="Your EXP on your phone">
      <b class="phs__h">Your EXP on your phone, live</b>
      <div class="phs__row">
        {step(1, '/img/phone-step1.png', 'Track in the overlay')}
        <span class="phs__arr" aria-hidden="true">
          →
        </span>
        {step(
          2,
          '/img/phone-step2.png',
          'Tap “See this on your phone” and scan the code',
        )}
        <span class="phs__arr" aria-hidden="true">
          →
        </span>
        {step(3, '/img/phone-step3.png', 'Your card, live on your phone')}
      </div>
    </section>
  );
}
