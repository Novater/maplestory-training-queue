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
let clock = 1_000_000;
let counter = 0;
const ctx = (extra: Partial<EngineCtx> = {}): EngineCtx => ({
  now: (clock += 1000),
  newId: () => `id${++counter}`,
  ...extra,
});

function newQueue(): QueueState {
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
function expectError(
  s: QueueState,
  who: string,
  act: Action,
  extra: Partial<EngineCtx> = {},
) {
  const r = apply(s, {userId: who, profile: prof(who)}, act, ctx(extra));
  return r.ok ? 'ok' : r.error;
}
const entryOf = (s: QueueState, who: string) => s.entries[`u:${who}`];

describe('create', () => {
  it('builds slots from the preset and seats the leader in slot 1', () => {
    const s = newQueue();
    expect(Object.keys(s.slots)).toEqual(['s1', 's2', 's3']);
    expect(entryOf(s, 'lead').state).toBe('party');
    expect(entryOf(s, 'lead').slotId).toBe('s1');
    expect(s.status).toBe('open');
  });
});

describe('join / leave', () => {
  it('adds to the end, one entry per person', () => {
    let s = newQueue();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join', trainingMin: 90}).state;
    expect(waitingLine(s).map(x => x.userId)).toEqual(['a', 'b']);
    expect(entryOf(s, 'b').trainingMin).toBe(90);
    expect(expectError(s, 'a', {a: 'join'})).toBe('already_in');
  });
  it('rejects joins while paused, and leader leaving', () => {
    let s = newQueue();
    s = run(s, 'lead', {a: 'set_status', status: 'paused'}).state;
    expect(expectError(s, 'a', {a: 'join'})).toBe('not_open');
    expect(expectError(s, 'lead', {a: 'leave'})).toBe('leader_cannot_leave');
  });
  it('member can leave', () => {
    let s = run(newQueue(), 'a', {a: 'join'}).state;
    s = run(s, 'a', {a: 'leave'}).state;
    expect(entryOf(s, 'a')).toBeUndefined();
    expect(expectError(s, 'a', {a: 'leave'})).toBe('not_in');
  });
});

describe('call, seat, no-show', () => {
  it('calls the first waiting player to the first free slot and notifies them', () => {
    let state = run(run(newQueue(), 'a', {a: 'join'}).state, 'b', {
      a: 'join',
    }).state;
    const r = run(state, 'lead', {a: 'call_next'});
    state = r.state;
    expect(entryOf(state, 'a').state).toBe('called');
    expect(entryOf(state, 'a').calledSlot).toBe('s2');
    expect(r.effects[0]).toMatchObject({
      e: 'notify',
      userIds: ['a'],
      note: {k: 'called', slotTag: 'Octo 2'},
    });
  });
  it('only the leader can call', () => {
    const s = run(newQueue(), 'a', {a: 'join'}).state;
    expect(expectError(s, 'a', {a: 'call_next'})).toBe('not_leader');
  });
  it('never calls more people than there are free slots', () => {
    let s = newQueue();
    for (const p of ['a', 'b', 'c']) s = run(s, p, {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect(freeSlots(s)).toHaveLength(0);
    expect(expectError(s, 'lead', {a: 'call_next'})).toBe('no_free_slot');
  });
  it('seat moves a called player into the slot', () => {
    let nextState = run(
      run(newQueue(), 'lead', {a: 'update', autoSeat: false}).state,
      'a',
      {
        a: 'join',
      },
    ).state;
    nextState = run(nextState, 'lead', {a: 'call_next'}).state;
    nextState = run(nextState, 'a', {a: 'ack'}).state;
    expect(entryOf(nextState, 'a').ack).toBe(true);
    nextState = run(nextState, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    expect(entryOf(nextState, 'a')).toMatchObject({
      state: 'party',
      slotId: 's2',
    });
    expect(entryOf(nextState, 'a').seatedAt).not.toBeNull();
  });
  it('no-show takes the player out of the queue, tells them, and calls the next', () => {
    let state = newQueue();
    for (const player of ['a', 'b'])
      state = run(state, player, {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    const result = run(state, 'lead', {a: 'no_show', entryId: 'u:a'});
    state = result.state;
    expect(entryOf(state, 'a')).toBeUndefined();
    expect(entryOf(state, 'b')).toMatchObject({
      state: 'called',
      calledSlot: 's2',
    });
    expect(
      result.effects.some(
        x =>
          x.e === 'notify' &&
          x.note.k === 'removed' &&
          x.note.noShow &&
          x.userIds.includes('a'),
      ),
    ).toBe(true);
  });
  it('no-show with nobody else waiting leaves the spot open', () => {
    let s = run(newQueue(), 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'no_show', entryId: 'u:a'}).state;
    expect(entryOf(s, 'a')).toBeUndefined();
    expect(freeSlots(s).length).toBe(2);
  });
});

describe('guild rules', () => {
  it('has no limit on players from the same guild', () => {
    let nextState = newQueue(); // the leader is in Brightvane
    nextState = run(nextState, 'a', {a: 'join'}, {}, 'Brightvane').state;
    nextState = run(nextState, 'b', {a: 'join'}, {}, 'Brightvane').state;
    nextState = run(nextState, 'lead', {a: 'call_next'}).state;
    nextState = run(nextState, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    nextState = run(nextState, 'lead', {a: 'call_next'}).state;
    nextState = run(nextState, 'lead', {a: 'seat', entryId: 'u:b'}).state;
    expect([
      entryOf(nextState, 'a').state,
      entryOf(nextState, 'b').state,
    ]).toEqual(['party', 'party']);
  });
  it('a reserved spot calls its guild first, ahead of earlier players', () => {
    let state = run(newQueue(), 'lead', {
      a: 'reserve',
      slotId: 's2',
      guild: 'Lanternfall',
    }).state;
    state = run(state, 'a', {a: 'join'}, {}, 'Oakhollow').state;
    state = run(state, 'b', {a: 'join'}, {}, 'lanternfall').state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    expect([entryOf(state, 'b').state, entryOf(state, 'b').calledSlot]).toEqual(
      ['called', 's2'],
    );
    state = run(state, 'lead', {a: 'call_next'}).state;
    expect([entryOf(state, 'a').state, entryOf(state, 'a').calledSlot]).toEqual(
      ['called', 's3'],
    );
  });
  it('a reserved spot falls back to the line and never blocks anyone', () => {
    let state = newQueue();
    state = run(state, 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: 'Lanternfall'},
      ],
    }).state;
    state = run(state, 'a', {a: 'join'}, {}, 'Oakhollow').state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    expect(entryOf(state, 'a').calledSlot).toBe('s2');
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    expect([entryOf(state, 'a').state, entryOf(state, 'a').slotId]).toEqual([
      'party',
      's2',
    ]);
  });
  it('non-members get an unreserved spot first when both are open', () => {
    let s = run(newQueue(), 'lead', {
      a: 'reserve',
      slotId: 's2',
      guild: 'Lanternfall',
    }).state;
    s = run(s, 'a', {a: 'join'}, {}, 'Oakhollow').state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    expect(entryOf(s, 'a').calledSlot).toBe('s3');
  });
  it('only leaders reserve; null clears it', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    expect(
      expectError(state, 'a', {a: 'reserve', slotId: 's2', guild: 'X'}),
    ).toBe('not_leader');
    state = run(state, 'lead', {
      a: 'reserve',
      slotId: 's2',
      guild: ' Lanternfall ',
    }).state;
    expect(state.slots.s2.reservedGuild).toBe('Lanternfall');
    state = run(state, 'lead', {a: 'reserve', slotId: 's2', guild: null}).state;
    expect(state.slots.s2.reservedGuild).toBe(null);
  });
});

describe('leader tools', () => {
  it('moves a waiting player by changing only that entry', () => {
    let s = newQueue();
    for (const p of ['a', 'b', 'c']) s = run(s, p, {a: 'join'}).state;
    const before = s;
    s = run(s, 'lead', {a: 'move', entryId: 'u:c', toIndex: 0}).state;
    expect(waitingLine(s).map(x => x.userId)).toEqual(['c', 'a', 'b']);
    const changed = diff(before.entries, s.entries, 1);
    expect(changed).toHaveLength(1);
  });
  it('adds a player by hand, unique IGN', () => {
    let s = newQueue();
    s = run(s, 'lead', {a: 'add_player', ign: 'Sunnet'}).state;
    expect(waitingLine(s)[0]).toMatchObject({ign: 'Sunnet', userId: null});
    expect(expectError(s, 'lead', {a: 'add_player', ign: 'sunnet'})).toBe(
      'ign_taken',
    );
    expect(expectError(s, 'lead', {a: 'add_player', ign: 'Bad Name!'})).toBe(
      'bad_input',
    );
  });
  it('changing channel notifies everyone else', () => {
    const state = run(newQueue(), 'a', {a: 'join'}).state;
    const r = run(state, 'lead', {a: 'update', channel: 9});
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
    const s = newQueue();
    expect(
      expectError(s, 'lead', {a: 'update', slots: [{tag: 'Only'}] as never}),
    ).toBe('slot_held');
  });
  it('hands leadership to a party member only', () => {
    let s = run(newQueue(), 'a', {a: 'join'}).state;
    expect(expectError(s, 'lead', {a: 'transfer_leader', entryId: 'u:a'})).toBe(
      'not_party',
    );
    s = run(s, 'lead', {a: 'call_next'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    s = run(s, 'lead', {a: 'transfer_leader', entryId: 'u:a'}).state;
    expect(s.leaderId).toBe('a');
    expect(expectError(s, 'lead', {a: 'call_next'})).toBe('not_leader');
  });
  it('closing notifies everyone and blocks further actions', () => {
    const s = run(newQueue(), 'a', {a: 'join'}).state;
    const r = run(s, 'lead', {a: 'set_status', status: 'closed'});
    expect(r.effects[0]).toMatchObject({note: {k: 'closed'}, userIds: ['a']});
    expect(expectError(r.state, 'b', {a: 'join'})).toBe('closed');
  });
  it('keeps only the last 30 log items', () => {
    let s = newQueue();
    for (let i = 0; i < 40; i++)
      s = run(s, 'lead', {
        a: 'set_status',
        status: i % 2 ? 'open' : 'paused',
      }).state;
    expect(Object.keys(s.log)).toHaveLength(30);
  });
  it('auto-call fills a freed slot in the same step', () => {
    let state = newQueue();
    state = run(state, 'lead', {a: 'update', autoCall: true}).state;
    for (const player of ['a', 'b', 'c'])
      state = run(state, player, {a: 'join'}).state;
    // Joining an open spot calls you straight away; the third waits.
    expect([
      entryOf(state, 'a').state,
      entryOf(state, 'b').state,
      entryOf(state, 'c').state,
    ]).toEqual(['called', 'called', 'waiting']);
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    state = run(state, 'lead', {
      a: 'remove_from_party',
      entryId: 'u:a',
      reason: 'done',
    }).state;
    expect(entryOf(state, 'c').state).toBe('called');
  });
});

describe('fill pings', () => {
  function withOpenSlot() {
    let s = newQueue();
    s = run(s, 'a', {a: 'join'}).state;
    return s;
  }
  it('line member accepts; first accept wins', () => {
    let state = run(withOpenSlot(), 'b', {a: 'join'}).state;
    const result = run(state, 'lead', {
      a: 'ping_fill',
      slotId: 's3',
      audience: 'line',
    });
    expect(result.effects[0]).toMatchObject({
      e: 'fill_ping',
      lineUserIds: ['a', 'b'],
    });
    state = result.state;
    const pingId = state.ping!.id;
    state = run(state, 'b', {a: 'accept_fill', pingId}).state;
    expect(entryOf(state, 'b')).toMatchObject({
      state: 'called',
      calledSlot: 's3',
      fill: true,
      fillOrigin: 'line',
      ack: true,
    });
    expect(state.ping).toBeNull();
    expect(expectError(state, 'a', {a: 'accept_fill', pingId})).toBe('no_ping');
  });
  it('subscriber accepts and gets an entry; non-subscriber cannot', () => {
    let state = run(withOpenSlot(), 'lead', {
      a: 'ping_fill',
      slotId: 's3',
      audience: 'subscribers',
    }).state;
    const pingId = state.ping!.id;
    expect(
      expectError(
        state,
        'x',
        {a: 'accept_fill', pingId},
        {isSubscriber: false},
      ),
    ).toBe('not_eligible');
    expect(expectError(state, 'a', {a: 'accept_fill', pingId})).toBe(
      'not_eligible',
    ); // in the line, ping is for subscribers
    state = run(
      state,
      'x',
      {a: 'accept_fill', pingId},
      {isSubscriber: true},
    ).state;
    expect(entryOf(state, 'x')).toMatchObject({
      state: 'called',
      fill: true,
      fillOrigin: 'subscribers',
    });
  });
  it('expires after 2 minutes', () => {
    const nextState = run(withOpenSlot(), 'lead', {
      a: 'ping_fill',
      slotId: 's3',
      audience: 'both',
    }).state;
    const pingId = nextState.ping!.id;
    clock += 121_000;
    expect(expectError(nextState, 'a', {a: 'accept_fill', pingId})).toBe(
      'ping_expired',
    );
  });
  it('cannot ping a slot that is held', () => {
    expect(
      expectError(newQueue(), 'lead', {
        a: 'ping_fill',
        slotId: 's1',
        audience: 'line',
      }),
    ).toBe('slot_taken');
  });
});

describe('claiming a hand-added entry', () => {
  it('joining with the same IGN takes over that entry and its place', () => {
    let state = run(newQueue(), 'x', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'add_player', ign: 'Pclaim'}).state;
    state = run(state, 'y', {a: 'join'}).state;
    const view = memberView(state, {
      userId: 'claim',
      ign: 'pclaim',
      watchParty: false,
      isSubscriber: false,
      now: clock,
    });
    expect(view.claim).toEqual({state: 'waiting', pos: 2});
    state = apply(
      state,
      {userId: 'claim', profile: {userId: 'claim', ign: 'Pclaim', guild: 'G'}},
      {a: 'join'},
      ctx(),
    ).ok
      ? (
          apply(
            state,
            {
              userId: 'claim',
              profile: {userId: 'claim', ign: 'Pclaim', guild: 'G'},
            },
            {a: 'join'},
            ctx(),
          ) as {state: QueueState}
        ).state
      : state;
    expect(waitingLine(state).map(x => x.ign)).toEqual(['Px', 'Pclaim', 'Py']);
    const mine = Object.values(state.entries).find(x => x.ign === 'Pclaim')!;
    expect(mine).toMatchObject({userId: 'claim', guild: 'G'});
    expect(
      memberView(state, {
        userId: 'claim',
        ign: 'Pclaim',
        watchParty: false,
        isSubscriber: false,
        now: clock,
      }).myPos,
    ).toBe(2);
  });
  it('a called hand-added player who claims gets alerts from then on', () => {
    let state = run(newQueue(), 'lead', {a: 'add_player', ign: 'Pcall'}).state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    state = (
      apply(
        state,
        {userId: 'call', profile: {userId: 'call', ign: 'Pcall', guild: null}},
        {a: 'join'},
        ctx(),
      ) as {state: QueueState}
    ).state;
    expect(
      Object.values(state.entries).find(x => x.ign === 'Pcall')!.userId,
    ).toBe('call');
    const r = run(state, 'lead', {
      a: 'no_show',
      entryId: Object.values(state.entries).find(x => x.ign === 'Pcall')!.id,
    });
    expect(
      r.effects.some(x => x.e === 'notify' && x.userIds.includes('call')),
    ).toBe(true);
  });
});

describe('leader in the party without a spot', () => {
  it('can open without a spot, take one later, and step out again', () => {
    let state = createQueue(
      'q2',
      prof('lead', 'Brightvane'),
      preset,
      {world: 'Classic', channel: 4, leaderTakesSpot: false},
      ctx(),
    );
    expect(entryOf(state, 'lead')).toMatchObject({
      state: 'party',
      slotId: null,
    });
    expect(freeSlots(state)).toHaveLength(3);
    expect(
      memberView(state, {
        userId: 'x',
        watchParty: true,
        isSubscriber: false,
        now: clock,
      }).counts,
    ).toMatchObject({party: 0, extra: 1});
    state = run(state, 'lead', {a: 'leader_spot', slotId: 's3'}).state;
    expect(entryOf(state, 'lead').slotId).toBe('s3');
    expect(expectError(state, 'lead', {a: 'leader_spot', slotId: 's3'})).toBe(
      'ok',
    );
    state = run(state, 'lead', {a: 'leader_spot', slotId: null}).state;
    expect(entryOf(state, 'lead').slotId).toBeNull();
    expect(entryOf(state, 'lead').seatedAt).not.toBeNull();
  });
  it("doesn't count toward the guild limit or block a spot", () => {
    let state = createQueue(
      'q3',
      prof('lead', 'Brightvane'),
      preset,
      {world: 'Classic', channel: 4, leaderTakesSpot: false},
      ctx(),
    );
    state.settings.autoCall = false;
    state = run(state, 'a', {a: 'join'}, {}, 'Brightvane').state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    expect(
      run(state, 'lead', {a: 'seat', entryId: 'u:a'}).state.entries['u:a']
        .state,
    ).toBe('party');
  });
  it('only the leader can change it, and only into a free spot', () => {
    let s = run(newQueue(), 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state; // a called to s2
    expect(expectError(s, 'a', {a: 'leader_spot', slotId: null})).toBe(
      'not_leader',
    );
    expect(expectError(s, 'lead', {a: 'leader_spot', slotId: 's2'})).toBe(
      'slot_taken',
    );
  });
});

describe('randoms', () => {
  it('fills an open slot with a placeholder that blocks calls and can be removed', () => {
    let state = run(newQueue(), 'lead', {a: 'seat_random', slotId: 's2'}).state;
    state = run(state, 'lead', {a: 'seat_random', slotId: 's3'}).state;
    const randoms = Object.values(state.entries).filter(x => x.random);
    expect(randoms.map(x => x.ign).sort()).toEqual(['Random', 'Random 2']);
    expect(randoms[0]).toMatchObject({state: 'party', userId: null});
    expect(expectError(state, 'lead', {a: 'seat_random', slotId: 's2'})).toBe(
      'slot_taken',
    );
    state = run(state, 'a', {a: 'join'}).state;
    expect(expectError(state, 'lead', {a: 'call_next'})).toBe('no_free_slot');
    const random = randoms.find(x => x.slotId === 's2')!;
    state = run(state, 'lead', {
      a: 'remove_from_party',
      entryId: random.id,
      reason: 'done',
    }).state;
    expect(
      run(state, 'lead', {a: 'call_next'}).state.entries['u:a'].calledSlot,
    ).toBe('s2');
  });
  it('a real player called Random can still join, and randoms are never claimable', () => {
    let state = run(newQueue(), 'lead', {a: 'seat_random', slotId: 's2'}).state;
    const result = apply(
      state,
      {userId: 'rnd', profile: {userId: 'rnd', ign: 'Random', guild: null}},
      {a: 'join'},
      ctx(),
    );
    expect(result.ok).toBe(true);
    state = (result as {state: QueueState}).state;
    expect(state.entries['u:rnd'].state).toBe('waiting');
    expect(Object.values(state.entries).find(x => x.random)!.userId).toBeNull();
  });
});

describe('moving seated players between slots', () => {
  function two() {
    let s = run(newQueue(), 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'call_next'}).state;
    return run(s, 'lead', {a: 'seat', entryId: 'u:a'}).state; // lead s1, a s2
  }
  it('moves to a free slot and keeps the time in the party', () => {
    const initial = two();
    const s = run(initial, 'lead', {
      a: 'move_slot',
      entryId: 'u:a',
      slotId: 's3',
    }).state;
    expect(entryOf(s, 'a').slotId).toBe('s3');
    expect(entryOf(s, 'a').seatedAt).toBe(entryOf(initial, 'a').seatedAt);
  });
  it('swaps with someone seated there', () => {
    const s = run(two(), 'lead', {
      a: 'move_slot',
      entryId: 'u:a',
      slotId: 's1',
    }).state;
    expect(entryOf(s, 'a').slotId).toBe('s1');
    expect(entryOf(s, 'lead').slotId).toBe('s2');
  });
  it('refuses a slot someone is on the way to and non-leaders; reserved spots never block', () => {
    let state = run(two(), 'b', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next'}).state; // b called to s3
    expect(
      expectError(state, 'lead', {
        a: 'move_slot',
        entryId: 'u:a',
        slotId: 's3',
      }),
    ).toBe('slot_taken');
    expect(
      expectError(state, 'a', {a: 'move_slot', entryId: 'u:a', slotId: 's1'}),
    ).toBe('not_leader');
    const result = run(two(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: 'Brightvane'},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
        {id: 's3', tag: 'Dusk 1', reservedGuild: 'Lanternfall'},
      ],
    }).state;
    expect(
      entryOf(
        run(result, 'lead', {a: 'move_slot', entryId: 'u:a', slotId: 's3'})
          .state,
        'a',
      ).slotId,
    ).toBe('s3');
  });
});

describe('party changes', () => {
  function seated() {
    let s = run(newQueue(), 'a', {a: 'join'}).state;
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
    expect(entryOf(s, 'a')).toBeUndefined();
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
    let s = run(newQueue(), 'x', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'ping_fill', slotId: 's2', audience: 'line'}).state;
    s = run(s, 'x', {a: 'accept_fill', pingId: s.ping!.id}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:x'}).state;
    const kept = run(s, 'lead', {a: 'promote_fill', entryId: 'u:x'}).state;
    expect(entryOf(kept, 'x').fill).toBe(false);
    const released = run(s, 'lead', {a: 'release_fill', entryId: 'u:x'}).state;
    expect(entryOf(released, 'x').state).toBe('waiting');
  });
});

describe('views and deltas', () => {
  it('member sees their position and the whole board read-only, without account ids', () => {
    let state = newQueue();
    for (const player of ['a', 'b', 'c'])
      state = run(state, player, {a: 'join'}).state;
    const view = memberView(state, {
      userId: 'b',
      watchParty: false,
      isSubscriber: false,
      now: clock,
    });
    expect(view.myPos).toBe(2);
    expect(view.party).toBeNull();
    expect(view.board.line.map(x => x.ign)).toEqual(['Pa', 'Pb', 'Pc']);
    expect(view.board.line[1].me).toBe(true);
    expect(view.board.slots[0].who).toMatchObject({
      ign: 'Plead',
      leader: true,
      state: 'party',
    });
    // Other players' account ids are never sent.
    expect(JSON.stringify(view.board)).not.toContain('"userId"');
    const otherView = memberView(state, {
      userId: 'b',
      watchParty: true,
      isSubscriber: false,
      now: clock,
    });
    expect(Object.values(otherView.party!)[0]).toMatchObject({
      ign: 'Plead',
      leader: true,
      slotTag: 'Octo 1',
    });
  });
  it('a typical delta is small and round-trips', () => {
    let state = newQueue();
    for (let i = 0; i < 25; i++) state = run(state, `p${i}`, {a: 'join'}).state;
    const viewer = {
      userId: 'lead',
      watchParty: false,
      isSubscriber: false,
      now: clock,
    };
    const before = projectFor(state, viewer, 3);
    const afterCall = run(state, 'lead', {a: 'call_next'}).state;
    const after = projectFor(afterCall, viewer, 3);
    const operations = diff(before, after, VIEW_DIFF_DEPTH);
    expect(JSON.stringify(operations).length).toBeLessThan(1024);
    expect(applyOps(before, operations)).toEqual(after);
    const snap = JSON.stringify(after);
    expect(snap.length).toBeLessThan(16_000);
  });
  it('member snapshot is under 5 KB with a full queue', () => {
    let s = newQueue();
    for (let i = 0; i < 30; i++) s = run(s, `p${i}`, {a: 'join'}).state;
    const v = projectFor(
      s,
      {userId: 'p3', watchParty: true, isSubscriber: false, now: clock},
      0,
    );
    expect(JSON.stringify(v).length).toBeLessThan(5000);
  });
});

describe('client sync', () => {
  it('shows the leader’s action before the server confirms, and rolls back a reject', () => {
    const state = run(newQueue(), 'a', {a: 'join'}).state;
    const sync = new QueueSync(
      {userId: 'lead', profile: prof('lead')},
      () => clock,
    );
    sync.receive({
      t: 'snap',
      v: 1,
      now: clock,
      role: 'leader',
      state: state,
      subscribers: 0,
    });
    const sequence = sync.act({a: 'call_next'});
    const shown = sync.shown()!;
    expect(shown.role === 'leader' && shown.state.entries['u:a'].state).toBe(
      'called',
    );
    sync.receive({t: 'nack', seq: sequence, error: 'no_free_slot'});
    const back = sync.shown()!;
    expect(back.role === 'leader' && back.state.entries['u:a'].state).toBe(
      'waiting',
    );
  });
  it('asks for a snapshot when it sees a gap', () => {
    const state = newQueue();
    const sync = new QueueSync({userId: 'lead', profile: prof('lead')});
    sync.receive({
      t: 'snap',
      v: 5,
      now: clock,
      role: 'leader',
      state: state,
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
    const state = newQueue();
    const sync = new QueueSync({userId: 'm', profile: prof('m')});
    sync.receive({
      t: 'snap',
      v: 1,
      now: clock,
      role: 'member',
      state: memberView(state, {
        userId: 'm',
        watchParty: false,
        isSubscriber: false,
        now: clock,
      }),
    });
    sync.act({a: 'join'});
    const shown = sync.shown()!;
    expect(shown.role === 'member' && shown.state.myPos).toBe(1);
  });
});

describe('add a registered player', () => {
  it('adds them to the end of the line as themselves and tells them', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    const result = run(
      state,
      'lead',
      {a: 'add_member', userId: 'b'},
      {memberProfile: prof('b', 'Moonlit')},
    );
    state = result.state;
    expect(waitingLine(state).map(x => x.userId)).toEqual(['a', 'b']);
    expect(entryOf(state, 'b').guild).toBe('Moonlit');
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'added'}),
      }),
    );
    // They can leave on their own, like anyone who joined.
    state = run(state, 'b', {a: 'leave'}).state;
    expect(entryOf(state, 'b')).toBeUndefined();
  });
  it('checks the profile, duplicates and leader rights', () => {
    let state = newQueue();
    expect(
      expectError(
        state,
        'lead',
        {a: 'add_member', userId: 'b'},
        {memberProfile: null},
      ),
    ).toBe('no_player');
    expect(
      expectError(
        state,
        'lead',
        {a: 'add_member', userId: 'b'},
        {memberProfile: prof('c')},
      ),
    ).toBe('no_player');
    state = run(state, 'b', {a: 'join'}).state;
    expect(
      expectError(
        state,
        'lead',
        {a: 'add_member', userId: 'b'},
        {memberProfile: prof('b')},
      ),
    ).toBe('player_in');
    expect(
      expectError(
        state,
        'b',
        {a: 'add_member', userId: 'c'},
        {memberProfile: prof('c')},
      ),
    ).toBe('not_leader');
  });
  it('links a hand-added entry with the same IGN, keeping its place', () => {
    let state = newQueue();
    state = run(state, 'lead', {a: 'add_player', ign: 'Pb'}).state;
    state = run(state, 'a', {a: 'join'}).state;
    state = run(
      state,
      'lead',
      {a: 'add_member', userId: 'b'},
      {memberProfile: prof('b')},
    ).state;
    const line = waitingLine(state);
    expect(line.map(x => x.ign)).toEqual(['Pb', 'Pa']);
    expect(line[0].userId).toBe('b');
  });
});

describe('seat straight from the line', () => {
  it('seats a waiting player in an open spot and tells them', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    const result = run(state, 'lead', {
      a: 'seat',
      entryId: 'u:b',
      slotId: 's3',
    });
    state = result.state;
    expect(entryOf(state, 'b')).toMatchObject({state: 'party', slotId: 's3'});
    expect(waitingLine(state).map(x => x.userId)).toEqual(['a']);
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'called', slotTag: 'Dusk 1'}),
      }),
    );
  });
  it('refuses taken, called-for and missing spots, and non-leaders', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    expect(
      expectError(state, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's1'}),
    ).toBe('slot_taken'); // the leader's spot
    expect(expectError(state, 'lead', {a: 'seat', entryId: 'u:a'})).toBe(
      'bad_slot',
    );
    state = run(state, 'lead', {a: 'call_next', slotId: 's2'}).state; // a is called to s2
    expect(
      expectError(state, 'lead', {a: 'seat', entryId: 'u:b', slotId: 's2'}),
    ).toBe('slot_taken');
    expect(
      expectError(state, 'b', {a: 'seat', entryId: 'u:b', slotId: 's3'}),
    ).toBe('not_leader');
  });
});

describe('add straight to the party', () => {
  it('a registered player goes into the chosen open spot and is told to head over', () => {
    let state = newQueue();
    const result = run(
      state,
      'lead',
      {a: 'add_member', userId: 'b', slotId: 's2'},
      {memberProfile: prof('b')},
    );
    state = result.state;
    expect(entryOf(state, 'b')).toMatchObject({state: 'party', slotId: 's2'});
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'called', slotTag: 'Octo 2'}),
      }),
    );
  });
  it('a hand-added player goes into the chosen spot; taken and missing spots are refused', () => {
    let state = newQueue();
    state = run(state, 'lead', {
      a: 'add_player',
      ign: 'Walkin',
      slotId: 's3',
    }).state;
    const walkIn = Object.values(state.entries).find(x => x.ign === 'Walkin')!;
    expect(walkIn).toMatchObject({state: 'party', slotId: 's3'});
    expect(
      expectError(state, 'lead', {a: 'add_player', ign: 'Other', slotId: 's3'}),
    ).toBe('slot_taken');
    expect(
      expectError(state, 'lead', {a: 'add_player', ign: 'Other', slotId: 's1'}),
    ).toBe('slot_taken');
    expect(
      expectError(state, 'lead', {
        a: 'add_player',
        ign: 'Other',
        slotId: 'nope',
      }),
    ).toBe('bad_slot');
    // Same guild as the leader is fine: there's no per-guild limit.
    expect(
      expectError(state, 'lead', {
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
    expect(spotTypes(newQueue())).toEqual(['Octo', 'Dusk']);
  });
  it('calls only players who want that type (or any), keeping line order', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join', want: 'octo'}).state; // case-insensitive
    state = run(state, 'b', {a: 'join', want: 'Dusk'}).state;
    state = run(state, 'c', {a: 'join'}).state; // any
    expect(entryOf(state, 'a').want).toBe('Octo');
    // Dusk 1 opens: a wants Octo, so b is called.
    state = run(state, 'lead', {a: 'call_next', slotId: 's3'}).state;
    expect(entryOf(state, 'b').state).toBe('called');
    // Octo 2 opens: a is first.
    state = run(state, 'lead', {a: 'call_next', slotId: 's2'}).state;
    expect(entryOf(state, 'a').state).toBe('called');
  });
  it('refuses to call for a spot nobody wants; plain call next finds a match', () => {
    let s = newQueue();
    s = run(s, 'a', {a: 'join', want: 'Dusk'}).state;
    expect(expectError(s, 'lead', {a: 'call_next', slotId: 's2'})).toBe(
      'no_waiting_for_spot',
    );
    s = run(s, 'lead', {a: 'call_next'}).state; // picks Dusk 1 for a
    expect(entryOf(s, 'a')).toMatchObject({state: 'called', calledSlot: 's3'});
  });
  it('positions count only people competing for the same spots; set_want keeps your place', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join', want: 'Octo'}).state;
    state = run(state, 'b', {a: 'join', want: 'Octo'}).state;
    state = run(state, 'c', {a: 'join', want: 'Dusk'}).state;
    state = run(state, 'd', {a: 'join'}).state;
    const position = (who: string) =>
      memberView(state, {
        userId: who,
        ign: null,
        watchParty: false,
        isSubscriber: false,
        now: clock,
      }).myPos;
    expect([
      position('a'),
      position('b'),
      position('c'),
      position('d'),
    ]).toEqual([1, 2, 1, 4]);
    state = run(state, 'b', {a: 'set_want', want: 'Dusk'}).state;
    expect([position('b'), position('c')]).toEqual([1, 2]);
    expect(expectError(state, 'b', {a: 'set_want', want: 'Nope'})).toBe(
      'bad_input',
    );
    expect(expectError(state, 'x', {a: 'join', want: 'Nope'})).toBe(
      'bad_input',
    );
  });
  it('fill pings go only to people in line who want that spot type', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join', want: 'Octo'}).state;
    state = run(state, 'b', {a: 'join', want: 'Dusk'}).state;
    const outcome = run(state, 'lead', {
      a: 'ping_fill',
      slotId: 's3',
      audience: 'line',
    });
    expect(outcome.effects).toContainEqual(
      expect.objectContaining({e: 'fill_ping', lineUserIds: ['b']}),
    );
    expect(
      expectError(outcome.state, 'a', {
        a: 'accept_fill',
        pingId: outcome.state.ping!.id,
      }),
    ).toBe('not_eligible');
  });
});

describe('co-leaders', () => {
  it('a co-leader joins the party without a spot and gets leader controls, except leader-only ones', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    const result = run(
      state,
      'lead',
      {a: 'add_member', userId: 'c', colead: true},
      {memberProfile: prof('c')},
    );
    state = result.state;
    expect(entryOf(state, 'c')).toMatchObject({state: 'party', slotId: null});
    expect(state.coLeads).toEqual({c: 'Pc'});
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['c'],
        note: expect.objectContaining({k: 'added', colead: true}),
      }),
    );
    // All spots but the leader's stay open: 3 slots, co-leader takes none.
    expect(freeSlots(state).length).toBe(2);
    // Co-leader can run the queue...
    state = run(state, 'c', {a: 'call_next', slotId: 's2'}).state;
    expect(entryOf(state, 'a').state).toBe('called');
    expect(Object.values(state.log).at(-1)?.text).toMatch(/^Pc called Pa/);
    // ...but not hand over leadership, pick co-leaders or close the queue.
    expect(
      expectError(state, 'c', {a: 'transfer_leader', entryId: 'u:c'}),
    ).toBe('not_leader');
    expect(
      expectError(state, 'c', {a: 'set_colead', entryId: 'u:a', on: true}),
    ).toBe('not_leader');
    expect(expectError(state, 'c', {a: 'set_status', status: 'closed'})).toBe(
      'not_leader',
    );
    expect(
      projectFor(
        state,
        {
          userId: 'c',
          ign: null,
          watchParty: false,
          isSubscriber: false,
          now: clock,
        },
        0,
      ).role,
    ).toBe('leader');
  });
  it('the leader can make an existing player co-leader and undo it; a co-leader can leave', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {
      a: 'set_colead',
      entryId: 'u:a',
      on: true,
    }).state;
    expect(entryOf(state, 'a')).toMatchObject({state: 'party', slotId: null});
    expect(state.coLeads?.a).toBe('Pa');
    state = run(state, 'lead', {
      a: 'set_colead',
      entryId: 'u:a',
      on: false,
    }).state;
    expect(state.coLeads?.a).toBeUndefined();
    expect(expectError(state, 'a', {a: 'call_next'})).toBe('not_leader');
    state = run(state, 'lead', {
      a: 'set_colead',
      entryId: 'u:a',
      on: true,
    }).state;
    state = run(state, 'a', {a: 'leave'}).state;
    expect(entryOf(state, 'a')).toBeUndefined();
    expect(state.coLeads?.a).toBe('Pa'); // I'm done: still co-leading from outside the party
    // Leave the queue: stops co-leading, out of the queue entirely.
    state = run(state, 'a', {a: 'colead_quit'}).state;
    expect(state.coLeads?.a).toBeUndefined();
    expect(expectError(state, 'a', {a: 'call_next'})).toBe('not_leader');
  });
  it('a co-leader outside the party can leave too', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {
      a: 'set_colead',
      entryId: 'u:a',
      on: true,
    }).state;
    state = run(state, 'a', {
      a: 'leader_party',
      userId: 'a',
      inParty: false,
    }).state;
    expect(entryOf(state, 'a')).toBeUndefined();
    expect(state.coLeads?.a).toBe('Pa');
    state = run(state, 'a', {a: 'colead_quit'}).state;
    expect(state.coLeads?.a).toBeUndefined();
    expect(expectError(state, 'lead', {a: 'colead_quit'})).toBe(
      'leader_cannot_leave',
    );
    expect(expectError(state, 'b', {a: 'colead_quit'})).toBe('not_in');
  });
});

describe('covers', () => {
  it('someone from the line covers a seated player for a while, then the player gets the spot back', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'c', {a: 'join'}).state;
    const result = run(state, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 20,
      fromEntryId: 'u:b',
    });
    state = result.state;
    expect(entryOf(state, 'a')).toMatchObject({
      state: 'party',
      slotId: null,
      away: {slotId: 's2', coverId: 'u:b'},
    });
    expect(entryOf(state, 'b')).toMatchObject({
      state: 'party',
      slotId: 's2',
      covering: {forId: 'u:a', fromLine: true},
    });
    expect(
      entryOf(state, 'b').covering!.until - entryOf(state, 'a').away!.until,
    ).toBe(0);
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'called'}),
      }),
    );
    state = run(state, 'lead', {a: 'cover_end', entryId: 'u:b'}).state;
    expect(entryOf(state, 'a')).toMatchObject({slotId: 's2'});
    expect(entryOf(state, 'a').away).toBeUndefined();
    // The cover goes back to the front of the line.
    expect(waitingLine(state).map(x => x.userId)).toEqual(['b', 'c']);
    expect(entryOf(state, 'b').covering).toBeUndefined();
  });
  it('a named cover (not in the queue) leaves when it ends; partners leaving tidy up', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    state = run(state, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    const helper = () =>
      Object.values(state.entries).find(x => x.ign === 'Helper');
    expect(helper()).toMatchObject({slotId: 's2', covering: {forId: 'u:a'}});
    state = run(state, 'lead', {a: 'cover_end', entryId: 'u:a'}).state;
    expect(helper()).toBeUndefined();
    expect(entryOf(state, 'a').slotId).toBe('s2');
    // Again; this time the cover is removed from the party: the player gets the spot back.
    state = run(state, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    state = run(state, 'lead', {
      a: 'remove_from_party',
      entryId: helper()!.id,
      reason: 'done',
    }).state;
    expect(entryOf(state, 'a')).toMatchObject({slotId: 's2'});
    expect(entryOf(state, 'a').away).toBeUndefined();
    // And if the away player leaves, the cover just stays as a normal player.
    state = run(state, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    state = run(state, 'a', {a: 'leave'}).state;
    expect(helper()).toMatchObject({slotId: 's2'});
    expect(helper()!.covering).toBeUndefined();
    expect(
      expectError(state, 'lead', {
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
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    state = run(state, 'lead', {
      a: 'set_colead',
      entryId: 'u:a',
      on: true,
    }).state;
    const spot = entryOf(state, 'a').slotId;
    expect(spot).toBeTruthy();
    state = run(state, 'lead', {
      a: 'leader_spot',
      userId: 'a',
      slotId: null,
    }).state; // off the spot, still in the party
    expect(entryOf(state, 'a')).toMatchObject({state: 'party', slotId: null});
    state = run(state, 'lead', {
      a: 'leader_party',
      userId: 'a',
      inParty: false,
    }).state; // out of the party, still co-leading
    expect(entryOf(state, 'a')).toBeUndefined();
    expect(state.coLeads?.a).toBeTruthy();
    state = run(state, 'a', {
      a: 'leader_party',
      userId: 'lead',
      inParty: false,
    }).state; // the co-leader moves the leader out too
    expect(entryOf(state, 'lead')).toBeUndefined();
    state = run(state, 'a', {
      a: 'leader_party',
      userId: 'a',
      inParty: true,
    }).state;
    state = run(state, 'lead', {
      a: 'leader_spot',
      userId: 'a',
      slotId: spot!,
    }).state; // and back into a spot
    expect(entryOf(state, 'a')).toMatchObject({state: 'party', slotId: spot});
    expect(
      expectError(state, 'lead', {
        a: 'leader_spot',
        userId: 'nobody',
        slotId: null,
      }),
    ).toBe('bad_input');
  });
});

describe('leader ping (nudge)', () => {
  it('alerts the player, at most every 30 seconds, and only from a leader', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    const result = run(state, 'lead', {a: 'nudge', entryId: 'u:b'});
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['b'],
        note: expect.objectContaining({k: 'nudge', pos: 2}),
      }),
    );
    expect(
      expectError(result.state, 'lead', {a: 'nudge', entryId: 'u:b'}),
    ).toBe('rate_limited');
    expect(expectError(result.state, 'a', {a: 'nudge', entryId: 'u:b'})).toBe(
      'not_leader',
    );
    clock += 31_000;
    expect(
      expectError(result.state, 'lead', {a: 'nudge', entryId: 'u:b'}),
    ).toBe('ok');
  });
});

describe('nobody gets stuck invisible', () => {
  it('a co-leader in the party without a spot goes to the front of the line when demoted', () => {
    let s = newQueue();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: true}).state;
    expect(entryOf(s, 'a')).toMatchObject({state: 'party', slotId: null});
    s = run(s, 'lead', {a: 'set_colead', entryId: 'u:a', on: false}).state;
    expect(entryOf(s, 'a')).toMatchObject({state: 'waiting'});
    expect(waitingLine(s).map(x => x.userId)).toEqual(['a', 'b']);
  });
  it('if the cover is swapped out and the spot refilled, the away player goes to the front of the line', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'c', {a: 'join'}).state;
    state = run(state, 'lead', {
      a: 'cover_start',
      entryId: 'u:a',
      minutes: 10,
      ign: 'Helper',
    }).state;
    const helper = Object.values(state.entries).find(x => x.ign === 'Helper')!;
    state = run(state, 'lead', {
      a: 'swap',
      outEntryId: helper.id,
      inEntryId: 'u:c',
    }).state;
    expect(entryOf(state, 'c')).toMatchObject({state: 'party', slotId: 's2'});
    expect(entryOf(state, 'a')).toMatchObject({state: 'waiting'});
    expect(entryOf(state, 'a').away).toBeUndefined();
    expect(waitingLine(state).map(x => x.userId)).toEqual(['a', 'b']);
  });
});

describe('swap', () => {
  it('swaps a seated player out for someone in line, in one action', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'c', {a: 'join'}).state;
    const result = run(state, 'lead', {
      a: 'swap',
      outEntryId: 'u:a',
      inEntryId: 'u:c',
    });
    state = result.state;
    expect(entryOf(state, 'a')).toBeUndefined();
    expect(entryOf(state, 'c')).toMatchObject({state: 'party', slotId: 's2'});
    expect(waitingLine(state).map(x => x.userId)).toEqual(['b']);
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        e: 'notify',
        userIds: ['c'],
        note: expect.objectContaining({k: 'called', slotTag: 'Octo 2'}),
      }),
    );
    expect(
      expectError(state, 'lead', {
        a: 'swap',
        outEntryId: 'u:lead',
        inEntryId: 'u:b',
      }),
    ).toBe('leader_cannot_leave');
    expect(
      expectError(state, 'b', {a: 'swap', outEntryId: 'u:c', inEntryId: 'u:b'}),
    ).toBe('not_leader');
  });
});

describe('leaders outside the party', () => {
  it('a leader can run the queue from outside the party, and step back in', () => {
    let state = createQueue(
      'q2',
      prof('lead'),
      preset,
      {world: 'Classic', channel: 7, leaderInParty: false},
      ctx(),
    );
    state.settings.autoCall = false;
    expect(entryOf(state, 'lead')).toBeUndefined();
    expect(freeSlots(state).length).toBe(3);
    expect(leaderIgnOf(state)).toBe('Plead');
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    expect(entryOf(state, 'a').state).toBe('called');
    state = run(state, 'lead', {
      a: 'leader_party',
      userId: 'lead',
      inParty: true,
    }).state;
    expect(entryOf(state, 'lead')).toMatchObject({
      state: 'party',
      slotId: null,
    });
    state = run(state, 'lead', {
      a: 'leader_party',
      userId: 'lead',
      inParty: false,
    }).state;
    expect(entryOf(state, 'lead')).toBeUndefined();
  });
  it('co-leaders can be outside the party; leaders can move each other out; the role stays', () => {
    let state = newQueue();
    state = run(
      state,
      'lead',
      {a: 'add_member', userId: 'c', colead: true, outOfParty: true},
      {memberProfile: prof('c')},
    ).state;
    expect(entryOf(state, 'c')).toBeUndefined();
    expect(state.coLeads).toEqual({c: 'Pc'});
    expect(
      projectFor(
        state,
        {
          userId: 'c',
          ign: null,
          watchParty: false,
          isSubscriber: false,
          now: clock,
        },
        0,
      ).role,
    ).toBe('leader');
    // The co-leader takes the leader out of the party (freeing the leader's spot).
    state = run(state, 'c', {
      a: 'leader_party',
      userId: 'lead',
      inParty: false,
    }).state;
    expect(entryOf(state, 'lead')).toBeUndefined();
    expect(freeSlots(state).length).toBe(3);
    // A co-leader in the party who leaves keeps the role.
    state = run(state, 'c', {
      a: 'leader_party',
      userId: 'c',
      inParty: true,
    }).state;
    state = run(state, 'c', {a: 'leave'}).state;
    expect(state.coLeads?.c).toBe('Pc');
    // Stop co-leading by user id (they're outside the party).
    state = run(state, 'lead', {a: 'set_colead', userId: 'c', on: false}).state;
    expect(state.coLeads?.c).toBeUndefined();
    expect(
      expectError(state, 'lead', {
        a: 'leader_party',
        userId: 'a',
        inParty: true,
      }),
    ).toBe('bad_input');
  });
});

describe('training time and ETAs', () => {
  it('leader sets and extends training time; the line gets ETAs from it', () => {
    let state = newQueue(); // spots: Octo 1 (leader), Octo 2, Dusk 1
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    state = run(state, 'x', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:x', slotId: 's3'}).state;
    const seatedAt = entryOf(state, 'a').seatedAt!;
    state = run(state, 'lead', {
      a: 'set_training',
      entryId: 'u:a',
      minutes: 30,
    }).state;
    state = run(state, 'lead', {
      a: 'set_training',
      entryId: 'u:x',
      minutes: 90,
    }).state;
    state = run(state, 'lead', {
      a: 'set_training',
      entryId: 'u:lead',
      minutes: 120,
    }).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'c', {a: 'join', want: 'Dusk'}).state;
    const now = clock;
    const etas = lineEtas(state, now);
    // b takes Octo 2 when a's 30 min are up; c waits for Dusk 1 (x has 90 min).
    expect(Math.abs(etas['u:b'].at - (seatedAt + 30 * 60_000))).toBeLessThan(
      61_000,
    );
    expect(etas['u:b'].approx).toBe(false);
    expect(etas['u:c'].at).toBeGreaterThan(etas['u:b'].at);
    // Extend a by 15 min: b's ETA moves.
    state = run(state, 'lead', {
      a: 'set_training',
      entryId: 'u:a',
      minutes: 45,
    }).state;
    expect(
      lineEtas(state, now)['u:b'].at - etas['u:b'].at,
    ).toBeGreaterThanOrEqual(14 * 60_000);
    // Everyone can see the countdown and their ETA.
    const view = memberView(state, {
      userId: 'b',
      ign: null,
      watchParty: false,
      isSubscriber: false,
      now,
    });
    expect(view.board.slots[1].who).toMatchObject({ign: 'Pa', trainingMin: 45});
    expect(view.myEta?.at).toBe(lineEtas(state, now)['u:b'].at);
    expect(
      expectError(state, 'b', {a: 'set_training', entryId: 'u:b', minutes: 10}),
    ).toBe('not_leader');
    expect(
      expectError(state, 'lead', {
        a: 'set_training',
        entryId: 'u:a',
        minutes: 0,
      }),
    ).toBe('bad_input');
  });
  it('unknown training times give an approximate ETA', () => {
    let s = newQueue();
    s = run(s, 'a', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    s = run(s, 'x', {a: 'join'}).state;
    s = run(s, 'lead', {a: 'seat', entryId: 'u:x', slotId: 's3'}).state;
    s = run(s, 'b', {a: 'join'}).state;
    expect(lineEtas(s, clock)['u:b'].approx).toBe(true);
  });
  it('a called player’s spot is not free: it counts their session from arrival', () => {
    let state = run(newQueue(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    state = run(state, 'lead', {
      a: 'set_training',
      entryId: 'u:a',
      minutes: 60,
    }).state;
    const at = lineEtas(state, clock)['u:b'].at;
    expect(at - clock).toBeGreaterThanOrEqual(60 * 60_000);
  });
  it('someone running over frees their spot a little later, not “now”', () => {
    let state = run(newQueue(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'seat', entryId: 'u:a', slotId: 's2'}).state;
    state = run(state, 'lead', {
      a: 'set_training',
      entryId: 'u:a',
      minutes: 30,
    }).state;
    state = run(state, 'b', {a: 'join'}).state;
    const later = clock + 45 * 60_000;
    const eta = lineEtas(state, later)['u:b'];
    expect(eta.at - later).toBeGreaterThanOrEqual(14 * 60_000);
    expect(eta.approx).toBe(true);
  });
  it('each hand-over adds a few minutes', () => {
    let state = run(newQueue(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'lead', {
      a: 'set_training',
      entryId: 'u:b',
      minutes: 60,
    }).state;
    state = run(state, 'c', {a: 'join'}).state;
    const etas = lineEtas(state, clock);
    expect(etas['u:c'].at - etas['u:b'].at).toBeGreaterThanOrEqual(63 * 60_000);
  });
  it('someone queued as leader is never called to a spot; the leader brings them in as co-leader', () => {
    let state = run(newQueue(), 'a', {a: 'join', want: 'leader'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    expect(entryOf(state, 'a').want).toBe('Leader');
    expect(lineEtas(state, clock)['u:a']).toBeUndefined();
    state = run(state, 'lead', {a: 'call_next'}).state;
    expect([entryOf(state, 'a').state, entryOf(state, 'b').state]).toEqual([
      'waiting',
      'called',
    ]);
    expect(expectError(state, 'lead', {a: 'call_next'})).toBe(
      'no_waiting_for_spot',
    );
    state = run(state, 'lead', {
      a: 'set_colead',
      entryId: 'u:a',
      on: true,
    }).state;
    expect([entryOf(state, 'a').state, entryOf(state, 'a').slotId]).toEqual([
      'party',
      null,
    ]);
    expect(state.coLeads?.a).toBe('Pa');
  });
  it('new queues auto-seat on “On my way”, and the leader can still mark a no-show for 5 minutes', () => {
    let state = newQueue();
    expect(state.settings.autoSeat).toBe(true);
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next'}).state;
    const slot = entryOf(state, 'a').calledSlot;
    state = run(state, 'a', {a: 'ack'}).state;
    expect([
      entryOf(state, 'a').state,
      entryOf(state, 'a').slotId,
      entryOf(state, 'a').onWayAt,
    ]).toEqual(['party', slot, clock]);
    state = run(
      state,
      'lead',
      {a: 'no_show', entryId: 'u:a'},
      {now: clock + 60_000},
    ).state;
    expect(entryOf(state, 'a')).toBeUndefined();
    expect([entryOf(state, 'b').state, entryOf(state, 'b').calledSlot]).toEqual(
      ['called', slot],
    );
    state = run(state, 'b', {a: 'ack'}).state;
    expect(
      expectError(
        state,
        'lead',
        {a: 'no_show', entryId: 'u:b'},
        {now: clock + 6 * 60_000},
      ),
    ).toBe('not_called');
  });
  it('new queues call players automatically: joining an open spot calls you, and leaving hands the spot on', () => {
    let state = createQueue(
      'q9',
      prof('lead', 'Brightvane'),
      preset,
      {world: 'Classic', channel: 3},
      ctx(),
    );
    expect(state.settings.autoCall).toBe(true);
    state = run(state, 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    state = run(state, 'a', {a: 'join'}).state;
    expect([entryOf(state, 'a').state, entryOf(state, 'a').calledSlot]).toEqual(
      ['called', 's2'],
    );
    state = run(state, 'a', {a: 'ack'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    expect(entryOf(state, 'b').state).toBe('waiting');
    state = run(state, 'a', {a: 'leave'}).state; // "I'm done"
    expect([entryOf(state, 'b').state, entryOf(state, 'b').calledSlot]).toEqual(
      ['called', 's2'],
    );
  });
  it('a player can extend their own time (from now if it already ran out)', () => {
    let nextState = run(newQueue(), 'a', {a: 'join'}).state;
    nextState = run(nextState, 'lead', {a: 'call_next'}).state;
    nextState = run(nextState, 'lead', {a: 'seat', entryId: 'u:a'}).state;
    nextState = run(nextState, 'lead', {
      a: 'set_training',
      entryId: 'u:a',
      minutes: 60,
    }).state;
    nextState = run(
      nextState,
      'a',
      {a: 'extend', minutes: 60},
      {now: clock + 90 * 60_000},
    ).state;
    expect(entryOf(nextState, 'a').trainingMin).toBeGreaterThanOrEqual(150);
    expect(entryOf(nextState, 'a').trainingMin).toBeLessThanOrEqual(151);
    expect(expectError(nextState, 'b', {a: 'extend', minutes: 60})).toBe(
      'not_in',
    );
  });
  it('learns this queue’s real session length for players with no time set', () => {
    let state = run(newQueue(), 'lead', {
      a: 'update',
      slots: [
        {id: 's1', tag: 'Octo 1', reservedGuild: null},
        {id: 's2', tag: 'Octo 2', reservedGuild: null},
      ],
    }).state;
    expect(assumedMin(state)).toBe(120);
    let now = clock;
    for (const user of ['a', 'b', 'c']) {
      state = run(state, user, {a: 'join'}, {now}).state;
      state = run(
        state,
        'lead',
        {a: 'seat', entryId: `u:${user}`, slotId: 's2'},
        {now},
      ).state;
      now += 180 * 60_000;
      state = run(state, user, {a: 'leave'}, {now}).state;
    }
    expect(state.sessions?.n).toBe(3);
    expect(assumedMin(state)).toBe(180);
  });
});

describe('QueueSync', () => {
  it('stops predicting an action once it is acknowledged (no double call_next)', () => {
    let state = newQueue();
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'b', {a: 'join'}).state;
    const sync = new QueueSync(
      {userId: 'lead', profile: prof('lead', 'Brightvane')},
      () => clock,
    );
    sync.receive({
      t: 'snap',
      v: 1,
      now: clock,
      role: 'leader',
      state: state,
      subscribers: 0,
    });
    const sequence = sync.act({a: 'call_next'});
    const afterCall = run(state, 'lead', {a: 'call_next'}).state;
    // Server sends the new state first, then the ack.
    sync.receive({
      t: 'snap',
      v: 2,
      now: clock,
      role: 'leader',
      state: afterCall,
      subscribers: 0,
    });
    const r = sync.receive({t: 'ack', seq: sequence});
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
    let state = run(newQueue(), 'lead', {a: 'update', autoSeat: false}).state;
    state = run(state, 'a', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next', slotId: 's2'}).state;
    state = run(state, 'a', {a: 'ack'}).state;
    expect(entryOf(state, 'a').state).toBe('called');
    state = run(state, 'lead', {a: 'update', autoSeat: true}).state;
    state = run(state, 'b', {a: 'join'}).state;
    state = run(state, 'lead', {a: 'call_next', slotId: 's3'}).state;
    state = run(state, 'b', {a: 'ack'}).state;
    expect(entryOf(state, 'b')).toMatchObject({state: 'party', slotId: 's3'});
  });
});

describe('leader picks the spot type when adding', () => {
  it('sets what the added player waits for', () => {
    let state = newQueue();
    state = run(state, 'lead', {
      a: 'add_player',
      ign: 'Handy',
      want: 'dusk',
    }).state;
    state = run(
      state,
      'lead',
      {a: 'add_member', userId: 'b', want: 'Octo'},
      {memberProfile: prof('b')},
    ).state;
    const line = waitingLine(state);
    expect(line.map(x => [x.ign, x.want])).toEqual([
      ['Handy', 'Dusk'],
      ['Pb', 'Octo'],
    ]);
    expect(
      expectError(state, 'lead', {a: 'add_player', ign: 'Nope1', want: 'Moon'}),
    ).toBe('bad_input');
  });
});
