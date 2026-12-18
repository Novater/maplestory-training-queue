import type { MapPreset } from '@tq/protocol';
import { useEffect, useState } from 'preact/hooks';
import { api, getMaps } from '../lib/api';
import { errText, maps, toast } from '../lib/store';
import { Button, Select, TextField, clockTime } from '../ui/kit';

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
      await navigator.clipboard?.writeText(r.code).catch(() => undefined);
      toast(`Invite ${r.code} created and copied.`);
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
            <Button type="submit">Create invite</Button>
          </form>
          <table class="table">
            <thead><tr><th>Code</th><th>Uses left</th><th>Expires</th></tr></thead>
            <tbody>
              {invites.map((i) => (
                <tr><td class="mono"><b>{i.code}</b>{i.grantsAdmin ? ' · admin' : ''}</td><td>{i.usesLeft}</td><td>{new Date(i.expiresAt).toLocaleDateString()} {clockTime(i.expiresAt)}</td></tr>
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
  const [sel, setSel] = useState<string>('new');
  const current = maps.value.find((m) => m.id === sel);
  const [name, setName] = useState('');
  const [tags, setTags] = useState('');
  useEffect(() => {
    setName(current?.name ?? '');
    setTags(current ? current.slots.map((s) => s.tag).join('\n') : '');
  }, [sel]);
  const save = async () => {
    try {
      await api<MapPreset>('/api/admin/maps', { method: 'PUT', json: { id: current?.id, name, slots: tags.split('\n').map((t) => ({ tag: t.trim() })).filter((t) => t.tag) } });
      maps.value = await getMaps();
      toast('Map saved.');
    } catch (e) { toast(errText(e)); }
  };
  return (
    <div class="card">
      <div class="card__head"><h2>Map presets</h2></div>
      <form class="card__pad stack" style={{ paddingTop: 0 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Select label="Map" value={sel} onChange={setSel} options={[{ value: 'new', label: 'New map…' }, ...maps.value.map((m) => ({ value: m.id, label: m.name }))]} />
        <TextField label="Name" value={name} onInput={setName} maxLength={40} />
        <div class="field">
          <label class="select-label" for="tags">Slots, one tag per line (up to 8)</label>
          <textarea id="tags" class="select" style={{ height: '180px', padding: '12px', resize: 'vertical' }} value={tags} onInput={(e) => setTags((e.target as HTMLTextAreaElement).value)} />
        </div>
        <Button type="submit" disabled={!name.trim() || !tags.trim()}>Save map</Button>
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
