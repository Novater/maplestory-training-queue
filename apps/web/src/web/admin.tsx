import {useEffect, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {errorText, me, toast} from '../lib/store';
import {Button, IconButton, TextField, clockTime} from '../ui/kit';

/** One-click invite: opening it signs the player in (and, for a one-use code, keeps working as their sign-in link). */
const inviteLink = (code: string) => `${location.origin}/?invite=${code}`;

interface Invite {
  code: string;
  usesLeft: number;
  expiresAt: number;
  grantsAdmin: number;
}

export function Admin() {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [uses, setUses] = useState('1');
  const [days, setDays] = useState('7');
  const [admin, setAdmin] = useState(false);
  const load = () =>
    void api<Invite[]>('/api/admin/invites')
      .then(setInvites)
      .catch(e => toast(errorText(e)));
  useEffect(load, []);
  const make = async () => {
    try {
      const r = await api<Invite>('/api/admin/invites', {
        method: 'POST',
        json: {uses: Number(uses), days: Number(days), admin},
      });
      await navigator.clipboard
        ?.writeText(inviteLink(r.code))
        .catch(() => undefined);
      toast('Invite link copied. Send it to the player privately.');
      load();
    } catch (e) {
      toast(errorText(e));
    }
  };
  return (
    <div class="page">
      <OpenSignup />
      <ProblemReports />
      <MapFixes />
      <div class="lobby-grid admin-two">
        <div class="card">
          <div class="card-head">
            <h2>Invite codes</h2>
          </div>
          <form
            class="card-padded stack"
            style={{paddingTop: 0}}
            onSubmit={e => {
              e.preventDefault();
              void make();
            }}
          >
            <div class="row">
              <div class="grow">
                <TextField
                  label="Uses"
                  type="number"
                  value={uses}
                  onInput={setUses}
                  min={1}
                  max={100}
                />
              </div>
              <div class="grow">
                <TextField
                  label="Days valid"
                  type="number"
                  value={days}
                  onInput={setDays}
                  min={1}
                  max={90}
                />
              </div>
            </div>
            <label class="radio-row">
              <input
                type="checkbox"
                checked={admin}
                onChange={() => setAdmin(!admin)}
              />
              <span>Makes the player an admin</span>
            </label>
            <Button type="submit">Create invite link</Button>
            <p class="small muted">
              The link is copied for you. Opening it signs the player in. For a
              one-use invite, the same link (or its code) is their sign-in key
              on any device, so they can bookmark it.
            </p>
          </form>
          <table class="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Uses left</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invites.map(invite => (
                <tr>
                  <td class="mono">
                    <b>{invite.code}</b>
                    {invite.grantsAdmin ? ' · admin' : ''}
                  </td>
                  <td>{invite.usesLeft}</td>
                  <td>
                    {new Date(invite.expiresAt).toLocaleDateString()}{' '}
                    {clockTime(invite.expiresAt)}
                  </td>
                  <td>
                    {invite.usesLeft > 0 && (
                      <Button
                        kind="text"
                        onClick={() =>
                          void navigator.clipboard
                            ?.writeText(inviteLink(invite.code))
                            .then(() => toast('Invite link copied.'))
                        }
                      >
                        Copy link
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <GroupLink />
      <DiscordBot />
      <Players />
    </div>
  );
}

interface PlayerRow {
  id: string;
  ign: string | null;
  guild: string | null;
  role: string;
  joinedAt: number;
  lastSeen: number | null;
  inQueue: string | null;
  queueId: string | null;
}

const timeAgo = (t: number | null) => {
  if (!t) return '—';
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 60) return m <= 1 ? 'just now' : `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
};

/** Everyone who has joined the app, with a one-click new key for a lost code. */
function Players() {
  const [rows, setRows] = useState<PlayerRow[] | null>(null);
  const [query, setQuery] = useState('');
  const [issued, setIssued] = useState<{ign: string; key: string} | null>(null);
  const load = () =>
    void api<PlayerRow[]>('/api/admin/players')
      .then(setRows)
      .catch(e => toast(errorText(e)));
  useEffect(load, []);
  const newKey = async (player: PlayerRow) => {
    if (
      !confirm(
        `Make a new sign-in key for ${player.ign ?? 'this player'}? Their old code and link stop working, and they’re signed out everywhere.`,
      )
    )
      return;
    try {
      setIssued(
        await api<{ign: string; key: string}>('/api/admin/reset-key', {
          method: 'POST',
          json: {userId: player.id},
        }),
      );
    } catch (e) {
      toast(errorText(e));
    }
  };
  const setRole = async (player: PlayerRow, role: 'admin' | 'member') => {
    const who = player.ign ?? 'this player';
    const message =
      role === 'admin'
        ? `Make ${who} an admin? They can create invites, edit maps, see all players, make new keys and change admins.`
        : `Remove admin from ${who}? They keep their account and stay in any queue.`;
    if (!confirm(message)) return;
    try {
      await api('/api/admin/role', {
        method: 'POST',
        json: {userId: player.id, role},
      });
      setRows(
        previousRows =>
          previousRows &&
          previousRows.map(x => (x.id === player.id ? {...x, role} : x)),
      );
      toast(
        role === 'admin'
          ? `${who} is now an admin.`
          : `${who} is no longer an admin.`,
      );
    } catch (e) {
      toast(errorText(e));
    }
  };
  const meId = me.value?.userId;
  const needle = query.trim().toLowerCase();
  const list = (rows ?? []).filter(
    r =>
      !needle || [r.ign, r.guild].some(x => x?.toLowerCase().includes(needle)),
  );
  return (
    <div class="card" style={{marginTop: '24px'}}>
      <div class="card-head">
        <h2>Players</h2>
        <span class="small muted">
          {rows ? `${rows.length} registered` : 'Loading…'}
        </span>
      </div>
      <div style={{padding: '0 16px 8px', maxWidth: '360px'}}>
        <TextField
          label="Search IGN or guild"
          value={query}
          onInput={setQuery}
        />
      </div>
      {issued && (
        <div class="banner banner-warn" style={{margin: '0 16px 12px'}}>
          <div class="grow">
            New key for <b>{issued.ign}</b>:{' '}
            <span class="mono" style={{fontSize: '18px', letterSpacing: '2px'}}>
              <b>{issued.key}</b>
            </span>
            <div class="small muted">
              Send them this link privately: {location.origin}/?invite=
              {issued.key}
            </div>
          </div>
          <Button
            kind="text"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(`${location.origin}/?invite=${issued.key}`)
                .then(() => toast('Sign-in link copied.'))
            }
          >
            Copy link
          </Button>
        </div>
      )}
      <div style={{overflowX: 'auto'}}>
        <table class="table">
          <thead>
            <tr>
              <th>IGN</th>
              <th>Guild</th>
              <th>Joined</th>
              <th>Last seen</th>
              <th>In a room</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map(player => (
              <tr>
                <td>
                  <b style={{fontWeight: 500}}>
                    {player.ign ?? <span class="muted">no profile yet</span>}
                  </b>
                  {player.role === 'admin' && (
                    <span class="chip chip-tag" style={{marginLeft: '8px'}}>
                      Admin
                    </span>
                  )}
                </td>
                <td>{player.guild ?? '—'}</td>
                <td>{new Date(player.joinedAt).toLocaleDateString()}</td>
                <td>{timeAgo(player.lastSeen)}</td>
                <td>
                  {player.queueId ? (
                    <a href={`/q/${player.queueId}`}>{player.inQueue}</a>
                  ) : (
                    '—'
                  )}
                </td>
                <td style={{whiteSpace: 'nowrap'}}>
                  <Button kind="text" onClick={() => void newKey(player)}>
                    New key
                  </Button>
                  {player.id !== meId &&
                    (player.role === 'admin' ? (
                      <Button
                        kind="text"
                        onClick={() => void setRole(player, 'member')}
                      >
                        Remove admin
                      </Button>
                    ) : (
                      <Button
                        kind="text"
                        onClick={() => void setRole(player, 'admin')}
                      >
                        Make admin
                      </Button>
                    ))}
                </td>
              </tr>
            ))}
            {rows && !list.length && (
              <tr>
                <td colSpan={7} class="muted">
                  No players match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** One link to paste in a guild chat or Discord: anyone who opens it can sign up. */
function GroupLink() {
  const [link, setLink] = useState<
    {token: string; uses: number; createdAt: number} | null | undefined
  >(undefined);
  useEffect(() => {
    void api<typeof link>('/api/admin/group-link')
      .then(setLink)
      .catch(e => toast(errorText(e)));
  }, []);
  const url = link ? `${location.origin}/join/${link.token}` : '';
  const copy = (u: string) =>
    void navigator.clipboard
      ?.writeText(u)
      .then(() => toast('Group link copied.'));
  const make = async () => {
    if (
      link &&
      !confirm(
        'Make a new group link? The current one stops working for new sign-ups. People who already joined are not affected.',
      )
    )
      return;
    try {
      const r = await api<NonNullable<typeof link>>('/api/admin/group-link', {
        method: 'POST',
      });
      setLink(r);
      copy(`${location.origin}/join/${r.token}`);
    } catch (e) {
      toast(errorText(e));
    }
  };
  const off = async () => {
    if (
      !confirm(
        'Turn off the group link? Nobody new can sign up with it. People who already joined are not affected.',
      )
    )
      return;
    try {
      await api('/api/admin/group-link', {method: 'DELETE'});
      setLink(null);
      toast('Group link turned off.');
    } catch (e) {
      toast(errorText(e));
    }
  };
  return (
    <div class="card" style={{marginTop: '24px'}}>
      <div class="card-head">
        <h2>Group invite link</h2>
        {link && <span class="small muted">{link.uses} signed up with it</span>}
      </div>
      <div class="card-padded stack" style={{paddingTop: 0}}>
        <p class="small muted">
          One link to paste in your guild chat or Discord. Anyone who opens it
          can sign up, and each person gets their own private key. Never makes
          anyone an admin.
        </p>
        {link === undefined ? (
          <p class="small muted">Loading…</p>
        ) : link ? (
          <>
            <div
              class="key-box mono"
              style={{
                fontSize: '14px',
                letterSpacing: 0,
                wordBreak: 'break-all',
              }}
            >
              {url}
            </div>
            <div class="button-row">
              <Button onClick={() => copy(url)}>Copy link</Button>
              <Button kind="outlined" onClick={() => void make()}>
                Make a new link
              </Button>
              <Button kind="text" onClick={() => void off()}>
                Turn off
              </Button>
            </div>
          </>
        ) : (
          <div class="button-row">
            <Button onClick={() => void make()}>Create group link</Button>
          </div>
        )}
      </div>
    </div>
  );
}

interface BotInfo {
  ready: boolean;
  appId: string | null;
  signIn: boolean;
  interactionsUrl: string;
  redirectUrl: string;
  inviteUrl: string | null;
  channelId: string | null;
  roleId: string | null;
}

/** Set up the Discord bot: what's still missing, the bot's channel and ping role, commands, a test message. */
function DiscordBot() {
  const [info, setInfo] = useState<BotInfo | null>(null);
  const [channelId, setChannelId] = useState('');
  const [role, setRole] = useState('');
  const load = () =>
    void api<BotInfo>('/api/admin/discord')
      .then(r => {
        setInfo(r);
        setChannelId(r.channelId ?? '');
        setRole(r.roleId ?? '');
      })
      .catch(e => toast(errorText(e)));
  useEffect(load, []);
  const copy = (t: string) =>
    void navigator.clipboard?.writeText(t).then(() => toast('Copied.'));
  const save = async () => {
    try {
      await api('/api/admin/discord', {
        method: 'PUT',
        json: {channelId: channelId, roleId: role},
      });
      toast('Saved.');
      load();
    } catch (e) {
      toast(errorText(e));
    }
  };
  const call = async (path: string, ok: string) => {
    try {
      await api(path, {method: 'POST'});
      toast(ok);
    } catch (e) {
      toast(errorText(e));
    }
  };
  const step = (done: boolean, text: preact.ComponentChildren) => (
    <li class={done ? 'done' : ''}>
      <span class="check">{done ? '✓' : '•'}</span>
      <span>{text}</span>
    </li>
  );
  return (
    <div class="card" style={{marginTop: '24px'}}>
      <div class="card-head">
        <h2>Discord bot</h2>
        {info && (
          <span class={`small ${info.ready ? '' : 'muted'}`}>
            {info.ready ? 'Connected' : 'Not set up yet'}
          </span>
        )}
      </div>
      <div class="card-padded stack" style={{paddingTop: 0}}>
        <p class="small muted">
          Open rooms post live in the channel you choose, with a Join button,
          and a pinned message opens the overlay. Players can link their
          characters with /character and /link.
        </p>
        {!info ? (
          <p class="small muted">Loading…</p>
        ) : (
          <>
            <ol class="setup-steps">
              {step(
                !!info.appId,
                <>
                  In the Discord Developer Portal, create an application. In the
                  Cloudflare dashboard (Workers → training-queue → Settings →
                  Variables and Secrets), add <b>DISCORD_CLIENT_ID</b>{' '}
                  (Application ID), <b>DISCORD_PUBLIC_KEY</b> (Public Key) and{' '}
                  <b>DISCORD_BOT_TOKEN</b> (Bot → Reset Token) as secrets.
                </>,
              )}
              {step(
                info.ready,
                <>
                  In the Developer Portal, set <b>Interactions Endpoint URL</b>{' '}
                  to <span class="mono">{info.interactionsUrl}</span>{' '}
                  <Button
                    kind="text"
                    onClick={() => copy(info.interactionsUrl)}
                  >
                    Copy
                  </Button>
                </>,
              )}
              {step(
                info.signIn,
                <>
                  For “Continue with Discord” and /link: add{' '}
                  <b>DISCORD_CLIENT_SECRET</b> too, and under OAuth2 add the
                  redirect <span class="mono">{info.redirectUrl}</span>{' '}
                  <Button kind="text" onClick={() => copy(info.redirectUrl)}>
                    Copy
                  </Button>
                </>,
              )}
              {step(
                false,
                <>
                  Invite the bot to your server:{' '}
                  {info.inviteUrl ? (
                    <a href={info.inviteUrl} target="_blank" rel="noopener">
                      Add to server
                    </a>
                  ) : (
                    <span class="muted">(after the first step)</span>
                  )}
                </>,
              )}
              {step(
                false,
                <>
                  Register the commands:{' '}
                  <Button
                    kind="outlined"
                    disabled={!info.ready}
                    onClick={() =>
                      void call(
                        '/api/admin/discord/commands',
                        'Commands registered. They can take a minute to show up in Discord.',
                      )
                    }
                  >
                    Register /setup, /character and /link
                  </Button>
                </>,
              )}
            </ol>
            <div class="row">
              <div class="grow">
                <TextField
                  label="Channel ID for boards and fill pings"
                  value={channelId}
                  onInput={setChannelId}
                />
              </div>
              <div class="grow">
                <TextField
                  label="Ping role ID (optional)"
                  value={role}
                  onInput={setRole}
                />
              </div>
            </div>
            <p class="small muted">
              In Discord, turn on Developer Mode (Settings → Advanced), then
              right-click a channel or role and choose Copy ID. If you use a
              ping role, make it mentionable, and players can give it to
              themselves to opt in.
            </p>
            <div class="button-row">
              <Button onClick={() => void save()}>Save</Button>
              <Button
                kind="outlined"
                disabled={!info.ready || !info.channelId}
                onClick={() =>
                  void call(
                    '/api/admin/discord/test',
                    'Test message sent. Check the channel.',
                  )
                }
              >
                Send a test message
              </Button>
              <Button
                kind="outlined"
                disabled={!info.ready || !info.channelId}
                title="Posts a message with an Open the overlay button and pins it. The first time someone taps it, the bot just asks their IGN."
                onClick={() =>
                  void call(
                    '/api/admin/discord/pin',
                    'Posted in the channel. If it isn’t pinned, give the bot the Manage Messages permission there and pin it by hand.',
                  )
                }
              >
                Post and pin “Open the overlay”
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Anyone with the site link (or the Discord) can join with just an IGN; turn off if it gets abused. */
function OpenSignup() {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    void api<{open: boolean}>('/api/admin/signup')
      .then(r => setOpen(r.open))
      .catch(() => setOpen(null));
  }, []);
  const set = async (enabled: boolean) => {
    try {
      setOpen(
        (
          await api<{open: boolean}>('/api/admin/signup', {
            method: 'PUT',
            json: {open: enabled},
          })
        ).open,
      );
      toast(
        enabled
          ? 'Anyone with the link can join.'
          : 'Sign-up closed: new players need an invite code.',
      );
    } catch (e) {
      toast(errorText(e));
    }
  };
  if (open === null) return null;
  return (
    <div class="card card-padded" style={{marginBottom: '24px'}}>
      <label class="radio-row">
        <input
          type="checkbox"
          checked={open}
          onChange={() => void set(!open)}
        />
        <span>
          <span style={{display: 'block'}}>Open sign-up</span>
          <span class="small muted">
            Anyone you share the site or Discord with can join with just their
            IGN, no code. Turn off to require invite codes again.
          </span>
        </span>
      </label>
    </div>
  );
}

type Report = {
  id: string;
  ign: string | null;
  createdAt: number;
  kind: string;
  note: string | null;
  info: string;
  hasImage: number;
};
/** Problem reports players sent from the overlay ("Report a problem"). */
function ProblemReports() {
  const [rows, setRows] = useState<Report[] | null>(null);
  const [devSet, setDevSet] = useState<boolean | null>(null);
  const [fingerprint, setFingerprint] = useState('');
  const load = () =>
    void api<Report[]>('/api/admin/bugs')
      .then(setRows)
      .catch(() => setRows([]));
  useEffect(() => {
    load();
    void api<{set: boolean}>('/api/admin/dev-key')
      .then(r => setDevSet(r.set))
      .catch(() => undefined);
  }, []);
  const remove = async (id: string) => {
    try {
      await api(`/api/admin/bugs/${id}`, {method: 'DELETE'});
      load();
    } catch (e) {
      toast(errorText(e));
    }
  };
  const saveFingerprint = async (hash: string) => {
    try {
      setDevSet(
        (
          await api<{set: boolean}>('/api/admin/dev-key', {
            method: 'PUT',
            json: {hash: hash},
          })
        ).set,
      );
      setFingerprint('');
      toast(hash ? 'Developer access on.' : 'Developer access off.');
    } catch (e) {
      toast(errorText(e));
    }
  };
  if (!rows) return null;
  return (
    <div class="card" style={{marginBottom: '24px'}}>
      <div class="card-head">
        <h2>Problem reports</h2>
        <span class="small muted">
          {rows.length
            ? `${rows.length} report${rows.length === 1 ? '' : 's'}`
            : 'None yet'}
        </span>
      </div>
      <div class="card-padded stack" style={{gap: '10px', paddingTop: 0}}>
        <p class="small muted">
          Sent by players from the overlay (Report a problem). To have them
          looked at, download them and drop the file in the chat with Claude.
        </p>
        {rows.length > 0 && (
          <div>
            <Button
              kind="outlined"
              icon="down"
              onClick={() => {
                location.href = '/api/admin/bugs/export';
              }}
            >
              Download all reports
            </Button>
          </div>
        )}
        {rows.map(report => {
          let i: Record<string, unknown> = {};
          try {
            i = JSON.parse(report.info);
          } catch {
            /* old */
          }
          const diagnostics = (i.diag ?? {}) as {
            read?: {lv?: string[]; exp?: string[]; pct?: string[]};
          };
          return (
            <div
              class="row admin-report"
              style={{
                alignItems: 'flex-start',
                gap: '10px',
                borderTop: '1px solid rgba(0,0,0,.08)',
                paddingTop: '8px',
              }}
            >
              {report.hasImage ? (
                <a
                  href={`/api/admin/bugs/${report.id}/image`}
                  target="_blank"
                  rel="noopener"
                >
                  <img
                    src={`/api/admin/bugs/${report.id}/image`}
                    alt="What the reader saw"
                    style={{
                      width: '220px',
                      maxHeight: '90px',
                      objectFit: 'cover',
                      objectPosition:
                        report.kind === 'map' ? 'top left' : 'bottom',
                      border: '1px solid #ccc',
                      borderRadius: '4px',
                    }}
                  />
                </a>
              ) : null}
              <div class="grow small">
                <b>{report.ign ?? 'someone'}</b> ·{' '}
                {report.kind === 'map' ? 'map' : 'EXP'} ·{' '}
                {clockTime(report.createdAt)} ·{' '}
                {String(
                  i.frame ?? (i.finder as {frame?: string} | null)?.frame ?? '',
                )}{' '}
                · {String(i.state ?? '')}
                {report.note && <div>“{report.note}”</div>}
                {report.kind === 'map' ? (
                  <div class="muted">{`Saw: ${JSON.stringify(i.seen ?? '')} · minimap found ${String((i.reader as {found?: number} | undefined)?.found ?? 0)} of ${String((i.reader as {tries?: number} | undefined)?.tries ?? 0)} looks · last read: ${JSON.stringify((i.reader as {lastText?: string} | undefined)?.lastText ?? '')}`}</div>
                ) : (
                  <div class="muted">
                    {`Read: Lv ${diagnostics.read?.lv?.[0] ?? '?'} · ${diagnostics.read?.exp?.[0] ?? '(no number)'} · ${diagnostics.read?.pct?.[0] ?? '?'}%`}
                    {i.why ? ` · ${String(i.why)}` : ''}
                    {i.serverNote ? ` · server: ${String(i.serverNote)}` : ''}
                  </div>
                )}
              </div>
              <IconButton
                icon="close"
                label="Delete this report"
                small
                onClick={() => void remove(report.id)}
              />
            </div>
          );
        })}
        <details>
          <summary class="small">
            Developer access {devSet ? '(on)' : '(off)'}
          </summary>
          <p class="small muted">
            Lets a developer fetch reports directly with their own key. Paste
            the key’s fingerprint (never the key itself) that they give you.
          </p>
          <div class="row" style={{gap: '6px'}}>
            <TextField
              label="Key fingerprint"
              value={fingerprint}
              onInput={setFingerprint}
            />
            <Button
              kind="outlined"
              disabled={!/^[0-9a-fA-F]{64}$/.test(fingerprint.trim())}
              onClick={() => void saveFingerprint(fingerprint.trim())}
            >
              Save
            </Button>
            {devSet && (
              <Button kind="text" onClick={() => void saveFingerprint('')}>
                Turn off
              </Button>
            )}
          </div>
        </details>
      </div>
    </div>
  );
}

interface Fix {
  key: string;
  text: string;
  guess: string;
  guessName: string;
  map: string;
  mapName: string;
  n: number;
  at: number;
  rule: string | null;
  how: string | null;
}

/**
 * Map corrections from players: what the minimap read, what we guessed, the map they picked. Once 2
 * players agree it's a rule every overlay uses; approve one here sooner, or take a bad rule away.
 */
function MapFixes() {
  const [rows, setRows] = useState<Fix[] | null>(null);
  const load = () =>
    void api<{fixes: Fix[]}>('/api/admin/map-fixes')
      .then(r => setRows(r.fixes))
      .catch(() => setRows([]));
  useEffect(load, []);
  const rule = async (key: string, map: string | null) => {
    try {
      await api('/api/admin/map-rules', {method: 'POST', json: {key, map}});
      toast(map ? 'Every overlay will use this now.' : 'Rule removed.');
      load();
    } catch (e) {
      toast(errorText(e));
    }
  };
  if (!rows || !rows.length) return null;
  return (
    <div class="card" style={{marginBottom: '24px'}}>
      <div class="card-head">
        <h2>Map corrections</h2>
        <span class="small muted">{`${rows.length} read${rows.length === 1 ? '' : 's'} corrected`}</span>
      </div>
      <div class="card-padded stack" style={{gap: '8px', paddingTop: 0}}>
        <p class="small muted">
          When players pick another map than the one read off their minimap.
          Once 2 players fix a read the same way, every overlay uses it.
        </p>
        {rows.map(fix => (
          <div
            class="row"
            key={`${fix.key}:${fix.map}`}
            style={{
              gap: '10px',
              borderTop: '1px solid rgba(0,0,0,.08)',
              paddingTop: '8px',
              alignItems: 'center',
            }}
          >
            <div class="grow small">
              <b>{`“${fix.text.replace(/\s+/g, ' ')}”`}</b>
              <div class="muted">
                {`Read as ${fix.guessName || 'town / unknown'} → picked ${fix.mapName} · ${fix.n} player${fix.n === 1 ? '' : 's'} · ${clockTime(fix.at)}`}
                {fix.rule
                  ? ` · rule: ${fix.rule === fix.map ? 'this map' : 'another map'} (${fix.how === 'admin' ? 'you' : 'players'})`
                  : ''}
              </div>
            </div>
            {fix.rule === fix.map ? (
              <Button kind="outlined" onClick={() => void rule(fix.key, null)}>
                Remove rule
              </Button>
            ) : (
              <Button
                kind="outlined"
                onClick={() => void rule(fix.key, fix.map)}
              >
                Use this
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
