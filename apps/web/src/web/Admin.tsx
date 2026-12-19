import type { MapPreset } from '@tq/protocol';
import { useEffect, useState } from 'preact/hooks';
import { api, getMaps } from '../lib/api';
import { errText, maps, toast } from '../lib/store';
import { Button, IconButton, Select, TextField, clockTime } from '../ui/kit';

/** One-click invite: opening it signs the player in (and, for a one-use code, keeps working as their sign-in link). */
const inviteLink = (code: string) => `${location.origin}/?invite=${code}`;

interface Invite { code: string; usesLeft: number; expiresAt: number; grantsAdmin: number }

export function Admin() {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [uses, setUses] = useState('1');
  const [days, setDays] = useState('7');
  const [admin, setAdmin] = useState(false);
  const load = () => void api<Invite[]>('/api/admin/invites').then(setInvites).catch((e) => toast(errText(e)));
  useEffect(load, []);
  const make = async () => {
    try {
      const r = await api<Invite>('/api/admin/invites', { method: 'POST', json: { uses: Number(uses), days: Number(days), admin } });
      await navigator.clipboard?.writeText(inviteLink(r.code)).catch(() => undefined);
      toast(`Invite link copied. Send it to the player privately.`);
      load();
    } catch (e) { toast(errText(e)); }
  };
  return (
    <div class="page">
      <div class="lobby-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div class="card">
          <div class="card__head"><h2>Invite codes</h2></div>
          <form class="card__pad stack" style={{ paddingTop: 0 }} onSubmit={(e) => { e.preventDefault(); void make(); }}>
            <div class="row">
              <div class="grow"><TextField label="Uses" type="number" value={uses} onInput={setUses} min={1} max={100} /></div>
              <div class="grow"><TextField label="Days valid" type="number" value={days} onInput={setDays} min={1} max={90} /></div>
            </div>
            <label class="radio-row"><input type="checkbox" checked={admin} onChange={() => setAdmin(!admin)} /><span>Makes the player an admin</span></label>
            <Button type="submit">Create invite link</Button>
            <p class="small muted">The link is copied for you. Opening it signs the player in. For a one-use invite, the same link (or its code) is their sign-in key on any device, so they can bookmark it.</p>
          </form>
          <table class="table">
            <thead><tr><th>Code</th><th>Uses left</th><th>Expires</th><th /></tr></thead>
            <tbody>
              {invites.map((i) => (
                <tr>
                  <td class="mono"><b>{i.code}</b>{i.grantsAdmin ? ' · admin' : ''}</td>
                  <td>{i.usesLeft}</td>
                  <td>{new Date(i.expiresAt).toLocaleDateString()} {clockTime(i.expiresAt)}</td>
                  <td>{i.usesLeft > 0 && <Button kind="text" onClick={() => void navigator.clipboard?.writeText(inviteLink(i.code)).then(() => toast('Invite link copied.'))}>Copy link</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div class="stack">
          <ResetKey />
          <MapEditor />
        </div>
      </div>
    </div>
  );
}

function MapEditor() {
  const [sel, setSel] = useState<string>(maps.value[0]?.id ?? 'new');
  const current = maps.value.find((m) => m.id === sel);
  const [name, setName] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  useEffect(() => {
    setName(current?.name ?? '');
    setTags(current ? current.slots.map((s) => s.tag) : ['Spot 1', 'Spot 2', 'Spot 3']);
  }, [sel]);
  const reload = async () => { maps.value = await getMaps(); };
  const save = async () => {
    try {
      const r = await api<MapPreset>('/api/admin/maps', { method: 'PUT', json: { id: current?.id, name, slots: tags.map((t) => ({ tag: t.trim() })).filter((t) => t.tag) } });
      await reload();
      setSel(r.id);
      toast(current ? 'Map saved.' : 'Map added.');
    } catch (e) { toast(errText(e)); }
  };
  const remove = async () => {
    if (!current || !confirm(`Delete ${current.name}? Open queues on it keep running; it just can’t be picked for new queues.`)) return;
    try {
      await api(`/api/admin/maps/${current.id}`, { method: 'DELETE' });
      await reload();
      setSel(maps.value[0]?.id ?? 'new');
      toast('Map deleted.');
    } catch (e) { toast(errText(e)); }
  };
  return (
    <div class="card">
      <div class="card__head"><h2>Maps and slot presets</h2></div>
      <form class="card__pad stack" style={{ paddingTop: 0 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Select label="Map" value={sel} onChange={setSel} options={[...maps.value.map((m) => ({ value: m.id, label: m.name })), { value: 'new', label: '+ Add a new map' }]} />
        <TextField label="Map name" value={name} onInput={setName} maxLength={40} />
        <div class="stack" style={{ gap: '8px' }}>
          <span class="select-label">Slots in the preset ({tags.length} of 8)</span>
          {tags.map((t, i) => (
            <div class="row">
              <div class="grow"><TextField label={`Slot ${i + 1}`} value={t} maxLength={24} onInput={(v) => setTags(tags.map((x, j) => (j === i ? v : x)))} /></div>
              <IconButton small icon="close" label={`Remove slot ${i + 1}`} disabled={tags.length <= 1} onClick={() => setTags(tags.filter((_, j) => j !== i))} />
            </div>
          ))}
          {tags.length < 8 && <Button kind="text" icon="plus" onClick={() => setTags([...tags, `Spot ${tags.length + 1}`])}>Add slot</Button>}
        </div>
        <div class="row">
          <Button type="submit" disabled={!name.trim() || !tags.some((t) => t.trim())}>{current ? 'Save map' : 'Add map'}</Button>
          {current && <Button kind="text" danger onClick={() => void remove()}>Delete map</Button>}
        </div>
        <p class="small muted">Leaders start from this preset and can still change the slots for their own queue.</p>
      </form>
    </div>
  );
}

function ResetKey() {
  const [ign, setIgn] = useState('');
  const [res, setRes] = useState<{ ign: string; key: string } | null>(null);
  const go = async () => {
    try { setRes(await api<{ ign: string; key: string }>('/api/admin/reset-key', { method: 'POST', json: { ign } })); setIgn(''); }
    catch (e) { toast(errText(e)); }
  };
  return (
    <div class="card">
      <div class="card__head"><h2>Lost sign-in key</h2></div>
      <form class="card__pad stack" style={{ paddingTop: 0 }} onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <p class="small muted">Makes a new key for a player and signs them out everywhere. Give them the new key privately.</p>
        <TextField label="Player IGN" value={ign} onInput={setIgn} maxLength={12} />
        <Button type="submit" disabled={!ign.trim()}>Make new key</Button>
        {res && <p>New key for <b>{res.ign}</b>: <span class="keybox mono" style={{ display: 'inline-block', padding: '4px 10px', fontSize: '18px' }}>{res.key}</span></p>}
      </form>
    </div>
  );
}
