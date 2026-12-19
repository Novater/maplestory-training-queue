import { useEffect, useState } from 'preact/hooks';
import { acceptFill, alerts, dismissAlert, me, queueId, snack, type Alert } from '../lib/store';
import { Button, Countdown, Dialog } from '../ui/kit';
import { ProfileForm, SignIn } from './Account';
import { Admin } from './Admin';
import { Lobby } from './Lobby';
import { QueuePage } from './Queue';
import { go, onLink, path } from './router';
import { Guide, guideOpen, initGuide } from './Guide';

export function App() {
  const uid = me.value?.userId;
  useEffect(() => { if (uid) initGuide(uid); }, [uid]);
  useEffect(() => {
    document.addEventListener('click', onLink);
    return () => document.removeEventListener('click', onLink);
  }, []);
  const m = me.value;
  if (m === undefined) return <div class="empty">Loading…</div>;
  if (m === null) return <><SignIn /><Snack /></>;
  if (!m.profile) return <><TopBar /><ProfileForm first /><Snack /></>;
  if (guideOpen.value) return <><TopBar /><Guide /><Snack /></>;

  const p = path.value;
  const q = p.match(/^\/q\/([a-z0-9]+)$/);
  let page;
  if (q) page = <QueuePage id={q[1]} />;
  else if (p === '/profile') page = <><TopBar /><ProfileForm /></>;
  else if (p === '/admin' && m.admin) page = <><TopBar /><Admin /></>;
  else page = <><TopBar /><Lobby /></>;
  return <>{page}<Alerts /><Snack /></>;
}

function TopBar() {
  const m = me.value!;
  const [choose, setChoose] = useState(false);
  return (
    <>
    <header class="appbar">
      <a href="/" class="appbar__title" style={{ color: '#fff', textDecoration: 'none', paddingLeft: '8px' }}>Training queue</a>
      <span class="grow" />
      {m.admin && <Button kind="text" class="on-bar" href="/admin">Admin</Button>}
      <Button kind="text" class="on-bar" onClick={() => (m.overlayDownloadUrl ? setChoose(true) : void openOverlayWindow())} title="Show the queue in a small window on top of the game">Overlay</Button>
      {m.profile && (
        <a class="appbar__me" href="/profile" title="Your profile">
          <span class="avatar">{m.profile.ign[0]}</span>
          <span>{m.profile.ign}{m.profile.guild ? ` · ${m.profile.guild}` : ''}</span>
        </a>
      )}
    </header>
    {choose && <OverlayChoice onClose={() => setChoose(false)} />}
    </>
  );
}

function Snack() {
  const s = snack.value;
  return s ? <div class="snack" role="status" key={s.id}>{s.text}</div> : null;
}

/** Calls and fill pings from any queue, shown wherever the player is in the app. */
function Alerts() {
  const list = alerts.value.filter((a) => a.note.k === 'fill_ping' || a.note.k === 'channel' || a.note.k === 'closed' || a.note.k === 'removed' || (a.note.k === 'added' && queueId.value !== a.note.queueId) || (a.note.k === 'called' && queueId.value !== a.note.queueId));
  if (!list.length) return null;
  return <div class="alerts">{list.map((a) => <AlertCard key={a.id} a={a} />)}</div>;
}

function AlertCard({ a }: { a: Alert }) {
  const n = a.note;
  const where = 'channel' in n ? `Ch ${n.channel} · ${n.mapName}` : '';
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
    n.k === 'closed' ? `${where} was closed by the leader` :
    n.k === 'removed' ? `You were removed from ${where}` :
    n.k === 'added' ? `${n.leaderIgn} added you to the line: ${where}` : '';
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

/**
 * Opens the overlay in an always-on-top mini window (Document Picture-in-Picture) in one
 * click, with the overlay page inside it. Browsers without it get a small popup window.
 */
export async function openOverlayWindow() {
  const dpip = (window as unknown as { documentPictureInPicture?: { window: Window | null; requestWindow: (o: { width: number; height: number }) => Promise<Window> } }).documentPictureInPicture;
  if (!dpip) {
    window.open('/overlay.html', 'tq-overlay', 'popup,width=400,height=560');
    return;
  }
  dpip.window?.close();
  const win = await dpip.requestWindow({ width: 380, height: 480 });
  win.document.title = 'Training queue';
  win.document.body.style.cssText = 'margin:0;background:#1e2026;overflow:hidden';
  const frame = win.document.createElement('iframe');
  frame.src = `${location.origin}/overlay.html?pip=1`;
  frame.title = 'Training queue overlay';
  frame.style.cssText = 'border:0;width:100vw;height:100vh;display:block';
  win.document.body.append(frame);
}
