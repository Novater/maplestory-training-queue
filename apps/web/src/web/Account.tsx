// Joining the app with an invite code, signing in, and the profile.

import { INVITE_LEN, normalizeInvite } from '@tq/protocol';
import { useEffect, useState } from 'preact/hooks';
import { ERRORS, api, getProviders, signInUrl, type MeInfo } from '../lib/api';
import { errText, loadMe, me, toast } from '../lib/store';
import { Button, JOBS, Select, TextField } from '../ui/kit';

export function SignIn() {
  const params = new URLSearchParams(location.search);
  const [code, setCode] = useState(params.get('invite') ?? '');
  const [providers, setProviders] = useState<MeInfo['providers'] | null>(null);
  const [devName, setDevName] = useState('');
  const [codeOk, setCodeOk] = useState<boolean | null>(null);
  const error = params.get('error');

  useEffect(() => { void getProviders().then(setProviders).catch(() => setProviders({ google: false, discord: false, dev: false })); }, []);
  const norm = normalizeInvite(code);
  useEffect(() => {
    setCodeOk(null);
    if (!norm) return;
    let live = true;
    void api<{ ok: boolean }>(`/api/invite-check?code=${norm}`).then((r) => live && setCodeOk(r.ok)).catch(() => undefined);
    return () => { live = false; };
  }, [norm]);

  const invite = norm ?? '';
  const codeError = code && code.replace(/[\s-]/g, '').length >= INVITE_LEN && !norm ? 'Codes use letters and digits, without 0, O, 1, I or L.' : codeOk === false ? ERRORS.bad_invite : null;

  return (
    <div class="signin">
      <div class="card card__pad stack">
        <div>
          <h1 class="card__title">Join with your invite code</h1>
          <p class="muted" style={{ marginTop: '4px' }}>The code is for the app, not a queue. It links your Google or Discord account the first time; after that you just sign in.</p>
        </div>
        {error && <div class="banner banner--warn" role="alert">{ERRORS[error] ?? 'Sign-in didn’t work.'}</div>}
        <TextField
          class="code-input"
          label="Invite code"
          value={code}
          onInput={(v) => setCode(v.toUpperCase())}
          maxLength={11}
          help={codeOk ? 'Code works. Choose how to sign in.' : '8 characters, e.g. K7Q2XMPA'}
          error={codeError}
        />
        {providers?.google && <Button full href={signInUrl('google', invite)}>Continue with Google</Button>}
        {providers?.discord && <Button full kind="outlined" href={signInUrl('discord', invite)}>Continue with Discord</Button>}
        {providers && !providers.google && !providers.discord && !providers.dev && (
          <p class="muted">No sign-in method is set up yet. The admin needs to add Google or Discord keys.</p>
        )}
        <p class="small muted">Already joined? Leave the code empty and continue with the account you used before. We keep only your account id, never your email.</p>
        {providers?.dev && (
          <>
            <div class="divider" />
            <form class="stack" onSubmit={(e) => { e.preventDefault(); if (devName) location.href = `/auth/dev?name=${encodeURIComponent(devName)}${invite ? `&invite=${invite}` : ''}`; }}>
              <TextField label="Test account name (local dev only)" value={devName} onInput={setDevName} maxLength={20} />
              <Button kind="outlined" type="submit" full>Dev sign-in</Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export function ProfileForm({ first }: { first?: boolean }) {
  const p = me.value?.profile;
  const [ign, setIgn] = useState(p?.ign ?? '');
  const [job, setJob] = useState(p?.job ?? 'Beginner');
  const [level, setLevel] = useState(String(p?.level ?? ''));
  const [guild, setGuild] = useState(p?.guild ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const m = await api<MeInfo>('/api/profile', { method: 'PUT', json: { ign, job, level: Number(level), guild } });
      me.value = m;
      toast(first ? 'Profile saved. You’re in.' : 'Profile saved.');
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="page page--narrow">
      <form class="card card__pad stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div>
          <h1 class="card__title">{first ? 'Set up your profile' : 'Your profile'}</h1>
          <p class="muted" style={{ marginTop: '4px' }}>{first ? 'Once. Every queue you join or lead uses it.' : 'Changes apply to queues you join from now on.'}</p>
        </div>
        <TextField label="IGN" value={ign} onInput={setIgn} maxLength={12} help="As in game: 2–12 letters or digits" />
        <Select label="Job" value={job} onChange={setJob} options={JOBS.map((j) => ({ value: j, label: j }))} />
        <TextField label="Level" type="number" inputMode="numeric" value={level} onInput={setLevel} min={1} max={200} />
        <TextField label="Guild (optional)" value={guild} onInput={setGuild} maxLength={24} help="Counts toward each queue’s guild spot limit" />
        {err && <p class="field__error" role="alert">{err}</p>}
        <Button type="submit" disabled={busy || !ign || !level}>{first ? 'Save and continue' : 'Save'}</Button>
        {!first && me.value && (
          <p class="small muted">
            Signed in with {me.value.linked.join(' and ')}.{' '}
            {me.value.providers.google && !me.value.linked.includes('google') && <a href="/auth/google/start?link=1">Link Google</a>}{' '}
            {me.value.providers.discord && !me.value.linked.includes('discord') && <a href="/auth/discord/start?link=1">Link Discord</a>}
          </p>
        )}
      </form>
    </div>
  );
}

export function reloadMe() { return loadMe(); }
