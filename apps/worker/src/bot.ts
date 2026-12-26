// The Discord bot's side of the conversation: slash commands, buttons, the sign-up form and
// autocomplete. Discord sends each one here (POST /discord/interactions), signed with the app's key.
// Every queue change goes to the queue's Durable Object, exactly like an action from the overlay,
// so overlays update live and the rules are the same.
import {IGN_RE, LIMITS} from '@tq/protocol';
import {
  type Lang,
  botReady,
  discord,
  langOf,
  linkChar,
  post,
  row,
} from './discord';
import {type Env, randomId} from './env';
import {magicLink} from './auth';
import {logError} from './log';

const EPHEMERAL = 64;
const clean = (t: unknown, max: number) =>
  String(t ?? '')
    // eslint-disable-next-line no-control-regex -- strips control characters from user text on purpose.
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);

// ---------- text ----------

const TEXT = {
  en: {
    called: (ign: string, tag: string, channel: number) =>
      `**${ign}** is called to **${tag}**! Head to Ch ${channel}.`,
    signupTitle: 'Your character',
    ignLabel: 'IGN (your in-game name)',
    guildLabel: 'Guild (optional)',
    badIgn:
      'That IGN doesn’t look right: letters and numbers only, up to 12 characters.',
    ignTaken:
      'That IGN is already registered. If it’s yours: in the overlay’s settings (or your profile on the site) tap **Link Discord**, then type the `/link code:…` it shows here.',
    linked: (ign: string) => `This Discord is linked to **${ign}**.`,
    linkHow:
      'Already have a character? In the overlay’s settings (or your profile on the site), tap **Link Discord**. You’ll get a code: type `/link code:ABC123` here with it. After that the bot knows who you are.',
    linkOr: 'Or link by signing in with Discord on the site:',
    linkDone: (ign: string) =>
      `Linked ✓ **${ign}** is now on this Discord. Use /join to queue.`,
    badCode:
      'That code didn’t work: it may have expired (codes last 10 minutes). Get a new one with Link Discord.',
    linkBtn: 'Link on the website',
    whisper: (ign: string) => `Whisper the leader in game:\n\`/w ${ign}\``,
    setupNotAllowed: 'Only people who can manage this server can run /setup.',
    setupDone:
      '✅ Set up in this channel. Open rooms will post here, and I’m pinning an **Open the overlay** message now. If nothing appears, give me **Send Messages** and **Manage Messages** in this channel and run /setup again.',
    whichChar: 'Which character?',
    tooMany: (n: number) =>
      `You can link up to ${n} characters to one Discord. Remove one with /character remove first.`,
    charAdded: (ign: string) =>
      `Added **${ign}** ✓ When you join, I’ll ask which character.`,
    charRemoved: (ign: string) => `Removed **${ign}** from this Discord.`,
    charNone: 'No characters linked yet. Add one with /character add.',
    charList: (list: string) => `Your characters: ${list}`,
    charNotFound: 'That character isn’t linked to this Discord.',
    overlayReady: (ign: string) =>
      `Ready, **${ign}**. Tap below to open the overlay.`,
    overlayNew:
      'Tap below to open the overlay. It asks your IGN the first time, and you’re linked to this Discord, so the bot DMs you when you’re called.',
    claimQ: (ign: string) =>
      `**${ign}** is already on another account. If it’s yours (another device, or you signed up on the site), tap below to use it here.`,
    thatsMe: (ign: string) => `Yes, that’s me: use ${ign}`,
    ignProtected: 'That IGN belongs to an admin account. Ask an admin.',
    overlay: 'Open the overlay',
    overlayNote:
      'The button signs you in on the site (it works once, for 15 minutes). Then tap Open overlay to keep the queue on top of the game.',
    onTheWay: 'On your way ✓',
    queuesGone:
      'Queues are gone. Train together in a room: tap **Open the overlay** in the pinned message.',
  },
  vi: {
    called: (ign: string, tag: string, channel: number) =>
      `**${ign}** được gọi vào **${tag}**! Hãy tới Kênh ${channel}.`,
    signupTitle: 'Nhân vật của bạn',
    ignLabel: 'IGN (tên nhân vật trong game)',
    guildLabel: 'Bang hội (không bắt buộc)',
    badIgn: 'IGN không hợp lệ: chỉ chữ và số, tối đa 12 ký tự.',
    ignTaken:
      'IGN này đã được đăng ký. Nếu là của bạn: trong cài đặt overlay (hoặc hồ sơ trên web) bấm **Liên kết Discord**, rồi gõ lệnh `/link code:…` được hiển thị vào đây.',
    linked: (ign: string) => `Discord này đã liên kết với **${ign}**.`,
    linkHow:
      'Đã có nhân vật? Trong cài đặt overlay (hoặc hồ sơ trên web), bấm **Liên kết Discord**. Bạn sẽ nhận một mã: gõ `/link code:ABC123` vào đây. Sau đó bot sẽ nhận ra bạn.',
    linkOr: 'Hoặc liên kết bằng cách đăng nhập với Discord trên web:',
    linkDone: (ign: string) =>
      `Đã liên kết ✓ **${ign}** giờ ở trên Discord này. Dùng /join để vào hàng.`,
    badCode:
      'Mã không dùng được: có thể đã hết hạn (mã dùng được 10 phút). Hãy lấy mã mới bằng Liên kết Discord.',
    linkBtn: 'Liên kết trên web',
    whisper: (ign: string) => `Nhắn mật đội trưởng trong game:\n\`/w ${ign}\``,
    setupNotAllowed: 'Chỉ người quản lý server mới dùng được /setup.',
    setupDone:
      '✅ Đã cài đặt trong kênh này. Các phòng đang mở sẽ đăng ở đây, và tôi đang ghim tin nhắn **Open the overlay**. Nếu không thấy gì, hãy cấp cho tôi quyền **Send Messages** và **Manage Messages** trong kênh này rồi chạy /setup lại.',
    whichChar: 'Nhân vật nào?',
    tooMany: (n: number) =>
      `Mỗi Discord liên kết tối đa ${n} nhân vật. Hãy xóa bớt bằng /character remove trước.`,
    charAdded: (ign: string) =>
      `Đã thêm **${ign}** ✓ Khi vào hàng, tôi sẽ hỏi bạn dùng nhân vật nào.`,
    charRemoved: (ign: string) => `Đã gỡ **${ign}** khỏi Discord này.`,
    charNone: 'Chưa liên kết nhân vật nào. Thêm bằng /character add.',
    charList: (list: string) => `Nhân vật của bạn: ${list}`,
    charNotFound: 'Nhân vật đó không liên kết với Discord này.',
    overlayReady: (ign: string) =>
      `Xong, **${ign}**. Bấm bên dưới để mở overlay.`,
    overlayNew:
      'Bấm bên dưới để mở overlay. Lần đầu sẽ hỏi IGN của bạn, và bạn được liên kết với Discord này nên bot sẽ nhắn khi bạn được gọi.',
    claimQ: (ign: string) =>
      `**${ign}** đã thuộc một tài khoản khác. Nếu là của bạn (thiết bị khác, hoặc bạn đã đăng ký trên web), bấm bên dưới để dùng nó ở đây.`,
    thatsMe: (ign: string) => `Đúng, là tôi: dùng ${ign}`,
    ignProtected: 'IGN này thuộc tài khoản quản trị. Hãy hỏi quản trị viên.',
    overlay: 'Mở overlay',
    overlayNote:
      'Nút này đăng nhập cho bạn trên web (dùng được một lần, trong 15 phút). Sau đó bấm Mở overlay để giữ hàng chờ nằm trên game.',
    onTheWay: 'Đang tới ✓',
    queuesGone:
      'Hàng chờ đã ngừng. Hãy luyện cùng nhau trong phòng: bấm **Open the overlay** ở tin nhắn đã ghim.',
  },
};

// ---------- the commands (registered from the admin page) ----------

export const COMMANDS = [
  {
    name: 'setup',
    description: 'Set the bot up in this channel (server managers only)',
    description_localizations: {
      vi: 'Cài đặt bot trong kênh này (chỉ quản lý server)',
    },
    default_member_permissions: '32',
    dm_permission: false,
  },
  {
    name: 'character',
    description: 'Your characters on this Discord',
    description_localizations: {vi: 'Các nhân vật của bạn trên Discord này'},
    options: [
      {
        type: 1,
        name: 'add',
        description: 'Add a character (IGN)',
        description_localizations: {vi: 'Thêm nhân vật (IGN)'},
        options: [
          {
            type: 3,
            name: 'ign',
            description: 'In-game name',
            required: true,
            min_length: 2,
            max_length: 12,
          },
          {
            type: 3,
            name: 'guild',
            description: 'Guild (optional)',
            required: false,
            max_length: 24,
          },
        ],
      },
      {
        type: 1,
        name: 'remove',
        description: 'Unlink a character from this Discord',
        description_localizations: {vi: 'Gỡ nhân vật khỏi Discord này'},
        options: [
          {
            type: 3,
            name: 'ign',
            description: 'In-game name',
            required: true,
            max_length: 12,
          },
        ],
      },
      {
        type: 1,
        name: 'list',
        description: 'List your characters',
        description_localizations: {vi: 'Xem các nhân vật của bạn'},
      },
    ],
  },
  {
    name: 'link',
    description: 'Link this Discord to your character on the site',
    description_localizations: {
      vi: 'Liên kết Discord này với nhân vật trên web',
    },
    options: [
      {
        type: 3,
        name: 'code',
        description: 'The code from Link Discord in the overlay or on the site',
        description_localizations: {
          vi: 'Mã từ Liên kết Discord trong overlay hoặc trên web',
        },
        required: false,
        min_length: 6,
        max_length: 6,
      },
    ],
  },
];

// ---------- helpers ----------

const hexBytes = (h: string) =>
  new Uint8Array((h.match(/../g) ?? []).map(b => parseInt(b, 16)));

async function verified(
  env: Env,
  request: Request,
  body: string,
): Promise<boolean> {
  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  if (!signature || !timestamp || !env.DISCORD_PUBLIC_KEY) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false; // stale or replayed
  const data = new TextEncoder().encode(timestamp + body);
  for (const algorithm of [
    {name: 'Ed25519'},
    {name: 'NODE-ED25519', namedCurve: 'NODE-ED25519'},
  ]) {
    try {
      const key = await crypto.subtle.importKey(
        'raw',
        hexBytes(env.DISCORD_PUBLIC_KEY),
        algorithm,
        false,
        ['verify'],
      );
      return await crypto.subtle.verify(
        algorithm.name,
        key,
        hexBytes(signature),
        data,
      );
    } catch {
      /* try the older name */
    }
  }
  return false;
}

const reply = (content: string, components: unknown[] = [], ephemeral = true) =>
  Response.json({
    type: 4,
    data: {
      content,
      components,
      flags: ephemeral ? EPHEMERAL : 0,
      allowed_mentions: {parse: []},
    },
  });
const button = (label: string, customId: string, style = 2) => ({
  type: 2,
  style,
  label: label.slice(0, 80),
  custom_id: customId,
});

/** One option of a slash command, as Discord sends it. Sub-commands nest more options. */
interface DiscordOption {
  name: string;
  value?: string | number;
  options?: DiscordOption[];
}

/** The parts of a Discord interaction (command, button, form) that the bot reads. */
interface DiscordInteraction {
  type: number;
  token?: string;
  locale?: string;
  guild_id?: string;
  channel_id?: string;
  channel?: {id: string};
  user?: {id: string};
  member?: {user?: {id: string}; permissions?: string};
  data?: {
    name?: string;
    custom_id?: string;
    options?: DiscordOption[];
    components?: Array<{
      components?: Array<{custom_id: string; value?: string}>;
    }>;
  };
}

interface BotUser {
  id: string;
  ign: string | null;
  guild: string | null;
  world: string;
}

/** Every character linked to this Discord account, oldest first. */
async function charsFor(env: Env, discordId: string): Promise<BotUser[]> {
  const r = await env.DB.prepare(
    'SELECT u.id, u.ign, u.guild, u.world FROM discord_chars c JOIN users u ON u.id = c.user_id WHERE c.discord_id = ? ORDER BY c.created_at',
  )
    .bind(discordId)
    .all<BotUser>();
  return r.results;
}
const MAX_CHARS = 6;

function signupModal(language: Lang, pending: string) {
  const text = TEXT[language];
  return Response.json({
    type: 9,
    data: {
      custom_id: `signup|${pending}`.slice(0, 100),
      title: text.signupTitle,
      components: [
        row({
          type: 4,
          custom_id: 'ign',
          label: text.ignLabel,
          style: 1,
          min_length: 2,
          max_length: LIMITS.ignMax,
          required: true,
        }),
        row({
          type: 4,
          custom_id: 'guild',
          label: text.guildLabel,
          style: 1,
          max_length: LIMITS.guildMax,
          required: false,
        }),
      ],
    },
  });
}

/** A link button that signs them in on the site, where Open overlay is. */
const overlayButton = async (env: Env, l: Lang, u: BotUser) => ({
  type: 2,
  style: 5,
  label: TEXT[l].overlay,
  url: await magicLink(env, u, true),
});

/** Save the character from the sign-up form (or "That's me"), then carry on with what they tapped. */
async function saveCharacter(
  env: Env,
  language: Lang,
  user: BotUser | null,
  discordId: string,
  rawIgn: string,
  rawGuild: string | null,
  pending: string[],
  claim: boolean,
): Promise<Response> {
  const text = TEXT[language];
  const ign = clean(rawIgn, LIMITS.ignMax);
  const guild = clean(rawGuild ?? '', LIMITS.guildMax) || null;
  if (!IGN_RE.test(ign)) return reply(text.badIgn);
  const world = user?.world ?? env.WORLD;
  const taken = await env.DB.prepare(
    'SELECT id FROM users WHERE world = ? AND ign_lower = ? AND id != ?',
  )
    .bind(world, ign.toLowerCase(), user?.id ?? '')
    .first();
  if (!taken && !user && (await charsFor(env, discordId)).length >= MAX_CHARS)
    return reply(text.tooMany(MAX_CHARS));
  if (taken && !claim) {
    const id = `claim|${ign}|${guild ?? ''}|${pending.join('|')}`;
    return reply(
      text.claimQ(ign),
      id.length <= 100 ? [row(button(text.thatsMe(ign), id, 1))] : [],
    );
  }
  if (taken) {
    // "That's me": link that character to this Discord too (a character can have several Discords).
    const countRow = await env.DB.prepare(
      'SELECT id, ign, guild, world, role FROM users WHERE world = ? AND ign_lower = ?',
    )
      .bind(world, ign.toLowerCase())
      .first<BotUser & {role: string}>();
    if (!countRow) return reply(text.ignTaken);
    if (countRow.role === 'admin') return reply(text.ignProtected);
    await linkChar(env, discordId, countRow.id);
    if (user && !user.ign)
      await env.DB.prepare('DELETE FROM users WHERE id = ? AND ign IS NULL')
        .bind(user.id)
        .run(); // drop the empty placeholder
    return runPending(
      env,
      language,
      {
        id: countRow.id,
        ign: countRow.ign,
        guild: countRow.guild,
        world: countRow.world,
      },
      pending,
    );
  }
  let me: BotUser;
  if (user) {
    await env.DB.prepare(
      'UPDATE users SET ign = ?, ign_lower = ?, guild = ? WHERE id = ?',
    )
      .bind(ign, ign.toLowerCase(), guild, user.id)
      .run();
    me = {...user, ign, guild};
  } else {
    const id = randomId(14);
    const now = Date.now();
    try {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO users (id, role, world, ign, ign_lower, guild, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(id, 'member', world, ign, ign.toLowerCase(), guild, now),
      ]);
    } catch {
      return reply(text.ignTaken);
    }
    await linkChar(env, discordId, id);
    me = {id, ign, guild, world};
  }
  return runPending(env, language, me, pending);
}

/** Register the slash commands with Discord when they've changed (or never been registered). */
async function ensureCommands(env: Env) {
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_BOT_TOKEN) return;
  const version =
    String(JSON.stringify(COMMANDS).length) +
    ':' +
    COMMANDS.map(c => c.name).join(',');
  const current = await env.DB.prepare(
    "SELECT v FROM settings WHERE k = 'discord_commands'",
  )
    .first<{v: string}>()
    .catch(() => null);
  if (current?.v === version) return;
  const result = await discord(
    env,
    'PUT',
    `/applications/${env.DISCORD_CLIENT_ID}/commands`,
    COMMANDS,
  );
  if (result)
    await env.DB.prepare(
      "INSERT INTO settings (k, v) VALUES ('discord_commands', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
    )
      .bind(version)
      .run();
}

/** The message the admin pins in the bot's channel: one tap opens the overlay (asks the IGN the first time). */
export function pinMessage() {
  return {
    content: [
      '## 🍄 partyquest.gg',
      '**Train together**',
      '1. Tap **Open the overlay** below. The first time, it asks your IGN.',
      '2. Start a room, or join one: open rooms show up in this channel.',
      '3. Everyone in the room sees each other’s EXP live.',
      '-# **Luyện cùng nhau:** 1. Bấm **Open the overlay**. Lần đầu sẽ hỏi IGN. 2. Mở phòng hoặc vào một phòng: các phòng đang mở hiện trong kênh này. 3. Mọi người trong phòng thấy EXP của nhau trực tiếp.',
    ].join('\n'),
    // The bot knows who tapped, so the account is linked to their Discord from the start.
    components: [row(button('Open the overlay', 'ov', 1))],
  };
}

async function runPending(
  env: Env,
  language: Lang,
  user: BotUser,
  pending: string[],
): Promise<Response> {
  const [code] = pending;
  // Join, follow, fill and leave came from queue buttons; a sign-up form opened from one
  // before queues were removed can still send them.
  if (['j', 'f', 'p', 'l'].includes(code))
    return reply(TEXT[language].queuesGone);
  if (code === 'a') return reply(TEXT[language].charAdded(user.ign ?? ''));
  if (code === 'o')
    return reply(
      `${TEXT[language].overlayReady(user.ign ?? '')}\n-# ${TEXT[language].overlayNote}`,
      [row(await overlayButton(env, language, user))],
    );
  return reply(TEXT[language].linked(user.ign ?? ''));
}

// ---------- the endpoint ----------

/** Private replies in the server tidy themselves away: most after 2 minutes, ones with a sign-in link after 10. */
const EXPIRE_MS = 2 * 60_000,
  EXPIRE_LINK_MS = 10 * 60_000;
export async function interactions(
  env: Env,
  request: Request,
  ctx: ExecutionContext,
): Promise<Response> {
  const parsed: {interaction?: DiscordInteraction} = {};
  const response = await handleInteraction(env, request, ctx, parsed);
  try {
    const interaction = parsed.interaction;
    if (
      interaction?.token &&
      interaction.guild_id &&
      response.status === 200 &&
      response.headers.get('content-type')?.includes('json')
    ) {
      const j = (await response.clone().json()) as {
        type?: number;
        data?: {flags?: number; components?: unknown[]};
      };
      if (j.type === 4 && (j.data?.flags ?? 0) & 64) {
        const hasLink = JSON.stringify(j.data?.components ?? []).includes(
          '/auth/magic',
        );
        const expiresAt =
          Date.now() +
          (Number(env.DISCORD_TIDY_MS) ||
            (hasLink ? EXPIRE_LINK_MS : EXPIRE_MS));
        ctx.waitUntil(
          env.LOBBY.get(env.LOBBY.idFromName('lobby'))
            .fetch('https://lobby/expire', {
              method: 'POST',
              body: JSON.stringify({token: interaction.token, at: expiresAt}),
            })
            .catch(logError('lobby expire')),
        );
      }
    }
  } catch {
    /* tidying is best effort */
  }
  return response;
}

async function handleInteraction(
  env: Env,
  request: Request,
  ctx: ExecutionContext,
  parsed: {interaction?: DiscordInteraction},
): Promise<Response> {
  if (!botReady(env)) return new Response('bot not set up', {status: 503});
  const body = await request.text();
  if (!(await verified(env, request, body)))
    return new Response('bad signature', {status: 401});
  const interaction: DiscordInteraction = JSON.parse(body);
  parsed.interaction = interaction;
  // Keep the slash commands up to date by themselves (after the endpoint check, and after each update).
  ctx.waitUntil(ensureCommands(env).catch(logError('discord commands')));
  if (interaction.type === 1) return Response.json({type: 1}); // Discord checking the endpoint
  const discordId: string | undefined = (
    interaction.member?.user ?? interaction.user
  )?.id;
  if (!discordId) return reply('?');
  const language = langOf(interaction.locale);
  const text = TEXT[language];
  ctx.waitUntil(
    env.DB.prepare(
      'INSERT INTO discord_prefs (discord_id, locale, updated_at) VALUES (?, ?, ?) ON CONFLICT(discord_id) DO UPDATE SET locale = excluded.locale, updated_at = excluded.updated_at',
    )
      .bind(discordId, interaction.locale ?? null, Date.now())
      .run()
      .catch(logError('discord locale')),
  );
  const chars = await charsFor(env, discordId);
  const named = chars.filter(c => c.ign);
  const user = chars.find(c => !c.ign) ?? chars[0] ?? null; // an empty placeholder (from Open the overlay) gets the IGN first
  /** Run an action as one of their characters: the sign-up form if none, straight on with one, or ask which. */
  const withChar = (pending: string[]): Promise<Response> | Response => {
    if (!named.length) return signupModal(language, pending.join('|'));
    if (named.length === 1) return runPending(env, language, named[0], pending);
    const ok = named.filter(
      c => `as|${c.id}|${pending.join('|')}`.length <= 100,
    );
    const rows = [];
    for (let k = 0; k < ok.length; k += 5)
      rows.push(
        row(
          ...ok
            .slice(k, k + 5)
            .map(c => button(c.ign!, `as|${c.id}|${pending.join('|')}`, 1)),
        ),
      );
    return reply(text.whichChar, rows);
  };
  /** Which of their characters a queue button is about (named in the button, or the one in that queue). */

  // Autocomplete: nothing to pick from any more.
  if (interaction.type === 4) {
    return Response.json({type: 8, data: {choices: []}});
  }

  // Slash commands
  if (interaction.type === 2) {
    const name = interaction.data?.name;
    const option = (n: string) =>
      (interaction.data?.options ?? []).find(o => o.name === n)?.value as
        string | undefined;
    if (name === 'setup') {
      // MANAGE_GUILD (0x20) or ADMINISTRATOR (0x8), as Discord reports for this member here.
      const perms = BigInt(interaction.member?.permissions ?? '0');
      if (!(perms & 0x20n) && !(perms & 0x8n))
        return reply(text.setupNotAllowed);
      const channelId: string | undefined =
        interaction.channel_id ?? interaction.channel?.id;
      if (!channelId) return reply('?');
      const set = (k: string, v: string) =>
        env.DB.prepare(
          'INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
        ).bind(k, v);
      await set('discord_channel', channelId).run();
      // Post and pin the "Open the overlay" message here (after replying: Discord wants an answer within 3 seconds).
      ctx.waitUntil(
        (async () => {
          const id = await post(env, channelId, pinMessage());
          if (id)
            await discord(
              env,
              'PUT',
              `/channels/${channelId}/messages/pins/${id}`,
            ).then(
              r =>
                r ?? discord(env, 'PUT', `/channels/${channelId}/pins/${id}`),
            );
        })().catch(logError('discord setup pin')),
      );
      return reply(text.setupDone);
    }
    if (
      name === 'queues' ||
      name === 'join' ||
      name === 'status' ||
      name === 'leave' ||
      name === 'follow'
    )
      return reply(text.queuesGone);
    if (name === 'character') {
      const subcommand = interaction.data?.options?.[0];
      const subOption = (n: string) =>
        (subcommand?.options ?? []).find(o => o.name === n)?.value as
          string | undefined;
      if (subcommand?.name === 'add')
        return saveCharacter(
          env,
          language,
          chars.find(c => !c.ign) ?? null,
          discordId,
          subOption('ign') ?? '',
          subOption('guild') ?? null,
          ['a'],
          false,
        );
      if (subcommand?.name === 'remove') {
        const character = named.find(
          x =>
            x.ign!.toLowerCase() ===
            String(subOption('ign') ?? '')
              .trim()
              .toLowerCase(),
        );
        if (!character) return reply(text.charNotFound);
        await env.DB.prepare(
          'DELETE FROM discord_chars WHERE discord_id = ? AND user_id = ?',
        )
          .bind(discordId, character.id)
          .run();
        return reply(text.charRemoved(character.ign!));
      }
      return reply(
        named.length
          ? text.charList(
              named
                .map(c => `**${c.ign}**${c.guild ? ` (${c.guild})` : ''}`)
                .join(', '),
            )
          : text.charNone,
      );
    }
    if (name === 'link') {
      const code = String(option('code') ?? '')
        .trim()
        .toUpperCase();
      if (code) {
        const hit = await env.DB.prepare(
          'SELECT user_id FROM link_codes WHERE code = ? AND expires_at > ?',
        )
          .bind(code, Date.now())
          .first<{user_id: string}>();
        if (!hit) return reply(text.badCode);
        const target = await env.DB.prepare(
          'SELECT id, ign, guild, world FROM users WHERE id = ?',
        )
          .bind(hit.user_id)
          .first<BotUser>();
        if (!target) return reply(text.badCode);
        // Adds this character to the Discord's characters (any others stay linked).
        if (!named.some(c => c.id === target.id) && named.length >= MAX_CHARS)
          return reply(text.tooMany(MAX_CHARS));
        await env.DB.prepare('DELETE FROM link_codes WHERE code = ?')
          .bind(code)
          .run();
        await linkChar(env, discordId, target.id);
        return reply(text.linkDone(target.ign ?? ''));
      }
      if (named.length)
        return reply(
          text.charList(named.map(c => `**${c.ign}**`).join(', ')) +
            '\n' +
            text.linkHow,
        );
      const oauth = env.DISCORD_CLIENT_SECRET
        ? [
            row({
              type: 2,
              style: 5,
              label: text.linkBtn,
              url: `${env.APP_URL}/auth/discord/start?link=1`,
            }),
          ]
        : [];
      return reply(
        oauth.length ? `${text.linkHow}\n${text.linkOr}` : text.linkHow,
        oauth,
      );
    }
    return reply('?');
  }

  // Buttons
  if (interaction.type === 3) {
    const [kind] = String(interaction.data?.custom_id ?? '').split('|');
    if (kind === 'noop') return Response.json({type: 6});
    if (kind === 'as') {
      // A character was picked ("Which character?"): carry on as that one.
      const parts = String(interaction.data?.custom_id ?? '').split('|');
      const c = named.find(x => x.id === parts[1]);
      if (!c) return reply(text.charNotFound);
      return runPending(env, language, c, parts.slice(2));
    }
    if (kind === 'ov') {
      // The pinned button: straight to a sign-in link that opens the overlay. A new player gets an
      // account linked to this Discord right away; the overlay asks their IGN.
      if (named.length > 1) return withChar(['o']);
      let me = named[0] ?? user;
      if (!me) {
        const id = randomId(14);
        await env.DB.prepare(
          'INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)',
        )
          .bind(id, 'member', env.WORLD, Date.now())
          .run();
        await linkChar(env, discordId, id);
        me = {id, ign: null, guild: null, world: env.WORLD};
      }
      return reply(me.ign ? text.overlayReady(me.ign) : text.overlayNew, [
        row({
          type: 2,
          style: 5,
          label: text.overlay,
          url: await magicLink(env, me, true),
        }),
      ]);
    }
    if (kind === 'claim') {
      const parts = String(interaction.data?.custom_id ?? '').split('|');
      return saveCharacter(
        env,
        language,
        user,
        discordId,
        parts[1] ?? '',
        parts[2] || null,
        parts.slice(3),
        true,
      );
    }
    // Buttons from old queue boards and DMs.
    if (
      [
        'status',
        'lead',
        'join',
        'jw',
        'follow',
        'fill',
        'ack',
        'done',
        'ext',
        'leave',
      ].includes(kind)
    )
      return reply(text.queuesGone);
    return reply('?');
  }

  // The "your character" form (first time someone uses the bot)
  if (interaction.type === 5) {
    const parts = String(interaction.data?.custom_id ?? '').split('|');
    if (parts[0] !== 'signup') return reply('?');
    const field = (id: string) =>
      (interaction.data?.components ?? [])
        .flatMap(r => r.components ?? [])
        .find(c => c.custom_id === id)?.value;
    return saveCharacter(
      env,
      language,
      user,
      discordId,
      field('ign') ?? '',
      field('guild') ?? null,
      parts.slice(1),
      false,
    );
  }
  return reply('?');
}
