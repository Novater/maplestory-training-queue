import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { acceptFill, accounts, alerts, choosing, dismissAlert, loadMe, me, queueId, reconnecting, snack, switchCharacter, toast, type Alert } from '../lib/store';
import { AccountPicker, Button, Countdown, Dialog, LangToggle } from '../ui/kit';
import { JoinWithLink, ProfileForm, SignIn } from './Account';
import { Admin } from './Admin';
import { Lobby } from './Lobby';
import { Home } from './Home';
import { QueuePage } from './Queue';
import { go, onLink, path } from './router';
import { MushroomHouse } from '../ui/brand';
import { updateReady } from '../lib/version';
import { isPhone, setFullSite, wantsFullSite } from '../lib/platform';
import { Guide, guideOpen, initGuide } from './Guide';
import { GuidePage } from './GuidePage';
import { openOverlayWindow, overlayOpen } from '../lib/overlayWindow';

// On a phone, the lobby and home open the overlay's view (it's made for a small screen),
// unless the player picked the full website.
if (isPhone() && !wantsFullSite() && (location.pathname === '/' || location.pathname === '/queues') && !location.search.includes('open=overlay')) location.replace('/overlay');

export function App() {
  const uid = me.value?.userId;
  useEffect(() => { if (uid) initGuide(uid); }, [uid]);
  useEffect(() => {
    document.addEventListener('click', onLink);
    return () => document.removeEventListener('click', onLink);
  }, []);
  const m = me.value;
  // A signed-in player who opens a group link just lands in the lobby.
  useEffect(() => { if (m && path.value.startsWith('/join/')) { history.replaceState(null, '', '/'); path.value = '/'; } }, [m, path.value]);
  if (m === undefined) return <div class="empty">{reconnecting.value ? 'Reconnecting… you’re still signed in.' : 'Loading…'}</div>;
  if (path.value === '/guide' || path.value.startsWith('/guide/')) return <>{m && <TopBar />}<GuidePage /><Snack /></>;
  const joinTok = path.value.match(/^\/join\/([a-z0-9]{10,40})$/)?.[1];
  const expired = new URLSearchParams(location.search).get('link') === 'expired';
  if (landing.value) return <><OpenOverlayLanding /><Snack /></>;
  if (m === null) return <>{joinTok ? <JoinWithLink token={joinTok} /> : <SignIn note={expired ? 'That sign-in link has expired or was already used. In Discord, use /status to get a new one.' : undefined} />}<Snack /></>;
  if (choosing.value && accounts.value.length > 1) return <><TopBar /><div class="page"><AccountPicker /></div><Snack /></>;
  if (!m.profile) return <><TopBar /><ProfileForm first /><Snack /></>;
  if (guideOpen.value) return <><TopBar /><Guide /><Snack /></>;

  const p = path.value;
  const q = p.match(/^\/q\/([a-z0-9]+)$/);
  let page;
  if (q) page = <QueuePage id={q[1]} />;
  else if (p === '/profile') page = <><TopBar /><ProfileForm /></>;
  else if (p === '/admin' && m.admin) page = <><TopBar /><Admin /></>;
  else if (p === '/queues') page = <><TopBar /><Lobby /></>;
  else page = <><TopBar /><Home /></>;
  return <>{page}<Alerts /><Snack /></>;
}

function TopBar() {
  const m = me.value!;
  const [choose, setChoose] = useState(false);
  return (
    <>
    <header class="appbar">
      <a href="/" class="appbar__title brand" style={{ color: '#fff', textDecoration: 'none', paddingLeft: '8px' }}><MushroomHouse size={22} /><span>Maya’s House</span><span class="brand__tag">Hang out, train together.</span></a>
      <span class="grow" />
      {m.admin && <Button kind="text" class="on-bar" href="/admin">Admin</Button>}
      <Button kind="text" class="on-bar" href="/guide">Guide</Button>
      {accounts.value.length > 1 && <Button kind="text" class="on-bar" onClick={switchCharacter}>Switch character</Button>}
      <LangToggle class="on-bar" />
      <OverlayButton onChoose={() => setChoose(true)} />
      {m.profile && (
        <a class="appbar__me" href="/profile" title="Your profile">
          <span class="avatar">{m.profile.ign[0]}</span>
          <span>{m.profile.ign}{m.profile.guild ? ` · ${m.profile.guild}` : ''}</span>
        </a>
      )}
    </header>
    {updateReady.value && <div class="upd upd--web" role="status"><span class="grow">Maya’s House was updated.</span><button class="b b--mini" type="button" onClick={() => location.reload()}>Reload</button></div>}
    {choose && <OverlayChoice onClose={() => setChoose(false)} />}
    </>
  );
}

function Snack() {
  const s = snack.value;
  return s ? <div class="snack" role="status" key={s.id}><span>{s.text}</span>{s.action && <button class="snack__act" type="button" onClick={() => s.action?.run()}>{s.action.label}</button>}</div> : null;
}

/** Calls and fill pings from any queue, shown wherever the player is in the app. */
function Alerts() {
  const list = alerts.value.filter((a) => a.note.k === 'nudge' || a.note.k === 'fill_ping' || a.note.k === 'channel' || a.note.k === 'closed' || a.note.k === 'removed' || (a.note.k === 'added' && queueId.value !== a.note.queueId) || (a.note.k === 'called' && queueId.value !== a.note.queueId));
  if (!list.length) return null;
  return <div class="alerts">{list.map((a) => <AlertCard key={a.id} a={a} />)}</div>;
}

function AlertCard({ a }: { a: Alert }) {
  const n = a.note;
  const where = 'room' in n && n.room ? `the room “${n.room}”` : 'channel' in n ? `Ch ${n.channel} · ${n.mapName}` : '';
  if (n.k === 'fill_ping') {
    if (n.expiresAt < Date.now()) return null;
    return (
      <div class="alert alert--ping" role="alert">
        <div class="banner__eyebrow">Fill needed · <Countdown until={n.expiresAt} now={Date.now} /></div>
        <div style={{ fontSize: '16px', fontWeight: 500, margin: '4px 0 12px' }}>{where} · {n.slotTag}</div>
        <div class="btn-row">
          <Button onClick={() => { acceptFill(a); go(`/q/${n.queueId}`); }}>Accept</Button>
          <Button kind="outlined" onClick={() => dismissAlert(a.id)}>Pass</Button>
        </div>
      </div>
    );
  }
  const text =
    n.k === 'called' ? `You’re up: ${where} · ${n.slotTag}` :
    n.k === 'channel' ? `Your queue moved to Ch ${n.channel} (${n.mapName})` :
    n.k === 'closed' ? (n.room ? `The room “${n.room}” was closed by the host` : `${where} was closed by the leader`) :
    n.k === 'nudge' ? `${n.leaderIgn} is pinging you: ${n.called ? `you’re called to ${n.called}` : n.pos ? `you’re #${n.pos} in line` : ''} · ${where}` :
    n.k === 'removed' ? (n.room && n.away ? `You left the room “${n.room}” after ${n.away === 60 ? '1 hour' : `${n.away} min`} away` : `You were removed from ${where}`) :
    n.k === 'added' ? (n.colead ? `${n.leaderIgn} made you a co-leader: ${where}` : `${n.leaderIgn} added you to the line: ${where}`) : '';
  return (
    <div class="alert" role="alert">
      <div style={{ fontSize: '16px', fontWeight: 500, marginBottom: '12px' }}>{text}</div>
      <div class="btn-row">
        {n.k === 'added' && <Button onClick={() => { dismissAlert(a.id); go(`/q/${n.queueId}`); }}>Open</Button>}
        {n.k === 'called' && <Button you onClick={() => { dismissAlert(a.id); go(`/q/${n.queueId}`); }}>Open</Button>}
        <Button kind="outlined" onClick={() => dismissAlert(a.id)}>OK</Button>
      </div>
    </div>
  );
}

/** The main way to use the app: a small window on top of the game. */
export function OverlayButton({ onChoose }: { onChoose?: () => void }) {
  const m = me.value;
  const open = overlayOpen.value;
  if (isPhone()) return <Button you icon="expand" class="appbar__overlay" onClick={() => setFullSite(false)} title="The overlay’s view, made for a phone screen">Overlay view</Button>;
  return (
    <Button you icon="expand" class="appbar__overlay" onClick={() => (m?.overlayDownloadUrl && onChoose ? onChoose() : void openOverlayWindow())}
      title="Join queues, see your place and get called in a small window on top of the game">{open ? 'Overlay open' : 'Open overlay'}</Button>
  );
}

/** Two ways to see the queue over the game: in the browser (no install) or the desktop app. */
function OverlayChoice({ onClose }: { onClose: () => void }) {
  const url = me.value?.overlayDownloadUrl;
  const openBrowser = () => {
    void openOverlayWindow();
    onClose();
  };
  return (
    <Dialog title="Show the queue over the game" onClose={onClose} actions={<Button kind="text" onClick={onClose}>Close</Button>}>
      <div class="choice">
        <div class="choice__head"><b>In your browser</b><span class="chip">No install</span></div>
        <p class="small muted">Opens a small window that stays on top of the game (Chrome and Edge; other browsers get a normal window). It’s solid, not see-through, and has no global hotkeys.</p>
        <Button onClick={openBrowser}>Open browser overlay</Button>
      </div>
      <div class="choice">
        <div class="choice__head"><b>Desktop app (Windows)</b><span class="chip chip--tag">Best over the game</span></div>
        <p class="small muted">See-through over the game, global hotkeys (Alt+Shift+Q to show or hide, Alt+Shift+C for click-through), and alerts even when hidden. Installs once.</p>
        {url ? <Button kind="outlined" href={url}>Download for Windows</Button> : <p class="small muted">The download link isn’t set up yet. Ask your admin.</p>}
      </div>
      <p class="small muted">Either way, play the game in windowed or borderless mode. The overlay never reads or touches the game.</p>
    </Dialog>
  );
}

export { openOverlayWindow } from '../lib/overlayWindow';

/** Opened from Discord's pinned "Open the overlay": one button, then the overlay asks for the IGN itself. */
const landing = signal(new URLSearchParams(location.search).get('open') === 'overlay');
function leaveLanding() { landing.value = false; history.replaceState(null, '', '/'); }
function OpenOverlayLanding() {
  const [opened, setOpened] = useState(false);
  const open = async () => {
    const ok = await openOverlayWindow();
    if (!ok) { toast('Your browser blocked the overlay window. Try again, or allow pop-ups for this site.'); return; }
    setOpened(true);
    // The overlay signs them in (same site, same cookies): follow along here.
    const tick = async () => { try { await loadMe(); } catch { /* not yet */ } if (me.value?.profile) leaveLanding(); else setTimeout(() => void tick(), 2500); };
    setTimeout(() => void tick(), 2500);
  };
  return (
    <div class="signin">
      <div class="card card__pad stack" style={{ textAlign: 'center' }}>
        <MushroomHouse size={56} />
        <h1 class="card__title">Maya’s House</h1>
        <p class="brand-slogan">Hang out, train together.</p>
        <p class="muted">{opened ? 'The overlay is open. Enter your IGN there if it asks, then keep it on top of the game.' : 'Opens a small window that stays on top of the game.'}</p>
        <Button you icon="expand" onClick={() => void open()}>{opened ? 'Open it again' : 'Open the overlay'}</Button>
        <button class="linkish small" type="button" onClick={leaveLanding}>Use the website instead</button>
      </div>
    </div>
  );
}
