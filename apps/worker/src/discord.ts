// Talking to Discord: the bot's REST calls, the messages it posts, and its text in English and Vietnamese.
// Everything here is a no-op until the bot is set up (DISCORD_BOT_TOKEN and friends).

import {
  type Board,
  type QueueState,
  awayLimit,
  boardFor,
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

export interface DiscordMessage {
  content?: string;
  embeds?: unknown[];
  components?: unknown[];
  allowed_mentions?: {parse?: string[]; roles?: string[]; users?: string[]};
  flags?: number;
}

/** One call to Discord's API as the bot. Retries once on a rate limit. Returns null on failure. */
export async function discord<T = unknown>(
  env: Env,
  method: string,
  path: string,
  body?: unknown,
): Promise<T | null> {
  if (!env.DISCORD_BOT_TOKEN) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: Response;
    try {
      response = await fetch(api(env) + path, {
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
    if (response.status === 429 && attempt === 0) {
      const j = (await response.json().catch(() => ({}))) as {
        retry_after?: number;
      };
      await new Promise(resolve =>
        setTimeout(resolve, Math.min(5000, (j.retry_after ?? 1) * 1000)),
      );
      continue;
    }
    if (!response.ok) return null;
    return response.status === 204
      ? ({} as T)
      : ((await response.json().catch(() => ({}))) as T);
  }
  return null;
}

/** Send someone a DM. Returns where it went, so it can be edited later. */
export async function dm(
  env: Env,
  discordId: string,
  message: DiscordMessage,
): Promise<{ch: string; msg: string} | null> {
  const channel = await discord<{id: string}>(
    env,
    'POST',
    '/users/@me/channels',
    {
      recipient_id: discordId,
    },
  );
  if (!channel?.id) return null;
  const m = await discord<{id: string}>(
    env,
    'POST',
    `/channels/${channel.id}/messages`,
    {allowed_mentions: {parse: []}, ...message},
  );
  return m?.id ? {ch: channel.id, msg: m.id} : null;
}
export async function post(
  env: Env,
  channelId: string,
  message: DiscordMessage,
): Promise<string | null> {
  const m = await discord<{id: string}>(
    env,
    'POST',
    `/channels/${channelId}/messages`,
    {allowed_mentions: {parse: []}, ...message},
  );
  return m?.id ?? null;
}
export async function edit(
  env: Env,
  channelId: string,
  messageId: string,
  message: DiscordMessage,
): Promise<boolean> {
  return !!(await discord(
    env,
    'PATCH',
    `/channels/${channelId}/messages/${messageId}`,
    {allowed_mentions: {parse: []}, ...message},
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

const TEXT = {
  en: {
    youreUp: 'You’re up!',
    comeBy: (t: number) => `Come <t:${Math.floor(t / 1000)}:R>.`,
    whisper: 'Whisper the leader:',
    onMyWay: 'On my way',
    cantMake: 'Can’t make it',
    leaderName: 'Leader’s name',
    onTheWay: 'On your way ✓',
    removed: (channel: number) =>
      `The leader took you out of the queue for Ch ${channel}.`,
    closed: (channel: number, map: string) =>
      `The queue for Ch ${channel} · ${map} closed.`,
    fillNeeded: (tag: string, channel: number, map: string, leader: string) =>
      `**${tag} needed now** in Ch ${channel} · ${map} (leader ${leader}). First to tap gets it.`,
    take: 'Take the spot',
    filled: 'Filled ✓',
    pingEnded: 'This ping has ended.',
    nudge: (leader: string, channel: number, map: string, where: string) =>
      `📣 **${leader} is pinging you** · Ch ${channel} · ${map}${where}. Check the overlay or whisper them: \`/w ${leader}\``,
    nudgePos: (p: number) => ` · you’re #${p} in line`,
    nudgeCalled: (tag: string) => ` · you’re called to ${tag}`,
    join: 'Join',
    status: 'My status',
    follow: 'Follow (fill pings)',
    leaveBtn: 'Leave',
    openOverlay: 'Open the overlay',
    imDone: 'I’m done',
    plus1h: '+1h, still training',
    timeUp: (tag: string, channel: number, ign = '') =>
      `⏰ ${ign ? `**${ign}**: y` : 'Y'}our planned time in **${tag}** · Ch ${channel} is up. Still training? Or tap **I’m done** and the next player gets your spot.`,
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
  },
  vi: {
    youreUp: 'Đến lượt bạn!',
    comeBy: (t: number) => `Hãy tới <t:${Math.floor(t / 1000)}:R>.`,
    whisper: 'Nhắn mật đội trưởng:',
    onMyWay: 'Đang tới',
    cantMake: 'Không tới được',
    leaderName: 'Tên đội trưởng',
    onTheWay: 'Đang tới ✓',
    removed: (channel: number) =>
      `Đội trưởng đã cho bạn ra khỏi hàng chờ Kênh ${channel}.`,
    closed: (channel: number, map: string) =>
      `Hàng chờ Kênh ${channel} · ${map} đã đóng.`,
    fillNeeded: (tag: string, channel: number, map: string, leader: string) =>
      `**Cần ${tag} ngay** ở Kênh ${channel} · ${map} (đội trưởng ${leader}). Ai bấm trước sẽ được.`,
    take: 'Nhận vị trí',
    filled: 'Đã có người ✓',
    pingEnded: 'Lời gọi này đã kết thúc.',
    nudge: (leader: string, channel: number, map: string, where: string) =>
      `📣 **${leader} đang gọi bạn** · Kênh ${channel} · ${map}${where}. Xem overlay hoặc nhắn mật: \`/w ${leader}\``,
    nudgePos: (p: number) => ` · bạn đứng #${p} trong hàng`,
    nudgeCalled: (tag: string) => ` · bạn được gọi vào ${tag}`,
    join: 'Vào hàng',
    status: 'Trạng thái của tôi',
    follow: 'Theo dõi (gọi lấp chỗ)',
    leaveBtn: 'Rời hàng',
    openOverlay: 'Mở overlay',
    imDone: 'Tôi xong',
    plus1h: '+1 giờ, vẫn luyện',
    timeUp: (tag: string, channel: number, ign = '') =>
      `⏰ ${ign ? `**${ign}**: ` : ''}Đã hết thời gian dự kiến ở **${tag}** · Kênh ${channel}. Vẫn luyện tiếp? Hoặc bấm **Tôi xong** để người tiếp theo nhận vị trí.`,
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
  },
};
export const textFor = (l: Lang) => TEXT[l];

// ---------- messages ----------

const button = (
  label: string,
  customId: string,
  style = 2,
  disabled = false,
) => ({
  type: 2,
  style,
  label,
  custom_id: customId,
  disabled,
});
export const row = (...components: unknown[]) => ({type: 1, components});

export function calledDm(
  language: Lang,
  note: {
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
  userId = '',
): DiscordMessage {
  const text = textFor(language);
  return {
    content: `${ign ? `**${ign}** · ` : ''}**${text.youreUp}** Ch ${note.channel} · ${note.mapName} · **${note.slotTag}**\n${text.comeBy(note.calledAt + note.graceSec * 1000)} ${text.whisper} \`/w ${note.leaderIgn}\``,
    components: [
      row(
        acked
          ? button(text.onTheWay, 'noop', 3, true)
          : button(text.onMyWay, `ack|${note.queueId}|${userId}`, 3),
        button(text.cantMake, `leave|${note.queueId}|${userId}`, 4),
        button(text.leaderName, `lead|${note.queueId}`, 2),
      ),
    ],
  };
}

export function fillPost(
  language: Lang,
  note: {
    queueId: string;
    pingId: string;
    mapName: string;
    channel: number;
    slotTag: string;
    leaderIgn: string;
  },
  roleId: string | null,
): DiscordMessage {
  const t = textFor(language);
  return {
    content: `${roleId ? `<@&${roleId}> ` : ''}${t.fillNeeded(note.slotTag, note.channel, note.mapName, note.leaderIgn)}`,
    components: [row(button(t.take, `fill|${note.queueId}|${note.pingId}`, 1))],
    allowed_mentions: roleId ? {roles: [roleId]} : {parse: []},
  };
}

const mins = (ms: number) => Math.max(0, Math.round(ms / 60_000));

/** An open room in the bot's channel: who's inside, and a link to join (updated live, greyed out when it closes). */
export function roomMessage(
  state: QueueState,
  appUrl: string,
  now: number,
): DiscordMessage {
  const room = state.settings.room!;
  const title = `🍄 ${room.name}`;
  if (state.status === 'closed')
    return {
      embeds: [{title, description: 'This room is closed.', color: 0x9e9e9e}],
      components: [],
    };
  const inside = insideRoom(state);
  const here = inside.filter(e => !e.awayAt);
  const away = inside.filter(e => e.awayAt);
  const full = !!room.size && here.length >= room.size;
  const host = leaderIgnOf(state);
  const limit = awayLimit(room);
  const desc = [
    [
      state.settings.mapName || 'No map',
      `${here.length}${room.size ? `/${room.size}` : ''} here${away.length ? ` · ${away.length} away` : ''}`,
    ].join(' · '),
    state.settings.note ? `*${state.settings.note.slice(0, 200)}*` : '',
    '',
    here
      .map(e => `${e.userId === state.leaderId ? '★ ' : ''}${e.ign}`)
      .join(' · ') || '*Nobody inside yet*',
    away.length
      ? `-# Away: ${away.map(e => e.ign).join(', ')}${limit ? ` (leave after ${limit === 60 ? '1 hour' : `${limit} min`})` : ''}`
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
          url: `${appUrl.replace(/\/$/, '')}/q/${state.id}?join=1`,
          disabled: full,
        },
        button('Open the overlay', 'ov', 2),
      ),
    ],
  };
}

/** The live board message for one queue. */
export function boardMessage(state: QueueState, now: number): DiscordMessage {
  const text = textFor('en');
  const title = `Ch ${state.settings.channel} · ${state.settings.mapName}`;
  if (state.status === 'closed')
    return {
      embeds: [{title, description: text.closedBoard, color: 0x9e9e9e}],
      components: [],
    };
  const board: Board = boardFor(state, '', now);
  const party = sortedSlots(state).map(slot => {
    const holder = slotHolder(state, slot.id);
    const guildNote = slot.reservedGuild
      ? ` · *${slot.reservedGuild} first*`
      : '';
    if (!holder) return `\`${slot.tag}\` · *${text.open}*${guildNote}`;
    if (holder.state === 'called')
      return `\`${slot.tag}\` · ${holder.ign} (${text.called})`;
    const away = holder.covering
      ? state.entries[holder.covering.forId]
      : undefined;
    const p = away ?? holder;
    const left =
      p.trainingMin && p.seatedAt
        ? ` · ${mins(p.seatedAt + p.trainingMin * 60_000 - now)}m ${text.left2}`
        : '';
    return `\`${slot.tag}\` · ${holder.ign}${holder.covering ? ` (for ${away?.ign ?? ''})` : ''}${left}`;
  });
  const line = waitingLine(state);
  const lineText = line.length
    ? line
        .slice(0, 15)
        .map((e, i) => `${i + 1}. ${e.ign}${e.want ? ` · ${e.want}` : ''}`)
        .join('\n') + (line.length > 15 ? `\n+${line.length - 15}` : '')
    : `*${text.nobody}*`;
  const desc = [
    state.status === 'paused' ? `⏸ ${text.paused}\n` : '',
    `**${text.party}** (${board.slots.filter(x => x.who).length}/${board.slots.length})`,
    ...party,
    '',
    `**${text.line}** (${text.waiting(line.length)})`,
    lineText,
  ]
    .join('\n')
    .slice(0, 4000);
  const leader = leaderIgnOf(state);
  return {
    embeds: [
      {
        title,
        description: desc,
        color: 0xe0457b,
        footer: {text: `${text.leader}: ${leader} · ${text.live}`},
        timestamp: new Date(now).toISOString(),
      },
    ],
    components: [
      row(
        button(text.join, `join|${state.id}`, 1, state.status !== 'open'),
        button(text.leaveBtn, `leave|${state.id}`, 4),
        button(text.status, 'status', 2),
        button(text.follow, `follow|${state.id}`, 2),
        button(text.openOverlay, 'ov', 2),
      ),
    ],
  };
}

/** When a player's planned time runs out: stay longer, or hand the spot on. */
export function timeUpDm(
  language: Lang,
  queueId: string,
  tag: string,
  channel: number,
  ign = '',
  userId = '',
): DiscordMessage {
  const text = textFor(language);
  return {
    content: text.timeUp(tag, channel, ign),
    components: [
      row(
        button(text.plus1h, `ext|${queueId}|${userId}`, 1),
        button(text.imDone, `done|${queueId}|${userId}`, 4),
      ),
    ],
  };
}
