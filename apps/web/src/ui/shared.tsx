// Pieces used by both the web app and the overlay.

import type { Entry, PartyRemoveReason, QueueState, QueueSummary } from '@tq/protocol';
import { freeSlots, LIMITS, slotHolder, sortedSlots, spotTypes, waitingLine } from '@tq/protocol';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../lib/api';
import { MushroomHouse } from './brand';
import { QUEUES_SOON, act, createQueue, errText, maps, me, queuesOn, shown, toast } from '../lib/store';
import { Button, Dialog, Select, TextField } from './kit';
import { MapSelect } from './maps';
import { trainAt } from '../lib/expShare';

/** Channels 1–40, for the channel dropdowns. */
const CHANNELS = Array.from({ length: LIMITS.channelMax }, (_, i) => ({ value: String(i + 1), label: `Ch ${i + 1}` }));

export function NewQueueDialog({ onClose, onCreated, overlay, lobby, startRoom }: { onClose: () => void; onCreated: (id: string) => void; overlay?: boolean; lobby: QueueSummary[]; startRoom?: boolean }) {
  const [mapId, setMapId] = useState(maps.value[0]?.id ?? '');
  const [channel, setChannel] = useState('1');
  const [note, setNote] = useState('');
  const [mine, setMine] = useState<'spot' | 'nospot' | 'out'>('spot');
  const [autoNew, setAutoNew] = useState(true);
  const [named, setNamed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<'queue' | 'room'>(startRoom || !queuesOn.value ? 'room' : 'queue');
  const [roomName, setRoomName] = useState('');
  const [size, setSize] = useState<number | null>(6);
  const [roomMap, setRoomMap] = useState(trainAt.value);
  const ch = Number(channel);
  const chOk = Number.isInteger(ch) && ch >= 1 && ch <= LIMITS.channelMax;
  const map = maps.value.find((m) => m.id === mapId);
  const isRoom = kind === 'room';
  const dupe = !isRoom && chOk && lobby.find((q) => !q.room && q.mapId === mapId && q.channel === ch);
  const defaultName = `${me.value?.profile?.ign ?? 'My'}’s room`;
  const submit = async () => {
    if (kind === 'queue' && (!chOk || !mapId)) return;
    setBusy(true);
    const id = isRoom
      ? await createQueue(roomMap || null, null, note, true, true, false, false, { name: roomName.trim() || defaultName, size })
      : await createQueue(mapId, ch, note, mine === 'spot', mine !== 'out', autoNew, named);
    setBusy(false);
    if (id) onCreated(id);
  };
  return (
    <Dialog
      title={isRoom ? 'New room' : 'New queue'}
      onClose={onClose}
      onSubmit={() => void submit()}
      releaseOnClose={overlay}
      actions={<>
        <Button kind="text" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={busy || (!isRoom && (!chOk || !mapId))}>{isRoom ? 'Open room' : 'Open queue'}</Button>
      </>}
    >
      <div class="kind-pick" role="radiogroup" aria-label="What to open">
        <button type="button" role="radio" aria-checked={!isRoom} aria-disabled={!queuesOn.value} title={queuesOn.value ? undefined : QUEUES_SOON} class={`kind-pick__o${!isRoom ? ' is-on' : ''}${queuesOn.value ? '' : ' is-soon'}`} onClick={() => queuesOn.value ? setKind('queue') : toast(QUEUES_SOON)}><b>Queue{!queuesOn.value && <span class="soon">Soon</span>}</b><span>Spots and a waiting line. Players are called in order.</span></button>
        <button type="button" role="radio" aria-checked={isRoom} class={`kind-pick__o kind-pick__o--room${isRoom ? ' is-on' : ''}`} onClick={() => setKind('room')}><b><MushroomHouse size={14} /> Room</b><span>No line. Anyone can walk in and train together.</span></button>
      </div>
      {isRoom && <TextField label="Room name" value={roomName} onInput={setRoomName} maxLength={LIMITS.roomNameMax} help={`Leave empty for “${defaultName}”`} grabsFocus={overlay} />}
      {isRoom && (
        <div class="field">
          <label class="select-label" for="room-map">Map (optional)</label>
          <MapSelect id="room-map" value={roomMap} onChange={setRoomMap} none="No map" />
          <p class="small muted">Everyone’s report and the map rankings use the room’s map.</p>
        </div>
      )}
      {!isRoom && <Select label="Map" value={mapId} onChange={setMapId} options={maps.value.map((m) => ({ value: m.id, label: m.name }))} />}
      {map && !isRoom && <p class="small muted">{`${map.slots.length} party spots. You can add or remove spots after opening.`}</p>}
      {map && !isRoom && map.slots.some((s) => !/^spot\s*#?\d+$/i.test(s.tag.trim())) && <label class="radio-row"><input type="checkbox" checked={named} onChange={() => setNamed(!named)} /><span><span style={{ display: 'block' }}>Name the spots</span><span class="small muted">{`${map.slots.map((s) => s.tag).join(' · ')}. Players can then queue for a kind of spot.`}</span></span></label>}
      {!isRoom && <Select label="Channel" value={channel} onChange={setChannel} options={CHANNELS} />}
      {dupe && <p class="field__error">{dupe.leaderIgn} already has an open queue for this map on Ch {ch}.</p>}
      {isRoom && (
        <div class="room-ctl room-ctl--dlg">
          <span class="room-ctl__l">Room size</span>
          <span class="psize">
            <button class="psize__b" type="button" aria-label="Smaller room" disabled={size === null || size <= 2} onClick={() => setSize(size! - 1)}>−</button>
            <b aria-label={size ? `${size} people` : 'No limit'}>{size ?? '∞'}</b>
            <button class="psize__b" type="button" aria-label="Bigger room" disabled={size === null} onClick={() => setSize(size! >= LIMITS.roomSizeMax ? null : size! + 1)}>+</button>
          </span>
          <button class="linkish" type="button" onClick={() => setSize(size === null ? 6 : null)}>{size === null ? 'Set a limit' : 'No limit'}</button>
        </div>
      )}
      {isRoom && <label class="radio-row is-off"><input type="checkbox" disabled /><span><span style={{ display: 'block' }}>Password <span class="soon">coming later</span></span><span class="small muted">For now anyone who sees the room can join</span></span></label>}
      {!isRoom && <div role="radiogroup" aria-label="Your place in the party">
        <label class="radio-row"><input type="radio" name="spot" checked={mine === 'spot'} onChange={() => setMine('spot')} /><span>I’m training in one of the spots</span></label>
        <label class="radio-row"><input type="radio" name="spot" checked={mine === 'nospot'} onChange={() => setMine('nospot')} /><span>I’m in the party but not in a spot <span class="small muted">(e.g. buffing)</span></span></label>
        <label class="radio-row"><input type="radio" name="spot" checked={mine === 'out'} onChange={() => setMine('out')} /><span>I’m just running the queue, not in the party</span></label>
        <label class="radio-row"><input type="checkbox" checked={autoNew} onChange={() => setAutoNew(!autoNew)} /><span><span style={{ display: 'block' }}>Call players automatically</span><span class="small muted">When a spot opens, the next player is called without a click</span></span></label>
      </div>}
      <TextField label={isRoom ? 'Note (optional)' : 'Rules note (optional)'} value={note} onInput={setNote} maxLength={LIMITS.noteMax} help={isRoom ? 'e.g. chill, mages welcome' : 'e.g. no leech, rotate every 30 min'} grabsFocus={overlay && !isRoom} />
    </Dialog>
  );
}

interface Registered { userId: string; ign: string; guild: string | null }

/** Add a player to the line: someone registered in the app, or someone who isn't (by hand). */
export function AddPlayerDialog({ onClose, overlay, initialSlot, replace }: { onClose: () => void; overlay?: boolean; initialSlot?: string; replace?: Entry }) {
  const [players, setPlayers] = useState<Registered[] | null>(null);
  const [name, setName] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [where, setWhere] = useState(replace?.slotId ?? initialSlot ?? '');
  const [guild, setGuild] = useState('');
  const [want, setWant] = useState('');
  useEffect(() => {
    api<Registered[]>('/api/players').then(setPlayers).catch(() => setPlayers([]));
  }, []);
  const st = shown.value?.role === 'leader' ? shown.value.state : null;
  const inQueue = new Set(st ? Object.values(st.entries).map((e) => e.userId).filter(Boolean) : []);
  /** Where a player already is in this queue, in a few words. */
  const whereIs = (userId: string): string => {
    const e = st && Object.values(st.entries).find((x) => x.userId === userId);
    if (!e) return '';
    if (e.state === 'waiting') return `#${waitingLine(st!).findIndex((x) => x.id === e.id) + 1} in line`;
    if (e.state === 'called') return 'called';
    if (e.away) return 'away (covered)';
    return e.slotId && st!.slots[e.slotId] ? `in the party · ${st!.slots[e.slotId].tag}` : 'in the party';
  };
  const needle = name.trim().toLowerCase();
  // Registered players matching what's typed: names starting with it first.
  const matches = needle
    ? (players ?? []).filter((p) => p.ign.toLowerCase().includes(needle) || (p.guild ?? '').toLowerCase().includes(needle))
        .sort((a, b) => Number(!a.ign.toLowerCase().startsWith(needle)) - Number(!b.ign.toLowerCase().startsWith(needle)) || a.ign.localeCompare(b.ign))
        .slice(0, 6)
    : [];
  // Typing a registered player's exact name picks them.
  const exact = (players ?? []).find((p) => p.ign.toLowerCase() === needle && !inQueue.has(p.userId));
  const picked = (players ?? []).find((p) => p.userId === (pick ?? exact?.userId));
  const isNew = !picked && /^[A-Za-z0-9]{2,12}$/.test(name.trim());
  const ok = !!picked || isNew;
  // Replacing someone: their spot counts as free (they leave first).
  const free = st ? [...(replace?.slotId && st.slots[replace.slotId] ? [st.slots[replace.slotId]] : []), ...freeSlots(st)] : [];
  const owner = !!st && me.value?.userId === st.leaderId;
  const colead = !!picked && owner && (where === 'colead' || where === 'colead-out');
  const slotId = !colead && where && free.some((x) => x.id === where) ? where : undefined;
  const add = (userId?: string) => {
    if (replace && slotId === replace.slotId) act({ a: 'remove_from_party', entryId: replace.id, reason: 'done' });
    const w = !slotId && !colead && want ? want : undefined; // only matters in the waiting line
    if (userId) act({ a: 'add_member', userId, slotId, colead: colead || undefined, outOfParty: where === 'colead-out' || undefined, want: w });
    else act({ a: 'add_player', ign: name.trim(), guild: guild.trim() || null, slotId, want: w });
    onClose();
  };
  const submit = () => { if (ok) add(picked?.userId); };
  const who = picked ? picked.ign : name.trim();
  const verb = colead ? 'as co-leader' : replace && slotId === replace.slotId ? 'in' : slotId ? 'to party' : 'to line';
  return (
    <Dialog title={replace ? `Swap ${replace.ign} out for…` : 'Add a player'} onClose={onClose} onSubmit={submit} releaseOnClose={overlay} actions={<>
      <Button kind="text" onClick={onClose}>Cancel</Button>
      <Button type="submit" disabled={!ok}>{ok ? `${replace && slotId === replace.slotId ? 'Swap' : 'Add'} ${who} ${verb}` : 'Add'}</Button>
    </>}>
      <TextField label="IGN" value={name} onInput={(v) => { setName(v); setPick(null); }} maxLength={12} autoFocus grabsFocus={overlay}
        help={picked ? `Registered player: joins as themselves and gets alerts${picked.guild ? ` · ${picked.guild}` : ''}`
          : isNew && matches.length ? `Pick a registered player below, or add “${name.trim()}” as a new player`
          : isNew ? 'Not registered: added as a new player (no alerts; whisper them in game)' : 'Type a name; registered players show below'} />
      {matches.length > 0 && (
        <div class="pick-list" role="listbox" aria-label="Registered players">
          {matches.map((p) => {
            const there = inQueue.has(p.userId);
            const on = picked?.userId === p.userId;
            return (
              <button type="button" role="option" aria-selected={on} disabled={there}
                class={on ? 'pick pick--on' : 'pick'} onClick={() => { setPick(p.userId); setName(p.ign); }} onDblClick={() => { if (!there) add(p.userId); }}>
                <span class="pick__name">{p.ign}</span>
                {(p.guild || there) && <span class="pick__meta">{[p.guild, there ? `already here: ${whereIs(p.userId)}` : null].filter(Boolean).join(' · ')}</span>}
              </button>
            );
          })}
        </div>
      )}
      {isNew && <TextField label="Guild (optional)" value={guild} onInput={setGuild} maxLength={24} grabsFocus={overlay} />}
      <Select label="Put them in" value={colead ? where : slotId ?? ''} onChange={setWhere}
        options={[
          { value: '', label: 'End of the waiting line' },
          ...free.map((x) => ({ value: x.id, label: replace?.slotId === x.id ? `Party · ${x.tag} (instead of ${replace.ign})` : `Party · ${x.tag}` })),
          ...(picked && owner ? [{ value: 'colead', label: 'Co-leader · in the party (no spot)' }, { value: 'colead-out', label: 'Co-leader · not in the party' }] : []),
        ]} />
      {!slotId && !colead && (st ? spotTypes(st).length > 1 : false) && (
        <Select label="Spot they want" value={want} onChange={setWant}
          options={[{ value: '', label: 'Any spot' }, ...spotTypes(st!).map((t) => ({ value: t, label: t }))]} />
      )}
    </Dialog>
  );
}

const REASONS: Array<{ id: PartyRemoveReason; label: string; help: string }> = [
  { id: 'done', label: 'Done', help: 'Finished training; leaves the queue' },
  { id: 'swap', label: 'Swap out', help: 'Back to the end of the line' },
  { id: 'removed', label: 'Remove', help: 'Kicked; noted in the activity log' },
];

/** M19: remove from party with a reason, then fill the spot. */
export function RemoveDialog({ entry, state, now, onClose, overlay }: { entry: Entry; state: QueueState; now: number; onClose: () => void; overlay?: boolean }) {
  const [reason, setReason] = useState<PartyRemoveReason>('done');
  const slot = entry.slotId ? state.slots[entry.slotId] : null;
  const waiting = Object.values(state.entries).some((e) => e.state === 'waiting' && e.id !== entry.id);
  const go = (then: 'call' | 'ping' | null) => {
    act({ a: 'remove_from_party', entryId: entry.id, reason });
    if (then === 'call' && waiting) act({ a: 'call_next', slotId: entry.slotId ?? undefined });
    if (then === 'ping' && entry.slotId) act({ a: 'ping_fill', slotId: entry.slotId, audience: 'both' });
    onClose();
  };
  const mins = entry.seatedAt ? Math.floor((now - entry.seatedAt) / 60000) : 0;
  return (
    <Dialog title={`Remove ${entry.ign} from the party?`} onClose={onClose} releaseOnClose={overlay} actions={<>
      <Button kind="text" onClick={onClose}>Cancel</Button>
      <Button kind="text" onClick={() => go(null)}>Remove only</Button>
      <Button kind="text" you onClick={() => go('ping')}>Remove, ping fill</Button>
      <Button onClick={() => go('call')} disabled={!waiting}>Remove, call next</Button>
    </>}>
      <p class="muted">{slot?.tag ?? 'Their spot'} opens. In for {mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}.</p>
      <div role="radiogroup" aria-label="Reason">
        {REASONS.map((r) => (
          <label class="radio-row">
            <input type="radio" name="why" checked={reason === r.id} onChange={() => setReason(r.id)} />
            <span><span style={{ display: 'block', fontSize: '16px' }}>{r.label}</span><span class="small muted">{r.help}</span></span>
          </label>
        ))}
      </div>
    </Dialog>
  );
}

/** M17: choose who gets the fill ping. */
export function PingDialog({ slotId, state, onClose, overlay, subscribers }: { slotId: string; state: QueueState; onClose: () => void; overlay?: boolean; subscribers: number }) {
  const waiting = Object.values(state.entries).filter((e) => e.state === 'waiting' && e.userId).length;
  const bot = !!me.value?.discordBot; // with the Discord bot, a ping also goes to the Discord channel
  const [aud, setAud] = useState<'line' | 'subscribers' | 'both'>(waiting || bot ? 'both' : 'subscribers');
  const tag = state.slots[slotId]?.tag ?? '';
  return (
    <Dialog title={`Ping for a fill: ${tag}`} onClose={onClose} releaseOnClose={overlay} onSubmit={() => { act({ a: 'ping_fill', slotId, audience: aud }); onClose(); }} actions={<>
      <Button kind="text" onClick={onClose}>Cancel</Button>
      <Button type="submit" you disabled={(aud === 'line' && !waiting) || (aud === 'subscribers' && !subscribers && !bot) || (aud === 'both' && !waiting && !subscribers && !bot)}>Send ping</Button>
    </>}>
      <p class="small muted">The first to accept is called to this spot with the normal grace timer. The ping lasts 2 minutes.</p>
      <div role="radiogroup" aria-label="Send to">
        {([['both', bot ? `Everyone: the line, subscribers and the Discord channel (${waiting + subscribers}+)` : `The line and subscribers (${waiting + subscribers})`], ['line', `The line (${waiting})`], ['subscribers', bot ? `Subscribers and the Discord channel (${subscribers}+)` : `Subscribers (${subscribers})`]] as const).map(([id, label]) => (
          <label class="radio-row"><input type="radio" name="aud" checked={aud === id} onChange={() => setAud(id)} /><span>{label}</span></label>
        ))}
      </div>
    </Dialog>
  );
}

/** The name for one more spot: the next number after the last spot ("Dusk spot 3" → "Dusk spot 4"). */
export function nextSpotTag(tags: string[]): string {
  const taken = new Set(tags.map((t) => t.trim().toLowerCase()));
  const last = tags[tags.length - 1]?.trim() ?? '';
  const m = /^(.*?)(\d+)$/.exec(last);
  const base = m ? m[1] : last ? `${last} ` : 'Spot ';
  let n = m ? Number(m[2]) + 1 : last ? 2 : tags.length + 1;
  while (taken.has(`${base}${n}`.toLowerCase())) n++;
  return `${base}${n}`.slice(0, LIMITS.tagMax);
}

export function EditQueueDialog({ state, onClose, overlay }: { state: QueueState; onClose: () => void; overlay?: boolean }) {
  const st = state.settings;
  const [channel, setChannel] = useState(String(st.channel));
  const [grace, setGrace] = useState(String(Math.round(st.graceSec / 60)));
  const [note, setNote] = useState(st.note);
  const [auto, setAuto] = useState(st.autoCall);
  const [autoSeat, setAutoSeat] = useState(!!st.autoSeat);
  const [slots, setSlots] = useState(sortedSlots(state).map((s) => ({ id: s.id as string | undefined, tag: s.tag, reservedGuild: s.reservedGuild ?? '' })));
  const ch = Number(channel);
  const g = Number(grace);
  const ok = ch >= 1 && ch <= LIMITS.channelMax && g >= 1 && g <= 10 && slots.length >= 1 && slots.every((s) => s.tag.trim());
  const save = () => {
    if (!ok) return;
    act({
      a: 'update',
      ...(ch !== st.channel ? { channel: ch } : {}),
      graceSec: g * 60,
      note,
      autoCall: auto,
      autoSeat,
      slots: slots.map((s) => ({ id: s.id, tag: s.tag.trim(), reservedGuild: s.reservedGuild.trim() || null })),
    });
    onClose();
  };
  return (
    <Dialog title="Queue settings" onClose={onClose} onSubmit={save} releaseOnClose={overlay} actions={<>
      <Button kind="text" onClick={onClose}>Cancel</Button>
      <Button type="submit" disabled={!ok}>Save</Button>
    </>}>
      <Select label="Channel" value={channel} onChange={setChannel} options={CHANNELS} />
      {ch !== st.channel && <p class="field__help">Everyone in the queue gets an alert.</p>}
      <TextField label="Call grace (minutes)" type="number" value={grace} onInput={setGrace} min={1} max={10} grabsFocus={overlay} />
      <TextField label="Rules note" value={note} onInput={setNote} maxLength={LIMITS.noteMax} grabsFocus={overlay} />
      <label class="radio-row"><input type="checkbox" checked={auto} onChange={() => setAuto(!auto)} /><span><span style={{ display: 'block' }}>Auto-call</span><span class="small muted">When a spot frees up, call the next player without a click</span></span></label>
      <label class="radio-row"><input type="checkbox" checked={autoSeat} onChange={() => setAutoSeat(!autoSeat)} /><span><span style={{ display: 'block' }}>Auto-seat</span><span class="small muted">Seat a called player as soon as they tap “On my way”, without pressing Seat</span></span></label>
      <div class="stack" style={{ gap: '8px' }}>
        <span class="select-label">Party spots</span>
        {slots.map((s, i) => (
          <div class="row">
            <div class="grow"><TextField label={`Slot ${i + 1}`} value={s.tag} maxLength={LIMITS.tagMax} onInput={(v) => setSlots(slots.map((x, j) => (j === i ? { ...x, tag: v } : x)))} grabsFocus={overlay} /></div>
            <div style={{ width: '130px' }}><TextField label="Guild first" value={s.reservedGuild} maxLength={24} placeholder="No guild" onInput={(v) => setSlots(slots.map((x, j) => (j === i ? { ...x, reservedGuild: v } : x)))} grabsFocus={overlay} /></div>
            <button type="button" class="icon-btn icon-btn--sm" aria-label="Remove spot" title={s.id && slotHolder(state, s.id) ? 'Someone is in this spot: free it first' : 'Remove this spot'} disabled={slots.length <= 1 || !!(s.id && slotHolder(state, s.id))} onClick={() => setSlots(slots.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        {slots.length < LIMITS.slotsMax && <Button kind="text" icon="plus" onClick={() => setSlots([...slots, { id: undefined, tag: nextSpotTag(slots.map((x) => x.tag)), reservedGuild: '' }])}>Add spot</Button>}
      </div>
    </Dialog>
  );
}

/** Seat a called player in a different free slot than the one they were called to. */
export function SeatDialog({ entry, state, onClose, overlay }: { entry: Entry; state: QueueState; onClose: () => void; overlay?: boolean }) {
  const options = [entry.calledSlot, ...freeSlots(state).map((s) => s.id)].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
  const [slotId, setSlotId] = useState(options[0] ?? '');
  return (
    <Dialog title={`Seat ${entry.ign}`} onClose={onClose} releaseOnClose={overlay} onSubmit={() => { act({ a: 'seat', entryId: entry.id, slotId }); onClose(); }} actions={<>
      <Button kind="text" onClick={onClose}>Cancel</Button>
      <Button type="submit">Seat</Button>
    </>}>
      <div role="radiogroup" aria-label="Spot">
        {options.map((id) => (
          <label class="radio-row"><input type="radio" name="slot" checked={slotId === id} onChange={() => setSlotId(id)} /><span>{state.slots[id]?.tag}{id === entry.calledSlot ? ' (called to)' : ''}</span></label>
        ))}
      </div>
    </Dialog>
  );
}

/** For a leader in the party without a spot: take a free one. */
export function TakeSpot({ s, compact, userId }: { s: QueueState; compact?: boolean; userId?: string }) {
  const free = freeSlots(s);
  if (!free.length) return <span class="small muted">No free spot</span>;
  return (
    <select class={compact ? 'select move-select move-select--compact' : 'select move-select'} style={{ width: 'auto' }} aria-label="Take a spot" value=""
      onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) act({ a: 'leader_spot', slotId: v, ...(userId ? { userId } : {}) }); }}>
      <option value="">Take a spot…</option>
      {free.map((x) => <option value={x.id}>{x.tag}</option>)}
    </select>
  );
}


const COVER_MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120];

/** Someone covers a seated player's spot for a while; the player keeps their place. */
export function CoverDialog({ entry, state, onClose, overlay }: { entry: Entry; state: QueueState; onClose: () => void; overlay?: boolean }) {
  const line = Object.values(state.entries).filter((e) => e.state === 'waiting').sort((a, b) => a.order - b.order);
  const [minutes, setMinutes] = useState('15');
  const [who, setWho] = useState('');
  const [ign, setIgn] = useState('');
  const tag = entry.slotId ? state.slots[entry.slotId]?.tag : '';
  const ok = who ? true : /^[A-Za-z0-9]{2,12}$/.test(ign);
  const submit = () => {
    if (!ok) return;
    act({ a: 'cover_start', entryId: entry.id, minutes: Number(minutes), ...(who ? { fromEntryId: who } : { ign }) });
    onClose();
  };
  return (
    <Dialog title={`Cover for ${entry.ign}`} onClose={onClose} onSubmit={submit} releaseOnClose={overlay} actions={<>
      <Button kind="text" onClick={onClose}>Cancel</Button>
      <Button type="submit" disabled={!ok}>Start cover</Button>
    </>}>
      <p class="small muted">{entry.ign} steps out of {tag} for a while and keeps their place. When the cover ends they get the spot back.</p>
      <Select label="For how long" value={minutes} onChange={setMinutes} options={COVER_MINUTES.map((m) => ({ value: String(m), label: m < 60 ? `${m} min` : `${m / 60} h${m % 60 ? ` ${m % 60} min` : ''}` }))} />
      <Select label="Who’s covering" value={who} onChange={setWho}
        options={[{ value: '', label: 'Someone not in the queue' }, ...line.map((e, i) => ({ value: e.id, label: `#${i + 1} in line · ${e.ign}` }))]} />
      {!who && <TextField label="Their IGN" value={ign} onInput={setIgn} maxLength={12} autoFocus grabsFocus={overlay} />}
      {who && <p class="small muted">They go back to the front of the line when the cover ends.</p>}
    </Dialog>
  );
}

/** The leader and co-leaders who aren't sitting in a spot (in the party without one, or outside it). */
/** The leader and every co-leader, wherever they are (in a spot, in the party without one, or outside it). */
export function allLeaders(s: QueueState): Array<{ userId: string; ign: string; role: 'Leader' | 'Co-leader'; entry: Entry | undefined }> {
  const out: Array<{ userId: string; ign: string; role: 'Leader' | 'Co-leader'; entry: Entry | undefined }> = [];
  const add = (userId: string, ign: string, role: 'Leader' | 'Co-leader') => {
    const entry = Object.values(s.entries).find((e) => e.userId === userId);
    if (out.some((x) => x.userId === userId)) return;
    out.push({ userId, ign: entry?.ign ?? ign, role, entry });
  };
  add(s.leaderId, s.leaderIgn ?? '', 'Leader');
  for (const [u, ign] of Object.entries(s.coLeads ?? {})) add(u, ign, 'Co-leader');
  for (const e of Object.values(s.entries)) if (e.colead && e.userId && !s.coLeads?.[e.userId]) add(e.userId, e.ign, 'Co-leader');
  return out;
}

/** Quick choices for someone's expected training time (minutes from when they were seated). */
export function TrainingPick({ e, now, onDone, compact }: { e: Entry; now: number; onDone: () => void; compact?: boolean }) {
  const elapsed = e.seatedAt ? Math.ceil((now - e.seatedAt) / 60_000) : 0;
  const base = e.trainingMin ?? elapsed;
  const set = (m: number | null) => { act({ a: 'set_training', entryId: e.id, minutes: m === null ? null : Math.max(1, Math.min(LIMITS.trainingMaxMin, Math.round(m))) }); onDone(); };
  const [hours, setHours] = useState('');
  const b = compact ? 'b b--out' : 'mdc-button mdc-button--outlined tp__b';
  const label = (m: number) => (m < 60 ? `${m}m` : `${m / 60}h`);
  const custom = Number(hours.replace(',', '.'));
  const customOk = custom > 0 && custom * 60 <= LIMITS.trainingMaxMin;
  return (
    <div class={compact ? 'want-pick tp-pick' : 'tp'}>
      <span class="small muted">Training time:</span>
      {[30, 60, 90, 120, 180, 240, 360].map((m) => <button class={b} type="button" onClick={() => set(m)}>{label(m)}</button>)}
      <button class={compact ? 'b b--acc' : b} type="button" title="Add 15 minutes" onClick={() => set(base + 15)}>+15m</button>
      <button class={compact ? 'b b--acc' : b} type="button" title="Add 30 minutes" onClick={() => set(base + 30)}>+30m</button>
      <button class={compact ? 'b b--acc' : b} type="button" title="Add an hour" onClick={() => set(base + 60)}>+1h</button>
      <form class="tp-custom" onSubmit={(ev) => { ev.preventDefault(); if (customOk) set(custom * 60); }}>
        <input class={compact ? 'input tp-custom__in' : 'tp-custom__in'} type="number" min="0.25" max={LIMITS.trainingMaxMin / 60} step="0.25" inputMode="decimal"
          placeholder="hrs" aria-label="Training time in hours" value={hours} onInput={(ev) => setHours((ev.target as HTMLInputElement).value)} />
        <button class={compact ? 'b b--acc' : b} type="submit" disabled={!customOk}>Set</button>
      </form>
      {e.trainingMin && <button class={b} type="button" onClick={() => set(null)}>Clear</button>}
    </div>
  );
}

/** Link this character to Discord: a code to type in Discord as /link code:…, so the bot knows it's you. */
export function LinkDiscord({ overlay }: { overlay?: boolean }) {
  const [c, setC] = useState<{ code: string; expiresAt: number } | null>(null);
  const m = me.value;
  if (!m?.discordBot) return null;
  if (m.linked.includes('discord') && !c) return <p class="small muted">Discord linked ✓ The bot DMs you when you’re called.</p>;
  const get = async () => {
    try { setC(await api<{ code: string; expiresAt: number }>('/api/discord/link-code', { method: 'POST' })); }
    catch (e) { toast(errText(e)); }
  };
  const cmd = c ? `/link code:${c.code}` : '';
  const copy = () => void navigator.clipboard?.writeText(cmd).then(() => toast('Copied. Paste it in Discord.'));
  if (!c) {
    return overlay
      ? <button class="b b--out" type="button" onClick={() => void get()}>Link Discord</button>
      : <Button kind="outlined" onClick={() => void get()}>Link Discord</Button>;
  }
  return (
    <div class="linkcode">
      <p class="small">In your Discord server, type:</p>
      <div class="linkcode__row">
        <span class="keybox mono linkcode__cmd" data-notranslate>{cmd}</span>
        {overlay ? <button class="b b--acc" type="button" onClick={copy}>Copy</button> : <Button onClick={copy}>Copy</Button>}
      </div>
      <p class="small muted">Works for 10 minutes. After that, the bot knows this character is you and DMs you when you’re called.</p>
    </div>
  );
}
