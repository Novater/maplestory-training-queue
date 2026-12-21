import { describe, expect, it } from 'vitest';
import { apply, createQueue, memberView, summary, insideRoom, type Action, type EngineCtx, type MapPreset, type Profile, type QueueState } from '../src';

const preset: MapPreset = { id: 'dt', name: 'Dusk Temple', slots: [{ tag: 'Spot 1' }, { tag: 'Spot 2' }] };
const prof = (id: string): Profile => ({ userId: id, ign: `P${id}`, guild: null });
let t = 1_000_000;
let n = 0;
const ctx = (): EngineCtx => ({ now: (t += 1000), newId: () => `id${++n}` });
const room = (size: number | null = 3): QueueState => createQueue('r1', prof('host'), preset, { world: 'Classic', channel: 9, room: { name: 'Bishop leech, chill', size } }, ctx());
const run = (s: QueueState, who: string, act: Action) => apply(s, { userId: who, profile: prof(who) }, act, ctx());

describe('rooms', () => {
  it('opens with the host inside, no spots and no line', () => {
    const s = room();
    expect(Object.keys(s.slots)).toHaveLength(0);
    expect(insideRoom(s).map((e) => e.ign)).toEqual(['Phost']);
    expect(summary(s)).toMatchObject({ room: { name: 'Bishop leech, chill', size: 3 }, party: 1 });
  });
  it('anyone walks straight in, up to the size', () => {
    let s = room(3);
    const a = run(s, 'a', { a: 'join' }); expect(a.ok).toBe(true); if (!a.ok) return; s = a.state;
    const b = run(s, 'b', { a: 'join' }); expect(b.ok).toBe(true); if (!b.ok) return; s = b.state;
    expect(insideRoom(s).map((e) => e.ign)).toEqual(['Phost', 'Pa', 'Pb']);
    expect(Object.values(s.entries).every((e) => e.state === 'party' && !e.slotId)).toBe(true);
    const c = run(s, 'c', { a: 'join' });
    expect(c.ok ? 'ok' : c.error).toBe('room_full');
  });
  it('no limit means no limit', () => {
    let s = room(null);
    for (const u of ['a', 'b', 'c', 'd', 'e']) { const r = run(s, u, { a: 'join' }); expect(r.ok).toBe(true); if (r.ok) s = r.state; }
    expect(insideRoom(s)).toHaveLength(6);
  });
  it('members see everyone inside, with the host marked', () => {
    let s = room();
    const r = run(s, 'a', { a: 'join' }); if (!r.ok) throw new Error(); s = r.state;
    const v = memberView(s, { userId: 'a', now: t, ign: null, watchParty: false, isSubscriber: false });
    expect(v.board.inside?.map((x) => [x.ign, !!x.host, !!x.me])).toEqual([['Phost', true, false], ['Pa', false, true]]);
  });
  it('when the host leaves, whoever was inside longest takes over; an empty room closes', () => {
    let s = room(null);
    for (const u of ['a', 'b']) { const r = run(s, u, { a: 'join' }); if (r.ok) s = r.state; }
    let r = run(s, 'host', { a: 'leave' }); if (!r.ok) throw new Error(r.error); s = r.state;
    expect(s.leaderId).toBe('a');
    expect(s.status).toBe('open');
    r = run(s, 'b', { a: 'leave' }); if (!r.ok) throw new Error(r.error); s = r.state;
    r = run(s, 'a', { a: 'leave' }); if (!r.ok) throw new Error(r.error); s = r.state;
    expect(s.status).toBe('closed');
  });
  it('the host can rename, resize (not below who is inside), hand over and remove', () => {
    let s = room(null);
    for (const u of ['a', 'b']) { const r = run(s, u, { a: 'join' }); if (r.ok) s = r.state; }
    let r = run(s, 'host', { a: 'room_update', name: 'Night grind', size: 4 }); if (!r.ok) throw new Error(r.error); s = r.state;
    expect(s.settings.room).toEqual({ name: 'Night grind', size: 4 });
    const small = run(s, 'host', { a: 'room_update', size: 2 });
    expect(small.ok ? 'ok' : small.error).toBe('room_too_small');
    expect(run(s, 'a', { a: 'room_update', size: 6 }).ok).toBe(false); // only the host
    r = run(s, 'host', { a: 'transfer_leader', entryId: 'u:a' }); if (!r.ok) throw new Error(r.error); s = r.state;
    expect(s.leaderId).toBe('a');
    r = run(s, 'a', { a: 'remove', entryId: 'u:b' }); if (!r.ok) throw new Error(r.error); s = r.state;
    expect(insideRoom(s).map((e) => e.ign)).toEqual(['Phost', 'Pa']);
  });
});
