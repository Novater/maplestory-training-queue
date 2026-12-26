// Talking to Discord: the bot's REST calls, the messages it posts, and its text in English and Vietnamese.
// Everything here is a no-op until the bot is set up (DISCORD_BOT_TOKEN and friends).

import {
  type Board,
  type QueueState,
  awayLimit,
  boardFor,
  entryOfUser,
  insideRoom,
  leaderIgnOf,
  sortedSlots,
  slotHolder,
  waitingLine,
} from '@tq/protocol';
import type {Env} from './env';

export type Lang = 'en' | 'vi';
export const langOf = (locale?: string | null): Lang =>
  locale?.toLowerCase().startsWith('vi') ? 'vi' : 'en';

export const botReady = (env: Env) =>
  !!(env.DISCORD_BOT_TOKEN && env.DISCORD_PUBLIC_KEY && env.DISCORD_CLIENT_ID);
export const api = (env: Env) =>
  (env.DISCORD_API || 'https://discord.com/api/v10').replace(/\/$/, '');

export interface Msg {
  content?: string;
  embeds?: unknown[];
  components?: unknown[];
  allowed_mentions?: {parse?: string[]; roles?: string[]; users?: string[]};
  flags?: number;
}

/** One call to Discord's API as the bot. Retries once on a rate limit. Returns null on failure. */
export async function discord<T = any>(
  env: Env,
  method: string,
  path: string,
  body?: unknown,
): Promise<T | null> {
  if (!env.DISCORD_BOT_TOKEN) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let r: Response;
    try {
      r = await fetch(api(env) + path, {
        method,
        headers: {
          authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
          'content-type': 'application/json',
          'user-agent': 'DiscordBot (training-queue, 1)',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      return null;
    }
    if (r.status === 429 && attempt === 0) {
      const j = (await r.json().catch(() => ({}))) as {retry_after?: number};
      await new Promise(res =>
        setTimeout(res, Math.min(5000, (j.retry_after ?? 1) * 1000)),
      );
      continue;
    }
    if (!r.ok) return null;
    return r.status === 204
      ? ({} as T)
      : ((await r.json().catch(() => ({}))) as T);
  }
  return null;
}

/** Send someone a DM. Returns where it went, so it can be edited later. */
export async function dm(
  env: Env,
  discordId: string,
  msg: Msg,
): Promise<{ch: string; msg: string} | null> {
  const ch = await discord<{id: string}>(env, 'POST', '/users/@me/channels', {
    recipient_id: discordId,
  });
  if (!ch?.id) return null;
  const m = await discord<{id: string}>(
    env,
    'POST',
    `/channels/${ch.id}/messages`,
    {allowed_mentions: {parse: []}, ...msg},
  );
  return m?.id ? {ch: ch.id, msg: m.id} : null;
}
export async function post(
  env: Env,
  channelId: string,
  msg: Msg,
): Promise<string | null> {
  const m = await discord<{id: string}>(
    env,
    'POST',
    `/channels/${channelId}/messages`,
    {allowed_mentions: {parse: []}, ...msg},
  );
  return m?.id ?? null;
}
export async function edit(
  env: Env,
  channelId: string,
  messageId: string,
  msg: Msg,
): Promise<boolean> {
  return !!(await discord(
    env,
    'PATCH',
    `/channels/${channelId}/messages/${messageId}`,
    {allowed_mentions: {parse: []}, ...msg},
  ));
}

// ---------- settings set on the admin page ----------

export interface BotSettings {
  channelId: string | null;
  roleId: string | null;
}
export async function botSettings(env: Env): Promise<BotSettings> {
  const rows = await env.DB.prepare(
    "SELECT k, v FROM settings WHERE k IN ('discord_channel', 'discord_role')",
  )
    .all<{k: string; v: string}>()
    .catch(() => ({results: [] as {k: string; v: string}[]}));
  const get = (k: string) => rows.results.find(r => r.k === k)?.v || null;
  return {channelId: get('discord_channel'), roleId: get('discord_role')};
}

/** Discord account and language for app users who linked Discord. */
export async function discordLinks(
  env: Env,
  userIds: string[],
): Promise<Map<string, {discordId: string; lang: Lang}>> {
  const out = new Map<string, {discordId: string; lang: Lang}>();
  for (const r of await discordLinksAll(env, userIds))
    if (!out.has(r.userId)) out.set(r.userId, r);
  return out;
}

/** Every Discord account linked to these characters (a shared character can have several). */
export async function discordLinksAll(
  env: Env,
  userIds: string[],
): Promise<Array<{userId: string; discordId: string; lang: Lang}>> {
  const ids = [...new Set(userIds)].slice(0, 90);
  if (!ids.length) return [];
  const rows = await env.DB.prepare(
    `SELECT c.user_id AS userId, c.discord_id AS discordId, p.locale AS locale FROM discord_chars c LEFT JOIN discord_prefs p ON p.discord_id = c.discord_id
     WHERE c.user_id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(...ids)
    .all<{userId: string; discordId: string; locale: string | null}>()
    .catch(() => ({
      results: [] as {
        userId: string;
        discordId: string;
        locale: string | null;
      }[],
    }));
  return rows.results.map(r => ({
    userId: r.userId,
    discordId: r.discordId,
    lang: langOf(r.locale),
  }));
}

/** Link a character to a Discord account (many-to-many). The first link also becomes the Discord sign-in. */
export async function linkChar(env: Env, discordId: string, userId: string) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT OR IGNORE INTO discord_chars (discord_id, user_id, created_at) VALUES (?, ?, ?)',
    ).bind(discordId, userId, now),
    env.DB.prepare(
      "INSERT OR IGNORE INTO accounts (provider, provider_id, user_id, created_at) VALUES ('discord', ?, ?, ?)",
    ).bind(discordId, userId, now),
  ]);
}

// ---------- text ----------

const T = {
  en: {
    youreUp: 'You’re up!',
    comeBy: (t: number) => `Come <t:${Math.floor(t / 1000)}:R>.`,
    whisper: 'Whisper the leader:',
    onMyWay: 'On my way',
    cantMake: 'Can’t make it',
    leaderName: 'Leader’s name',
    onTheWay: 'On your way ✓',
    seated: (tag: string, ch: number, ign = '') =>
      `✅ ${ign ? `**${ign}** is` : 'You’re'} in **${tag}** · Ch ${ch}. Have fun!`,
    noShow: (ch: number) =>
      `⌛ You missed your turn in Ch ${ch}, so you were taken out of the line. Rejoin any time.`,
    left: (ch: number) => `You left the queue for Ch ${ch}.`,
    removed: (ch: number) =>
      `The leader took you out of the queue for Ch ${ch}.`,
    closed: (ch: number, map: string) =>
      `The queue for Ch ${ch} · ${map} closed.`,
    fillNeeded: (tag: string, ch: number, map: string, leader: string) =>
      `**${tag} needed now** in Ch ${ch} · ${map} (leader ${leader}). First to tap gets it.`,
    take: 'Take the spot',
    filled: 'Filled ✓',
    pingEnded: 'This ping has ended.',
    nudge: (leader: string, ch: number, map: string, where: string) =>
      `📣 **${leader} is pinging you** · Ch ${ch} · ${map}${where}. Check the overlay or whisper them: \`/w ${leader}\``,
    nudgePos: (p: number) => ` · you’re #${p} in line`,
    nudgeCalled: (tag: string) => ` · you’re called to ${tag}`,
    join: 'Join',
    status: 'My status',
    follow: 'Follow (fill pings)',
    leaveBtn: 'Leave',
    openOverlay: 'Open the overlay',
    imDone: 'I’m done',
    plus1h: '+1h, still training',
    timeUp: (tag: string, ch: number, ign = '') =>
      `⏰ ${ign ? `**${ign}**: y` : 'Y'}our planned time in **${tag}** · Ch ${ch} is up. Still training? Or tap **I’m done** and the next player gets your spot.`,
    extended: (ch: number) => `Got it: +1h in Ch ${ch}. Have fun!`,
    doneThanks: (ch: number) =>
      `Thanks! Your spot in Ch ${ch} goes to the next player.`,
    party: 'Party',
    line: 'Line',
    waiting: (n: number) => `${n} waiting`,
    open: 'open',
    called: 'called',
    left2: 'left',
    nobody: 'Nobody waiting.',
    paused: 'Paused: not taking new players.',
    closedBoard: 'This queue is closed.',
    leader: 'Leader',
    live: 'Updates live',
    inMin: (m: number) =>
      m <= 0
        ? 'up next'
        : m < 60
          ? `~in ${m}m`
          : `~in ${Math.floor(m / 60)}h ${m % 60}m`,
  },
  vi: {
    youreUp: 'Đến lượt bạn!',
    comeBy: (t: number) => `Hãy tới <t:${Math.floor(t / 1000)}:R>.`,
    whisper: 'Nhắn mật đội trưởng:',
    onMyWay: 'Đang tới',
    cantMake: 'Không tới được',
    leaderName: 'Tên đội trưởng',
    onTheWay: 'Đang tới ✓',
    seated: (tag: string, ch: number, ign = '') =>
      `✅ ${ign ? `**${ign}**` : 'Bạn'} đã vào **${tag}** · Kênh ${ch}. Chúc vui!`,
    noShow: (ch: number) =>
      `⌛ Bạn đã lỡ lượt ở Kênh ${ch} nên đã bị đưa ra khỏi hàng. Có thể vào lại bất cứ lúc nào.`,
    left: (ch: number) => `Bạn đã rời hàng chờ Kênh ${ch}.`,
    removed: (ch: number) =>
      `Đội trưởng đã cho bạn ra khỏi hàng chờ Kênh ${ch}.`,
    closed: (ch: number, map: string) =>
      `Hàng chờ Kênh ${ch} · ${map} đã đóng.`,
    fillNeeded: (tag: string, ch: number, map: string, leader: string) =>
      `**Cần ${tag} ngay** ở Kênh ${ch} · ${map} (đội trưởng ${leader}). Ai bấm trước sẽ được.`,
    take: 'Nhận vị trí',
    filled: 'Đã có người ✓',
    pingEnded: 'Lời gọi này đã kết thúc.',
    nudge: (leader: string, ch: number, map: string, where: string) =>
      `📣 **${leader} đang gọi bạn** · Kênh ${ch} · ${map}${where}. Xem overlay hoặc nhắn mật: \`/w ${leader}\``,
    nudgePos: (p: number) => ` · bạn đứng #${p} trong hàng`,
    nudgeCalled: (tag: string) => ` · bạn được gọi vào ${tag}`,
    join: 'Vào hàng',
    status: 'Trạng thái của tôi',
    follow: 'Theo dõi (gọi lấp chỗ)',
    leaveBtn: 'Rời hàng',
    openOverlay: 'Mở overlay',
    imDone: 'Tôi xong',
    plus1h: '+1 giờ, vẫn luyện',
    timeUp: (tag: string, ch: number, ign = '') =>
      `⏰ ${ign ? `**${ign}**: ` : ''}Đã hết thời gian dự kiến ở **${tag}** · Kênh ${ch}. Vẫn luyện tiếp? Hoặc bấm **Tôi xong** để người tiếp theo nhận vị trí.`,
    extended: (ch: number) => `Đã thêm 1 giờ ở Kênh ${ch}. Chúc vui!`,
    doneThanks: (ch: number) =>
      `Cảm ơn! Vị trí của bạn ở Kênh ${ch} sẽ dành cho người tiếp theo.`,
    party: 'Tổ đội',
    line: 'Hàng chờ',
    waiting: (n: number) => `${n} đang chờ`,
    open: 'trống',
    called: 'đã gọi',
    left2: 'còn',
    nobody: 'Chưa ai chờ.',
    paused: 'Tạm dừng: không nhận người mới.',
    closedBoard: 'Hàng chờ này đã đóng.',
    leader: 'Đội trưởng',
    live: 'Cập nhật trực tiếp',
    inMin: (m: number) =>
      m <= 0
        ? 'kế tiếp'
        : m < 60
          ? `~sau ${m}m`
          : `~sau ${Math.floor(m / 60)}h ${m % 60}m`,
  },
};
export const tx = (l: Lang) => T[l];

// ---------- messages ----------

const btn = (
  label: string,
  custom_id: string,
  style = 2,
  disabled = false,
) => ({type: 2, style, label, custom_id, disabled});
export const row = (...components: unknown[]) => ({type: 1, components});

export function calledDm(
  l: Lang,
  n: {
    queueId: string;
    mapName: string;
    channel: number;
    slotTag: string;
    calledAt: number;
    graceSec: number;
    leaderIgn: string;
  },
  acked = false,
  ign = '',
  uid = '',
): Msg {
  const t = tx(l);
  return {
    content: `${ign ? `**${ign}** · ` : ''}**${t.youreUp}** Ch ${n.channel} · ${n.mapName} · **${n.slotTag}**\n${t.comeBy(n.calledAt + n.graceSec * 1000)} ${t.whisper} \`/w ${n.leaderIgn}\``,
    components: [
      row(
        acked
          ? btn(t.onTheWay, 'noop', 3, true)
          : btn(t.onMyWay, `ack|${n.queueId}|${uid}`, 3),
        btn(t.cantMake, `leave|${n.queueId}|${uid}`, 4),
        btn(t.leaderName, `lead|${n.queueId}`, 2),
      ),
    ],
  };
}

export function fillPost(
  l: Lang,
  n: {
    queueId: string;
    pingId: string;
    mapName: string;
    channel: number;
    slotTag: string;
    leaderIgn: string;
  },
  roleId: string | null,
): Msg {
  const t = tx(l);
  return {
    content: `${roleId ? `<@&${roleId}> ` : ''}${t.fillNeeded(n.slotTag, n.channel, n.mapName, n.leaderIgn)}`,
    components: [row(btn(t.take, `fill|${n.queueId}|${n.pingId}`, 1))],
    allowed_mentions: roleId ? {roles: [roleId]} : {parse: []},
  };
}

const mins = (ms: number) => Math.max(0, Math.round(ms / 60_000));

/** An open room in the bot's channel: who's inside, and a link to join (updated live, greyed out when it closes). */
export function roomMsg(s: QueueState, appUrl: string, now: number): Msg {
  const room = s.settings.room!;
  const title = `🍄 ${room.name}`;
  if (s.status === 'closed')
    return {
      embeds: [{title, description: 'This room is closed.', color: 0x9e9e9e}],
      components: [],
    };
  const inside = insideRoom(s);
  const here = inside.filter(e => !e.awayAt);
  const away = inside.filter(e => e.awayAt);
  const full = !!room.size && here.length >= room.size;
  const host = leaderIgnOf(s);
  const lim = awayLimit(room);
  const desc = [
    [
      s.settings.mapName || 'No map',
      `${here.length}${room.size ? `/${room.size}` : ''} here${away.length ? ` · ${away.length} away` : ''}`,
    ].join(' · '),
    s.settings.note ? `*${s.settings.note.slice(0, 200)}*` : '',
    '',
    here
      .map(e => `${e.userId === s.leaderId ? '★ ' : ''}${e.ign}`)
      .join(' · ') || '*Nobody inside yet*',
    away.length
      ? `-# Away: ${away.map(e => e.ign).join(', ')}${lim ? ` (leave after ${lim === 60 ? '1 hour' : `${lim} min`})` : ''}`
      : '',
  ]
    .filter((x, i, a) => x || (i > 0 && a[i - 1]))
    .join('\n')
    .slice(0, 4000);
  return {
    embeds: [
      {
        title,
        description: desc,
        color: 0xffd400,
        footer: {text: `Host: ${host} · Updates live`},
        timestamp: new Date(now).toISOString(),
      },
    ],
    components: [
      row(
        {
          type: 2,
          style: 5,
          label: full ? 'Room is full' : 'Join room',
          url: `${appUrl.replace(/\/$/, '')}/q/${s.id}?join=1`,
          disabled: full,
        },
        btn('Open the overlay', 'ov', 2),
      ),
    ],
  };
}

/** The live board message for one queue. */
export function boardMsg(s: QueueState, now: number): Msg {
  const t = tx('en');
  const title = `Ch ${s.settings.channel} · ${s.settings.mapName}`;
  if (s.status === 'closed')
    return {
      embeds: [{title, description: t.closedBoard, color: 0x9e9e9e}],
      components: [],
    };
  const b: Board = boardFor(s, '', now);
  const party = sortedSlots(s).map(sl => {
    const h = slotHolder(s, sl.id);
    const g = sl.reservedGuild ? ` · *${sl.reservedGuild} first*` : '';
    if (!h) return `\`${sl.tag}\` · *${t.open}*${g}`;
    if (h.state === 'called') return `\`${sl.tag}\` · ${h.ign} (${t.called})`;
    const away = h.covering ? s.entries[h.covering.forId] : undefined;
    const p = away ?? h;
    const left =
      p.trainingMin && p.seatedAt
        ? ` · ${mins(p.seatedAt + p.trainingMin * 60_000 - now)}m ${t.left2}`
        : '';
    return `\`${sl.tag}\` · ${h.ign}${h.covering ? ` (for ${away?.ign ?? ''})` : ''}${left}`;
  });
  const line = waitingLine(s);
  const lineTxt = line.length
    ? line
        .slice(0, 15)
        .map((e, i) => `${i + 1}. ${e.ign}${e.want ? ` · ${e.want}` : ''}`)
        .join('\n') + (line.length > 15 ? `\n+${line.length - 15}` : '')
    : `*${t.nobody}*`;
  const desc = [
    s.status === 'paused' ? `⏸ ${t.paused}\n` : '',
    `**${t.party}** (${b.slots.filter(x => x.who).length}/${b.slots.length})`,
    ...party,
    '',
    `**${t.line}** (${t.waiting(line.length)})`,
    lineTxt,
  ]
    .join('\n')
    .slice(0, 4000);
  const leader = leaderIgnOf(s);
  return {
    embeds: [
      {
        title,
        description: desc,
        color: 0xe0457b,
        footer: {text: `${t.leader}: ${leader} · ${t.live}`},
        timestamp: new Date(now).toISOString(),
      },
    ],
    components: [
      row(
        btn(t.join, `join|${s.id}`, 1, s.status !== 'open'),
        btn(t.leaveBtn, `leave|${s.id}`, 4),
        btn(t.status, 'status', 2),
        btn(t.follow, `follow|${s.id}`, 2),
        btn(t.openOverlay, 'ov', 2),
      ),
    ],
  };
}

/** When a player's planned time runs out: stay longer, or hand the spot on. */
export function timeUpDm(
  l: Lang,
  queueId: string,
  tag: string,
  ch: number,
  ign = '',
  uid = '',
): Msg {
  const t = tx(l);
  return {
    content: t.timeUp(tag, ch, ign),
    components: [
      row(
        btn(t.plus1h, `ext|${queueId}|${uid}`, 1),
        btn(t.imDone, `done|${queueId}|${uid}`, 4),
      ),
    ],
  };
}

export const myEntry = entryOfUser;
