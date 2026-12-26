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

export function SiteSearch({class: className = ''}: {class?: string}) {
  const [query, setQuery] = useState('');
  const [players, setPlayers] = useState<Player[]>([]);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const trimmed = query.trim();
  useEffect(() => {
    if (trimmed.length < 2) {
      setPlayers([]);
      return;
    }
    const h = setTimeout(() => {
      void api<{players: Player[]}>(
        `/api/search?q=${encodeURIComponent(trimmed)}`,
      ).then(
        r => setPlayers(r.players),
        () => setPlayers([]),
      );
    }, 200);
    return () => clearTimeout(h);
  }, [trimmed]);
  // Close when clicking anywhere else.
  useEffect(() => {
    const off = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, []);
  const lower = trimmed.toLowerCase();
  const maps =
    trimmed.length < 2
      ? []
      : MAPS.filter(m => m.name.toLowerCase().includes(lower))
          .sort(
            (a, b) =>
              Number(!a.name.toLowerCase().startsWith(lower)) -
              Number(!b.name.toLowerCase().startsWith(lower)),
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
    setQuery('');
    go(h.href);
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted(a => Math.min(hits.length - 1, a + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted(a => Math.max(0, a - 1));
    } else if (event.key === 'Enter' && hits[highlighted]) {
      event.preventDefault();
      pick(hits[highlighted]);
    } else if (event.key === 'Escape') setOpen(false);
  };
  const playerHits = hits.filter(h => h.k === 'p'),
    ms = hits.filter(h => h.k === 'm');
  const row = (hit: Hit) => {
    const i = hits.indexOf(hit);
    return (
      <a
        key={hit.href}
        class={`search-hit${i === highlighted ? ' is-selected' : ''}`}
        href={hit.href}
        role="option"
        aria-selected={i === highlighted}
        onMouseEnter={() => setHighlighted(i)}
        onClick={e => {
          e.preventDefault();
          pick(hit);
        }}
      >
        <b>{hit.k === 'p' ? hit.ign : hit.name}</b>
        <span class="search-hit-detail">{hit.sub}</span>
      </a>
    );
  };
  return (
    <div class={`search ${className}`} ref={box}>
      <input
        class="search-input"
        type="search"
        placeholder="Search players and maps"
        aria-label="Search players and maps"
        value={query}
        role="combobox"
        aria-expanded={open && trimmed.length >= 2}
        aria-controls="srch-list"
        onInput={e => {
          setQuery((e.target as HTMLInputElement).value);
          setOpen(true);
          setHighlighted(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={key}
      />
      {open && trimmed.length >= 2 && (
        <div class="search-list" id="srch-list" role="listbox">
          {playerHits.length > 0 && <span class="search-label">Players</span>}
          {playerHits.map(row)}
          {ms.length > 0 && <span class="search-label">Maps</span>}
          {ms.map(row)}
          {!hits.length && (
            <span class="search-none">{`No player or map called “${trimmed}”`}</span>
          )}
        </div>
      )}
    </div>
  );
}
