import {describe, expect, it} from 'vitest';
import {
  apply,
  applyOps,
  createQueue,
  diff,
  freeSlots,
  memberView,
  projectFor,
  QueueSync,
  lineEtas,
  assumedMin,
  leaderIgnOf,
  spotType,
  spotTypes,
  VIEW_DIFF_DEPTH,
  waitingLine,
  type Action,
  type EngineCtx,
  type MapPreset,
  type Profile,
  type QueueState,
} from '../src';

const preset: MapPreset = {
  id: 'pd',
  name: 'Perilous Descent',
  slots: [{tag: 'Octo 1'}, {tag: 'Octo 2'}, {tag: 'Dusk 1'}],
};
const prof = (id: string, guild: string | null = null): Profile => ({
  userId: id,
  ign: `P${id}`,
  guild,
});
let t = 1_000_000;
let n = 0;
const ctx = (extra: Partial<EngineCtx> = {}): EngineCtx => ({
  now: (t += 1000),
  newId: () => `id${++n}`,
  ...extra,
});

function q(): QueueState {
  // Most tests call players by hand; auto-call (on by default) has its own tests.
  const s = createQueue(
    'q1',
    prof('lead', 'Brightvane'),
    preset,
    {world: 'Classic', channel: 7},
    ctx(),
  );
  s.settings.autoCall = false;
  return s;
}
function run(
  s: QueueState,
  who: string,
  act: Action,
  extra: Partial<EngineCtx> = {},
  guild: string | null = null,
) {
  const r = apply(s, {userId: who, profile: prof(who, guild)}, act, ctx(extra));
  if (!r.ok) throw new Error(`${act.a} failed: ${r.error}`);
  return r;
}
function err(
  s: QueueState,
  who: string,
  act: Action,
  extra: Partial<EngineCtx> = {},
) {
  const r = apply(s, {userId: who, profile: prof(who)}, act, ctx(extra));
  return r.ok ? 'ok' : r.error;
}
const e = (s: QueueState, who: string) => s.entries[`u:${who}`];

describe('create', () => {
  it('builds slots from the preset and seats the leader in slot 1', () => {
    const s = q();
    expect(Object.keys(s.slots)).toEqual(['s1', 's2', 's3']);
    expect(e(s, 'lead').state).toBe('party');
    expect(e(s, 'lead').slotId).toBe('s1');
    expect(s.status).toBe('open');
  });
});

describe('join / leave', () => {
  it('adds to the end, one entry per person', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join', trainingMin: 90}).state;
    expect(waitingLine(s).map(x => x.userId)).toEqual(['a', 'b']);
    expect(e(s, 'b').trainingMin).toBe(90);
    expect(err(s, 'a', {a: 'join'})).toBe('already_in');
  });
  it('rejects joins while paused, and leader leaving', () => {
    let s = q();
    s = run(s, 'lead', {a: 'set_status', status: 'paused'}).state;
    expect(err(s, 'a', {a: 'join'})).toBe('not_open');
    expect(err(s, 'lead', {a: 'leave'})).toBe('leader_cannot_leave');
  });
  it('member can leave', () => {
    let s = run(q(), 'a', {a: 'join'}).state;
    s = run(s, 'a', {a: 'leave'}).state;
    expect(e(s, 'a')).toBeUndefined();
    expect(err(s, 'a', {a: 'leave'})).toBe('not_in');
  });
});

describe('call, seat, no-show', () => {
  it('calls the first waiting player to the first free slot and notifies them', () => {
    let s = run(run(q(), 'a', {a: 'join'}).state, 'b', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'call_next'});
    s = r.state;
    expect(e(s, 'a').state).toBe('called');
    expect(e(s, 'a').calledSlot).toBe('s2');
    expect(r.effects[0]).toMatchObject({
      e: 'notify',
      userIds: ['a'],
      note: {k: 'called', slotTag: 'Octo 2'},
    });
  });
  it('only the leader can call', () => {
    const s = run(q(), 'a', {a: 'join'}).state;
    expect(err(s, 'a', {a: 'call_next'})).toBe('not_leader');
  });
  it('never calls more people than there are free slots', () => {
    let s = q();
    for (const p of ['a', 'b', 'c']) s = run(s, p, {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect(freeSlots(s)).toHaveLength(0);
    expect(err(s, 'lead', {a: 'call_next'})).toBe('no_free_slot');
  });
  it('seat moves a called player into the slot', () => {
    let s = run(run(q(), 'lead', {a: 'update', autoSeat: false}).state, 'a', {
      a: 'join',
    }).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'a', {a: 'ack'}).state;
    expect(e(s, 'a').ack).toBe(true);
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    expect(e(s, 'a')).toMatchObject({state: 'party', slotId: 's2'});
    expect(e(s, 'a').seatedAt).not.toBeNull();
  });
  it('no-show takes the player out of the queue, tells them, and calls the next', () => {
    let s = q();
    for (const p of ['a', 'b']) s = run(s, p, {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    const r = run(s, 'lead', {a: 'no_show', entryId: 'u:a'});
    s = r.state;
    expect(e(s, 'a')).toBeUndefined();
    expect(e(s, 'b')).toMatchObject({state: 'called', calledSlot: 's2'});
    expect(
      r.effects.some(
        x =>
          x.e === 'notify' &&
          x.note.k === 'removed' &&
          x.note.noShow &&
          x.userIds.includes('a'),
      ),
    ).toBe(true);
  });
  it('no-show with nobody else waiting leaves the spot open', () => {
    let s = run(q(), 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'no_show', entryId: 'u:a'}).state;
    expect(e(s, 'a')).toBeUndefined();
    expect(freeSlots(s).length).toBe(2);
  });
});

describe('guild rules', () => {
  it('has no limit on players from the same guild', () => {
    let s = q(); // the leader is in Brightvane
    s = run(s, 'a', {a: 'join'}, {}, 'Brightvane').state;
    s = run(s, 'b', {a: 'join'}, {}, 'Brightvane').state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:b'}).state;
    expect([e(s, 'a').state, e(s, 'b').state]).toEqual(['party', 'party']);
  });
  it('a reserved spot calls its guild first, ahead of earlier players', () => {
    let s = run(q(), 'lead', {
      a: 'reserve',
      slotId: 's2',
      guild: 'Lanternfall',
    }).state;
    s = run(s, 'a', {a: 'join'}, {}, 'Oakhollow').state;
    s = run(s, 'b', {a: 'join'}, {}, 'lanternfall').state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect([e(s, 'b').state, e(s, 'b').calledSlot]).toEqual(['called', 's2']);
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect([e(s, 'a').state, e(s, 'a').calledSlot]).toEqual(['called', 's3']);
  });
  it('a reserved spot falls back to the line and never blocks anyone', () => {
    let s = q();
    s = run(s, 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: 'Lanternfall'},
      ],
    }).state;
    s = run(s, 'a', {a: 'join'}, {}, 'Oakhollow').state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect(e(s, 'a').calledSlot).toBe('s2');
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    expect([e(s, 'a').state, e(s, 'a').slotId]).toEqual(['party', 's2']);
  });
  it('non-members get an unreserved spot first when both are open', () => {
    let s = run(q(), 'lead', {
      a: 'reserve',
      slotId: 's2',
      guild: 'Lanternfall',
    }).state;
    s = run(s, 'a', {a: 'join'}, {}, 'Oakhollow').state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect(e(s, 'a').calledSlot).toBe('s3');
  });
  it('only leaders reserve; null clears it', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    expect(err(s, 'a', {a: 'reserve', slotId: 's2', guild: 'X'})).toBe(
      'not_leader',
    );
    s = run(s, 'lead', {
      a: 'reserve',
      slotId: 's2',
      guild: ' Lanternfall ',
    }).state;
    expect(s.slots.s2.reservedGuild).toBe('Lanternfall');
    s = run(s, 'lead', {a: 'reserve', slotId: 's2', guild: null}).state;
    expect(s.slots.s2.reservedGuild).toBe(null);
  });
});

describe('leader tools', () => {
  it('moves a waiting player by changing only that entry', () => {
    let s = q();
    for (const p of ['a', 'b', 'c']) s = run(s, p, {a: 'join'}).state;
    const before = s;
    s = run(s, 'lead', {a: 'move', entryId: 'u:c', toIndex: 0}).state;
    expect(waitingLine(s).map(x => x.userId)).toEqual(['c', 'a', 'b']);
    const changed = diff(before.entries, s.entries, 1);
    expect(changed).toHaveLength(1);
  });
  it('adds a player by hand, unique IGN', () => {
    let s = q();
    s = run(s, 'lead', {a: 'add_player', ign: 'Sunnet'}).state;
    expect(waitingLine(s)[0]).toMatchObject({ign: 'Sunnet', userId: null});
    expect(err(s, 'lead', {a: 'add_player', ign: 'sunnet'})).toBe('ign_taken');
    expect(err(s, 'lead', {a: 'add_player', ign: 'Bad Name!'})).toBe(
      'bad_input',
    );
  });
  it('changing channel notifies everyone else', () => {
    const s = run(q(), 'a', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'update', channel: 9});
    expect(r.state.settings.channel).toBe(9);
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['a'],
        note: expect.objectContaining({k: 'channel', channel: 9}),
      }),
    );
  });
  it('cannot remove a slot someone holds', () => {
    const s = q();
    expect(err(s, 'lead', {a: 'update', slots: [{tag: 'Only'}] as never})).toBe(
      'slot_held',
    );
  });
  it('hands leadership to a party member only', () => {
    let s = run(q(), 'a', {a: 'join'}).state;
    expect(err(s, 'lead', {a: 'transfer_leader', entryId: 'u:a'})).toBe(
      'not_party',
    );
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    s = run(s, 'lead', {a: 'transfer_leader', entryId: 'u:a'}).state;
    expect(s.leaderId).toBe('a');
    expect(err(s, 'lead', {a: 'call_next'})).toBe('not_leader');
  });
  it('closing notifies everyone and blocks further actions', () => {
    const s = run(q(), 'a', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'set_status', status: 'closed'});
    expect(r.effects[0]).toMatchObject({note: {k: 'closed'}, userIds: ['a']});
    expect(err(r.state, 'b', {a: 'join'})).toBe('closed');
  });
  it('keeps only the last 30 log items', () => {
    let s = q();
    for (let i = 0; i < 40; i++)
      s = run(s, 'lead', {
        a: 'set_status',
        status: i % 2 ? 'open' : 'paused',
      }).state;
    expect(Object.keys(s.log)).toHaveLength(30);
  });
  it('auto-call fills a freed slot in the same step', () => {
    let s = q();
    s = run(s, 'lead', {a: 'update', autoCall: true}).state;
    for (const p of ['a', 'b', 'c']) s = run(s, p, {a: 'join'}).state;
    // Joining an open spot calls you straight away; the third waits.
    expect([e(s, 'a').state, e(s, 'b').state, e(s, 'c').state]).toEqual([
      'called',
      'called',
      'waiting',
    ]);
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    s = run(s, 'lead', {
      a: 'remove_from_party',
      entryId: 'u:a',
      reason: 'done',
    }).state;
    expect(e(s, 'c').state).toBe('called');
  });
});

describe('fill pings', () => {
  function withOpenSlot() {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    return s;
  }
  it('line member accepts; first accept wins', () => {
    let s = run(withOpenSlot(), 'b', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'ping_fill', slotId: 's3', audience: 'line'});
    expect(r.effects[0]).toMatchObject({
      e: 'fill_ping',
      lineUserIds: ['a', 'b'],
    });
    s = r.state;
    const pingId = s.ping!.id;
    s = run(s, 'b', {a: 'accept_fill', pingId}).state;
    expect(e(s, 'b')).toMatchObject({
      state: 'called',
      calledSlot: 's3',
      fill: true,
      fillOrigin: 'line',
      ack: true,
    });
    expect(s.ping).toBeNull();
    expect(err(s, 'a', {a: 'accept_fill', pingId})).toBe('no_ping');
  });
  it('subscriber accepts and gets an entry; non-subscriber cannot', () => {
    let s = run(withOpenSlot(), 'lead', {
      a: 'ping_fill',
      slotId: 's3',
      audience: 'subscribers',
    }).state;
    const pingId = s.ping!.id;
    expect(err(s, 'x', {a: 'accept_fill', pingId}, {isSubscriber: false})).toBe(
      'not_eligible',
    );
    expect(err(s, 'a', {a: 'accept_fill', pingId})).toBe('not_eligible'); // in the line, ping is for subscribers
    s = run(s, 'x', {a: 'accept_fill', pingId}, {isSubscriber: true}).state;
    expect(e(s, 'x')).toMatchObject({
      state: 'called',
      fill: true,
      fillOrigin: 'subscribers',
    });
  });
  it('expires after 2 minutes', () => {
    const s = run(withOpenSlot(), 'lead', {
      a: 'ping_fill',
      slotId: 's3',
      audience: 'both',
    }).state;
    const pingId = s.ping!.id;
    t += 121_000;
    expect(err(s, 'a', {a: 'accept_fill', pingId})).toBe('ping_expired');
  });
  it('cannot ping a slot that is held', () => {
    expect(
      err(q(), 'lead', {a: 'ping_fill', slotId: 's1', audience: 'line'}),
    ).toBe('slot_taken');
  });
});

describe('claiming a hand-added entry', () => {
  it('joining with the same IGN takes over that entry and its place', () => {
    let s = run(q(), 'x', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'add_player', ign: 'Pclaim'}).state;
    s = run(s, 'y', {a: 'join'}).state;
    const v = memberView(s, {
      userId: 'claim',
      ign: 'pclaim',
      watchParty: false,
      isSubscriber: false,
      now: t,
    });
    expect(v.claim).toEqual({state: 'waiting', pos: 2});
    s = apply(
      s,
      {userId: 'claim', profile: {userId: 'claim', ign: 'Pclaim', guild: 'G'}},
      {a: 'join'},
      ctx(),
    ).ok
      ? (
          apply(
            s,
            {
              userId: 'claim',
              profile: {userId: 'claim', ign: 'Pclaim', guild: 'G'},
            },
            {a: 'join'},
            ctx(),
          ) as {state: QueueState}
        ).state
      : s;
    expect(waitingLine(s).map(x => x.ign)).toEqual(['Px', 'Pclaim', 'Py']);
    const mine = Object.values(s.entries).find(x => x.ign === 'Pclaim')!;
    expect(mine).toMatchObject({userId: 'claim', guild: 'G'});
    expect(
      memberView(s, {
        userId: 'claim',
        ign: 'Pclaim',
        watchParty: false,
        isSubscriber: false,
        now: t,
      }).myPos,
    ).toBe(2);
  });
  it('a called hand-added player who claims gets alerts from then on', () => {
    let s = run(q(), 'lead', {a: 'add_player', ign: 'Pcall'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = (
      apply(
        s,
        {userId: 'call', profile: {userId: 'call', ign: 'Pcall', guild: null}},
        {a: 'join'},
        ctx(),
      ) as {state: QueueState}
    ).state;
    expect(Object.values(s.entries).find(x => x.ign === 'Pcall')!.userId).toBe(
      'call',
    );
    const r = run(s, 'lead', {
      a: 'no_show',
      entryId: Object.values(s.entries).find(x => x.ign === 'Pcall')!.id,
    });
    expect(
      r.effects.some(x => x.e === 'notify' && x.userIds.includes('call')),
    ).toBe(true);
  });
});

describe('leader in the party without a spot', () => {
  it('can open without a spot, take one later, and step out again', () => {
    let s = createQueue(
      'q2',
      prof('lead', 'Brightvane'),
      preset,
      {world: 'Classic', channel: 4, leaderTakesSpot: false},
      ctx(),
    );
    expect(e(s, 'lead')).toMatchObject({state: 'party', slotId: null});
    expect(freeSlots(s)).toHaveLength(3);
    expect(
      memberView(s, {
        userId: 'x',
        watchParty: true,
        isSubscriber: false,
        now: t,
      }).counts,
    ).toMatchObject({party: 0, extra: 1});
    s = run(s, 'lead', {a: 'leader_spot', slotId: 's3'}).state;
    expect(e(s, 'lead').slotId).toBe('s3');
    expect(err(s, 'lead', {a: 'leader_spot', slotId: 's3'})).toBe('ok');
    s = run(s, 'lead', {a: 'leader_spot', slotId: null}).state;
    expect(e(s, 'lead').slotId).toBeNull();
    expect(e(s, 'lead').seatedAt).not.toBeNull();
  });
  it("doesn't count toward the guild limit or block a spot", () => {
    let s = createQueue(
      'q3',
      prof('lead', 'Brightvane'),
      preset,
      {world: 'Classic', channel: 4, leaderTakesSpot: false},
      ctx(),
    );
    s.settings.autoCall = false;
    s = run(s, 'a', {a: 'join'}, {}, 'Brightvane').state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect(
      run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state.entries['u:a'].state,
    ).toBe('party');
  });
  it('only the leader can change it, and only into a free spot', () => {
    let s = run(q(), 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state; // a called to s2
    expect(err(s, 'a', {a: 'leader_spot', slotId: null})).toBe('not_leader');
    expect(err(s, 'lead', {a: 'leader_spot', slotId: 's2'})).toBe('slot_taken');
  });
});

describe('randoms', () => {
  it('fills an open slot with a placeholder that blocks calls and can be removed', () => {
    let s = run(q(), 'lead', {a: 'seat_random', slotId: 's2'}).state;
    s = run(s, 'lead', {a: 'seat_random', slotId: 's3'}).state;
    const rs = Object.values(s.entries).filter(x => x.random);
    expect(rs.map(x => x.ign).sort()).toEqual(['Random', 'Random 2']);
    expect(rs[0]).toMatchObject({state: 'party', userId: null});
    expect(err(s, 'lead', {a: 'seat_random', slotId: 's2'})).toBe('slot_taken');
    s = run(s, 'a', {a: 'join'}).state;
    expect(err(s, 'lead', {a: 'call_next'})).toBe('no_free_slot');
    const r1 = rs.find(x => x.slotId === 's2')!;
    s = run(s, 'lead', {
      a: 'remove_from_party',
      entryId: r1.id,
      reason: 'done',
    }).state;
    expect(
      run(s, 'lead', {a: 'call_next'}).state.entries['u:a'].calledSlot,
    ).toBe('s2');
  });
  it('a real player called Random can still join, and randoms are never claimable', () => {
    let s = run(q(), 'lead', {a: 'seat_random', slotId: 's2'}).state;
    const r = apply(
      s,
      {userId: 'rnd', profile: {userId: 'rnd', ign: 'Random', guild: null}},
      {a: 'join'},
      ctx(),
    );
    expect(r.ok).toBe(true);
    s = (r as {state: QueueState}).state;
    expect(s.entries['u:rnd'].state).toBe('waiting');
    expect(Object.values(s.entries).find(x => x.random)!.userId).toBeNull();
  });
});

describe('moving seated players between slots', () => {
  function two() {
    let s = run(q(), 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    return run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state; // lead s1, a s2
  }
  it('moves to a free slot and keeps the time in the party', () => {
    const s0 = two();
    const s = run(s0, 'lead', {
      a: 'move_slot',
      entryId: 'u:a',
      slotId: 's3',
    }).state;
    expect(e(s, 'a').slotId).toBe('s3');
    expect(e(s, 'a').seatedAt).toBe(e(s0, 'a').seatedAt);
  });
  it('swaps with someone seated there', () => {
    const s = run(two(), 'lead', {
      a: 'move_slot',
      entryId: 'u:a',
      slotId: 's1',
    }).state;
    expect(e(s, 'a').slotId).toBe('s1');
    expect(e(s, 'lead').slotId).toBe('s2');
  });
  it('refuses a slot someone is on the way to and non-leaders; reserved spots never block', () => {
    let s = run(two(), 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state; // b called to s3
    expect(err(s, 'lead', {a: 'move_slot', entryId: 'u:a', slotId: 's3'})).toBe(
      'slot_taken',
    );
    expect(err(s, 'a', {a: 'move_slot', entryId: 'u:a', slotId: 's1'})).toBe(
      'not_leader',
    );
    const r = run(two(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: 'Brightvane'},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
        {id: 's3', tag: 'Dusk 1', reservedGuild: 'Lanternfall'},
      ],
    }).state;
    expect(
      e(
        run(r, 'lead', {a: 'move_slot', entryId: 'u:a', slotId: 's3'}).state,
        'a',
      ).slotId,
    ).toBe('s3');
  });
});

describe('party changes', () => {
  function seated() {
    let s = run(q(), 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    return run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
  }
  it('done removes the entry', () => {
    const s = run(seated(), 'lead', {
      a: 'remove_from_party',
      entryId: 'u:a',
      reason: 'done',
    }).state;
    expect(e(s, 'a')).toBeUndefined();
  });
  it('swap sends them to the end of the line', () => {
    const s = run(seated(), 'lead', {
      a: 'remove_from_party',
      entryId: 'u:a',
      reason: 'swap',
    }).state;
    expect(waitingLine(s).map(x => x.userId)).toEqual(['b', 'a']);
  });
  it('removed notifies the player', () => {
    const r = run(seated(), 'lead', {
      a: 'remove_from_party',
      entryId: 'u:a',
      reason: 'removed',
    });
    expect(r.effects[0]).toMatchObject({userIds: ['a'], note: {k: 'removed'}});
  });
  it('keep and release a fill', () => {
    let s = run(q(), 'x', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'ping_fill', slotId: 's2', audience: 'line'}).state;
    s = run(s, 'x', {a: 'accept_fill', pingId: s.ping!.id}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:x'}).state;
    const kept = run(s, 'lead', {a: 'promote_fill', entryId: 'u:x'}).state;
    expect(e(kept, 'x').fill).toBe(false);
    const released = run(s, 'lead', {a: 'release_fill', entryId: 'u:x'}).state;
    expect(e(released, 'x').state).toBe('waiting');
  });
});

describe('views and deltas', () => {
  it('member sees their position and the whole board read-only, without account ids', () => {
    let s = q();
    for (const p of ['a', 'b', 'c']) s = run(s, p, {a: 'join'}).state;
    const v = memberView(s, {
      userId: 'b',
      watchParty: false,
      isSubscriber: false,
      now: t,
    });
    expect(v.myPos).toBe(2);
    expect(v.party).toBeNull();
    expect(v.board.line.map(x => x.ign)).toEqual(['Pa', 'Pb', 'Pc']);
    expect(v.board.line[1].me).toBe(true);
    expect(v.board.slots[0].who).toMatchObject({
      ign: 'Plead',
      leader: true,
      state: 'party',
    });
    // Other players' account ids are never sent.
    expect(JSON.stringify(v.board)).not.toContain('"userId"');
    const w = memberView(s, {
      userId: 'b',
      watchParty: true,
      isSubscriber: false,
      now: t,
    });
    expect(Object.values(w.party!)[0]).toMatchObject({
      ign: 'Plead',
      leader: true,
      slotTag: 'Octo 1',
    });
  });
  it('a typical delta is small and round-trips', () => {
    let s = q();
    for (let i = 0; i < 25; i++) s = run(s, `p${i}`, {a: 'join'}).state;
    const viewer = {
      userId: 'lead',
      watchParty: false,
      isSubscriber: false,
      now: t,
    };
    const before = projectFor(s, viewer, 3);
    const s2 = run(s, 'lead', {a: 'call_next'}).state;
    const after = projectFor(s2, viewer, 3);
    const ops = diff(before, after, VIEW_DIFF_DEPTH);
    expect(JSON.stringify(ops).length).toBeLessThan(1024);
    expect(applyOps(before, ops)).toEqual(after);
    const snap = JSON.stringify(after);
    expect(snap.length).toBeLessThan(16_000);
  });
  it('member snapshot is under 5 KB with a full queue', () => {
    let s = q();
    for (let i = 0; i < 30; i++) s = run(s, `p${i}`, {a: 'join'}).state;
    const v = projectFor(
      s,
      {userId: 'p3', watchParty: true, isSubscriber: false, now: t},
      0,
    );
    expect(JSON.stringify(v).length).toBeLessThan(5000);
  });
});

describe('client sync', () => {
  it('shows the leader’s action before the server confirms, and rolls back a reject', () => {
    const s = run(q(), 'a', {a: 'join'}).state;
    const sync = new QueueSync(
      {userId: 'lead', profile: prof('lead')},
      () => t,
    );
    sync.receive({
      t: 'snap',
      v: 1,
      now: t,
      role: 'leader',
      state: s,
      subscribers: 0,
    });
    const seq = sync.act({a: 'call_next'});
    const shown = sync.shown()!;
    expect(shown.role === 'leader' && shown.state.entries['u:a'].state).toBe(
      'called',
    );
    sync.receive({t: 'nack', seq, error: 'no_free_slot'});
    const back = sync.shown()!;
    expect(back.role === 'leader' && back.state.entries['u:a'].state).toBe(
      'waiting',
    );
  });
  it('asks for a snapshot when it sees a gap', () => {
    const s = q();
    const sync = new QueueSync({userId: 'lead', profile: prof('lead')});
    sync.receive({
      t: 'snap',
      v: 5,
      now: t,
      role: 'leader',
      state: s,
      subscribers: 0,
    });
    expect(sync.receive({t: 'delta', from: 6, v: 7, ops: []}).resync).toBe(
      true,
    );
    expect(
      sync.receive({t: 'delta', from: 5, v: 6, ops: []}).resync,
    ).toBeUndefined();
  });
  it('member join shows a position at once', () => {
    const s = q();
    const sync = new QueueSync({userId: 'm', profile: prof('m')});
    sync.receive({
      t: 'snap',
      v: 1,
      now: t,
      role: 'member',
      state: memberView(s, {
        userId: 'm',
        watchParty: false,
        isSubscriber: false,
        now: t,
      }),
    });
    sync.act({a: 'join'});
    const shown = sync.shown()!;
    expect(shown.role === 'member' && shown.state.myPos).toBe(1);
  });
});

describe('add a registered player', () => {
  it('adds them to the end of the line as themselves and tells them', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    const r = run(
      s,
      'lead',
      {a: 'add_member', userId: 'b'},
      {memberProfile: prof('b', 'Moonlit')},
    );
    s = r.state;
    expect(waitingLine(s).map(x => x.userId)).toEqual(['a', 'b']);
    expect(e(s, 'b').guild).toBe('Moonlit');
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'added'}),
      }),
    );
    // They can leave on their own, like anyone who joined.
    s = run(s, 'b', {a: 'leave'}).state;
    expect(e(s, 'b')).toBeUndefined();
  });
  it('checks the profile, duplicates and leader rights', () => {
    let s = q();
    expect(
      err(s, 'lead', {a: 'add_member', userId: 'b'}, {memberProfile: null}),
    ).toBe('no_player');
    expect(
      err(
        s,
        'lead',
        {a: 'add_member', userId: 'b'},
        {memberProfile: prof('c')},
      ),
    ).toBe('no_player');
    s = run(s, 'b', {a: 'join'}).state;
    expect(
      err(
        s,
        'lead',
        {a: 'add_member', userId: 'b'},
        {memberProfile: prof('b')},
      ),
    ).toBe('player_in');
    expect(
      err(s, 'b', {a: 'add_member', userId: 'c'}, {memberProfile: prof('c')}),
    ).toBe('not_leader');
  });
  it('links a hand-added entry with the same IGN, keeping its place', () => {
    let s = q();
    s = run(s, 'lead', {a: 'add_player', ign: 'Pb'}).state;
    s = run(s, 'a', {a: 'join'}).state;
    s = run(
      s,
      'lead',
      {a: 'add_member', userId: 'b'},
      {memberProfile: prof('b')},
    ).state;
    const line = waitingLine(s);
    expect(line.map(x => x.ign)).toEqual(['Pb', 'Pa']);
    expect(line[0].userId).toBe('b');
  });
});

describe('seat straight from the line', () => {
  it('seats a waiting player in an open spot and tells them', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'seat', entryId: 'u:b', slotId: 's3'});
    s = r.state;
    expect(e(s, 'b')).toMatchObject({state: 'party', slotId: 's3'});
    expect(waitingLine(s).map(x => x.userId)).toEqual(['a']);
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'called', slotTag: 'Dusk 1'}),
      }),
    );
  });
  it('refuses taken, called-for and missing spots, and non-leaders', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    expect(err(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's1'})).toBe(
      'slot_taken',
    ); // the leader's spot
    expect(err(s, 'lead', {a: 'seat', entryId: 'u:a'})).toBe('bad_slot');
    s = run(s, 'lead', {a: 'call_next', slotId: 's2'}).state; // a is called to s2
    expect(err(s, 'lead', {a: 'seat', entryId: 'u:b', slotId: 's2'})).toBe(
      'slot_taken',
    );
    expect(err(s, 'b', {a: 'seat', entryId: 'u:b', slotId: 's3'})).toBe(
      'not_leader',
    );
  });
});

describe('add straight to the party', () => {
  it('a registered player goes into the chosen open spot and is told to head over', () => {
    let s = q();
    const r = run(
      s,
      'lead',
      {a: 'add_member', userId: 'b', slotId: 's2'},
      {memberProfile: prof('b')},
    );
    s = r.state;
    expect(e(s, 'b')).toMatchObject({state: 'party', slotId: 's2'});
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'called', slotTag: 'Octo 2'}),
      }),
    );
  });
  it('a hand-added player goes into the chosen spot; taken and missing spots are refused', () => {
    let s = q();
    s = run(s, 'lead', {a: 'add_player', ign: 'Walkin', slotId: 's3'}).state;
    const w = Object.values(s.entries).find(x => x.ign === 'Walkin')!;
    expect(w).toMatchObject({state: 'party', slotId: 's3'});
    expect(err(s, 'lead', {a: 'add_player', ign: 'Other', slotId: 's3'})).toBe(
      'slot_taken',
    );
    expect(err(s, 'lead', {a: 'add_player', ign: 'Other', slotId: 's1'})).toBe(
      'slot_taken',
    );
    expect(
      err(s, 'lead', {a: 'add_player', ign: 'Other', slotId: 'nope'}),
    ).toBe('bad_slot');
    // Same guild as the leader is fine: there's no per-guild limit.
    expect(
      err(s, 'lead', {
        a: 'add_player',
        ign: 'Other',
        guild: 'Brightvane',
        slotId: 's2',
      }),
    ).toBe('ok');
  });
});

describe('queue for a spot type', () => {
  // The test preset: Octo 1, Octo 2, Dusk 1 → types Octo and Dusk.
  it('derives types from spot names', () => {
    expect(spotType('Octo spot 2')).toBe('Octo');
    expect(spotType('Duskmander 3')).toBe('Duskmander');
    expect(spotType('Top')).toBe('Top');
    expect(spotTypes(q())).toEqual(['Octo', 'Dusk']);
  });
  it('calls only players who want that type (or any), keeping line order', () => {
    let s = q();
    s = run(s, 'a', {a: 'join', want: 'octo'}).state; // case-insensitive
    s = run(s, 'b', {a: 'join', want: 'Dusk'}).state;
    s = run(s, 'c', {a: 'join'}).state; // any
    expect(e(s, 'a').want).toBe('Octo');
    // Dusk 1 opens: a wants Octo, so b is called.
    s = run(s, 'lead', {a: 'call_next', slotId: 's3'}).state;
    expect(e(s, 'b').state).toBe('called');
    // Octo 2 opens: a is first.
    s = run(s, 'lead', {a: 'call_next', slotId: 's2'}).state;
    expect(e(s, 'a').state).toBe('called');
  });
  it('refuses to call for a spot nobody wants; plain call next finds a match', () => {
    let s = q();
    s = run(s, 'a', {a: 'join', want: 'Dusk'}).state;
    expect(err(s, 'lead', {a: 'call_next', slotId: 's2'})).toBe(
      'no_waiting_for_spot',
    );
    s = run(s, 'lead', {a: 'call_next'}).state; // picks Dusk 1 for a
    expect(e(s, 'a')).toMatchObject({state: 'called', calledSlot: 's3'});
  });
  it('positions count only people competing for the same spots; set_want keeps your place', () => {
    let s = q();
    s = run(s, 'a', {a: 'join', want: 'Octo'}).state;
    s = run(s, 'b', {a: 'join', want: 'Octo'}).state;
    s = run(s, 'c', {a: 'join', want: 'Dusk'}).state;
    s = run(s, 'd', {a: 'join'}).state;
    const pos = (who: string) =>
      memberView(s, {
        userId: who,
        ign: null,
        watchParty: false,
        isSubscriber: false,
        now: t,
      }).myPos;
    expect([pos('a'), pos('b'), pos('c'), pos('d')]).toEqual([1, 2, 1, 4]);
    s = run(s, 'b', {a: 'set_want', want: 'Dusk'}).state;
    expect([pos('b'), pos('c')]).toEqual([1, 2]);
    expect(err(s, 'b', {a: 'set_want', want: 'Nope'})).toBe('bad_input');
    expect(err(s, 'x', {a: 'join', want: 'Nope'})).toBe('bad_input');
  });
  it('fill pings go only to people in line who want that spot type', () => {
    let s = q();
    s = run(s, 'a', {a: 'join', want: 'Octo'}).state;
    s = run(s, 'b', {a: 'join', want: 'Dusk'}).state;
    const r = run(s, 'lead', {a: 'ping_fill', slotId: 's3', audience: 'line'});
    expect(r.effects).toContainEqual(
      expect.objectContaining({e: 'fill_ping', lineUserIds: ['b']}),
    );
    expect(
      err(r.state, 'a', {a: 'accept_fill', pingId: r.state.ping!.id}),
    ).toBe('not_eligible');
  });
});

describe('co-leaders', () => {
  it('a co-leader joins the party without a spot and gets leader controls, except leader-only ones', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    const r = run(
      s,
      'lead',
      {a: 'add_member', userId: 'c', colead: true},
      {memberProfile: prof('c')},
    );
    s = r.state;
    expect(e(s, 'c')).toMatchObject({state: 'party', slotId: null});
    expect(s.coLeads).toEqual({c: 'Pc'});
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['c'],
        note: expect.objectContaining({k: 'added', colead: true}),
      }),
    );
    // All spots but the leader's stay open: 3 slots, co-leader takes none.
    expect(freeSlots(s).length).toBe(2);
    // Co-leader can run the queue...
    s = run(s, 'c', {a: 'call_next', slotId: 's2'}).state;
    expect(e(s, 'a').state).toBe('called');
    expect(Object.values(s.log).at(-1)?.text).toMatch(/^Pc called Pa/);
    // ...but not hand over leadership, pick co-leaders or close the queue.
    expect(err(s, 'c', {a: 'transfer_leader', entryId: 'u:c'})).toBe(
      'not_leader',
    );
    expect(err(s, 'c', {a: 'set_colead', entryId: 'u:a', on: true})).toBe(
      'not_leader',
    );
    expect(err(s, 'c', {a: 'set_status', status: 'closed'})).toBe('not_leader');
    expect(
      projectFor(
        s,
        {
          userId: 'c',
          ign: null,
          watchParty: false,
          isSubscriber: false,
          now: t,
        },
        0,
      ).role,
    ).toBe('leader');
  });
  it('the leader can make an existing player co-leader and undo it; a co-leader can leave', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: true}).state;
    expect(e(s, 'a')).toMatchObject({state: 'party', slotId: null});
    expect(s.coLeads?.a).toBe('Pa');
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: false}).state;
    expect(s.coLeads?.a).toBeUndefined();
    expect(err(s, 'a', {a: 'call_next'})).toBe('not_leader');
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: true}).state;
    s = run(s, 'a', {a: 'leave'}).state;
    expect(e(s, 'a')).toBeUndefined();
    expect(s.coLeads?.a).toBe('Pa'); // I'm done: still co-leading from outside the party
    // Leave the queue: stops co-leading, out of the queue entirely.
    s = run(s, 'a', {a: 'colead_quit'}).state;
    expect(s.coLeads?.a).toBeUndefined();
    expect(err(s, 'a', {a: 'call_next'})).toBe('not_leader');
  });
  it('a co-leader outside the party can leave too', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: true}).state;
    s = run(s, 'a', {a: 'leader_party', userId: 'a', inParty: false}).state;
    expect(e(s, 'a')).toBeUndefined();
    expect(s.coLeads?.a).toBe('Pa');
    s = run(s, 'a', {a: 'colead_quit'}).state;
    expect(s.coLeads?.a).toBeUndefined();
    expect(err(s, 'lead', {a: 'colead_quit'})).toBe('leader_cannot_leave');
    expect(err(s, 'b', {a: 'colead_quit'})).toBe('not_in');
  });
});

describe('covers', () => {
  it('someone from the line covers a seated player for a while, then the player gets the spot back', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'c', {a: 'join'}).state;
    const r = run(s, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 20,
      fromEntryId: 'u:b',
    });
    s = r.state;
    expect(e(s, 'a')).toMatchObject({
      state: 'party',
      slotId: null,
      away: {slotId: 's2', coverId: 'u:b'},
    });
    expect(e(s, 'b')).toMatchObject({
      state: 'party',
      slotId: 's2',
      covering: {forId: 'u:a', fromLine: true},
    });
    expect(e(s, 'b').covering!.until - e(s, 'a').away!.until).toBe(0);
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'called'}),
      }),
    );
    s = run(s, 'lead', {a: 'cover_end', entryId: 'u:b'}).state;
    expect(e(s, 'a')).toMatchObject({slotId: 's2'});
    expect(e(s, 'a').away).toBeUndefined();
    // The cover goes back to the front of the line.
    expect(waitingLine(s).map(x => x.userId)).toEqual(['b', 'c']);
    expect(e(s, 'b').covering).toBeUndefined();
  });
  it('a named cover (not in the queue) leaves when it ends; partners leaving tidy up', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    const helper = () => Object.values(s.entries).find(x => x.ign === 'Helper');
    expect(helper()).toMatchObject({slotId: 's2', covering: {forId: 'u:a'}});
    s = run(s, 'lead', {a: 'cover_end', entryId: 'u:a'}).state;
    expect(helper()).toBeUndefined();
    expect(e(s, 'a').slotId).toBe('s2');
    // Again; this time the cover is removed from the party: the player gets the spot back.
    s = run(s, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    s = run(s, 'lead', {
      a: 'remove_from_party',
      entryId: helper()!.id,
      reason: 'done',
    }).state;
    expect(e(s, 'a')).toMatchObject({slotId: 's2'});
    expect(e(s, 'a').away).toBeUndefined();
    // And if the away player leaves, the cover just stays as a normal player.
    s = run(s, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    s = run(s, 'a', {a: 'leave'}).state;
    expect(helper()).toMatchObject({slotId: 's2'});
    expect(helper()!.covering).toBeUndefined();
    expect(
      err(s, 'lead', {
        a: 'cover_start',
        entryId: helper()!.id,
        minutes: 0,
        ign: 'X1',
      }),
    ).toBe('bad_input');
  });
});

describe('leaders move other leaders', () => {
  it('a co-leader in a spot can be moved off it, out of the party, and back, by another leader', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: true}).state;
    const spot = e(s, 'a').slotId;
    expect(spot).toBeTruthy();
    s = run(s, 'lead', {a: 'leader_spot', userId: 'a', slotId: null}).state; // off the spot, still in the party
    expect(e(s, 'a')).toMatchObject({state: 'party', slotId: null});
    s = run(s, 'lead', {a: 'leader_party', userId: 'a', inParty: false}).state; // out of the party, still co-leading
    expect(e(s, 'a')).toBeUndefined();
    expect(s.coLeads?.a).toBeTruthy();
    s = run(s, 'a', {a: 'leader_party', userId: 'lead', inParty: false}).state; // the co-leader moves the leader out too
    expect(e(s, 'lead')).toBeUndefined();
    s = run(s, 'a', {a: 'leader_party', userId: 'a', inParty: true}).state;
    s = run(s, 'lead', {a: 'leader_spot', userId: 'a', slotId: spot!}).state; // and back into a spot
    expect(e(s, 'a')).toMatchObject({state: 'party', slotId: spot});
    expect(
      err(s, 'lead', {a: 'leader_spot', userId: 'nobody', slotId: null}),
    ).toBe('bad_input');
  });
});

describe('leader ping (nudge)', () => {
  it('alerts the player, at most every 30 seconds, and only from a leader', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'nudge', entryId: 'u:b'});
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'nudge', pos: 2}),
      }),
    );
    expect(err(r.state, 'lead', {a: 'nudge', entryId: 'u:b'})).toBe(
      'rate_limited',
    );
    expect(err(r.state, 'a', {a: 'nudge', entryId: 'u:b'})).toBe('not_leader');
    t += 31_000;
    expect(err(r.state, 'lead', {a: 'nudge', entryId: 'u:b'})).toBe('ok');
  });
});

describe('nobody gets stuck invisible', () => {
  it('a co-leader in the party without a spot goes to the front of the line when demoted', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: true}).state;
    expect(e(s, 'a')).toMatchObject({state: 'party', slotId: null});
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: false}).state;
    expect(e(s, 'a')).toMatchObject({state: 'waiting'});
    expect(waitingLine(s).map(x => x.userId)).toEqual(['a', 'b']);
  });
  it('if the cover is swapped out and the spot refilled, the away player goes to the front of the line', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'c', {a: 'join'}).state;
    s = run(s, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    const helper = Object.values(s.entries).find(x => x.ign === 'Helper')!;
    s = run(s, 'lead', {
      a: 'swap',
      outEntryId: helper.id,
      inEntryId: 'u:c',
    }).state;
    expect(e(s, 'c')).toMatchObject({state: 'party', slotId: 's2'});
    expect(e(s, 'a')).toMatchObject({state: 'waiting'});
    expect(e(s, 'a').away).toBeUndefined();
    expect(waitingLine(s).map(x => x.userId)).toEqual(['a', 'b']);
  });
});

describe('swap', () => {
  it('swaps a seated player out for someone in line, in one action', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'c', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'swap', outEntryId: 'u:a', inEntryId: 'u:c'});
    s = r.state;
    expect(e(s, 'a')).toBeUndefined();
    expect(e(s, 'c')).toMatchObject({state: 'party', slotId: 's2'});
    expect(waitingLine(s).map(x => x.userId)).toEqual(['b']);
    expect(r.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['c'],
        note: expect.objectContaining({k: 'called', slotTag: 'Octo 2'}),
      }),
    );
    expect(
      err(s, 'lead', {a: 'swap', outEntryId: 'u:lead', inEntryId: 'u:b'}),
    ).toBe('leader_cannot_leave');
    expect(err(s, 'b', {a: 'swap', outEntryId: 'u:c', inEntryId: 'u:b'})).toBe(
      'not_leader',
    );
  });
});

describe('leaders outside the party', () => {
  it('a leader can run the queue from outside the party, and step back in', () => {
    let s = createQueue(
      'q2',
      prof('lead'),
      preset,
      {world: 'Classic', channel: 7, leaderInParty: false},
      ctx(),
    );
    s.settings.autoCall = false;
    expect(e(s, 'lead')).toBeUndefined();
    expect(freeSlots(s).length).toBe(3);
    expect(leaderIgnOf(s)).toBe('Plead');
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect(e(s, 'a').state).toBe('called');
    s = run(s, 'lead', {
      a: 'leader_party',
      userId: 'lead',
      inParty: true,
    }).state;
    expect(e(s, 'lead')).toMatchObject({state: 'party', slotId: null});
    s = run(s, 'lead', {
      a: 'leader_party',
      userId: 'lead',
      inParty: false,
    }).state;
    expect(e(s, 'lead')).toBeUndefined();
  });
  it('co-leaders can be outside the party; leaders can move each other out; the role stays', () => {
    let s = q();
    s = run(
      s,
      'lead',
      {a: 'add_member', userId: 'c', colead: true, outOfParty: true},
      {memberProfile: prof('c')},
    ).state;
    expect(e(s, 'c')).toBeUndefined();
    expect(s.coLeads).toEqual({c: 'Pc'});
    expect(
      projectFor(
        s,
        {
          userId: 'c',
          ign: null,
          watchParty: false,
          isSubscriber: false,
          now: t,
        },
        0,
      ).role,
    ).toBe('leader');
    // The co-leader takes the leader out of the party (freeing the leader's spot).
    s = run(s, 'c', {a: 'leader_party', userId: 'lead', inParty: false}).state;
    expect(e(s, 'lead')).toBeUndefined();
    expect(freeSlots(s).length).toBe(3);
    // A co-leader in the party who leaves keeps the role.
    s = run(s, 'c', {a: 'leader_party', userId: 'c', inParty: true}).state;
    s = run(s, 'c', {a: 'leave'}).state;
    expect(s.coLeads?.c).toBe('Pc');
    // Stop co-leading by user id (they're outside the party).
    s = run(s, 'lead', {a: 'set_colead', userId: 'c', on: false}).state;
    expect(s.coLeads?.c).toBeUndefined();
    expect(
      err(s, 'lead', {a: 'leader_party', userId: 'a', inParty: true}),
    ).toBe('bad_input');
  });
});

describe('training time and ETAs', () => {
  it('leader sets and extends training time; the line gets ETAs from it', () => {
    let s = q(); // spots: Octo 1 (leader), Octo 2, Dusk 1
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'x', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:x', slotId: 's3'}).state;
    const seatedAt = e(s, 'a').seatedAt!;
    s = run(s, 'lead', {a: 'set_training', entryId: 'u:a', minutes: 30}).state;
    s = run(s, 'lead', {a: 'set_training', entryId: 'u:x', minutes: 90}).state;
    s = run(s, 'lead', {
      a: 'set_training',
      entryId: 'u:lead',
      minutes: 120,
    }).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'c', {a: 'join', want: 'Dusk'}).state;
    const now = t;
    const etas = lineEtas(s, now);
    // b takes Octo 2 when a's 30 min are up; c waits for Dusk 1 (x has 90 min).
    expect(Math.abs(etas['u:b'].at - (seatedAt + 30 * 60_000))).toBeLessThan(
      61_000,
    );
    expect(etas['u:b'].approx).toBe(false);
    expect(etas['u:c'].at).toBeGreaterThan(etas['u:b'].at);
    // Extend a by 15 min: b's ETA moves.
    s = run(s, 'lead', {a: 'set_training', entryId: 'u:a', minutes: 45}).state;
    expect(lineEtas(s, now)['u:b'].at - etas['u:b'].at).toBeGreaterThanOrEqual(
      14 * 60_000,
    );
    // Everyone can see the countdown and their ETA.
    const v = memberView(s, {
      userId: 'b',
      ign: null,
      watchParty: false,
      isSubscriber: false,
      now,
    });
    expect(v.board.slots[1].who).toMatchObject({ign: 'Pa', trainingMin: 45});
    expect(v.myEta?.at).toBe(lineEtas(s, now)['u:b'].at);
    expect(err(s, 'b', {a: 'set_training', entryId: 'u:b', minutes: 10})).toBe(
      'not_leader',
    );
    expect(
      err(s, 'lead', {a: 'set_training', entryId: 'u:a', minutes: 0}),
    ).toBe('bad_input');
  });
  it('unknown training times give an approximate ETA', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'x', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:x', slotId: 's3'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    expect(lineEtas(s, t)['u:b'].approx).toBe(true);
  });
  it('a called player’s spot is not free: it counts their session from arrival', () => {
    let s = run(q(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'set_training', entryId: 'u:a', minutes: 60}).state;
    const at = lineEtas(s, t)['u:b'].at;
    expect(at - t).toBeGreaterThanOrEqual(60 * 60_000);
  });
  it('someone running over frees their spot a little later, not “now”', () => {
    let s = run(q(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'lead', {a: 'set_training', entryId: 'u:a', minutes: 30}).state;
    s = run(s, 'b', {a: 'join'}).state;
    const later = t + 45 * 60_000;
    const eta = lineEtas(s, later)['u:b'];
    expect(eta.at - later).toBeGreaterThanOrEqual(14 * 60_000);
    expect(eta.approx).toBe(true);
  });
  it('each hand-over adds a few minutes', () => {
    let s = run(q(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'set_training', entryId: 'u:b', minutes: 60}).state;
    s = run(s, 'c', {a: 'join'}).state;
    const etas = lineEtas(s, t);
    expect(etas['u:c'].at - etas['u:b'].at).toBeGreaterThanOrEqual(63 * 60_000);
  });
  it('someone queued as leader is never called to a spot; the leader brings them in as co-leader', () => {
    let s = run(q(), 'a', {a: 'join', want: 'leader'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    expect(e(s, 'a').want).toBe('Leader');
    expect(lineEtas(s, t)['u:a']).toBeUndefined();
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect([e(s, 'a').state, e(s, 'b').state]).toEqual(['waiting', 'called']);
    expect(err(s, 'lead', {a: 'call_next'})).toBe('no_waiting_for_spot');
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: true}).state;
    expect([e(s, 'a').state, e(s, 'a').slotId]).toEqual(['party', null]);
    expect(s.coLeads?.a).toBe('Pa');
  });
  it('new queues auto-seat on “On my way”, and the leader can still mark a no-show for 5 minutes', () => {
    let s = q();
    expect(s.settings.autoSeat).toBe(true);
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    const slot = e(s, 'a').calledSlot;
    s = run(s, 'a', {a: 'ack'}).state;
    expect([e(s, 'a').state, e(s, 'a').slotId, e(s, 'a').onWayAt]).toEqual([
      'party',
      slot,
      t,
    ]);
    s = run(s, 'lead', {a: 'no_show', entryId: 'u:a'}, {now: t + 60_000}).state;
    expect(e(s, 'a')).toBeUndefined();
    expect([e(s, 'b').state, e(s, 'b').calledSlot]).toEqual(['called', slot]);
    s = run(s, 'b', {a: 'ack'}).state;
    expect(
      err(s, 'lead', {a: 'no_show', entryId: 'u:b'}, {now: t + 6 * 60_000}),
    ).toBe('not_called');
  });
  it('new queues call players automatically: joining an open spot calls you, and leaving hands the spot on', () => {
    let s = createQueue(
      'q9',
      prof('lead', 'Brightvane'),
      preset,
      {world: 'Classic', channel: 3},
      ctx(),
    );
    expect(s.settings.autoCall).toBe(true);
    s = run(s, 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    s = run(s, 'a', {a: 'join'}).state;
    expect([e(s, 'a').state, e(s, 'a').calledSlot]).toEqual(['called', 's2']);
    s = run(s, 'a', {a: 'ack'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    expect(e(s, 'b').state).toBe('waiting');
    s = run(s, 'a', {a: 'leave'}).state; // "I'm done"
    expect([e(s, 'b').state, e(s, 'b').calledSlot]).toEqual(['called', 's2']);
  });
  it('a player can extend their own time (from now if it already ran out)', () => {
    let s = run(q(), 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    s = run(s, 'lead', {a: 'set_training', entryId: 'u:a', minutes: 60}).state;
    s = run(s, 'a', {a: 'extend', minutes: 60}, {now: t + 90 * 60_000}).state;
    expect(e(s, 'a').trainingMin).toBeGreaterThanOrEqual(150);
    expect(e(s, 'a').trainingMin).toBeLessThanOrEqual(151);
    expect(err(s, 'b', {a: 'extend', minutes: 60})).toBe('not_in');
  });
  it('learns this queue’s real session length for players with no time set', () => {
    let s = run(q(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    expect(assumedMin(s)).toBe(120);
    let now = t;
    for (const u of ['a', 'b', 'c']) {
      s = run(s, u, {a: 'join'}, {now}).state;
      s = run(
        s,
        'lead',
        {a: 'seat', entryId: `u:${u}`, slotId: 's2'},
        {now},
      ).state;
      now += 180 * 60_000;
      s = run(s, u, {a: 'leave'}, {now}).state;
    }
    expect(s.sessions?.n).toBe(3);
    expect(assumedMin(s)).toBe(180);
  });
});

describe('QueueSync', () => {
  it('stops predicting an action once it is acknowledged (no double call_next)', () => {
    let s = q();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    const sync = new QueueSync(
      {userId: 'lead', profile: prof('lead', 'Brightvane')},
      () => t,
    );
    sync.receive({
      t: 'snap',
      v: 1,
      now: t,
      role: 'leader',
      state: s,
      subscribers: 0,
    });
    const seq = sync.act({a: 'call_next'});
    const s2 = run(s, 'lead', {a: 'call_next'}).state;
    // Server sends the new state first, then the ack.
    sync.receive({
      t: 'snap',
      v: 2,
      now: t,
      role: 'leader',
      state: s2,
      subscribers: 0,
    });
    const r = sync.receive({t: 'ack', seq});
    expect(r.changed).toBe(true);
    const shown = sync.shown()!;
    expect(
      Object.values((shown.state as QueueState).entries).filter(
        e => e.state === 'called',
      ).length,
    ).toBe(1);
  });
});

describe('auto-seat', () => {
  it('seats a called player when they tap On my way, if the leader turned it on', () => {
    let s = run(q(), 'lead', {a: 'update', autoSeat: false}).state;
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next', slotId: 's2'}).state;
    s = run(s, 'a', {a: 'ack'}).state;
    expect(e(s, 'a').state).toBe('called');
    s = run(s, 'lead', {a: 'update', autoSeat: true}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next', slotId: 's3'}).state;
    s = run(s, 'b', {a: 'ack'}).state;
    expect(e(s, 'b')).toMatchObject({state: 'party', slotId: 's3'});
  });
});

describe('leader picks the spot type when adding', () => {
  it('sets what the added player waits for', () => {
    let s = q();
    s = run(s, 'lead', {a: 'add_player', ign: 'Handy', want: 'dusk'}).state;
    s = run(
      s,
      'lead',
      {a: 'add_member', userId: 'b', want: 'Octo'},
      {memberProfile: prof('b')},
    ).state;
    const line = waitingLine(s);
    expect(line.map(x => [x.ign, x.want])).toEqual([
      ['Handy', 'Dusk'],
      ['Pb', 'Octo'],
    ]);
    expect(err(s, 'lead', {a: 'add_player', ign: 'Nope1', want: 'Moon'})).toBe(
      'bad_input',
    );
  });
});
