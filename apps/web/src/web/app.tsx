import {signal} from '@preact/signals';
import {useEffect, useState} from 'preact/hooks';
import {
  acceptFill,
  accounts,
  alerts,
  choosing,
  dismissAlert,
  loadMe,
  me,
  queueId,
  reconnecting,
  snack,
  switchCharacter,
  toast,
  type Alert,
} from '../lib/store';
import {AccountPicker, Button, Countdown, Dialog, LangToggle} from '../ui/kit';
import {lang, setLang} from '../lib/i18n';
import {JoinWithLink, ProfileForm, SignIn} from './account';
import {Admin} from './admin';
import {Home} from './home';
import {QueuePage} from './queue';
import {go, onLink, path} from './router';
import {MushroomHouse, Wordmark} from '../ui/brand';
import {updateReady} from '../lib/version';
import {isPhone, setFullSite} from '../lib/platform';
import {ReportPage} from './report';
import {PartyPage} from './party';
import {MapPage, MapsIndex} from './maps';
import {PlayerPage} from './player';
import {SiteSearch} from './search';
import {openOverlayWindow, overlayOpen} from '../lib/overlay_window';

// Phones open what they ask for: partyquest.gg is the website, /overlay the overlay view (the two link
// to each other). The old "full website" choice isn't needed any more.
try {
  localStorage.removeItem('tq.fullSite');
} catch {
  /* private mode */
}

export function App() {
  useEffect(() => {
    document.addEventListener('click', onLink);
    return () => document.removeEventListener('click', onLink);
  }, []);
  const account = me.value;
  // A signed-in player who opens a group link just lands in the lobby.
  useEffect(() => {
    if (account && path.value.startsWith('/join/')) {
      history.replaceState(null, '', '/');
      path.value = '/';
    }
  }, [account, path.value]);
  if (account === undefined)
    return (
      <div class="empty">
        {reconnecting.value
          ? 'Reconnecting… you’re still signed in.'
          : 'Loading…'}
      </div>
    );
  // The guides were taken down: old links land on the home page.
  if (path.value === '/guide' || path.value.startsWith('/guide/')) {
    go('/');
    return null;
  }
  // A session's report is open to anyone with the link.
  const reportId = path.value.match(/^\/s\/([A-Za-z0-9_-]{6,20})$/)?.[1];
  if (reportId)
    return (
      <>
        <TopBar />
        <ReportPage id={reportId} />
        <Snack />
      </>
    );
  // A party log, open to anyone with the link too.
  const partyId = path.value.match(/^\/party\/([A-Za-z0-9_-]{6,20})$/)?.[1];
  if (partyId)
    return (
      <>
        <TopBar />
        <PartyPage id={partyId} />
        <Snack />
      </>
    );
  // Maps and players: open to everyone too.
  if (path.value === '/m')
    return (
      <>
        <TopBar />
        <MapsIndex />
        <Snack />
      </>
    );
  const mapSlug = path.value.match(/^\/m\/([a-z0-9-]{2,80})$/)?.[1];
  if (mapSlug)
    return (
      <>
        <TopBar />
        <MapPage id={mapSlug} />
        <Snack />
      </>
    );
  const playerName = path.value.match(/^\/p\/([^/]{2,40})$/)?.[1];
  if (playerName)
    return (
      <>
        <TopBar />
        <PlayerPage ign={decodeURIComponent(playerName)} />
        <Snack />
      </>
    );
  const joinTok = path.value.match(/^\/join\/([a-z0-9]{10,40})$/)?.[1];
  const expired =
    new URLSearchParams(location.search).get('link') === 'expired';
  if (landing.value)
    return (
      <>
        <OpenOverlayLanding />
        <Snack />
      </>
    );
  if (account === null)
    return (
      <>
        {joinTok ? (
          <JoinWithLink token={joinTok} />
        ) : (
          <SignIn
            note={
              expired
                ? 'That sign-in link has expired or was already used. In Discord, use /status to get a new one.'
                : undefined
            }
          />
        )}
        <Snack />
      </>
    );
  if (choosing.value && accounts.value.length > 1)
    return (
      <>
        <TopBar />
        <div class="page">
          <AccountPicker />
        </div>
        <Snack />
      </>
    );
  if (!account.profile)
    return (
      <>
        <TopBar />
        <ProfileForm first />
        <Snack />
      </>
    );

  const currentPath = path.value;
  const match = currentPath.match(/^\/q\/([a-z0-9]+)$/);
  let page;
  if (match) page = <QueuePage id={match[1]} />;
  else if (currentPath === '/profile')
    page = (
      <>
        <TopBar />
        <ProfileForm />
      </>
    );
  else if (currentPath === '/admin' && account.admin)
    page = (
      <>
        <TopBar />
        <Admin />
      </>
    );
  else if (currentPath === '/queues') {
    go('/');
    return null;
  } // Find a party is gone: rooms are on the home page and in the overlay
  else
    page = (
      <>
        <TopBar />
        <Home />
      </>
    );
  return (
    <>
      {page}
      <Alerts />
      <Snack />
    </>
  );
}

/**
 * The site's top bar: the name on the left, a few quiet links on the right. Signed out, just Maps
 * and language. On a phone the links move into a menu (☰), so the bar always fits the screen.
 */
export function SiteNav({home}: {home?: boolean} = {}) {
  const account = me.value;
  const [choose, setChoose] = useState(false);
  const [menu, setMenu] = useState(false);
  const currentPath = path.value;
  // Close the menu when the page changes.
  useEffect(() => setMenu(false), [currentPath]);
  const mine = account?.profile
    ? `/p/${encodeURIComponent(account.profile.ign)}`
    : '';
  const isVietnamese = lang.value === 'vi';
  return (
    <>
      <header class="nav">
        <a href="/" class="nav-brand" aria-label="partyquest.gg home">
          <MushroomHouse size={26} />
          <Wordmark />
        </a>
        <span class="grow" />
        <span class="nav-mobile">
          {account?.profile && (
            <a
              class="nav-me"
              href="/profile"
              title="Your profile"
              aria-label="Your profile"
            >
              <span class="avatar">{account.profile.ign[0]}</span>
            </a>
          )}
          <button
            type="button"
            class={`nav-menu${menu ? ' is-open' : ''}`}
            aria-label={menu ? 'Close the menu' : 'Menu'}
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            <span class="nav-menu-lines" />
          </button>
        </span>
        <nav class="nav-links">
          <SiteSearch />
          {account?.admin && (
            <a
              href="/admin"
              class={path.value === '/admin' ? 'is-selected' : ''}
            >
              Admin
            </a>
          )}
          <a href="/m" class={path.value.startsWith('/m') ? 'is-selected' : ''}>
            Maps
          </a>
          {account?.profile && (
            <a
              href={`/p/${encodeURIComponent(account.profile.ign)}`}
              class={
                path.value.toLowerCase() ===
                `/p/${account.profile.ign.toLowerCase()}`
                  ? 'is-selected'
                  : ''
              }
            >
              My sessions
            </a>
          )}
          {accounts.value.length > 1 && (
            <button type="button" class="nav-button" onClick={switchCharacter}>
              Switch character
            </button>
          )}
          <LangToggle class="nav-button" />
          {account?.profile && (!home || isPhone()) && (
            <OverlayButton onChoose={() => setChoose(true)} />
          )}
          {account?.profile && (
            <a class="nav-me" href="/profile" title="Your profile">
              <span class="avatar">{account.profile.ign[0]}</span>
              <span>{account.profile.ign}</span>
            </a>
          )}
        </nav>
      </header>
      {menu && (
        <>
          <div class="nav-dim" onClick={() => setMenu(false)} />
          <nav class="nav-sheet" aria-label="Menu">
            <SiteSearch class="search-sheet" />
            {account?.profile && (
              <button
                type="button"
                class="nav-item nav-item-gold"
                onClick={() => {
                  setMenu(false);
                  if (isPhone()) setFullSite(false);
                  else if (account.overlayDownloadUrl) setChoose(true);
                  else void openOverlayWindow();
                }}
              >
                {isPhone()
                  ? 'Overlay view'
                  : overlayOpen.value
                    ? 'Overlay open'
                    : 'Open overlay'}
                <small class="nav-item-detail">
                  {isPhone() ? 'made for a phone' : 'on top of the game'}
                </small>
              </button>
            )}
            {account?.profile && <hr />}
            <a
              class={`nav-item${currentPath.startsWith('/m') ? ' is-selected' : ''}`}
              href="/m"
            >
              Maps
            </a>
            {account?.profile && (
              <a
                class={`nav-item${currentPath.toLowerCase() === mine.toLowerCase() ? ' is-selected' : ''}`}
                href={mine}
              >
                My sessions
              </a>
            )}
            {account?.admin && (
              <a
                class={`nav-item${currentPath === '/admin' ? ' is-selected' : ''}`}
                href="/admin"
              >
                Admin
              </a>
            )}
            <hr />
            {account?.profile && (
              <a
                class={`nav-item nav-item-me${currentPath === '/profile' ? ' is-selected' : ''}`}
                href="/profile"
              >
                <span class="avatar">{account.profile.ign[0]}</span>
                <span>
                  {account.profile.ign}
                  <small class="nav-item-detail">Your profile</small>
                </span>
              </a>
            )}
            {accounts.value.length > 1 && (
              <button
                type="button"
                class="nav-item"
                onClick={() => {
                  setMenu(false);
                  switchCharacter();
                }}
              >
                Switch character
              </button>
            )}
            <button
              type="button"
              class="nav-item"
              data-notranslate
              onClick={() => setLang(isVietnamese ? 'en' : 'vi')}
            >
              {isVietnamese ? 'Language' : 'Language'}
              <small class="nav-item-detail">
                {isVietnamese ? 'Tiếng Việt' : 'English'}
              </small>
            </button>
          </nav>
        </>
      )}
      {updateReady.value && (
        <div class="update update-web" role="status">
          <span class="grow">
            <b class="update-title">New version of partyquest.gg</b> · reload to
            get it
          </span>
          <button
            class="button button-mini"
            type="button"
            onClick={() => location.reload()}
          >
            Reload now
          </button>
        </div>
      )}
      {choose && <OverlayChoice onClose={() => setChoose(false)} />}
    </>
  );
}
const TopBar = () => <SiteNav home={path.value === '/'} />;

function Snack() {
  const snackbar = snack.value;
  return snackbar ? (
    <div class="snack" role="status" key={snackbar.id}>
      <span>{snackbar.text}</span>
      {snackbar.action && (
        <button
          class="snack-action"
          type="button"
          onClick={() => snackbar.action?.run()}
        >
          {snackbar.action.label}
        </button>
      )}
    </div>
  ) : null;
}

/** Calls and fill pings from any queue, shown wherever the player is in the app. */
function Alerts() {
  const list = alerts.value.filter(
    a =>
      a.note.k === 'nudge' ||
      a.note.k === 'fill_ping' ||
      a.note.k === 'channel' ||
      a.note.k === 'closed' ||
      a.note.k === 'removed' ||
      (a.note.k === 'added' && queueId.value !== a.note.queueId) ||
      (a.note.k === 'called' && queueId.value !== a.note.queueId),
  );
  if (!list.length) return null;
  return (
    <div class="alerts">
      {list.map(a => (
        <AlertCard key={a.id} a={a} />
      ))}
    </div>
  );
}

function AlertCard({a}: {a: Alert}) {
  const note = a.note;
  const where =
    'room' in note && note.room
      ? `the room “${note.room}”`
      : 'channel' in note
        ? `Ch ${note.channel} · ${note.mapName}`
        : '';
  if (note.k === 'fill_ping') {
    if (note.expiresAt < Date.now()) return null;
    return (
      <div class="alert alert-ping" role="alert">
        <div class="banner-eyebrow">
          Fill needed · <Countdown until={note.expiresAt} now={Date.now} />
        </div>
        <div style={{fontSize: '16px', fontWeight: 500, margin: '4px 0 12px'}}>
          {where} · {note.slotTag}
        </div>
        <div class="button-row">
          <Button
            onClick={() => {
              acceptFill(a);
              go(`/q/${note.queueId}`);
            }}
          >
            Accept
          </Button>
          <Button kind="outlined" onClick={() => dismissAlert(a.id)}>
            Pass
          </Button>
        </div>
      </div>
    );
  }
  const text =
    note.k === 'called'
      ? `You’re up: ${where} · ${note.slotTag}`
      : note.k === 'channel'
        ? `Your queue moved to Ch ${note.channel} (${note.mapName})`
        : note.k === 'closed'
          ? note.room
            ? `The room “${note.room}” was closed by the host`
            : `${where} was closed by the leader`
          : note.k === 'nudge'
            ? `${note.leaderIgn} is pinging you: ${note.called ? `you’re called to ${note.called}` : note.pos ? `you’re #${note.pos} in line` : ''} · ${where}`
            : note.k === 'removed'
              ? note.room && note.away
                ? `You left the room “${note.room}” after ${note.away === 60 ? '1 hour' : `${note.away} min`} away`
                : `You were removed from ${where}`
              : note.k === 'added'
                ? note.colead
                  ? `${note.leaderIgn} made you a co-leader: ${where}`
                  : `${note.leaderIgn} added you to the line: ${where}`
                : '';
  return (
    <div class="alert" role="alert">
      <div style={{fontSize: '16px', fontWeight: 500, marginBottom: '12px'}}>
        {text}
      </div>
      <div class="button-row">
        {note.k === 'added' && (
          <Button
            onClick={() => {
              dismissAlert(a.id);
              go(`/q/${note.queueId}`);
            }}
          >
            Open
          </Button>
        )}
        {note.k === 'called' && (
          <Button
            you
            onClick={() => {
              dismissAlert(a.id);
              go(`/q/${note.queueId}`);
            }}
          >
            Open
          </Button>
        )}
        <Button kind="outlined" onClick={() => dismissAlert(a.id)}>
          OK
        </Button>
      </div>
    </div>
  );
}

/** The main way to use the app: a small window on top of the game. */
function OverlayButton({onChoose}: {onChoose?: () => void}) {
  const account = me.value;
  const open = overlayOpen.value;
  if (isPhone())
    return (
      <Button
        kind="outlined"
        icon="expand"
        class="nav-overlay"
        onClick={() => setFullSite(false)}
        title="The overlay’s view, made for a phone screen"
      >
        Overlay view
      </Button>
    );
  return (
    <Button
      kind="outlined"
      icon="expand"
      class="nav-overlay"
      onClick={() =>
        account?.overlayDownloadUrl && onChoose
          ? onChoose()
          : void openOverlayWindow()
      }
      title="Track your EXP and train with others in a small window on top of the game"
    >
      {open ? 'Overlay open' : 'Open overlay'}
    </Button>
  );
}

/** Two ways to see the queue over the game: in the browser (no install) or the desktop app. */
function OverlayChoice({onClose}: {onClose: () => void}) {
  const url = me.value?.overlayDownloadUrl;
  const openBrowser = () => {
    void openOverlayWindow();
    onClose();
  };
  return (
    <Dialog
      title="Show the overlay over the game"
      onClose={onClose}
      actions={
        <Button kind="text" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div class="choice">
        <div class="choice-head">
          <b>In your browser</b>
          <span class="chip">No install</span>
        </div>
        <p class="small muted">
          Opens a small window that stays on top of the game (Chrome and Edge;
          other browsers get a normal window). It’s solid, not see-through, and
          has no global hotkeys.
        </p>
        <Button onClick={openBrowser}>Open browser overlay</Button>
      </div>
      <div class="choice">
        <div class="choice-head">
          <b>Desktop app (Windows)</b>
          <span class="chip chip-tag">Best over the game</span>
        </div>
        <p class="small muted">
          See-through over the game, global hotkeys (Alt+Shift+Q to show or
          hide, Alt+Shift+C for click-through), and alerts even when hidden.
          Installs once.
        </p>
        {url ? (
          <Button kind="outlined" href={url}>
            Download for Windows
          </Button>
        ) : (
          <p class="small muted">
            The download link isn’t set up yet. Ask your admin.
          </p>
        )}
      </div>
      <p class="small muted">
        Either way, play the game in windowed or borderless mode. The overlay
        never reads or touches the game.
      </p>
    </Dialog>
  );
}

/** Opened from Discord's pinned "Open the overlay": one button, then the overlay asks for the IGN itself. */
const landing = signal(
  new URLSearchParams(location.search).get('open') === 'overlay',
);
function leaveLanding() {
  landing.value = false;
  history.replaceState(null, '', '/');
}
function OpenOverlayLanding() {
  const [opened, setOpened] = useState(false);
  const open = async () => {
    const ok = await openOverlayWindow();
    if (!ok) {
      toast(
        'Your browser blocked the overlay window. Try again, or allow pop-ups for this site.',
      );
      return;
    }
    setOpened(true);
    // The overlay signs them in (same site, same cookies): follow along here.
    const tick = async () => {
      try {
        await loadMe();
      } catch {
        /* not yet */
      }
      if (me.value?.profile) leaveLanding();
      else setTimeout(() => void tick(), 2500);
    };
    setTimeout(() => void tick(), 2500);
  };
  return (
    <div class="site">
      <SiteNav />
      <div class="center-card">
        <MushroomHouse size={56} />
        <h1 class="hero-h1 hero-h1-small">
          <Wordmark />
        </h1>
        <p class="brand-slogan">
          Hang out, <em class="brand-slogan-highlight">train together.</em>
        </p>
        <p class="muted">
          {opened
            ? 'The overlay is open. Enter your IGN there if it asks, then keep it on top of the game.'
            : 'Opens a small window that stays on top of the game.'}
        </p>
        <Button icon="expand" class="button-big" onClick={() => void open()}>
          {opened ? 'Open it again' : 'Open the overlay'}
        </Button>
        <button class="link-style small" type="button" onClick={leaveLanding}>
          Use the website instead
        </button>
      </div>
    </div>
  );
}
