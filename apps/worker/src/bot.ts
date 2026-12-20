// The Discord bot's side of the conversation: slash commands, buttons, the sign-up form and
// autocomplete. Discord sends each one here (POST /discord/interactions), signed with the app's key.
// Every queue change goes to the queue's Durable Object, exactly like an action from the overlay,
// so overlays update live and the rules are the same.

import { releaseIgn } from './ign';
import { IGN_RE, LIMITS, type Profile } from '@tq/protocol';
import { type Lang, botReady, botSettings, discord, langOf, post, row, tx } from './discord';
import { type Env, randomId } from './env';
import { magicLink } from './auth';

const EPHEMERAL = 64;
const clean = (t: unknown, max: number) => String(t ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

// ---------- text ----------

const B = {
  en: {
    noQueues: 'No queues are open right now.', openQueues: 'Open queues', joinBtn: (ch: number) => `Join Ch ${ch}`,
    pickSpot: (ch: number) => `Which spot do you want in Ch ${ch}?`, anySpot: 'Any spot', asLeader: 'As leader (no spot)',
    inLine: (ign: string, pos: number, ch: number, map: string, eta: string) => `**${ign}** is **#${pos}** in line for Ch ${ch} · ${map}${eta}.`,
    called: (ign: string, tag: string, ch: number) => `**${ign}** is called to **${tag}**! Head to Ch ${ch}.`,
    inParty: (ign: string, tag: string, ch: number, left: string) => `**${ign}** is in the party: **${tag}** · Ch ${ch}${left}.`,
    inPartyNoSpot: (ign: string, ch: number) => `**${ign}** is in the party for Ch ${ch}.`,
    leading: (ign: string, ch: number) => `**${ign}** is leading Ch ${ch}. Run it from the overlay.`,
    notIn: 'You’re not in a queue. Use /queues or /join.', leave: 'Leave', left: 'You left the queue.',
    inOther: (ch: number) => `You’re already in the queue for Ch ${ch}. Use /leave first.`,
    signupTitle: 'Your character', ignLabel: 'IGN (your in-game name)', guildLabel: 'Guild (optional)',
    badIgn: 'That IGN doesn’t look right: letters and numbers only, up to 12 characters.',
    ignTaken: 'That IGN is already registered. If it’s yours: in the overlay’s settings (or your profile on the site) tap **Link Discord**, then type the `/link code:…` it shows here.',
    linked: (ign: string) => `This Discord is linked to **${ign}**.`,
    linkHow: 'Already have a character? In the overlay’s settings (or your profile on the site), tap **Link Discord**. You’ll get a code: type `/link code:ABC123` here with it. After that the bot knows who you are.',
    linkOr: 'Or link by signing in with Discord on the site:', linkDone: (ign: string) => `Linked ✓ This Discord is now **${ign}**. Use /join to queue.`, badCode: 'That code didn’t work: it may have expired (codes last 10 minutes). Get a new one with Link Discord.',
    linkBtn: 'Link on the website', linkOff: 'Linking isn’t set up yet. Ask an admin.',
    following: (ch: number) => `You’ll get a DM when Ch ${ch} needs someone to fill a spot.`,
    unfollowed: (ch: number) => `You stopped following Ch ${ch}.`,
    gotFill: (tag: string, ch: number) => `You got it! Head to Ch ${ch} · **${tag}**.`,
    whisper: (ign: string) => `Whisper the leader in game:\n\`/w ${ign}\``,
    setupNotAllowed: 'Only people who can manage this server can run /setup.', setupDone: (role: string | null) => `✅ Set up in this channel. Live queue boards and fill pings will post here${role ? `, mentioning ${role}` : ''}, and I’m pinning an **Open the overlay** message now. If nothing appears, give me **Send Messages** and **Manage Messages** in this channel and run /setup again.`,
    overlayReady: (ign: string) => `Ready, **${ign}**. Tap below to open the overlay.`, overlayNew: 'Tap below to open the overlay. It asks your IGN the first time, and you’re linked to this Discord, so the bot DMs you when you’re called.', claimQ: (ign: string) => `**${ign}** is already on another account. If it’s yours (another device, or you signed up on the site), tap below to use it here.`, thatsMe: (ign: string) => `Yes, that’s me: use ${ign}`, ignProtected: 'That IGN belongs to an admin account. Ask an admin.', ignInQueue: 'That IGN is in a queue right now on another account. Try again once it leaves the queue.',
    overlay: 'Open the overlay', overlayNote: 'The button signs you in on the site (it works once, for 15 minutes). Then tap Open overlay to keep the queue on top of the game.',
    onTheWay: 'On your way ✓', noQueue: 'That queue isn’t open any more.', setupFirst: 'Create your character first with /join.',
    approx: (m: string) => ` · ${m}`, upNext: 'up next', inMin: (m: number) => (m < 60 ? `~in ${m}m` : `~in ${Math.floor(m / 60)}h ${m % 60}m`),
    leftMin: (m: number) => ` · ${m}m left`,
    err: (c: string) => ({
      not_open: 'That queue isn’t taking new players right now.', closed: 'That queue is closed.', already_in: 'You’re already in this queue.',
      not_in: 'You’re not in that queue.', line_full: 'The line is full.', ign_taken: 'Someone with your IGN is already in this queue.',
      guild_limit: 'Your guild has reached its limit on this channel.', not_eligible: 'That spot isn’t for you.', slot_taken: 'Too late: someone took it.',
      no_ping: 'That ping has ended.', ping_expired: 'That ping has ended.', not_called: 'You’re not being called right now.',
      leader_cannot_leave: 'You’re the leader: hand over or close the queue in the overlay.', rate_limited: 'Slow down a little and try again.',
    } as Record<string, string>)[c] ?? `Couldn’t do that (${c}).`,
  },
  vi: {
    noQueues: 'Hiện chưa có hàng chờ nào mở.', openQueues: 'Hàng chờ đang mở', joinBtn: (ch: number) => `Vào Kênh ${ch}`,
    pickSpot: (ch: number) => `Bạn muốn vị trí nào ở Kênh ${ch}?`, anySpot: 'Vị trí bất kỳ', asLeader: 'Làm đội trưởng (không chiếm vị trí)',
    inLine: (ign: string, pos: number, ch: number, map: string, eta: string) => `**${ign}** đứng **#${pos}** trong hàng chờ Kênh ${ch} · ${map}${eta}.`,
    called: (ign: string, tag: string, ch: number) => `**${ign}** được gọi vào **${tag}**! Hãy tới Kênh ${ch}.`,
    inParty: (ign: string, tag: string, ch: number, left: string) => `**${ign}** đang trong tổ đội: **${tag}** · Kênh ${ch}${left}.`,
    inPartyNoSpot: (ign: string, ch: number) => `**${ign}** đang trong tổ đội Kênh ${ch}.`,
    leading: (ign: string, ch: number) => `**${ign}** đang làm đội trưởng Kênh ${ch}. Hãy điều hành bằng overlay.`,
    notIn: 'Bạn chưa vào hàng chờ nào. Dùng /queues hoặc /join.', leave: 'Rời đi', left: 'Bạn đã rời hàng chờ.',
    inOther: (ch: number) => `Bạn đang ở hàng chờ Kênh ${ch}. Hãy dùng /leave trước.`,
    signupTitle: 'Nhân vật của bạn', ignLabel: 'IGN (tên nhân vật trong game)', guildLabel: 'Bang hội (không bắt buộc)',
    badIgn: 'IGN không hợp lệ: chỉ chữ và số, tối đa 12 ký tự.',
    ignTaken: 'IGN này đã được đăng ký. Nếu là của bạn: trong cài đặt overlay (hoặc hồ sơ trên web) bấm **Liên kết Discord**, rồi gõ lệnh `/link code:…` được hiển thị vào đây.',
    linked: (ign: string) => `Discord này đã liên kết với **${ign}**.`,
    linkHow: 'Đã có nhân vật? Trong cài đặt overlay (hoặc hồ sơ trên web), bấm **Liên kết Discord**. Bạn sẽ nhận một mã: gõ `/link code:ABC123` vào đây. Sau đó bot sẽ nhận ra bạn.',
    linkOr: 'Hoặc liên kết bằng cách đăng nhập với Discord trên web:', linkDone: (ign: string) => `Đã liên kết ✓ Discord này giờ là **${ign}**. Dùng /join để vào hàng.`, badCode: 'Mã không dùng được: có thể đã hết hạn (mã dùng được 10 phút). Hãy lấy mã mới bằng Liên kết Discord.',
    linkBtn: 'Liên kết trên web', linkOff: 'Chưa thiết lập liên kết. Hãy hỏi quản trị viên.',
    following: (ch: number) => `Bạn sẽ nhận tin nhắn khi Kênh ${ch} cần người lấp chỗ.`,
    unfollowed: (ch: number) => `Bạn đã ngừng theo dõi Kênh ${ch}.`,
    gotFill: (tag: string, ch: number) => `Bạn đã nhận! Hãy tới Kênh ${ch} · **${tag}**.`,
    whisper: (ign: string) => `Nhắn mật đội trưởng trong game:\n\`/w ${ign}\``,
    setupNotAllowed: 'Chỉ người quản lý server mới dùng được /setup.', setupDone: (role: string | null) => `✅ Đã cài đặt trong kênh này. Bảng hàng chờ và lời gọi lấp chỗ sẽ đăng ở đây${role ? `, nhắc ${role}` : ''}, và tôi đang ghim tin nhắn **Open the overlay**. Nếu không thấy gì, hãy cấp cho tôi quyền **Send Messages** và **Manage Messages** trong kênh này rồi chạy /setup lại.`,
    overlayReady: (ign: string) => `Xong, **${ign}**. Bấm bên dưới để mở overlay.`, overlayNew: 'Bấm bên dưới để mở overlay. Lần đầu sẽ hỏi IGN của bạn, và bạn được liên kết với Discord này nên bot sẽ nhắn khi bạn được gọi.', claimQ: (ign: string) => `**${ign}** đã thuộc một tài khoản khác. Nếu là của bạn (thiết bị khác, hoặc bạn đã đăng ký trên web), bấm bên dưới để dùng nó ở đây.`, thatsMe: (ign: string) => `Đúng, là tôi: dùng ${ign}`, ignProtected: 'IGN này thuộc tài khoản quản trị. Hãy hỏi quản trị viên.', ignInQueue: 'IGN này đang ở trong một hàng chờ trên tài khoản khác. Thử lại khi nó rời hàng.',
    overlay: 'Mở overlay', overlayNote: 'Nút này đăng nhập cho bạn trên web (dùng được một lần, trong 15 phút). Sau đó bấm Mở overlay để giữ hàng chờ nằm trên game.',
    onTheWay: 'Đang tới ✓', noQueue: 'Hàng chờ đó không còn mở.', setupFirst: 'Hãy tạo nhân vật trước bằng /join.',
    approx: (m: string) => ` · ${m}`, upNext: 'kế tiếp', inMin: (m: number) => (m < 60 ? `~sau ${m}m` : `~sau ${Math.floor(m / 60)}h ${m % 60}m`),
    leftMin: (m: number) => ` · còn ${m}m`,
    err: (c: string) => ({
      not_open: 'Hàng chờ đó đang không nhận người mới.', closed: 'Hàng chờ đó đã đóng.', already_in: 'Bạn đã ở trong hàng chờ này.',
      not_in: 'Bạn không ở trong hàng chờ đó.', line_full: 'Hàng chờ đã đầy.', ign_taken: 'Đã có người cùng IGN trong hàng chờ này.',
      guild_limit: 'Bang hội của bạn đã đạt giới hạn ở kênh này.', not_eligible: 'Vị trí đó không dành cho bạn.', slot_taken: 'Trễ rồi: đã có người nhận.',
      no_ping: 'Lời gọi đó đã kết thúc.', ping_expired: 'Lời gọi đó đã kết thúc.', not_called: 'Bạn hiện không được gọi.',
      leader_cannot_leave: 'Bạn là đội trưởng: hãy chuyển quyền hoặc đóng hàng chờ trong overlay.', rate_limited: 'Chậm lại một chút rồi thử lại.',
    } as Record<string, string>)[c] ?? `Không làm được (${c}).`,
  },
};

// ---------- the commands (registered from the admin page) ----------

export const COMMANDS = [
  {
    name: 'setup', description: 'Set the bot up in this channel (server managers only)', description_localizations: { vi: 'Cài đặt bot trong kênh này (chỉ quản lý server)' },
    default_member_permissions: '32', dm_permission: false,
    options: [{ type: 8, name: 'ping_role', description: 'Role to mention when a spot needs filling (optional)', description_localizations: { vi: 'Vai trò được nhắc khi cần lấp chỗ (không bắt buộc)' }, required: false }],
  },
  { name: 'queues', description: 'See the open training queues', description_localizations: { vi: 'Xem các hàng chờ luyện cấp đang mở' } },
  {
    name: 'join', description: 'Join a training queue', description_localizations: { vi: 'Vào một hàng chờ luyện cấp' },
    options: [
      { type: 3, name: 'queue', description: 'Channel, map or leader', description_localizations: { vi: 'Kênh, bản đồ hoặc đội trưởng' }, required: true, autocomplete: true },
      { type: 3, name: 'spot', description: 'The spot you want (or any)', description_localizations: { vi: 'Vị trí bạn muốn (hoặc bất kỳ)' }, required: false, autocomplete: true },
    ],
  },
  { name: 'status', description: 'Your place in line', description_localizations: { vi: 'Thứ tự của bạn trong hàng' } },
  { name: 'leave', description: 'Leave your queue', description_localizations: { vi: 'Rời hàng chờ' } },
  {
    name: 'follow', description: 'Get a DM when a queue needs someone to fill a spot', description_localizations: { vi: 'Nhận tin nhắn khi hàng chờ cần người lấp chỗ' },
    options: [{ type: 3, name: 'queue', description: 'Channel, map or leader', description_localizations: { vi: 'Kênh, bản đồ hoặc đội trưởng' }, required: true, autocomplete: true }],
  },
  {
    name: 'link', description: 'Link this Discord to your character on the site', description_localizations: { vi: 'Liên kết Discord này với nhân vật trên web' },
    options: [{ type: 3, name: 'code', description: 'The code from Link Discord in the overlay or on the site', description_localizations: { vi: 'Mã từ Liên kết Discord trong overlay hoặc trên web' }, required: false, min_length: 6, max_length: 6 }],
  },
];

// ---------- helpers ----------

const hex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((b) => parseInt(b, 16)));

async function verified(env: Env, req: Request, body: string): Promise<boolean> {
  const sig = req.headers.get('x-signature-ed25519');
  const ts = req.headers.get('x-signature-timestamp');
  if (!sig || !ts || !env.DISCORD_PUBLIC_KEY) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // stale or replayed
  const data = new TextEncoder().encode(ts + body);
  for (const alg of [{ name: 'Ed25519' }, { name: 'NODE-ED25519', namedCurve: 'NODE-ED25519' }]) {
    try {
      const key = await crypto.subtle.importKey('raw', hex(env.DISCORD_PUBLIC_KEY), alg as any, false, ['verify']);
      return await crypto.subtle.verify(alg.name, key, hex(sig), data);
    } catch { /* try the older name */ }
  }
  return false;
}

const reply = (content: string, components: unknown[] = [], ephemeral = true) =>
  Response.json({ type: 4, data: { content, components, flags: ephemeral ? EPHEMERAL : 0, allowed_mentions: { parse: [] } } });
const update = (content: string, components: unknown[] = []) =>
  Response.json({ type: 7, data: { content, components, allowed_mentions: { parse: [] } } });
const btn = (label: string, custom_id: string, style = 2) => ({ type: 2, style, label: label.slice(0, 80), custom_id });

interface BotUser { id: string; ign: string | null; guild: string | null; world: string }
const profileOf = (u: BotUser): Profile | null => (u.ign ? { userId: u.id, ign: u.ign, guild: u.guild } : null);

async function userFor(env: Env, discordId: string): Promise<BotUser | null> {
  return env.DB.prepare("SELECT u.id, u.ign, u.guild, u.world FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.provider = 'discord' AND a.provider_id = ?")
    .bind(discordId).first<BotUser>();
}

interface QRow { id: string; channel: number; map_name: string; leader_ign: string; status: string; types: string | null; waiting: number; party: number; slots: number }
const queueRow = (env: Env, id: string) => env.DB.prepare('SELECT id, channel, map_name, leader_ign, status, types, waiting, party, slots FROM queues WHERE id = ?').bind(id).first<QRow>();
const openQueues = (env: Env) =>
  env.DB.prepare("SELECT id, channel, map_name, leader_ign, status, types, waiting, party, slots FROM queues WHERE world = ? AND status != 'closed' ORDER BY channel LIMIT 25").bind(env.WORLD).all<QRow>();
const typesOf = (q: QRow): string[] => { try { return JSON.parse(q.types ?? '[]'); } catch { return []; } };
const currentQueue = (env: Env, userId: string) =>
  env.DB.prepare("SELECT q.id FROM queue_members m JOIN queues q ON q.id = m.queue_id WHERE m.user_id = ? AND q.status != 'closed' ORDER BY q.updated_at DESC LIMIT 1").bind(userId).first<{ id: string }>();

async function toQueue(env: Env, queueId: string, path: '/act' | '/status', body: unknown): Promise<any> {
  const r = await env.QUEUE.get(env.QUEUE.idFromName(queueId)).fetch(`https://queue${path}`, { method: 'POST', body: JSON.stringify(body) });
  return r.json().catch(() => ({ ok: false, error: 'no_queue' }));
}
const act = (env: Env, queueId: string, u: BotUser, a: unknown) => toQueue(env, queueId, '/act', { userId: u.id, profile: profileOf(u), act: a, via: 'discord' });

/** One line about where this player stands, from the queue's own view for them. */
function describe(l: Lang, view: any, q: QRow, ign = ''): string {
  const t = B[l];
  if (!view || view.role === 'leader') return view ? t.leading(ign, q.channel) : t.notIn;
  const v = view.state;
  const me = v.me;
  if (!me) return t.notIn;
  const who = me.ign || ign;
  const now = Date.now();
  if (me.state === 'waiting') return t.inLine(who, v.myPos ?? 0, q.channel, q.map_name, '');
  if (me.state === 'called') return t.called(who, v.myCalledTag ?? '', q.channel);
  const slot = v.board?.slots?.find((s: any) => s.who?.me);
  if (!slot) return t.inPartyNoSpot(who, q.channel);
  const left = me.trainingMin && me.seatedAt ? t.leftMin(Math.max(0, Math.round((me.seatedAt + me.trainingMin * 60_000 - now) / 60_000))) : '';
  return t.inParty(who, slot.tag, q.channel, left);
}

function signupModal(l: Lang, pending: string) {
  const t = B[l];
  return Response.json({
    type: 9,
    data: {
      custom_id: `signup|${pending}`.slice(0, 100),
      title: t.signupTitle,
      components: [
        row({ type: 4, custom_id: 'ign', label: t.ignLabel, style: 1, min_length: 2, max_length: LIMITS.ignMax, required: true }),
        row({ type: 4, custom_id: 'guild', label: t.guildLabel, style: 1, max_length: LIMITS.guildMax, required: false }),
      ],
    },
  });
}

/** A link button that signs them in on the site, where Open overlay is. */
const overlayBtn = async (env: Env, l: Lang, u: BotUser) => ({ type: 2, style: 5, label: B[l].overlay, url: await magicLink(env, u, true) });

// ---------- actions ----------

async function doJoin(env: Env, l: Lang, u: BotUser, queueId: string, want: string | null): Promise<Response> {
  const t = B[l];
  const q = await queueRow(env, queueId);
  if (!q || q.status === 'closed') return reply(t.noQueue);
  const cur = await currentQueue(env, u.id);
  if (cur && cur.id !== queueId) {
    const other = await queueRow(env, cur.id);
    return reply(t.inOther(other?.channel ?? 0));
  }
  const r = await act(env, queueId, u, { a: 'join', want: want && want !== 'any' ? want : null });
  if (!r.ok && r.error !== 'already_in') return reply(t.err(r.error));
  const view = r.ok ? r.view : (await toQueue(env, queueId, '/status', { userId: u.id, profile: profileOf(u) })).view;
  return reply(`${describe(l, view, q, u.ign ?? '')}\n-# ${t.overlayNote}`, [row(btn(t.leave, `leave|${queueId}`, 4), btn('↻', 'status'), await overlayBtn(env, l, u))]);
}

async function doFollow(env: Env, l: Lang, u: BotUser, queueId: string): Promise<Response> {
  const t = B[l];
  const q = await queueRow(env, queueId);
  if (!q || q.status === 'closed') return reply(t.noQueue);
  const had = await env.DB.prepare('SELECT 1 AS x FROM subscriptions WHERE user_id = ? AND queue_id = ?').bind(u.id, queueId).first();
  await env.DB.prepare(had ? 'DELETE FROM subscriptions WHERE user_id = ? AND queue_id = ?' : 'INSERT OR IGNORE INTO subscriptions (user_id, queue_id, created_at) VALUES (?, ?, ?)')
    .bind(...(had ? [u.id, queueId] : [u.id, queueId, Date.now()])).run();
  await syncSubscribers(env, u.id, queueId, !had);
  return reply(had ? t.unfollowed(q.channel) : t.following(q.channel));
}

async function syncSubscribers(env: Env, userId: string, queueId: string, on: boolean) {
  const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscriptions WHERE queue_id = ?').bind(queueId).first<{ n: number }>();
  await env.QUEUE.get(env.QUEUE.idFromName(queueId)).fetch('https://queue/subscribers', { method: 'POST', body: JSON.stringify({ userId, on, count: c?.n ?? 0 }) });
}

async function doFill(env: Env, l: Lang, u: BotUser, queueId: string, pingId: string): Promise<Response> {
  const t = B[l];
  const q = await queueRow(env, queueId);
  if (!q || q.status === 'closed') return reply(t.noQueue);
  // Tapping "Take the spot" in the channel counts as following the queue (that's who a fill ping is for).
  const cur = await currentQueue(env, u.id);
  if (cur && cur.id !== queueId) { const other = await queueRow(env, cur.id); return reply(t.inOther(other?.channel ?? 0)); }
  if (!cur) {
    await env.DB.prepare('INSERT OR IGNORE INTO subscriptions (user_id, queue_id, created_at) VALUES (?, ?, ?)').bind(u.id, queueId, Date.now()).run();
    await syncSubscribers(env, u.id, queueId, true);
  }
  const r = await act(env, queueId, u, { a: 'accept_fill', pingId });
  if (!r.ok) return reply(t.err(r.error));
  return reply(t.gotFill(r.view?.state?.myCalledTag ?? '', q.channel));
}

/** Save the character from the sign-up form (or "That's me"), then carry on with what they tapped. */
async function saveCharacter(env: Env, l: Lang, u: BotUser | null, discordId: string, rawIgn: string, rawGuild: string | null, pending: string[], claim: boolean): Promise<Response> {
  const t = B[l];
  const ign = clean(rawIgn, LIMITS.ignMax);
  const guild = clean(rawGuild ?? '', LIMITS.guildMax) || null;
  if (!IGN_RE.test(ign)) return reply(t.badIgn);
  const world = u?.world ?? env.WORLD;
  const taken = await env.DB.prepare('SELECT id FROM users WHERE world = ? AND ign_lower = ? AND id != ?').bind(world, ign.toLowerCase(), u?.id ?? '').first();
  if (taken && !claim) {
    const id = `claim|${ign}|${guild ?? ''}|${pending.join('|')}`;
    return reply(t.claimQ(ign), id.length <= 100 ? [row(btn(t.thatsMe(ign), id, 1))] : []);
  }
  if (taken) {
    const e = await releaseIgn(env, world, ign, u?.id ?? null);
    if (e) return reply(e === 'ign_protected' ? t.ignProtected : t.ignInQueue);
  }
  let me: BotUser;
  if (u) {
    await env.DB.prepare('UPDATE users SET ign = ?, ign_lower = ?, guild = ? WHERE id = ?').bind(ign, ign.toLowerCase(), guild, u.id).run();
    me = { ...u, ign, guild };
  } else {
    const id = randomId(14);
    const now = Date.now();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users (id, role, world, ign, ign_lower, guild, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, 'member', world, ign, ign.toLowerCase(), guild, now),
        env.DB.prepare("INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('discord', ?, ?, ?)").bind(discordId, id, now),
      ]);
    } catch { return reply(t.ignTaken); }
    me = { id, ign, guild, world };
  }
  return runPending(env, l, me, pending);
}

/** Register the slash commands with Discord when they've changed (or never been registered). */
async function ensureCommands(env: Env) {
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_BOT_TOKEN) return;
  const ver = String(JSON.stringify(COMMANDS).length) + ':' + COMMANDS.map((c) => c.name).join(',');
  const cur = await env.DB.prepare("SELECT v FROM settings WHERE k = 'discord_commands'").first<{ v: string }>().catch(() => null);
  if (cur?.v === ver) return;
  const r = await discord(env, 'PUT', `/applications/${env.DISCORD_CLIENT_ID}/commands`, COMMANDS);
  if (r) await env.DB.prepare("INSERT INTO settings (k, v) VALUES ('discord_commands', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(ver).run();
}

/** The message the admin pins in the bot's channel: one tap opens the overlay (asks the IGN the first time). */
export function pinMessage(env: Env) {
  return {
    content: [
      '## 🍁 Training Queue',
      '**How to queue**',
      '1. Tap **Join** on a queue’s board below (or **Open the overlay** here to keep it on top of the game). The first time, it asks your IGN.',
      '2. When it’s your turn, I DM you. Tap **On my way** and go to the channel.',
      '3. Done training? Tap **I’m done** so the next player gets your spot.',
      '-# **Cách xếp hàng:** 1. Bấm **Join** trên bảng hàng chờ (hoặc **Open the overlay**). Lần đầu sẽ hỏi IGN. 2. Đến lượt, bot nhắn riêng: bấm **On my way** rồi vào kênh. 3. Luyện xong: bấm **I’m done** để nhường vị trí.',
    ].join('\n'),
    // The bot knows who tapped, so the account is linked to their Discord from the start.
    components: [row(btn('Open the overlay', 'ov', 1), { type: 2, style: 5, label: 'How it works', url: `${env.APP_URL}/guide` })],
  };
}

async function runPending(env: Env, l: Lang, u: BotUser, pending: string[]): Promise<Response> {
  const [code, queueId, arg] = pending;
  if (code === 'j' && queueId) return doJoin(env, l, u, queueId, arg ?? null);
  if (code === 'f' && queueId) return doFollow(env, l, u, queueId);
  if (code === 'p' && queueId && arg) return doFill(env, l, u, queueId, arg);
  if (code === 'o') return reply(`${B[l].overlayReady(u.ign ?? '')}\n-# ${B[l].overlayNote}`, [row(await overlayBtn(env, l, u))]);
  return reply(B[l].linked(u.ign ?? ''));
}

async function statusReply(env: Env, l: Lang, u: BotUser | null): Promise<Response> {
  const t = B[l];
  if (!u) return reply(t.notIn);
  const cur = await currentQueue(env, u.id);
  if (!cur) return reply(t.notIn);
  const q = await queueRow(env, cur.id);
  if (!q) return reply(t.notIn);
  const r = await toQueue(env, cur.id, '/status', { userId: u.id, profile: profileOf(u) });
  const leading = r.view?.role === 'leader';
  return reply(describe(l, r.view, q, u.ign ?? ''), [row(...(leading ? [] : [btn(t.leave, `leave|${cur.id}`, 4), btn('↻', 'status')]), await overlayBtn(env, l, u))]);
}

async function queueChoices(env: Env, typed: string) {
  const rows = (await openQueues(env)).results;
  const f = typed.toLowerCase().trim();
  return rows
    .map((q) => ({ name: `Ch ${q.channel} · ${q.map_name} · ${q.leader_ign} (${q.waiting} waiting)`.slice(0, 100), value: q.id, hay: `${q.channel} ch ${q.channel} ${q.map_name} ${q.leader_ign}`.toLowerCase() }))
    .filter((c) => !f || c.hay.includes(f))
    .slice(0, 25)
    .map(({ name, value }) => ({ name, value }));
}

// ---------- the endpoint ----------

export async function interactions(env: Env, req: Request, ctx: ExecutionContext): Promise<Response> {
  if (!botReady(env)) return new Response('bot not set up', { status: 503 });
  const body = await req.text();
  if (!(await verified(env, req, body))) return new Response('bad signature', { status: 401 });
  const i = JSON.parse(body) as any;
  // Keep the slash commands up to date by themselves (after the endpoint check, and after each update).
  ctx.waitUntil(ensureCommands(env).catch(() => undefined));
  if (i.type === 1) return Response.json({ type: 1 }); // Discord checking the endpoint
  const discordId: string | undefined = (i.member?.user ?? i.user)?.id;
  if (!discordId) return reply('?');
  const l = langOf(i.locale);
  const t = B[l];
  ctx.waitUntil(env.DB.prepare('INSERT INTO discord_prefs (discord_id, locale, updated_at) VALUES (?, ?, ?) ON CONFLICT(discord_id) DO UPDATE SET locale = excluded.locale, updated_at = excluded.updated_at')
    .bind(discordId, i.locale ?? null, Date.now()).run().catch(() => undefined));
  const u = await userFor(env, discordId);
  const ready = u && u.ign ? u : null;
  const inDm = !i.guild_id;

  // Autocomplete: queues, and the spot types of the chosen queue.
  if (i.type === 4) {
    const opts: any[] = i.data?.options ?? [];
    const focused = opts.find((o) => o.focused);
    if (focused?.name === 'spot') {
      const qid = opts.find((o) => o.name === 'queue')?.value;
      const q = qid ? await queueRow(env, String(qid)) : null;
      const choices = [{ name: t.anySpot, value: 'any' }, ...(q ? typesOf(q).map((x) => ({ name: x, value: x })) : []), { name: t.asLeader, value: 'Leader' }];
      return Response.json({ type: 8, data: { choices } });
    }
    return Response.json({ type: 8, data: { choices: await queueChoices(env, String(focused?.value ?? '')) } });
  }

  // Slash commands
  if (i.type === 2) {
    const name = i.data?.name;
    const opt = (n: string) => (i.data?.options ?? []).find((o: any) => o.name === n)?.value as string | undefined;
    if (name === 'setup') {
      // MANAGE_GUILD (0x20) or ADMINISTRATOR (0x8), as Discord reports for this member here.
      const perms = BigInt(i.member?.permissions ?? '0');
      if (!(perms & 0x20n) && !(perms & 0x8n)) return reply(t.setupNotAllowed);
      const channelId: string | undefined = i.channel_id ?? i.channel?.id;
      if (!channelId) return reply('?');
      const role = (i.data?.options ?? []).find((o: any) => o.name === 'ping_role')?.value as string | undefined;
      const set = (k: string, v: string) => env.DB.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, v);
      await env.DB.batch([set('discord_channel', channelId), ...(role ? [set('discord_role', role)] : [])]);
      // Post and pin the "Open the overlay" message here (after replying: Discord wants an answer within 3 seconds).
      ctx.waitUntil((async () => {
        const id = await post(env, channelId, pinMessage(env));
        if (id) await (discord(env, 'PUT', `/channels/${channelId}/messages/pins/${id}`).then((r) => r ?? discord(env, 'PUT', `/channels/${channelId}/pins/${id}`)));
      })().catch(() => undefined));
      return reply(t.setupDone(role ? `<@&${role}>` : null));
    }
    if (name === 'queues') {
      const rows = (await openQueues(env)).results;
      if (!rows.length) return reply(t.noQueues);
      const lines = rows.map((q) => `• **Ch ${q.channel}** · ${q.map_name} · ${q.leader_ign} · ${q.party}/${q.slots} · ${q.waiting} waiting${q.status === 'paused' ? ' · ⏸' : ''}`);
      const buttons = rows.filter((q) => q.status === 'open').slice(0, 5).map((q) => btn(t.joinBtn(q.channel), `join|${q.id}`, 1));
      return reply(`**${t.openQueues}**\n${lines.join('\n')}`.slice(0, 1900), buttons.length ? [row(...buttons)] : []);
    }
    if (name === 'join') {
      const qid = opt('queue') ?? '';
      const want = opt('spot') ?? null;
      if (!ready) return signupModal(l, `j|${qid}|${want ?? ''}`);
      return doJoin(env, l, ready, qid, want);
    }
    if (name === 'status') return statusReply(env, l, ready);
    if (name === 'leave') {
      if (!ready) return reply(t.notIn);
      const cur = await currentQueue(env, ready.id);
      if (!cur) return reply(t.notIn);
      const r = await act(env, cur.id, ready, { a: 'leave' });
      return reply(r.ok ? t.left : t.err(r.error));
    }
    if (name === 'follow') {
      const qid = opt('queue') ?? '';
      if (!ready) return signupModal(l, `f|${qid}`);
      return doFollow(env, l, ready, qid);
    }
    if (name === 'link') {
      const code = String(opt('code') ?? '').trim().toUpperCase();
      if (code) {
        const hit = await env.DB.prepare('SELECT user_id FROM link_codes WHERE code = ? AND expires_at > ?').bind(code, Date.now()).first<{ user_id: string }>();
        if (!hit) return reply(t.badCode);
        const target = await env.DB.prepare('SELECT id, ign, guild, world FROM users WHERE id = ?').bind(hit.user_id).first<BotUser>();
        if (!target) return reply(t.badCode);
        // One Discord per character, and this Discord now points at that character.
        await env.DB.batch([
          env.DB.prepare('DELETE FROM link_codes WHERE code = ?').bind(code),
          env.DB.prepare("DELETE FROM accounts WHERE provider = 'discord' AND (provider_id = ? OR user_id = ?)").bind(discordId, target.id),
          env.DB.prepare("INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('discord', ?, ?, ?)").bind(discordId, target.id, Date.now()),
        ]);
        return reply(t.linkDone(target.ign ?? ''));
      }
      if (ready) return reply(t.linked(ready.ign!));
      const oauth = env.DISCORD_CLIENT_SECRET ? [row({ type: 2, style: 5, label: t.linkBtn, url: `${env.APP_URL}/auth/discord/start?link=1` })] : [];
      return reply(oauth.length ? `${t.linkHow}\n${t.linkOr}` : t.linkHow, oauth);
    }
    return reply('?');
  }

  // Buttons
  if (i.type === 3) {
    const [kind, qid, arg] = String(i.data?.custom_id ?? '').split('|');
    if (kind === 'noop') return Response.json({ type: 6 });
    if (kind === 'ov') {
      // The pinned button: straight to a sign-in link that opens the overlay. A new player gets an
      // account linked to this Discord right away; the overlay asks their IGN.
      let me = u;
      if (!me) {
        const id = randomId(14);
        const now = Date.now();
        await env.DB.batch([
          env.DB.prepare('INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)').bind(id, 'member', env.WORLD, now),
          env.DB.prepare("INSERT OR IGNORE INTO accounts (provider, provider_id, user_id, created_at) VALUES ('discord', ?, ?, ?)").bind(discordId, id, now),
        ]);
        me = await userFor(env, discordId);
        if (!me) return reply('?');
      }
      return reply(me.ign ? t.overlayReady(me.ign) : t.overlayNew, [row({ type: 2, style: 5, label: t.overlay, url: await magicLink(env, me, true) })]);
    }
    if (kind === 'claim') {
      const parts = String(i.data?.custom_id ?? '').split('|');
      return saveCharacter(env, l, u, discordId, parts[1] ?? '', parts[2] || null, parts.slice(3), true);
    }
    if (kind === 'status') return statusReply(env, l, ready);
    if (kind === 'lead') { const q = await queueRow(env, qid); return reply(t.whisper(q?.leader_ign ?? '')); }
    if (kind === 'join') {
      const q = await queueRow(env, qid);
      if (!q || q.status === 'closed') return reply(t.noQueue);
      const types = typesOf(q);
      if (types.length > 1) return reply(t.pickSpot(q.channel), [row(...[...types.slice(0, 4).map((x) => btn(x, `jw|${qid}|${x}`, 1)), btn(t.anySpot, `jw|${qid}|any`)])]);
      if (!ready) return signupModal(l, `j|${qid}|`);
      return doJoin(env, l, ready, qid, null);
    }
    if (kind === 'jw') { if (!ready) return signupModal(l, `j|${qid}|${arg ?? ''}`); return doJoin(env, l, ready, qid, arg ?? null); }
    if (kind === 'follow') { if (!ready) return signupModal(l, `f|${qid}`); return doFollow(env, l, ready, qid); }
    if (kind === 'fill') { if (!ready) return signupModal(l, `p|${qid}|${arg}`); return doFill(env, l, ready, qid, arg); }
    if (!ready) return reply(t.setupFirst);
    if (kind === 'ack') {
      const r = await act(env, qid, ready, { a: 'ack' });
      if (!r.ok) return reply(t.err(r.error));
      const comps = (i.message?.components ?? []).map((rw: any) => ({ ...rw, components: rw.components.map((c: any) => (c.custom_id?.startsWith('ack|') ? { ...c, label: t.onTheWay, custom_id: 'noop', disabled: true } : c)) }));
      return inDm ? update(i.message?.content ?? '', comps) : reply(t.onTheWay);
    }
    if (kind === 'done' || kind === 'ext') {
      // From the seated / time's-up DM: hand the spot on, or stay another hour.
      const r = await act(env, qid, ready, kind === 'done' ? { a: 'leave' } : { a: 'extend', minutes: Number(arg) || 60 });
      if (!r.ok) return reply(t.err(r.error));
      const q = await queueRow(env, qid);
      const text = kind === 'done' ? tx(l).doneThanks(q?.channel ?? 0) : tx(l).extended(q?.channel ?? 0);
      return inDm && i.message ? update(text) : reply(text);
    }
    if (kind === 'leave') {
      const r = await act(env, qid, ready, { a: 'leave' });
      if (!r.ok) return reply(t.err(r.error));
      return inDm && i.message ? update(t.left) : reply(t.left);
    }
    return reply('?');
  }

  // The "your character" form (first time someone uses the bot)
  if (i.type === 5) {
    const parts = String(i.data?.custom_id ?? '').split('|');
    if (parts[0] !== 'signup') return reply('?');
    const field = (id: string) => (i.data?.components ?? []).flatMap((r: any) => r.components ?? []).find((c: any) => c.custom_id === id)?.value;
    return saveCharacter(env, l, u, discordId, field('ign'), field('guild') ?? null, parts.slice(1), false);
  }
  return reply('?');
}
