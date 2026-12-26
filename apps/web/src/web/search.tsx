// The site's search box: players (by IGN) and maps, from any page.

import {MAPS, mapById} from '@tq/protocol';
import {useEffect, useRef, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {go} from './router';

interface Player {
  ign: string;
  lv: number;
  n: number;
}
type Hit =
  | {k: 'p'; ign: string; sub: string; href: string}
  | {k: 'm'; name: string; sub: string; href: string};

export function SiteSearch({class: cls = ''}: {class?: string}) {
  const [q, setQ] = useState('');
  const [players, setPlayers] = useState<Player[]>([]);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const t = q.trim();
  useEffect(() => {
    if (t.length < 2) {
      setPlayers([]);
      return;
    }
    const h = setTimeout(() => {
      void api<{players: Player[]}>(
        `/api/search?q=${encodeURIComponent(t)}`,
      ).then(
        r => setPlayers(r.players),
        () => setPlayers([]),
      );
    }, 200);
    return () => clearTimeout(h);
  }, [t]);
  // Close when clicking anywhere else.
  useEffect(() => {
    const off = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, []);
  const low = t.toLowerCase();
  const maps =
    t.length < 2
      ? []
      : MAPS.filter(m => m.name.toLowerCase().includes(low))
          .sort(
            (a, b) =>
              Number(!a.name.toLowerCase().startsWith(low)) -
              Number(!b.name.toLowerCase().startsWith(low)),
          )
          .slice(0, 5);
  const hits: Hit[] = [
    ...players.map((p): Hit => ({
      k: 'p',
      ign: p.ign,
      sub: `Lv ${p.lv} · ${p.n} session${p.n === 1 ? '' : 's'}`,
      href: `/p/${encodeURIComponent(p.ign)}`,
    })),
    ...maps.map((m): Hit => ({
      k: 'm',
      name: m.name,
      sub: mapById(m.id)!.street,
      href: `/m/${m.id}`,
    })),
  ];
  const pick = (h: Hit) => {
    setOpen(false);
    setQ('');
    go(h.href);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAt(a => Math.min(hits.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAt(a => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && hits[at]) {
      e.preventDefault();
      pick(hits[at]);
    } else if (e.key === 'Escape') setOpen(false);
  };
  const ps = hits.filter(h => h.k === 'p'),
    ms = hits.filter(h => h.k === 'm');
  const row = (h: Hit) => {
    const i = hits.indexOf(h);
    return (
      <a
        key={h.href}
        class={`srch__hit${i === at ? ' on' : ''}`}
        href={h.href}
        role="option"
        aria-selected={i === at}
        onMouseEnter={() => setAt(i)}
        onClick={e => {
          e.preventDefault();
          pick(h);
        }}
      >
        <b>{h.k === 'p' ? h.ign : h.name}</b>
        <span>{h.sub}</span>
      </a>
    );
  };
  return (
    <div class={`srch ${cls}`} ref={box}>
      <input
        class="srch__in"
        type="search"
        placeholder="Search players and maps"
        aria-label="Search players and maps"
        value={q}
        role="combobox"
        aria-expanded={open && t.length >= 2}
        aria-controls="srch-list"
        onInput={e => {
          setQ((e.target as HTMLInputElement).value);
          setOpen(true);
          setAt(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={key}
      />
      {open && t.length >= 2 && (
        <div class="srch__list" id="srch-list" role="listbox">
          {ps.length > 0 && <span class="srch__lab">Players</span>}
          {ps.map(row)}
          {ms.length > 0 && <span class="srch__lab">Maps</span>}
          {ms.map(row)}
          {!hits.length && (
            <span class="srch__none">{`No player or map called “${t}”`}</span>
          )}
        </div>
      )}
    </div>
  );
}
