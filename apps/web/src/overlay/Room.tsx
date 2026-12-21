// Rooms in the overlay: no spots and no waiting line. Anyone can walk in (up to the room's size),
// and everyone inside sees everyone's EXP. Purple marks rooms; queues stay blue.

import { useState } from 'preact/hooks';
import { insideRoom, type MemberView, type QueueState } from '@tq/protocol';
import { act, closeQueue, copyName, me, toast } from '../lib/store';
import { ExpGauge, MyExp } from '../ui/exp';
import { StatusDot } from '../ui/kit';
import { MushroomHouse, roomWhere } from '../ui/brand';

const fmtFor = (since: number | null) => {
  if (!since) return '';
  const m = Math.max(0, Math.round((Date.now() - since) / 60_000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

/** The purple strip at the top of a room: name, map, who's inside. */
function RoomStrip({ name, map, inside, size, host }: { name: string; map: string; inside: number; size: number | null; host?: boolean }) {
  return (
    <div class="room-strip">
      <span class="room-tag"><MushroomHouse size={12} />Room</span>
      <span class="room-strip__t"><b>{name}</b><span>{[map, `${inside}${size ? ` of ${size}` : ''} inside`, host ? '' : 'anyone can join'].filter(Boolean).join(' · ')}</span></span>
    </div>
  );
}

/** One person inside: a number (★ for the host), their name and EXP. */
function InsideRow({ n, eid, ign, host, you, since, on, menu }: { n: number; eid: string; ign: string; host?: boolean; you?: boolean; since: number | null; on?: import('@tq/protocol').OnStatus; menu?: preact.ComponentChildren }) {
  return (
    <div class={`r${you ? ' r--me' : ''}`}>
      <span class={`r__k r__k--n ${you ? 'k--pk' : host ? 'k--yl' : 'k--bl'}`} title={host ? 'Host' : undefined}><span aria-hidden="true">{host ? '★' : n}</span><span class="sr">{host ? 'Host' : `Number ${n}`}</span></span>
      <div class="r__main">
        <div class="r__name">{ign}{you ? ' (you)' : <StatusDot on={on} dot />}{host && !you && <span class="room-host">host</span>}</div>
        <ExpGauge eid={eid} gz={you ? undefined : ign} />
      </div>
      <span class="r__right">{fmtFor(since)}</span>
      {menu}
    </div>
  );
}

/** Someone in a room (not the host). */
export function RoomMember({ v }: { v: MemberView }) {
  const room = v.settings.room!;
  const inside = v.board?.inside ?? [];
  const meIn = !!v.me;
  const full = !!room.size && inside.length >= room.size;
  const back = () => { closeQueue(); if (me.value) me.value = { ...me.value, currentQueueId: null }; };
  return (
    <>
      <RoomStrip name={room.name} map={roomWhere(v.settings)} inside={inside.length} size={room.size} />
      {meIn && <MyExp eid={v.me!.id} />}
      <div class="ov__sec"><span>Inside</span><span>{inside.length}</span></div>
      {inside.map((p, i) => <InsideRow key={p.eid} n={i + 1} eid={p.eid} ign={p.ign} host={p.host} you={p.me} since={p.since} on={p.on} />)}
      <div class="brow">
        {meIn ? (
          <button class="b b--out" type="button" onClick={() => act({ a: 'leave' })}>Leave room</button>
        ) : v.status === 'open' ? (
          <>
            <button class="b b--room" type="button" disabled={full} title={full ? 'The room is full' : undefined} onClick={() => act({ a: 'join' })}>{full ? 'Room is full' : 'Join room'}</button>
            <button class="b b--out" type="button" onClick={back}>Back</button>
          </>
        ) : (
          <button class="b b--out" type="button" onClick={back}>This room closed · Back</button>
        )}
      </div>
    </>
  );
}

/** The host's view: size, invite link, make host, remove, close. */
export function RoomHost({ s }: { s: QueueState }) {
  const room = s.settings.room!;
  const inside = insideRoom(s);
  const uid = me.value?.userId;
  const mine = inside.find((e) => e.userId === uid);
  const [menu, setMenu] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const setSize = (size: number | null) => act({ a: 'room_update', size });
  const link = `${location.origin}/q/${s.id}`;
  return (
    <>
      <RoomStrip name={room.name} map={roomWhere(s.settings)} inside={inside.length} size={room.size} host />
      <div class="room-ctl">
        <span class="room-ctl__l">Size</span>
        <span class="psize" title="Most people inside">
          <button class="psize__b" type="button" aria-label="Smaller room" disabled={!room.size || room.size <= Math.max(2, inside.length)} onClick={() => setSize((room.size ?? inside.length + 1) - 1)}>−</button>
          <b aria-label={room.size ? `${room.size} people` : 'No limit'}>{room.size ?? '∞'}</b>
          <button class="psize__b" type="button" aria-label="Bigger room" disabled={room.size === null} onClick={() => setSize(room.size! + 1 > 30 ? null : room.size! + 1)}>+</button>
        </span>
        <button class="linkish" type="button" onClick={() => setSize(room.size ? null : Math.max(6, inside.length))}>{room.size ? 'No limit' : 'Set a limit'}</button>
        <span class="grow" />
        <button class="b b--mini" type="button" title="Copy a link that opens this room" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast('Room link copied')).catch(() => undefined)}>Copy invite</button>
      </div>
      {mine && <MyExp eid={mine.id} />}
      <div class="ov__sec"><span>Inside</span><span>{inside.length}</span></div>
      {inside.map((e, i) => (
        <div key={e.id}>
          <InsideRow n={i + 1} eid={e.id} ign={e.ign} host={e.userId === s.leaderId} you={e.userId === uid} since={e.seatedAt}
            menu={e.userId !== uid ? <button class="ib" type="button" aria-label={`More for ${e.ign}`} aria-expanded={menu === e.id} onClick={() => setMenu(menu === e.id ? null : e.id)}>⋯</button> : undefined} />
          {menu === e.id && (
            <div class="row-menu">
              <button class="b b--out" type="button" onClick={() => copyName(e.ign, 'w')}>Copy /w</button>
              {e.userId && <button class="b b--out" type="button" onClick={() => { setMenu(null); act({ a: 'transfer_leader', entryId: e.id }); }}>Make host</button>}
              <button class="b b--err" type="button" onClick={() => { setMenu(null); act({ a: 'remove', entryId: e.id }); }}>Remove from room</button>
            </div>
          )}
        </div>
      ))}
      <div class="brow">
        <button class="b b--out" type="button" title={inside.length > 1 ? 'Whoever has been inside longest becomes the host' : 'You’re the only one inside: the room closes'} onClick={() => act({ a: 'leave' })}>Leave room</button>
        <span class="grow" />
        {confirmClose ? (
          <>
            <button class="b b--err" type="button" onClick={() => act({ a: 'set_status', status: 'closed' })}>Close for everyone</button>
            <button class="linkish" type="button" onClick={() => setConfirmClose(false)}>Cancel</button>
          </>
        ) : <button class="b b--out" type="button" onClick={() => setConfirmClose(true)}>Close room</button>}
      </div>
    </>
  );
}
