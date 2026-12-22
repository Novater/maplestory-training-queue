import type { Entry, MemberView, QueueState } from '@tq/protocol';
import { t } from '../lib/i18n';
import { earningExp, ExpLine, LevelUpBanners, LvBadge, PartyRate, useLevelUps } from '../ui/exp';
import { awayLimit, calledEntries, entryOfUser, insideRoom, isCoLeader, LEAD_WANT, ON_WAY_MS, seatedEntries, sortedSlots, slotHolder, waitingLine, wantsSlot } from '@tq/protocol';
import { memo } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { act, appUsers, callNextAndCopy, copyName, closeQueue, me, offlineCount, openQueue, overlayUsers, queueConn, queueGone, serverNow, setSubscribed, partyNames, setWatchParty, shown, toast } from '../lib/store';
import { MushroomHouse, roomWhere } from '../ui/brand';
import { Button, CopyName, Countdown, WhisperInvite, Icon, IconButton, OverlayDot, leftLabel, TextField, clockTime, duration, plannedLabel, useTick } from '../ui/kit';
import { AddPlayerDialog, CoverDialog, TrainingPick, allLeaders, EditQueueDialog, PingDialog, RemoveDialog, SeatDialog, TakeSpot } from '../ui/shared';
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
  if (v.state.settings.room) return <><WebRoom /><WebLevelUps /></>;
  return <>{v.role === 'leader' ? <LeaderView s={v.state} subscribers={v.subscribers} /> : <MemberPage v={v.state} />}<OverlayNudge leader={v.role === 'leader'} /><WebLevelUps /></>;
}

/** 🎉 when someone in the party levels up (from their shared EXP). */
function WebLevelUps() {
  const v = shown.value;
  const mine = v && me.value ? (v.role === 'leader' ? entryOfUser(v.state, me.value.userId)?.id : v.state.me?.id) : null;
  useLevelUps((eid) => partyNames().get(eid)?.ign, mine);
  return <LevelUpBanners web />;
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

  const line = waitingLine(s);
  const free = slots.length - party - called;
  const st = s.settings;
  const logItems = Object.entries(s.log).sort((a, b) => Number(b[0]) - Number(a[0])).slice(0, 10);
  useTick(true, 15_000); // countdowns and ETAs
  const now = serverNow();
  return (
    <>
      <QueueHeader title={`${st.mapName} · Ch ${st.channel}`} sub={`${owner ? 'You lead this queue' : 'You co-lead this queue'} · ${s.status[0].toUpperCase()}${s.status.slice(1)} · ${subscribers} subscribed`}>
        {owner && s.status !== 'closed' && <Button kind="outlined" class="on-bar close-btn" onClick={() => { if (confirm(t('Close the queue? Everyone in it is told.'))) act({ a: 'set_status', status: 'closed' }); }}>Close queue</Button>}
        <div style={{ position: 'relative' }}>
          <IconButton icon="more" label="Queue actions" onClick={() => setMenu(!menu)} />
          {menu && (
            <div class="card" role="menu" style={{ position: 'absolute', right: 0, top: '52px', minWidth: '220px', color: 'rgba(0,0,0,.87)', padding: '8px 0', zIndex: 5 }} onClick={() => setMenu(false)}>
              <MenuItem onClick={() => setDlg({ k: 'edit' })}>Queue settings…</MenuItem>
              {s.status === 'open' && <MenuItem onClick={() => act({ a: 'set_status', status: 'paused' })}>Pause (no new joins)</MenuItem>}
              {s.status === 'paused' && <MenuItem onClick={() => act({ a: 'set_status', status: 'open' })}>Resume</MenuItem>}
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
              <Button icon="arrow" onClick={() => callNextAndCopy()} disabled={!free || !line.length} title="Calls the next player and copies their name to whisper">Call next</Button>
              <Button kind="outlined" onClick={() => setDlg({ k: 'add' })}>Add player</Button>
            </div>
            {allLeaders(s).map((l) => {
              const you = l.userId === me.value?.userId;
              const spot = l.entry?.slotId ? s.slots[l.entry.slotId]?.tag : null;
              return (
                <div class="your-queue colead-row" style={{ marginBottom: 0 }} key={l.userId}>
                  <div class="grow">
                    <b style={{ fontWeight: 500 }}>{l.ign}{you ? ' (you)' : ''}</b>
                    <span class="chip chip--tag" style={{ marginLeft: '8px' }}>{l.role}</span>
                    {!you && <OverlayDot userId={l.userId} />}
                    <div class="small muted">{spot ? `Training in ${spot}` : l.entry ? 'In the party without a spot' : 'Not in the party'} · runs the queue</div>
                  </div>
                  {you && l.role === 'Leader' && l.entry && !spot && <TakeSpot s={s} />}
                  {l.entry
                    ? <Button kind="text" onClick={() => act({ a: 'leader_party', userId: l.userId, inParty: false })} title={spot ? 'Out of the party, freeing their spot; still runs the queue' : 'Out of the party; still runs the queue'}>Out of party</Button>
                    : <Button kind="text" onClick={() => act({ a: 'leader_party', userId: l.userId, inParty: true })} title="Into the party without a spot">Join party</Button>}
                  {owner && l.role === 'Co-leader' && <Button kind="text" onClick={() => act({ a: 'set_colead', userId: l.userId, on: false })}>Stop co-leading</Button>}
                  {you && !owner && <Button kind="text" title="Stop co-leading and leave this queue" onClick={() => { if (confirm(t('Leave this queue? You stop co-leading and leave the party.'))) act({ a: 'colead_quit' }); }}>Leave queue</Button>}
                </div>
              );
            })}
            <p class="small muted" style={{ marginTop: '-8px' }}>Drag someone from the waiting line onto an open spot to seat them, or onto a player to swap them out. Drag a seated player onto another spot to move them, or onto someone to swap.</p>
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
              {line.length > 0 && <p class="small muted drag-hint" style={{ padding: '0 16px' }}>Drag up or down to reorder, or onto a spot to seat or swap them in.</p>}
              {line.map((e, i) => <LineRow key={e.id} e={e} pos={i + 1} last={i === line.length - 1} now={now} lineDrag={lineDrag} setLineDrag={setLineDrag} owner={owner} />)}
            </div>
            <div class="card card__pad stack" style={{ gap: '8px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 500 }}>Rules</h2>
              <p class="small">{st.note || <span class="muted">No rules note.</span>}</p>
              <div class="row" style={{ flexWrap: 'wrap' }}>
                <span class="chip">Grace {Math.round(st.graceSec / 60)} min</span>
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
  const [timeOpen, setTimeOpen] = useState(false);
  // Or drag someone from the waiting line onto an open spot to seat them.
  const canDrop = !!dragId && dragId !== holder?.id && (!holder || holder.state === 'party');
  const canSeat = !!lineDrag && !holder;
  // A waiting player dropped on a seated one swaps them out.
  const canSwap = !!lineDrag && !!holder && holder.state === 'party' && holder.userId !== s.leaderId && !holder.covering;
  const drop = {
    onDragOver: (e: DragEvent) => { if (canDrop || canSeat || canSwap) { e.preventDefault(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault(); setOver(false);
      if (canSeat) act({ a: 'seat', entryId: lineDrag!, slotId });
      else if (canSwap) act({ a: 'swap', outEntryId: holder!.id, inEntryId: lineDrag! });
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
        <div class="slot__head"><span class="chip">{sl.tag}</span>{sl.reservedGuild && <span class="chip">{sl.reservedGuild} first</span>}</div>
        <div class="slot__name">Open</div>
        {pinging ? <div class="slot__note slot__note--you">Fill ping out · <Countdown until={pinging.expiresAt} now={serverNow} /></div> : <div class="slot__note">Call next, or ping the line and subscribers</div>}
        <div class="slot__actions">
          {canCall && <Button kind="outlined" onClick={() => callNextAndCopy(slotId)}>Call next</Button>}
          {pinging ? <Button kind="text" onClick={() => act({ a: 'cancel_ping' })}>Cancel ping</Button> : <Button kind="outlined" you onClick={onPing}>Ping for fill</Button>}
        </div>
      </div>
    );
  }
  if (holder.state === 'called') {
    const until = (holder.calledAt ?? 0) + s.settings.graceSec * 1000;
    const late = serverNow() > until;
    return (
      <div class={`card slot slot--called${late ? ' slot--late' : ''}`} {...drop}>
        <div class="slot__head"><span class="chip chip--fill">{sl.tag}</span>{holder.fill && <span class="chip chip--fill">Fill</span>}</div>
        <div class="slot__name"><CopyName ign={holder.ign} /><OverlayDot userId={holder.userId} hand /></div>
        <WhisperInvite ign={holder.ign} web />
        {holder.guild && <div class="slot__meta">{holder.guild}</div>}
        <div class={`slot__note ${late ? 'slot__note--late' : 'slot__note--you'}`}>Called · <Countdown until={until} now={serverNow} />{holder.ack ? ' · on the way' : ''}{holder.skips ? ` · ${holder.skips} skip` : ''}</div>
        <div class="slot__actions">
          <Button onClick={() => act({ a: 'seat', entryId: holder.id })} title="S in the overlay">Seat</Button>
          <Button kind="outlined" danger onClick={() => act({ a: 'no_show', entryId: holder.id })} title="X in the overlay">No-show</Button>
        </div>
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
      <div class="slot__name"><LvBadge eid={holder.id} /><CopyName ign={holder.ign} />{isLeader ? (me.value?.userId === s.leaderId ? ' (you)' : ' (leader)') : <>{holder.userId && isCoLeader(s, holder.userId) && <span class="chip chip--tag" style={{ marginLeft: '6px' }}>Co-leader</span>}<OverlayDot userId={holder.userId} hand /></>}</div>
      <ExpLine eid={holder.id} />
      {holder.guild && <div class="slot__meta">{holder.guild}</div>}
      <div class={`slot__note${holder.trainingMin && holder.seatedAt && leftLabel(holder.seatedAt + holder.trainingMin * 60_000, now).late ? ' late' : ''}`}>
        {isLeader ? 'Leader · ' : holder.fill ? 'Filling · ' : ''}In for {inFor}{holder.trainingMin && holder.seatedAt ? ` · ${leftLabel(holder.seatedAt + holder.trainingMin * 60_000, now).text}` : ''}
        <button class="linkbtn" type="button" onClick={() => setTimeOpen(!timeOpen)}>{holder.trainingMin ? 'change time' : 'set time'}</button>
      </div>
      {timeOpen && <TrainingPick e={holder} now={now} onDone={() => setTimeOpen(false)} />}
      {holder.fill && (
        <div class="slot__actions">
          <Button you onClick={() => act({ a: 'promote_fill', entryId: holder.id })}>Keep</Button>
          <Button kind="outlined" you onClick={() => act({ a: 'release_fill', entryId: holder.id })}>Release</Button>
        </div>
      )}
      {holder.covering && (
        <div class="slot__actions">
          <span class={`small${holder.covering.until < serverNow() ? ' late' : ' muted'}`}>Covering for <b>{s.entries[holder.covering.forId]?.ign}</b> (away) · {holder.covering.until < serverNow() ? 'time’s up' : `back by ${clockTime(holder.covering.until)}`}</span>
          <Button onClick={() => act({ a: 'cover_end', entryId: holder.id })}>Back now</Button>
        </div>
      )}
        {!!holder.onWayAt && serverNow() - holder.onWayAt < ON_WAY_MS && !holder.covering && !holder.fill && !earningExp(holder.id) && (
        <div class="slot__actions">
          <span class="small muted">Seated on “On my way”: may not be here yet</span>
          <Button kind="outlined" onClick={() => act({ a: 'no_show', entryId: holder.id })} title="They never arrived: they’re taken out of the line, and the next player is called">No-show</Button>
        </div>
      )}
      <MoveTo s={s} holder={holder} />
      {!holder.covering && !holder.fill && <Button kind="text" onClick={() => onCover(holder)} title="Someone covers this spot for a while">Cover…</Button>}
      {isLeader && me.value?.userId === s.leaderId && <Button kind="text" onClick={() => act({ a: 'leader_spot', slotId: null })} title="Stay in the party but free this spot for the queue">Step out of my spot</Button>}
      {!isLeader && !holder.fill && holder.userId && me.value?.userId === s.leaderId && (
        <div class="row" style={{ gap: '0', flexWrap: 'wrap' }}>
          <Button kind="text" onClick={() => { if (confirm(t(`Make ${holder.ign} the leader? You lose the leader controls.`))) act({ a: 'transfer_leader', entryId: holder.id }); }}>Make leader</Button>
          <Button kind="text" onClick={() => act({ a: 'set_colead', entryId: holder.id, on: !isCoLeader(s, holder.userId!) })}>{isCoLeader(s, holder.userId!) ? 'Stop co-leading' : 'Make co-leader'}</Button>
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

const LineRow = memo(function LineRow({ e, pos, last, now, lineDrag, setLineDrag, owner }: { owner: boolean; e: Entry; pos: number; last: boolean; now: number; lineDrag: string | null; setLineDrag: (id: string | null) => void }) {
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
        <div class="lrow__name lrow__name--flex"><span class="ellipsis"><CopyName ign={e.ign} /></span><OverlayDot userId={e.userId} hand /></div>
        <div class="lrow__meta ellipsis"><b class="want-chip">{e.want ?? 'Any spot'}</b> · {e.guild ? `${e.guild} · ` : ''}{duration(now - e.joinedAt)}{e.skips ? ` · ${e.skips} skip` : ''}{e.trainingMin ? ` · plans ${plannedLabel(e.trainingMin)}` : ''}</div>
      </div>
      {e.want === LEAD_WANT && e.userId && owner && <Button kind="text" onClick={() => act({ a: 'set_colead', entryId: e.id, on: true })} title={`Bring ${e.ign} into the party as a co-leader, without a spot`}>Bring in</Button>}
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
            <Button kind="text" onClick={() => copyName(v.leaderIgn, 'w')}>Copy leader’s name</Button>
          </div>
        </div>
      )}
      {e?.state !== 'called' && <div class="card">
        {e?.state === 'waiting' && (
          <div class="member-hero">
            <div class="member-hero__label">Your place in line{e.want ? ` for ${e.want}` : ''}</div>
            <div class="bigpos" aria-live="polite">#{v.myPos}</div>
            {<WantSelect types={types} value={e.want ?? ''} onChange={(w) => act({ a: 'set_want', want: w || null })} label="Waiting for" />}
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
                  {<WantSelect types={types} value={want} onChange={setWant} label="Spot you want" />}
                  <TextField label="Planned training time, minutes (optional)" type="number" inputMode="numeric" value={training} onInput={setTraining} min={1} max={600} />
                  <Button type="submit" full>Join the line</Button>
                </form>
              )}
            <Button kind="text" icon={subscribed ? 'bell-on' : 'bell'} onClick={() => void setSubscribed(v.id, !subscribed)}>{subscribed ? 'Subscribed to fill pings' : 'Subscribe instead (fill pings)'}</Button>
          </div>
        )}
        {e && e.state === 'party' && !e.away && !e.covering && e.trainingMin && e.seatedAt && serverNow() >= e.seatedAt + e.trainingMin * 60_000 && (
          <div class="banner banner--you" role="alert" style={{ margin: '0 16px 12px' }}>
            <div class="grow"><b>Your planned time is up.</b> Still training? Or tap I’m done and the next player gets your spot.</div>
            <Button onClick={() => act({ a: 'extend', minutes: 60 })}>+1h</Button>
          </div>
        )}
        {e && (
          <div style={{ padding: '0 16px 16px' }}>
            <Button kind="outlined" danger full onClick={() => act({ a: 'leave' })}>{e.state === 'party' ? 'I’m done (give up my spot)' : 'Leave line'}</Button>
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
        {types.length > 1 && types.map((t) => <option value={t}>{t}</option>)}
        <option value={LEAD_WANT}>As leader</option>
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
/** The whole board for members, read-only: each spot with who's there and for how long, leaders, and the line. */
export function WhosTraining({ v }: { v: MemberView; openByDefault?: boolean }) {
  useTick(true, 15_000);
  const now = serverNow();
  const b = v.board;
  if (!b) return null;
  return (
    <>
      <section class="card" aria-label="Party">
        <div class="card__head"><h2>Party</h2><span class="small muted"><PartyRate eids={[...b.slots.map((x) => x.who?.eid), ...b.leaders.filter((l) => !l.spot).map((l) => l.eid)]} />{v.counts.party} in · {v.counts.called} called · {v.counts.slots - v.counts.party - v.counts.called} open</span></div>
        {b.leaders.map((l) => (
          <div class={`party-row${l.me ? ' party-row--me' : ''}`}>
            <span class="grow ellipsis">{!l.spot && <LvBadge eid={l.eid} />}<b style={{ fontWeight: 500 }}>{l.ign}{l.me ? ' (you)' : ''}</b><span class="muted"> · {l.role === 'leader' ? 'Leader' : 'Co-leader'} · {l.inParty ? 'in the party, no spot' : 'not in the party'}</span></span>
            {!l.spot && <div class="party-row__xp"><ExpLine eid={l.eid} /></div>}
          </div>
        ))}
        {b.slots.map((sl) => {
          const w = sl.who;
          return (
            <div class={`party-row${w?.me ? ' party-row--me' : ''}`}>
              <span class="chip" style={{ flex: 'none' }}>{sl.tag}</span>
              {w ? (
                <>
                  <span class="grow ellipsis"><LvBadge eid={w.eid} /><b style={{ fontWeight: 500 }}>{w.ign}{w.me ? ' (you)' : ''}</b><span class="muted">{w.covering ? ` · covering for ${w.covering.forIgn} (away)` : ''}{w.leader ? ' · leader' : w.colead ? ' · co-leader' : ''}{w.fill ? ' · fill' : ''}{w.guild ? ` · ${w.guild}` : ''}</span></span>
                  <span class={`mono${w.trainingMin && w.since && leftLabel(w.since + w.trainingMin * 60_000, now).late ? ' late' : ' muted'}`}>{w.state === 'called' ? 'on the way' : w.covering ? `back by ${clockTime(w.covering.until)}` : w.trainingMin && w.since ? leftLabel(w.since + w.trainingMin * 60_000, now).text : w.since ? duration(now - w.since) : ''}</span>
                  <div class="party-row__xp"><ExpLine eid={w.eid} /></div>
                </>
              ) : <span class="grow muted">Open</span>}
            </div>
          );
        })}
      </section>
      <section class="card" aria-label="Waiting line">
        <div class="card__head"><h2>Waiting line</h2><span class="small muted">{b.line.length} waiting</span></div>
        {b.line.length === 0 && <div class="empty small">Nobody waiting.</div>}
        {b.line.map((e, i) => (
          <div class={`party-row${e.me ? ' party-row--me' : ''}`}>
            <span class="lrow__pos" style={{ flex: 'none' }}>{i + 1}</span>
            <span class="grow ellipsis"><b style={{ fontWeight: 500 }}>{e.ign}{e.me ? ' (you)' : ''}</b><span class="muted"> · {e.want ?? 'Any spot'}{e.guild ? ` · ${e.guild}` : ''}</span></span>
            <span class="muted mono">waiting {duration(now - e.joinedAt)}</span>
          </div>
        ))}
      </section>
    </>
  );
}

// ---------------- rooms ----------------

/** A room on the website: who's inside with their EXP, and join / leave (plus the host's tools). */
function WebRoom() {
  useTick(true, 15_000);
  const v = shown.value!;
  const uid = me.value?.userId;
  const st = v.state.settings;
  const room = st.room!;
  const host = v.role === 'leader';
  const all: { eid: string; ign: string; host: boolean; me: boolean; since: number | null; userId?: string | null; away?: number }[] = host
    ? insideRoom(v.state).map((e) => ({ eid: e.id, ign: e.ign, host: e.userId === v.state.leaderId, me: e.userId === uid, since: e.seatedAt, userId: e.userId, away: e.awayAt }))
    : (v.state.board?.inside ?? []).map((p) => ({ eid: p.eid, ign: p.ign, host: !!p.host, me: !!p.me, since: p.since, away: p.away }));
  // Here first, then away people (they don't take a seat and leave after the room's limit).
  const inside = [...all.filter((p) => !p.away), ...all.filter((p) => p.away)];
  const nAway = all.filter((p) => p.away).length;
  const nHere = all.length - nAway;
  const lim = awayLimit(room);
  const meIn = host ? inside.some((p) => p.me) : !!v.state.me;
  const full = !!room.size && nHere >= room.size;
  const closed = v.state.status === 'closed';
  const now = serverNow();
  return (
    <>
      <QueueHeader title={room.name} sub={['Room', roomWhere(st)].filter(Boolean).join(' · ')}>
        {host && !closed && <Button kind="outlined" class="on-bar close-btn" onClick={() => { if (confirm('Close the room for everyone?')) act({ a: 'set_status', status: 'closed' }); }}>Close room</Button>}
      </QueueHeader>
      <StaleNotice />
      <div class="page stack">
        <section class="card room-card" aria-label="Inside the room">
          <div class="card__head">
            <h2><MushroomHouse size={18} /> In the room</h2>
            <span class="small muted"><PartyRate eids={inside.map((p) => p.eid)} />{nHere}{room.size ? ` of ${room.size}` : ''} here{nAway ? ` · ${nAway} away` : ''}{closed ? ' · closed' : ' · anyone can join'}</span>
          </div>
          {st.note && <p class="small muted" style={{ padding: '0 16px 8px' }}>{st.note}</p>}
          {inside.map((p) => (
            <div class={`party-row${p.me ? ' party-row--me' : ''}`} key={p.eid} style={p.away ? { opacity: 0.7 } : undefined}>
              <span class="grow ellipsis"><LvBadge eid={p.eid} /><b style={{ fontWeight: 500 }}>{p.ign}{p.me ? ' (you)' : ''}</b>{p.host && <span class="muted"> · host</span>}{p.away && <span class="muted"> · away</span>}</span>
              <span class="muted mono">{p.away ? (lim === null ? `away ${duration(now - p.away)}` : `leaves in ${Math.max(0, lim - Math.floor((now - p.away) / 60_000))} min`) : p.since ? duration(now - p.since) : ''}</span>
              {host && !p.me && p.userId && <Button kind="text" onClick={() => act({ a: 'transfer_leader', entryId: p.eid })}>Make host</Button>}
              {host && !p.me && <Button kind="text" onClick={() => act({ a: 'remove', entryId: p.eid })}>Remove</Button>}
              <div class="party-row__xp"><ExpLine eid={p.eid} /></div>
            </div>
          ))}
        </section>
        <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
          {meIn && !closed && <Button kind="outlined" onClick={() => act({ a: 'leave' })}>Leave room</Button>}
          {!meIn && !closed && <Button disabled={full} onClick={() => act({ a: 'join' })}>{full ? 'Room is full' : 'Join room'}</Button>}
          {host && !closed && <Button kind="outlined" onClick={() => void navigator.clipboard?.writeText(location.href).then(() => toast('Room link copied'))}>Copy invite link</Button>}
          {host && !closed && room.size !== null && <Button kind="text" disabled={room.size <= Math.max(2, nHere)} onClick={() => act({ a: 'room_update', size: room.size! - 1 })}>Size −</Button>}
          {host && !closed && room.size !== null && <Button kind="text" disabled={room.size >= 30} onClick={() => act({ a: 'room_update', size: room.size! + 1 })}>Size +</Button>}
          {host && !closed && <Button kind="text" onClick={() => act({ a: 'room_update', size: room.size === null ? Math.max(6, nHere) : null })}>{room.size === null ? 'Set a size limit' : 'No size limit'}</Button>}
          {host && !closed && (
            <label class="small muted row" style={{ gap: '6px' }} title="Away = overlay and site closed for a few minutes, no EXP for an hour, or paused for 2 hours">
              Away people leave after
              <select value={String(lim)} onChange={(e) => { const x = (e.target as HTMLSelectElement).value; act({ a: 'room_update', awayMin: x === 'null' ? null : Number(x) }); }}>
                <option value="10">10 min</option><option value="20">20 min</option><option value="60">1 hour</option><option value="null">Never</option>
              </select>
            </label>
          )}
          {closed && <Button kind="outlined" onClick={() => { if (me.value) me.value = { ...me.value, currentQueueId: null }; go('/'); }}>This room closed · Back</Button>}
        </div>
      </div>
      <OverlayNudge leader={false} />
    </>
  );
}
