// Joining the app with an invite code, signing in, and the profile.

import {INVITE_LENGTH, normalizeInvite} from '@tq/protocol';
import {useEffect, useState} from 'preact/hooks';
import {
  ApiError,
  ERRORS,
  api,
  codeSignIn,
  getProviders,
  groupJoin,
  quickStart,
  signInUrl,
  type MeInfo,
} from '../lib/api';
import {errorText, loadMe, markPicked, me, toast} from '../lib/store';
import {Button, ClaimIgn, TextField} from '../ui/kit';
import {LinkDiscord} from '../ui/shared';
import {SiteNav} from './app';

/** Start with just an IGN: no code, nothing to save. The only way in on the landing page. */
function QuickStart({discord}: {discord: boolean}) {
  const [ign, setIgn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{
    code: string;
    text: string;
    ign: string;
  } | null>(null);
  const ok = /^[A-Za-z0-9]{2,12}$/.test(ign);
  const submit = async (claim = false) => {
    setBusy(true);
    setError(null);
    try {
      await quickStart(ign, '', claim, 'web');
      markPicked();
      await loadMe();
    } catch (e) {
      setError({
        code: e instanceof ApiError ? e.code : 'error',
        text: errorText(e),
        ign,
      });
    } finally {
      setBusy(false);
    }
  };
  const mine = error && error.ign === ign;
  return (
    <form
      class="hero-form"
      onSubmit={e => {
        e.preventDefault();
        if (ok) void submit();
      }}
    >
      <div class="hero-row">
        <input
          class="hint"
          aria-label="IGN"
          placeholder="Your IGN"
          value={ign}
          maxLength={12}
          autoFocus
          autoComplete="off"
          spellcheck={false}
          onInput={e => setIgn((e.target as HTMLInputElement).value)}
        />
        <Button type="submit" size="xlarge" disabled={!ok || busy}>
          Start
        </Button>
      </div>
      {mine && error.code === 'ign_exists' ? (
        <ClaimIgn ign={ign} busy={busy} onClaim={() => void submit(true)} />
      ) : mine && error.code === 'ign_discord' && discord ? (
        <div class="claim-ign">
          <span>{`${ign} signs in with Discord.`}</span>
          <Button href={signInUrl('discord', '')}>Sign in with Discord</Button>
        </div>
      ) : error ? (
        <p class="field-error" role="alert">
          {error.text}
        </p>
      ) : (
        <p class="hero-fine">
          {ign && !ok
            ? 'Your in-game name: 2–12 letters or digits.'
            : 'No password. This browser remembers you.'}
        </p>
      )}
    </form>
  );
}

export function SignIn({note}: {note?: string} = {}) {
  const params = new URLSearchParams(location.search);
  const [code, setCode] = useState(params.get('invite') ?? '');
  const [providers, setProviders] = useState<MeInfo['providers'] | null>(null);
  const [devName, setDevName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    params.get('error')
      ? (ERRORS[params.get('error')!] ?? 'Sign-in didn’t work.')
      : null,
  );
  const [newKey, setNewKey] = useState<string | null>(null);

  useEffect(() => {
    void getProviders()
      .then(setProviders)
      .catch(() => setProviders({google: false, discord: false, dev: false}));
  }, []);
  const norm = normalizeInvite(code);
  // An invite link (…/?invite=CODE) signs in with one click: submit it straight away,
  // and take the code out of the address bar.
  useEffect(() => {
    if (!params.get('invite')) return;
    history.replaceState(null, '', location.pathname);
    if (norm) void submit();
  }, []);
  const codeError =
    code && code.replace(/[\s-]/g, '').length >= INVITE_LENGTH && !norm
      ? 'Codes use letters and digits, without 0, O, 1, I or L.'
      : null;

  const submit = async () => {
    if (!norm) return;
    setBusy(true);
    setError(null);
    try {
      const r = await codeSignIn(norm, 'web');
      markPicked();
      if (r.newKey) setNewKey(r.newKey);
      else await loadMe();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (newKey)
    return <SaveKey keyText={newKey} onDone={() => void loadMe()} first />;
  // Players start with just their IGN. A code (admins, invite links, tests) only with ?code in the address,
  // or when an admin has closed sign-up.
  if (!providers && !params.has('code') && !params.get('invite'))
    return (
      <div class="site">
        <SiteNav />
      </div>
    );
  if (providers?.quick && !params.has('code') && !params.get('invite')) {
    return (
      <div class="site">
        <SiteNav />
        <main class="hero">
          <div class="hero-text">
            <span class="eyebrow">An overlay for MapleStory Classic World</span>
            <h1 class="hero-h1">
              Hang out,
              <br />
              <em class="hero-h1-highlight">train together.</em>
            </h1>
            <p class="hero-lead">
              A small window on top of your game. Live EXP/hr, time to your next
              level, and your whole party’s EXP bars in one place.
            </p>
            {note && <p class="hero-note">{note}</p>}
            {error && (
              <p class="field-error" role="alert">
                {error}
              </p>
            )}
            <QuickStart discord={!!providers.discord} />
            <div class="pills">
              <span class="pill">📈 Live EXP/hr</span>
              <span class="pill">👥 Rooms for your party</span>
              <span class="pill">⧉ One-click brag to chat</span>
              <span class="pill">🔒 Your screen stays on your PC</span>
            </div>
            {providers.dev && (
              <a class="small muted" href="/?code">
                Dev sign-in
              </a>
            )}
          </div>
          <HeroArt />
        </main>
      </div>
    );
  }

  const oauth = providers?.google;
  const quick = !!providers?.quick;
  const codeForm = (
    <form
      class="stack"
      onSubmit={e => {
        e.preventDefault();
        void submit();
      }}
    >
      <TextField
        class="code-input"
        label="Code"
        value={code}
        onInput={v => setCode(v.toUpperCase())}
        maxLength={11}
        autoFocus={!quick}
        help="8 characters, e.g. K7Q2XMPA"
        error={codeError}
      />
      <Button
        type="submit"
        full
        kind={quick ? 'outlined' : undefined}
        disabled={!norm || busy}
      >
        Sign in
      </Button>
      {oauth && (
        <Button full kind="outlined" href={signInUrl('google', norm ?? '')}>
          Continue with Google
        </Button>
      )}
      <p class="small muted">
        Keep your code private: anyone with it can sign in as you. Lost it? Ask
        an admin for a new one.
      </p>
    </form>
  );
  return (
    <div class="site">
      <SiteNav />
      <div class="sign-in">
        <div class="card card-padded stack">
          <div>
            {note && (
              <p class="small" style={{marginBottom: '4px', color: '#1a73e8'}}>
                {note}
              </p>
            )}
            <h1 class="card-title">
              {quick
                ? 'Join partyquest.gg'
                : providers?.discord
                  ? 'Sign in'
                  : 'Sign in with your code'}
            </h1>
            <p class="muted" style={{marginTop: '4px'}}>
              {quick
                ? 'Just your IGN. Nothing to remember.'
                : providers?.discord
                  ? 'Use Discord, or the code you were given.'
                  : 'New? Enter the invite code you were given. After that, the same code is your sign-in key on any device.'}
            </p>
          </div>
          {error && (
            <div class="banner banner-warn" role="alert">
              {error}
            </div>
          )}
          {quick && <QuickStart discord={!!providers?.discord} />}
          {providers?.discord && (
            <>
              {quick && <div class="divider" />}
              <Button
                full
                kind={quick ? 'outlined' : undefined}
                href={signInUrl('discord', norm ?? '')}
              >
                Sign in with Discord
              </Button>
              {!quick && (
                <p class="small muted" style={{marginTop: '-4px'}}>
                  Easiest: no code needed if you’re in our Discord server, and
                  it works on every device.
                </p>
              )}
            </>
          )}
          {quick ? (
            <details class="have-code">
              <summary class="small">Have a code or key?</summary>
              {codeForm}
            </details>
          ) : (
            <>
              {providers?.discord && <div class="divider" />}
              {codeForm}
            </>
          )}
        </div>
        {providers?.dev && (
          <form
            class="card card-padded stack"
            style={{marginTop: '16px'}}
            onSubmit={e => {
              e.preventDefault();
              if (devName)
                location.href = `/auth/dev?name=${encodeURIComponent(devName)}${norm ? `&invite=${norm}` : ''}`;
            }}
          >
            <TextField
              label="Test account name (local dev only)"
              value={devName}
              onInput={setDevName}
              maxLength={20}
            />
            <Button kind="outlined" type="submit" full>
              Dev sign-in
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

/** The overlay itself, as the picture on the landing and home pages. */
export function HeroArt({small}: {small?: boolean}) {
  return (
    <div class={`hero-art${small ? ' hero-art-small' : ''}`} aria-hidden="true">
      <img
        class="hero-shot"
        src="/img/overlay-room.png"
        width={380}
        height={314}
        alt=""
      />
      {!small && (
        <img
          class="hero-mini"
          src="/img/overlay-mini.png"
          width={380}
          height={129}
          alt=""
        />
      )}
    </div>
  );
}

/** Shown once when a new personal key is made: the server keeps only a hash of it. */
function SaveKey({
  keyText,
  onDone,
  first,
}: {
  keyText: string;
  onDone: () => void;
  first?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div class="sign-in">
      <div class="card card-padded stack">
        <h1 class="card-title">
          {first ? 'Save your sign-in key' : 'Your new sign-in key'}
        </h1>
        <p class="muted">
          Use it to sign in on any device. It’s shown only now, so copy it
          somewhere safe.{first ? '' : ' Your old key no longer works.'}
        </p>
        <div class="key-box mono">{keyText}</div>
        <Button
          kind="outlined"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(keyText)
              .then(() => setCopied(true));
          }}
        >
          {copied ? 'Copied' : 'Copy key'}
        </Button>
        <Button onClick={onDone}>I’ve saved it</Button>
      </div>
    </div>
  );
}

export function ProfileForm({first}: {first?: boolean}) {
  const profile = me.value?.profile;
  const [ign, setIgn] = useState(profile?.ign ?? '');
  const [guild, setGuild] = useState(profile?.guild ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const save = async (claim = false) => {
    setBusy(true);
    setError(null);
    setTaken(null);
    try {
      const m = await api<MeInfo>('/api/profile', {
        method: 'PUT',
        json: {ign, guild, claim},
      });
      me.value = m;
      toast(first ? 'Profile saved.' : 'Profile saved.');
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiError && e.code === 'ign_taken') setTaken(ign);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="page page-narrow">
      <form
        class="card card-padded stack"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <div>
          {first && (
            <p class="small muted" style={{marginBottom: '4px'}}>
              Welcome! Step 1 of 2
            </p>
          )}
          <h1 class="card-title">
            {first ? 'Set up your profile' : 'Your profile'}
          </h1>
          <p class="muted" style={{marginTop: '4px'}}>
            {first
              ? 'You only do this once. Use your in-game name so others can find you.'
              : 'Changes apply to rooms you join from now on.'}
          </p>
        </div>
        <TextField
          label="IGN"
          value={ign}
          onInput={setIgn}
          maxLength={12}
          help="As in game: 2–12 letters or digits"
        />
        <TextField
          label="Guild (optional)"
          value={guild}
          onInput={setGuild}
          maxLength={24}
          help="Shown next to your name"
        />
        {taken && taken === ign ? (
          <ClaimIgn ign={ign} busy={busy} onClaim={() => void save(true)} />
        ) : (
          error && (
            <p class="field-error" role="alert">
              {error}
            </p>
          )
        )}
        <Button type="submit" disabled={busy || !ign}>
          {first ? 'Save and continue' : 'Save'}
        </Button>
        {!first &&
          me.value &&
          (me.value.providers.google || me.value.providers.discord) && (
            <p class="small muted">
              Signed in with{' '}
              {me.value.linked
                .map(l => (l === 'key' ? 'your code' : l))
                .join(' and ')}
              .{' '}
              {me.value.providers.google &&
                !me.value.linked.includes('google') && (
                  <a href="/auth/google/start?link=1">Link Google</a>
                )}{' '}
              {me.value.providers.discord &&
                !me.value.linked.includes('discord') && (
                  <a href="/auth/discord/start?link=1">Sign in with Discord</a>
                )}
            </p>
          )}
        {!first && <LinkDiscord />}
      </form>
    </div>
  );
}

/** The page behind a group link (/join/…): one tap to sign up. Not automatic, so link previews can't make accounts. */
/** True if someone has signed in from this browser before. */
const registeredHere = () => {
  try {
    return localStorage.getItem('tq.registered') === '1';
  } catch {
    return false;
  }
};

/**
 * The page behind a group link (/join/…). Signed-in players never see it (they land on home).
 * Someone who has an account signs in with their key; only new players make an account.
 * Joining takes a click, so link previews can't make accounts.
 */
export function JoinWithLink({token}: {token: string}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [mode, setMode] = useState<'ask' | 'signin'>(
    registeredHere() ? 'signin' : 'ask',
  );
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await groupJoin(token, 'web');
      markPicked();
      history.replaceState(null, '', '/');
      setNewKey(r.newKey);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (newKey)
    return <SaveKey keyText={newKey} onDone={() => void loadMe()} first />;
  if (mode === 'signin') {
    return (
      <>
        <SignIn note="Welcome back! Sign in with your key." />
        <p class="small muted" style={{textAlign: 'center', marginTop: '-8px'}}>
          New player and don’t have a key?{' '}
          <button
            class="link-button"
            type="button"
            onClick={() => setMode('ask')}
          >
            Join with this invite
          </button>
        </p>
      </>
    );
  }
  return (
    <div class="site">
      <SiteNav />
      <div class="sign-in">
        <div class="card card-padded stack">
          <div>
            <h1 class="card-title">You’re invited to partyquest.gg</h1>
            <p class="muted" style={{marginTop: '4px'}}>
              Join lines for training spots, see your place, and get called, all
              from a small overlay on top of the game.
            </p>
          </div>
          {error && (
            <div class="banner banner-warn" role="alert">
              {error}
            </div>
          )}
          <Button full onClick={() => void join()} disabled={busy}>
            I’m new here: join
          </Button>
          <Button full kind="outlined" onClick={() => setMode('signin')}>
            I already have a key
          </Button>
          <p class="small muted">
            Already signed up? Use your key; joining again would make a second
            account.
          </p>
        </div>
      </div>
    </div>
  );
}
