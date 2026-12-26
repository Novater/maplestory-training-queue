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
    <section class="list home-list" aria-label="Open rooms">
      <div class="list-head">
        <b>Open now</b>
        <span class="grow" />
        <span class="muted small">join from the overlay</span>
      </div>
      {rooms.length === 0 && (
        <div class="list-empty">
          Nothing open right now. Start a room from the overlay.
        </div>
      )}
      {rooms.map(x => (
        <a
          class="player-row"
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
            <span class="player-row-chip">{`Ch ${x.channel}`}</span>
          )}
          <b class="player-row-name">{x.room ? x.room.name : x.mapName}</b>
          <span class="player-row-host">{`★ ${x.leaderIgn}`}</span>
          <span class="grow" />
          <span class="player-row-count">
            {x.room ? roomCount(x) : `${x.party}/${x.slots} spots`}
          </span>
          <span class="player-row-go">Open →</span>
        </a>
      ))}
    </section>
  );
  // On a phone there's no game to put an overlay over: the overlay view (made for a phone) is one tap away.
  if (isPhone())
    return (
      <main class="hero hero-home hero-phone">
        <div class="hero-text">
          <h1 class="hero-h1 hero-h1-medium">{`Welcome back, ${account.profile!.ign}`}</h1>
          <a class="home-overlay-card" href="/overlay">
            <span class="grow">
              <b class="home-overlay-card-title">Overlay view</b>
              <span class="home-overlay-card-text">
                Your EXP and your room, live, made for a phone
              </span>
            </span>
            <span class="home-overlay-open">Open →</span>
          </a>
          {mine && (
            <p class="hero-note">
              {mine.room ? 'You’re in the room ' : 'You’re in '}
              <a href={`/q/${mine.id}`}>
                {mine.room
                  ? `“${mine.room.name}”`
                  : `${mine.mapName} · Ch ${mine.channel}`}
              </a>
            </p>
          )}
          {roomList}
          <nav class="home-links" aria-label="More">
            <a href="/m">Maps →</a>
            <a href={`/p/${encodeURIComponent(account.profile!.ign)}`}>
              My sessions →
            </a>
          </nav>
        </div>
      </main>
    );
  return (
    <main class="hero hero-home">
      <div class="hero-text">
        <span class="hero-high">{`Welcome back, ${account.profile!.ign}`}</span>
        <h1 class="hero-h1 hero-h1-medium">
          {open ? 'Your overlay is open.' : 'Your overlay is ready.'}
        </h1>
        <p class="hero-lead">
          {open
            ? 'Put it over the game and track your EXP. Keep this tab open: closing it closes the overlay too.'
            : 'Open it, put it over the game, and track your EXP. Keep this tab open while you play: closing it closes the overlay too.'}
        </p>
        <div class="hero-action">
          <Button
            icon="expand"
            class="button-big"
            onClick={() => void openOverlayWindow()}
          >
            {open ? 'Show the overlay' : 'Open the overlay'}
          </Button>
          <span class="hero-fine">
            {supported
              ? 'Play the game in windowed or borderless mode.'
              : 'Use Chrome or Edge so it stays on top of the game.'}
          </span>
        </div>
        {mine && (
          <p class="hero-note">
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
    <figure class="phone-steps-step">
      <span class="phone-steps-pic">
        <img src={source} alt="" loading="lazy" />
      </span>
      <figcaption>
        <b class="phone-steps-number">{number}</b>
        {` ${text}`}
      </figcaption>
    </figure>
  );
  return (
    <section class="phone-steps" aria-label="Your EXP on your phone">
      <b class="phone-steps-header">Your EXP on your phone, live</b>
      <div class="phone-steps-row">
        {step(1, '/img/phone-step1.png', 'Track in the overlay')}
        <span class="phone-steps-arrow" aria-hidden="true">
          →
        </span>
        {step(
          2,
          '/img/phone-step2.png',
          'Tap “See this on your phone” and scan the code',
        )}
        <span class="phone-steps-arrow" aria-hidden="true">
          →
        </span>
        {step(3, '/img/phone-step3.png', 'Your card, live on your phone')}
      </div>
    </section>
  );
}
