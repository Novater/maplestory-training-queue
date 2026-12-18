import { useEffect } from 'preact/hooks';
import { acceptFill, alerts, dismissAlert, me, queueId, snack, type Alert } from '../lib/store';
import { Button, Countdown } from '../ui/kit';
import { ProfileForm, SignIn } from './Account';
import { Admin } from './Admin';
import { Lobby } from './Lobby';
import { QueuePage } from './Queue';
import { go, onLink, path } from './router';

export function App() {
  useEffect(() => {
    document.addEventListener('click', onLink);
    return () => document.removeEventListener('click', onLink);
  }, []);
  const m = me.value;
  if (m === undefined) return <div class="empty">Loading…</div>;
  if (m === null) return <><SignIn /><Snack /></>;
  if (!m.profile) return <><TopBar /><ProfileForm first /><Snack /></>;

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
  return (
    <header class="appbar">
      <a href="/" class="appbar__title" style={{ color: '#fff', textDecoration: 'none', paddingLeft: '8px' }}>Training queue</a>
      <span class="grow" />
      {m.admin && <Button kind="text" class="on-bar" href="/admin">Admin</Button>}
      <Button kind="text" class="on-bar" href="/overlay.html" title="Opens the compact overlay view in its own window">Overlay</Button>
      {m.profile && (
        <a class="appbar__me" href="/profile" title="Your profile">
          <span class="avatar">{m.profile.ign[0]}</span>
          <span>{m.profile.ign} · {m.profile.job} {m.profile.level}</span>
        </a>
      )}
    </header>
  );
}

function Snack() {
  const s = snack.value;
  return s ? <div class="snack" role="status" key={s.id}>{s.text}</div> : null;
}

/** Calls and fill pings from any queue, shown wherever the player is in the app. */
function Alerts() {
  const list = alerts.value.filter((a) => a.note.k === 'fill_ping' || a.note.k === 'channel' || a.note.k === 'closed' || a.note.k === 'removed' || (a.note.k === 'called' && queueId.value !== a.note.queueId));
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
    n.k === 'removed' ? `You were removed from ${where}` : '';
  return (
    <div class="alert" role="alert">
      <div style={{ fontSize: '16px', fontWeight: 500, marginBottom: '12px' }}>{text}</div>
      <div class="btn-row">
        {n.k === 'called' && <Button you onClick={() => { dismissAlert(a.id); go(`/q/${n.queueId}`); }}>Open</Button>}
        <Button kind="outlined" onClick={() => dismissAlert(a.id)}>OK</Button>
      </div>
    </div>
  );
}
