import type { Entry, MemberView, QueueState } from '@tq/protocol';
import { calledEntries, entryOfUser, seatedEntries, sortedSlots, slotHolder, waitingLine, wantsSlot } from '@tq/protocol';
import { memo } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { act, appUsers, closeQueue, me, offlineCount, openQueue, overlayUsers, queueConn, queueGone, serverNow, setSubscribed, setWatchParty, shown } from '../lib/store';
import { Button, Countdown, Icon, IconButton, OverlayDot, TextField, clockTime, duration, plannedLabel, useTick } from '../ui/kit';
import { AddPlayerDialog, CoverDialog, EditQueueDialog, PingDialog, RemoveDialog, SeatDialog, TakeSpot } from '../ui/shared';
import { go } from './router';
import { openOverlayWindow, overlayOpen, overlaySupported } from '../lib/overlayWindow';

export function QueuePage({ id }: { id: string }) {
  const autoJoin = new URLSearchParams(location.search).get('join') === '1';
  useEffect(() => {
    openQueue(id);
    return () => closeQueue();
  }, [id]);
  const v = shown.value;
  const [joined, setJoined] = useState(false);
  useEffect(() => {
    // One-tap join from the lobby: join as soon as the queue loads.
    if (autoJoin && !joined && v && v.role === 'member' && !v.state.me && v.state.status === 'open' && !me.value?.currentQueueId) {
      setJoined(true);
      act({ a: 'join' });
      history.replaceState(null, '', `/q/${id}`);
    }
  }, [v, autoJoin, joined]);

  if (queueGone.value) return <div class="page"><div class="card empty">This queue no longer exists. <a href="/">Back to home</a></div></div>;
  if (!v) return <div class="page"><div class="card empty">Loading queue…</div></div>;
  return <>{v.role === 'leader' ? <LeaderView s={v.state} subscribers={v.subscribers} /> : <MemberPage v={v.state} />}<OverlayNudge leader={v.role === 'leader'} /></>;
}

/** While a queue is open here and the overlay isn't, offer it: that's where people should play from. */
function OverlayNudge({ leader }: { leader: boolean }) {
  const [hidden, setHidden] = useState(false);
  if (hidden || overlayOpen.value || !overlaySupported()) return null;
  return (
    <div class="overlay-nudge" role="status">
      <div class="grow">
        <b>Keep this on top of the game</b>
        <div class="small">{leader ? 'Run your party from the overlay: call, seat and drag players without leaving the game.' : 'The overlay shows your place and alerts you when you’re called.'}</div>
      </div>
      <Button you onClick={() => void openOverlayWindow()}>Open overlay</Button>
      <IconButton small icon="close" label="Hide" onClick={() => setHidden(true)} />
    </div>
  );
}

export function QueueHeader({ title, sub, children }: { title: string; sub: string; children?: preact.ComponentChildren }) {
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
  return <div class="stale" role="status">Connection lost. This may be out of date; reconnecting…</div>;
}

// ---------------- leader ----------------

function LeaderView({ s, subscribers }: { s: QueueState; subscribers: number }) {
  const [dlg, setDlg] = useState<null | { k: 'add' } | { k: 'edit' } | { k: 'remove'; e: Entry } | { k: 'ping'; slotId: string } | { k: 'seat'; e: Entry } | { k: 'cover'; e: Entry }>(null);
  const [menu, setMenu] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [lineDrag, setLineDrag] = useState<string | null>(null);
  const slots = sortedSlots(s);
  const party = seatedEntries(s).length;
  const called = calledEntries(s).length;
  const owner = me.value?.userId === s.leaderId; // the leader (co-leaders see this page too)
  const lead = entryOfUser(s, s.leaderId);
  const noSpot = owner && lead?.state === 'party' && !lead.slotId;
  const coleads = Object.values(s.entries).filter((e) => e.colead);
  const line = waitingLine(s);
  const free = slots.length - party - called;
  const st = s.settings;
  const logItems = Object.entries(s.log).sort((a, b) => Number(b[0]) - Number(a[0])).slice(0, 10);
  useTick(Object.values(s.entries).some((e) => e.away), 15_000);
  const now = serverNow();
  return (
    <>
      <QueueHeader title={`${st.mapName} · Ch ${st.channel}`} sub={`You lead this queue · ${s.status[0].toUpperCase()}${s.status.slice(1)} · ${subscribers} subscribed`}>
        <div style={{ position: 'relative' }}>
          <IconButton icon="more" label="Queue actions" onClick={() => setMenu(!menu)} />
          {menu && (
            <div class="card" role="menu" style={{ position: 'absolute', right: 0, top: '52px', minWidth: '220px', color: 'rgba(0,0,0,.87)', padding: '8px 0', zIndex: 5 }} onClick={() => setMenu(false)}>
              <MenuItem onClick={() => setDlg({ k: 'edit' })}>Queue settings…</MenuItem>
              {s.status === 'open' && <MenuItem onClick={() => act({ a: 'set_status', status: 'paused' })}>Pause (no new joins)</MenuItem>}
              {s.status === 'paused' && <MenuItem onClick={() => act({ a: 'set_status', status: 'open' })}>Resume</MenuItem>}
              {owner && <MenuItem onClick={() => { if (confirm('Close the queue? Everyone in it is told.')) { act({ a: 'set_status', status: 'closed' }); } }}>Close queue</MenuItem>}
            </div>
          )}
        </div>
      </QueueHeader>
      <StaleNotice />
      <div class="page">
        {s.status === 'closed' && <div class="banner banner--warn">This queue is closed. <a href="/">Back to home</a></div>}
        <div class="queue-grid">
          <div class="stack">
            <div class="row" style={{ flexWrap: 'wrap' }}>
              <h2 class="section-title grow">Party · {party} in, {called} called, {free} open</h2>
              <PresenceSummary />
              <Button icon="arrow" onClick={() => act({ a: 'call_next' })} disabled={!free || !line.length} title="N in the overlay">Call next</Button>
              <Button kind="outlined" onClick={() => setDlg({ k: 'add' })}>Add player</Button>
            </div>
            {noSpot && (
              <div class="your-queue" style={{ marginBottom: 0 }}>
                <div class="grow"><b style={{ fontWeight: 500 }}>You’re in the party without a spot</b><div class="small muted">All {slots.length} spots are free for the queue.</div></div>
                <TakeSpot s={s} />
              </div>
            )}
            {Object.values(s.entries).filter((x) => x.away).map((x) => (
              <div class="your-queue" style={{ marginBottom: 0 }} key={x.id}>
                <div class="grow">
                  <b style={{ fontWeight: 500 }}>{x.ign}</b> is away · {s.entries[x.away!.coverId]?.ign ?? 'someone'} is covering {s.slots[x.away!.slotId]?.tag}
                  <div class={`small${x.away!.until < now ? ' late' : ' muted'}`}>{x.away!.until < now ? 'Time’s up' : `Back by ${clockTime(x.away!.until)}`} · they keep their place</div>
                </div>
                <Button onClick={() => act({ a: 'cover_end', entryId: x.id })}>Back now</Button>
              </div>
            ))}
            {coleads.filter((c) => !c.slotId).map((c) => (
              <div class="your-queue colead-row" style={{ marginBottom: 0 }} key={c.id}>
                <div class="grow">
                  <b style={{ fontWeight: 500 }}>{c.ign}{c.userId === me.value?.userId ? ' (you)' : ''}</b>
                  <span class="chip chip--tag" style={{ marginLeft: '8px' }}>Co-leader</span>
                  {c.userId !== me.value?.userId && <OverlayDot userId={c.userId} />}
                  <div class="small muted">In the party without a spot · can run the queue</div>
                </div>
                {owner && <Button kind="text" onClick={() => act({ a: 'set_colead', entryId: c.id, on: false })}>Stop co-leading</Button>}
                <Button kind="text" onClick={() => act({ a: 'remove_from_party', entryId: c.id, reason: 'done' })}>{c.userId === me.value?.userId ? 'Leave party' : 'Remove'}</Button>
              </div>
            ))}
            <p class="small muted" style={{ marginTop: '-8px' }}>Drag someone from the waiting line onto an open spot to seat them. Drag a seated player onto another spot to move them, or onto someone to swap.</p>
            <div class="slots">
              {slots.map((sl) => (
                <SlotCard key={sl.id} s={s} slotId={sl.id} holder={slotHolder(s, sl.id) ?? null} now={now}
                  onRemove={(e) => setDlg({ k: 'remove', e })} onPing={() => setDlg({ k: 'ping', slotId: sl.id })} onSeatElsewhere={(e) => setDlg({ k: 'seat', e })} onCover={(e) => setDlg({ k: 'cover', e })} canCall={line.some((e) => wantsSlot(e, sl))}
                  dragId={dragId} setDragId={setDragId} lineDrag={lineDrag} setLineDrag={setLineDrag} />
              ))}
            </div>
            <div class="card">
              <div class="card__head"><h2>Activity</h2></div>
              {logItems.map(([k, it]) => <div class="log-row" key={k}><span class="log-row__t">{clockTime(it.at)}</span><span>{it.text}</span></div>)}
            </div>
          </div>
          <div class="stack">
            <div class="card">
              <div class="card__head"><h2>Waiting line</h2><span class="small muted">{line.length} waiting</span></div>
              {line.length === 0 && <div class="empty small">Nobody waiting. Ping subscribers to fill an open spot.</div>}
              {line.map((e, i) => <LineRow key={e.id} e={e} pos={i + 1} last={i === line.length - 1} now={now} lineDrag={lineDrag} setLineDrag={setLineDrag} />)}
            </div>
            <div class="card card__pad stack" style={{ gap: '8px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 500 }}>Rules</h2>
              <p class="small">{st.note || <span class="muted">No rules note.</span>}</p>
              <div class="row" style={{ flexWrap: 'wrap' }}>
                <span class="chip">Grace {Math.round(st.graceSec / 60)} min</span>
                <span class="chip">Guild limit {st.guildLimit ?? 'none'}</span>
                <span class="chip">Auto-call {st.autoCall ? 'on' : 'off'}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      {dlg?.k === 'add' && <AddPlayerDialog onClose={() => setDlg(null)} />}
      {dlg?.k === 'edit' && <EditQueueDialog state={s} onClose={() => setDlg(null)} />}
      {dlg?.k === 'remove' && <RemoveDialog entry={dlg.e} state={s} now={now} onClose={() => setDlg(null)} />}
      {dlg?.k === 'ping' && <PingDialog slotId={dlg.slotId} state={s} subscribers={subscribers} onClose={() => setDlg(null)} />}
      {dlg?.k === 'seat' && <SeatDialog entry={dlg.e} state={s} onClose={() => setDlg(null)} />}
      {dlg?.k === 'cover' && <CoverDialog entry={dlg.e} state={s} onClose={() => setDlg(null)} />}
    </>
  );
}

function MenuItem({ children, onClick }: { children: preact.ComponentChildren; onClick: () => void }) {
  return <button type="button" role="menuitem" onClick={onClick} style={{ display: 'block', width: '100%', textAlign: 'left', height: '48px', padding: '0 16px', border: 0, background: 'transparent', font: 'inherit', fontSize: '16px', cursor: 'pointer' }}>{children}</button>;
}

const SlotCard = memo(function SlotCard({ s, slotId, holder, now, onRemove, onPing, onSeatElsewhere, onCover, canCall, dragId, setDragId, lineDrag, setLineDrag }: {
  s: QueueState; slotId: string; holder: Entry | null; now: number; canCall: boolean; onCover: (e: Entry) => void;
  onRemove: (e: Entry) => void; onPing: () => void; onSeatElsewhere: (e: Entry) => void;
  dragId: string | null; setDragId: (id: string | null) => void;
  lineDrag: string | null; setLineDrag: (id: string | null) => void;
}) {
  const sl = s.slots[slotId];
  // Drag a seated player onto a free spot (move) or another seated player (swap).
  const [over, setOver] = useState(false);
  // Or drag someone from the waiting line onto an open spot to seat them.
  const canDrop = !!dragId && dragId !== holder?.id && (!holder || holder.state === 'party');
  const canSeat = !!lineDrag && !holder;
  const drop = {
    onDragOver: (e: DragEvent) => { if (canDrop || canSeat) { e.preventDefault(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault(); setOver(false);
      if (canSeat) act({ a: 'seat', entryId: lineDrag!, slotId });
      else if (canDrop) act({ a: 'move_slot', entryId: dragId!, slotId });
      setDragId(null); setLineDrag(null);
    },
  };
  const dropCls = over ? ' slot--drop' : '';
  const isLeader = holder?.userId === s.leaderId;
  const pinging = s.ping && s.ping.slotId === slotId && s.ping.expiresAt > now ? s.ping : null;
  if (!holder) {
    return (
      <div class={`card slot slot--open${dropCls}`} {...drop}>
        <div class="slot__head"><span class="chip">{sl.tag}</span>{sl.reservedGuild && <span class="chip">{sl.reservedGuild} only</span>}</div>
        <div class="slot__name">Open</div>
        {pinging ? <div class="slot__note slot__note--you">Fill ping out · <Countdown until={pinging.expiresAt} now={serverNow} /></div> : <div class="slot__note">Call next, or ping the line and subscribers</div>}
        <div class="slot__actions">
          {canCall && <Button kind="outlined" onClick={() => act({ a: 'call_next', slotId })}>Call next</Button>}
          {pinging ? <Button kind="text" onClick={() => act({ a: 'cancel_ping' })}>Cancel ping</Button> : <Button kind="outlined" you onClick={onPing}>Ping for fill</Button>}
        </div>
        <Button kind="text" icon="plus" class="slot__random" onClick={() => act({ a: 'seat_random', slotId })} title="Someone not from the queue is in this spot">Random</Button>
      </div>
    );
  }
  if (holder.state === 'called') {
    const until = (holder.calledAt ?? 0) + s.settings.graceSec * 1000;
    const late = serverNow() > until;
    return (
      <div class={`card slot slot--called${late ? ' slot--late' : ''}`} {...drop}>
        <div class="slot__head"><span class="chip chip--fill">{sl.tag}</span>{holder.fill && <span class="chip chip--fill">Fill</span>}</div>
        <div class="slot__name">{holder.ign}<OverlayDot userId={holder.userId} hand /></div>
        {holder.guild && <div class="slot__meta">{holder.guild}</div>}
        <div class={`slot__note ${late ? 'slot__note--late' : 'slot__note--you'}`}>Called · <Countdown until={until} now={serverNow} />{holder.ack ? ' · on the way' : ''}{holder.skips ? ` · ${holder.skips} skip` : ''}</div>
        <div class="slot__actions">
          <Button onClick={() => act({ a: 'seat', entryId: holder.id })} title="S in the overlay">Seat</Button>
          <Button kind="outlined" danger onClick={() => act({ a: 'no_show', entryId: holder.id })} title="X in the overlay">No-show</Button>
        </div>
        {holder.skips >= 2 && <Button kind="text" danger onClick={() => act({ a: 'remove', entryId: holder.id })}>Second no-show: remove?</Button>}
        <Button kind="text" onClick={() => onSeatElsewhere(holder)}>Seat in another spot…</Button>
      </div>
    );
  }
  const inFor = holder.seatedAt ? duration(now - holder.seatedAt) : '';
  if (holder.random) {
    return (
      <div class={`card slot slot--seated slot--random${dropCls}${dragId === holder.id ? ' slot--dragging' : ''}`} {...drop}
        draggable onDragStart={(e: DragEvent) => { e.dataTransfer?.setData('text/plain', holder.id); setDragId(holder.id); }} onDragEnd={() => { setDragId(null); setOver(false); }}>
        <div class="slot__head">
          <span class="chip">{sl.tag}</span>
          <span class="grow" />
          <IconButton small icon="close" label={`Free ${sl.tag}`} onClick={() => act({ a: 'remove_from_party', entryId: holder.id, reason: 'done' })} />
        </div>
        <div class="slot__name">{holder.ign}<OverlayDot userId={holder.userId} /></div>
        <div class="slot__meta">Not from the queue · {inFor}</div>
        <MoveTo s={s} holder={holder} />
      </div>
    );
  }
  return (
    <div class={`card slot slot--seated${dropCls}${dragId === holder.id ? ' slot--dragging' : ''}`} {...drop}
      draggable onDragStart={(e: DragEvent) => { e.dataTransfer?.setData('text/plain', holder.id); setDragId(holder.id); }} onDragEnd={() => { setDragId(null); setOver(false); }}>
      <div class="slot__head">
        <span class="chip chip--tag">{sl.tag}</span>
        {holder.fill && <span class="chip chip--fill">Fill</span>}
        <span class="grow" />
        {!isLeader && <IconButton small icon="person-remove" label={`Remove ${holder.ign} from party`} onClick={() => onRemove(holder)} />}
      </div>
      <div class="slot__name">{holder.ign}{isLeader ? (me.value?.userId === s.leaderId ? ' (you)' : ' (leader)') : <>{holder.colead && <span class="chip chip--tag" style={{ marginLeft: '6px' }}>Co-leader</span>}<OverlayDot userId={holder.userId} hand /></>}</div>
      {holder.guild && <div class="slot__meta">{holder.guild}</div>}
      <div class="slot__note">{isLeader ? `Leader · ${inFor}` : holder.fill ? `Filling for ${inFor}` : `In for ${inFor}${holder.trainingMin ? ` of ${plannedLabel(holder.trainingMin)}` : ''}`}</div>
      {holder.fill && (
        <div class="slot__actions">
          <Button you onClick={() => act({ a: 'promote_fill', entryId: holder.id })}>Keep</Button>
          <Button kind="outlined" you onClick={() => act({ a: 'release_fill', entryId: holder.id })}>Release</Button>
        </div>
      )}
      {holder.covering && (
        <div class="slot__actions">
          <span class={`small${holder.covering.until < serverNow() ? ' late' : ' muted'}`}>Covering for {s.entries[holder.covering.forId]?.ign} · {holder.covering.until < serverNow() ? 'time’s up' : `until ${clockTime(holder.covering.until)}`}</span>
          <Button onClick={() => act({ a: 'cover_end', entryId: holder.id })}>End cover</Button>
        </div>
      )}
      <MoveTo s={s} holder={holder} />
      {!holder.covering && !holder.fill && <Button kind="text" onClick={() => onCover(holder)} title="Someone covers this spot for a while">Cover…</Button>}
      {isLeader && me.value?.userId === s.leaderId && <Button kind="text" onClick={() => act({ a: 'leader_spot', slotId: null })} title="Stay in the party but free this spot for the queue">Step out of my spot</Button>}
      {!isLeader && !holder.fill && holder.userId && me.value?.userId === s.leaderId && (
        <div class="row" style={{ gap: '0', flexWrap: 'wrap' }}>
          <Button kind="text" onClick={() => { if (confirm(`Make ${holder.ign} the leader? You lose the leader controls.`)) act({ a: 'transfer_leader', entryId: holder.id }); }}>Make leader</Button>
          <Button kind="text" onClick={() => act({ a: 'set_colead', entryId: holder.id, on: !holder.colead })}>{holder.colead ? 'Stop co-leading' : 'Make co-leader'}</Button>
        </div>
      )}
    </div>
  );
});

/** "Move to…": the same as dragging, for keyboards and phones. */
export function MoveTo({ s, holder, compact }: { s: QueueState; holder: Entry; compact?: boolean }) {
  const others = sortedSlots(s).filter((x) => x.id !== holder.slotId);
  if (!others.length) return null;
  return (
    <select class={compact ? 'select move-select move-select--compact' : 'select move-select'} aria-label={`Move ${holder.ign} to another spot`} value=""
      onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) act({ a: 'move_slot', entryId: holder.id, slotId: v }); }}>
      <option value="">{compact ? 'Move…' : 'Move to…'}</option>
      {others.map((x) => {
        const h = slotHolder(s, x.id);
        return <option value={x.id} disabled={!!h && h.state !== 'party'}>{x.tag}{h ? (h.state === 'party' ? ` (swap with ${h.ign})` : ` (${h.ign} on the way)`) : ''}</option>;
      })}
    </select>
  );
}

const LineRow = memo(function LineRow({ e, pos, last, now, lineDrag, setLineDrag }: { e: Entry; pos: number; last: boolean; now: number; lineDrag: string | null; setLineDrag: (id: string | null) => void }) {
  // Drag rows to reorder the line (desktop); the arrows still work everywhere.
  const [over, setOver] = useState(false);
  return (
    <div class={`lrow${over ? ' lrow--drop' : ''}`} draggable title="Drag to reorder"
      onDragStart={(ev: DragEvent) => { ev.dataTransfer?.setData('text/plain', e.id); setLineDrag(e.id); }}
      onDragEnd={() => { setLineDrag(null); setOver(false); }}
      onDragOver={(ev: DragEvent) => { if (lineDrag && lineDrag !== e.id) { ev.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(ev: DragEvent) => { ev.preventDefault(); setOver(false); if (lineDrag && lineDrag !== e.id) act({ a: 'move', entryId: lineDrag, toIndex: pos - 1 }); setLineDrag(null); }}>
      <span class="pos">{pos}</span>
      <div class="grow">
        <div class="lrow__name lrow__name--flex"><span class="ellipsis">{e.ign}</span><OverlayDot userId={e.userId} hand /></div>
        <div class="lrow__meta ellipsis"><b class="want-chip">{e.want ?? 'Any spot'}</b> · {e.guild ? `${e.guild} · ` : ''}{duration(now - e.joinedAt)}{e.skips ? ` · ${e.skips} skip` : ''}{e.trainingMin ? ` · plans ${plannedLabel(e.trainingMin)}` : ''}</div>
      </div>
      <IconButton small icon="up" label={`Move ${e.ign} up`} disabled={pos === 1} onClick={() => act({ a: 'move', entryId: e.id, toIndex: pos - 2 })} />
      <IconButton small icon="down" label={`Move ${e.ign} down`} disabled={last} onClick={() => act({ a: 'move', entryId: e.id, toIndex: pos })} />
      <IconButton small icon="close" label={`Remove ${e.ign}`} onClick={() => act({ a: 'remove', entryId: e.id })} />
    </div>
  );
});

// ---------------- member / spectator ----------------

function MemberPage({ v }: { v: MemberView }) {
  const st = v.settings;
  const subscribed = !!me.value?.subscriptions.includes(v.id);
  return (
    <>
      <QueueHeader title={`${st.mapName} · Ch ${st.channel}`} sub={`Led by ${v.leaderIgn} · ${v.status[0].toUpperCase()}${v.status.slice(1)} · ${v.counts.party}/${v.counts.slots} spots filled`} />
      <StaleNotice />
      <div class="page page--narrow">
        <MemberBody v={v} subscribed={subscribed} />
      </div>
    </>
  );
}

export function MemberBody({ v, subscribed }: { v: MemberView; subscribed: boolean }) {
  const [training, setTraining] = useState('');
  const [want, setWant] = useState('');
  const types = v.types ?? [];
  const e = v.me;
  const st = v.settings;
  const otherQueue = me.value?.currentQueueId && me.value.currentQueueId !== v.id;
  return (
    <div class="stack">
      {v.ping && !e && <FillPingBanner v={v} />}
      {v.ping && e?.state === 'waiting' && <FillPingBanner v={v} />}
      {e?.state === 'called' && (
        <div class="banner banner--called" role="alert">
          <div class="grow">
            <div class="banner__eyebrow">You’re up{e.fill ? ' · fill' : ''}</div>
            <div class="banner__title">Go to Ch {st.channel} · {v.myCalledTag}</div>
            <div class="small muted">{v.leaderIgn} will invite you. Arrive within the timer.</div>
          </div>
          <Countdown class="countdown" until={(e.calledAt ?? 0) + st.graceSec * 1000} now={serverNow} />
          <div class="btn-row" style={{ width: '100%' }}>
            {e.ack ? <Button you kind="outlined" disabled>On my way ✓</Button> : <Button you onClick={() => act({ a: 'ack' })}>On my way</Button>}
            <Button kind="outlined" danger onClick={() => act({ a: 'leave' })}>Leave</Button>
          </div>
        </div>
      )}
      {e?.state !== 'called' && <div class="card">
        {e?.state === 'waiting' && (
          <div class="member-hero">
            <div class="member-hero__label">Your place in line{e.want ? ` for ${e.want}` : ''}</div>
            <div class="bigpos" aria-live="polite">#{v.myPos}</div>
            {types.length > 1 && <WantSelect types={types} value={e.want ?? ''} onChange={(w) => act({ a: 'set_want', want: w || null })} label="Waiting for" />}
            <p class="muted">We’ll alert you here and in the overlay when you’re called.</p>
          </div>
        )}
        {e?.state === 'party' && (
          <div class="member-hero">
            <div class="member-hero__label">You’re in the party{e.fill ? ' (fill)' : ''}</div>
            <div class="bigpos" style={{ fontSize: '48px', lineHeight: '56px' }}>In</div>
            <p class="muted">Seated {e.seatedAt ? duration(serverNow() - e.seatedAt) : ''} ago{e.trainingMin ? ` · plan ${plannedLabel(e.trainingMin)}` : ''}</p>
          </div>
        )}
        {!e && v.claim && v.status !== 'closed' && (
          <div class="member-hero">
            <div class="member-hero__label">{v.leaderIgn} added you to this queue as <b>{me.value?.profile?.ign}</b></div>
            <div class="bigpos">{v.claim.pos ? `#${v.claim.pos}` : v.claim.state === 'party' ? 'In' : 'Up'}</div>
            <p class="muted">{v.claim.state === 'waiting' ? 'That’s your place in line.' : v.claim.state === 'called' ? 'You’ve been called to a spot.' : 'You’re in the party.'} Claim it to see live updates and get alerts.</p>
            <Button onClick={() => act({ a: 'join' })}>Claim my place</Button>
          </div>
        )}
        {!e && !v.claim && (
          <div class="member-hero">
            <div class="member-hero__label">{v.counts.waiting} waiting · {v.counts.slots - v.counts.party - v.counts.called} open</div>
            {st.note && <p>{st.note}</p>}
            {v.status !== 'open' ? <p class="muted">{v.status === 'paused' ? 'Paused: the leader isn’t taking new players right now.' : 'This queue is closed.'}</p>
              : otherQueue ? <p class="muted">You’re in another queue. <a href={`/q/${me.value!.currentQueueId}`}>Open it</a></p>
              : (
                <form class="stack" style={{ width: '100%', maxWidth: '320px' }} onSubmit={(ev) => { ev.preventDefault(); act({ a: 'join', trainingMin: training ? Number(training) : null, want: want || null }); }}>
                  {types.length > 1 && <WantSelect types={types} value={want} onChange={setWant} label="Spot you want" />}
                  <TextField label="Planned training time, minutes (optional)" type="number" inputMode="numeric" value={training} onInput={setTraining} min={1} max={600} />
                  <Button type="submit" full>Join the line</Button>
                </form>
              )}
            <Button kind="text" icon={subscribed ? 'bell-on' : 'bell'} onClick={() => void setSubscribed(v.id, !subscribed)}>{subscribed ? 'Subscribed to fill pings' : 'Subscribe instead (fill pings)'}</Button>
          </div>
        )}
        {e && (
          <div style={{ padding: '0 16px 16px' }}>
            <Button kind="outlined" danger full onClick={() => act({ a: 'leave' })}>{e.state === 'party' ? 'Leave party' : 'Leave line'}</Button>
          </div>
        )}
      </div>}
      <WhosTraining v={v} />
    </div>
  );
}

/** For the leader: how many players can see alerts right now. */
function PresenceSummary() {
  const o = overlayUsers.value.size, a = appUsers.value.size, off = offlineCount.value;
  if (!o && !a && !off) return null;
  const parts = [o && `${o} on overlay`, a && `${a} on app`, off && `${off} offline`].filter(Boolean);
  return <span class="small muted" title="Who can see alerts: overlay open, site open, or nothing open">{parts.join(' · ')}</span>;
}

/** Pick the spot type to wait for: one of this queue's types, or any spot. */
export function WantSelect({ types, value, onChange, label }: { types: string[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label class="want-select">
      <span class="select-label">{label}</span>
      <select class="select" value={value} onChange={(ev) => onChange((ev.target as HTMLSelectElement).value)}>
        <option value="">Any spot</option>
        {types.map((t) => <option value={t}>{t}</option>)}
      </select>
    </label>
  );
}

function FillPingBanner({ v }: { v: MemberView }) {
  const p = v.ping!;
  return (
    <div class="banner banner--ping" role="alert">
      <div class="grow">
        <div class="banner__eyebrow">Spot open · fill needed</div>
        <div class="banner__title">Ch {v.settings.channel} · {p.slotTag}</div>
        <div class="small muted">{v.leaderIgn} is asking. The first to accept gets it · <Countdown until={p.expiresAt} now={serverNow} /></div>
      </div>
      <div class="btn-row" style={{ width: '100%' }}>
        <Button onClick={() => act({ a: 'accept_fill', pingId: p.id })}>Accept</Button>
      </div>
    </div>
  );
}

/** V9: closed by default on the web; the party list is only sent while it's open. */
export function WhosTraining({ v, openByDefault = false }: { v: MemberView; openByDefault?: boolean }) {
  const [open, setOpen] = useState(openByDefault);
  useEffect(() => {
    setWatchParty(open);
    return () => setWatchParty(false);
  }, [open]);
  useTick(open, 30_000);
  const now = serverNow();
  const rows = v.party ? Object.values(v.party).sort((a, b) => Number(b.leader) - Number(a.leader) || (a.seatedAt ?? Infinity) - (b.seatedAt ?? Infinity)) : [];
  return (
    <section class="card" aria-label="Who’s training">
      <button type="button" class="collapse-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="grow" style={{ textAlign: 'left' }}>Who’s training · {v.counts.party + v.counts.called + (v.counts.extra ?? 0)}</span>
        <Icon name={open ? 'up' : 'down'} small />
      </button>
      {open && rows.map((m) => (
        <div class="party-row">
          <span class="grow ellipsis"><b style={{ fontWeight: 500 }}>{m.ign}</b><span class="muted">{m.guild ? ` · ${m.guild}` : ''} · {m.slotTag}{m.leader ? ' · leader' : ''}{m.fill ? ' · fill' : ''}</span></span>
          <span class="muted mono">{m.seatedAt ? duration(now - m.seatedAt) : 'on the way'}{m.seatedAt && m.trainingMin ? ` of ${plannedLabel(m.trainingMin)}` : ''}</span>
        </div>
      ))}
    </section>
  );
}
