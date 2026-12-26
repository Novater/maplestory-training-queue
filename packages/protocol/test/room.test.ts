import {describe, expect, it} from 'vitest';
import {
  apply,
  createQueue,
  memberView,
  summary,
  insideRoom,
  hereInRoom,
  ROOM_SELF,
  awayLimit,
  type Action,
  type EngineCtx,
  type MapPreset,
  type Profile,
  type QueueState,
} from '../src';

const preset: MapPreset = {
  id: 'dt',
  name: 'Dusk Temple',
  slots: [{tag: 'Spot 1'}, {tag: 'Spot 2'}],
};
const prof = (id: string): Profile => ({
  userId: id,
  ign: `P${id}`,
  guild: null,
});
let clock = 1_000_000;
let counter = 0;
const ctx = (): EngineCtx => ({
  now: (clock += 1000),
  newId: () => `id${++counter}`,
});
const room = (size: number | null = 3): QueueState =>
  createQueue(
    'r1',
    prof('host'),
    preset,
    {world: 'Classic', channel: 9, room: {name: 'Bishop leech, chill', size}},
    ctx(),
  );
const run = (s: QueueState, who: string, act: Action) =>
  apply(s, {userId: who, profile: prof(who)}, act, ctx());

describe('rooms', () => {
  it('opens with the host inside, no spots and no line', () => {
    const s = room();
    expect(Object.keys(s.slots)).toHaveLength(0);
    expect(insideRoom(s).map(e => e.ign)).toEqual(['Phost']);
    expect(summary(s)).toMatchObject({
      room: {name: 'Bishop leech, chill', size: 3},
      party: 1,
    });
  });
  it('anyone walks straight in, up to the size', () => {
    let state = room(3);
    const firstJoin = run(state, 'a', {a: 'join'});
    expect(firstJoin.ok).toBe(true);
    if (!firstJoin.ok) return;
    state = firstJoin.state;
    const secondJoin = run(state, 'b', {a: 'join'});
    expect(secondJoin.ok).toBe(true);
    if (!secondJoin.ok) return;
    state = secondJoin.state;
    expect(insideRoom(state).map(e => e.ign)).toEqual(['Phost', 'Pa', 'Pb']);
    expect(
      Object.values(state.entries).every(e => e.state === 'party' && !e.slotId),
    ).toBe(true);
    const c = run(state, 'c', {a: 'join'});
    expect(c.ok ? 'ok' : c.error).toBe('room_full');
  });
  it('no limit means no limit', () => {
    let s = room(null);
    for (const u of ['a', 'b', 'c', 'd', 'e']) {
      const r = run(s, u, {a: 'join'});
      expect(r.ok).toBe(true);
      if (r.ok) s = r.state;
    }
    expect(insideRoom(s)).toHaveLength(6);
  });
  it('members see everyone inside, with the host marked', () => {
    let state = room();
    const result = run(state, 'a', {a: 'join'});
    if (!result.ok) throw new Error();
    state = result.state;
    const view = memberView(state, {
      userId: 'a',
      now: clock,
      ign: null,
      watchParty: false,
      isSubscriber: false,
    });
    expect(view.board.inside?.map(x => [x.ign, !!x.host, !!x.me])).toEqual([
      ['Phost', true, false],
      ['Pa', false, true],
    ]);
  });
  it('when the host leaves, whoever was inside longest takes over; an empty room closes', () => {
    let state = room(null);
    for (const user of ['a', 'b']) {
      const r = run(state, user, {a: 'join'});
      if (r.ok) state = r.state;
    }
    let result = run(state, 'host', {a: 'leave'});
    if (!result.ok) throw new Error(result.error);
    state = result.state;
    expect(state.leaderId).toBe('a');
    expect(state.status).toBe('open');
    result = run(state, 'b', {a: 'leave'});
    if (!result.ok) throw new Error(result.error);
    state = result.state;
    result = run(state, 'a', {a: 'leave'});
    if (!result.ok) throw new Error(result.error);
    state = result.state;
    expect(state.status).toBe('closed');
  });
  it('the host can rename, resize (not below who is inside), hand over and remove', () => {
    let state = room(null);
    for (const user of ['a', 'b']) {
      const r = run(state, user, {a: 'join'});
      if (r.ok) state = r.state;
    }
    let result = run(state, 'host', {
      a: 'room_update',
      name: 'Night grind',
      size: 4,
    });
    if (!result.ok) throw new Error(result.error);
    state = result.state;
    expect(state.settings.room).toEqual({name: 'Night grind', size: 4});
    const small = run(state, 'host', {a: 'room_update', size: 2});
    expect(small.ok ? 'ok' : small.error).toBe('room_too_small');
    expect(run(state, 'a', {a: 'room_update', size: 6}).ok).toBe(false); // only the host
    result = run(state, 'host', {a: 'transfer_leader', entryId: 'u:a'});
    if (!result.ok) throw new Error(result.error);
    state = result.state;
    expect(state.leaderId).toBe('a');
    result = run(state, 'a', {a: 'remove', entryId: 'u:b'});
    if (!result.ok) throw new Error(result.error);
    state = result.state;
    expect(insideRoom(state).map(e => e.ign)).toEqual(['Phost', 'Pa']);
  });

  describe('away', () => {
    const self = (s: QueueState, act: Action) =>
      apply(
        s,
        {userId: ROOM_SELF, profile: null as unknown as Profile},
        act,
        ctx(),
      );
    const fill = (size: number | null, users: string[]) => {
      let s = room(size);
      for (const u of users) {
        const r = run(s, u, {a: 'join'});
        if (!r.ok) throw new Error(r.error);
        s = r.state;
      }
      return s;
    };
    it('only the room itself can mark someone away', () => {
      const state = fill(null, ['a']);
      const result = run(state, 'host', {
        a: 'room_away',
        entryId: 'u:a',
        since: clock,
      });
      expect(result.ok ? 'ok' : result.error).toBe('not_leader');
      const selfResult = self(state, {
        a: 'room_away',
        entryId: 'u:a',
        since: clock,
      });
      expect(selfResult.ok).toBe(true);
      if (!selfResult.ok) return;
      expect(selfResult.state.entries['u:a'].awayAt).toBe(clock - 1000);
      const view = memberView(selfResult.state, {
        userId: 'host',
        now: clock,
        ign: null,
        watchParty: false,
        isSubscriber: false,
      });
      expect(view.board.inside?.find(x => x.eid === 'u:a')?.away).toBeTruthy();
      expect(summary(selfResult.state)).toMatchObject({party: 2, away: 1});
      const back = self(selfResult.state, {
        a: 'room_away',
        entryId: 'u:a',
        since: null,
      });
      expect(back.ok && back.state.entries['u:a'].awayAt).toBeUndefined();
    });
    it('away people free their seat', () => {
      let s = fill(3, ['a', 'b']);
      expect(run(s, 'c', {a: 'join'}).ok).toBe(false);
      const r = self(s, {a: 'room_away', entryId: 'u:b', since: clock});
      if (!r.ok) throw new Error(r.error);
      s = r.state;
      expect(hereInRoom(s)).toHaveLength(2);
      expect(run(s, 'c', {a: 'join'}).ok).toBe(true);
    });
    it('the host passes to the longest-inside person who is here', () => {
      let s = fill(null, ['a', 'b']);
      const r = self(s, {a: 'room_away', entryId: 'u:a', since: clock});
      if (!r.ok) throw new Error(r.error);
      s = r.state;
      const l = run(s, 'host', {a: 'leave'});
      if (!l.ok) throw new Error(l.error);
      expect(l.state.leaderId).toBe('b');
    });
    it('moved out after being away tells them why', () => {
      const state = fill(null, ['a']);
      const result = apply(
        state,
        {userId: 'a', profile: prof('a')},
        {a: 'leave', away: 20},
        ctx(),
      );
      if (!result.ok) throw new Error(result.error);
      expect(result.effects).toContainEqual(
        expect.objectContaining({
          e: 'notify',
          userIds: ['a'],
          note: expect.objectContaining({
            k: 'removed',
            away: 20,
            room: 'Bishop leech, chill',
          }),
        }),
      );
      expect(JSON.stringify(result.state.log)).toContain('after 20 min away');
    });
    it('hosts choose how long away people stay', () => {
      const s = room();
      expect(awayLimit(s.settings.room!)).toBe(20);
      for (const m of [10, 60, null]) {
        const r = run(s, 'host', {a: 'room_update', awayMin: m});
        expect(r.ok).toBe(true);
        if (r.ok) expect(awayLimit(r.state.settings.room!)).toBe(m);
      }
      expect(run(s, 'host', {a: 'room_update', awayMin: 7}).ok).toBe(false);
      expect(run(s, 'a', {a: 'room_update', awayMin: null}).ok).toBe(false);
    });
  });
});
