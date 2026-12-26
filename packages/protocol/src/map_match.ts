// Turns what the overlay read off the game's minimap ("Shallow Passage\nThe End of Aleeting Light",
// or the folded one-liner "Hidden Street : Free Market <17>") into one of our maps. Reads are close
// but not exact, so names are compared loosely and the street settles maps that share a name.

import {MAPS} from './maps';
import {PLACES} from './places';

export type MapMatch =
  | {kind: 'map'; id: string; name: string; score: number}
  /** A town, shop, sauna or other place that isn't a training map. */
  | {kind: 'town'; name: string; score: number}
  /** Read a name clearly, but not one we know (a new map): not counted as a training map. */
  | {kind: 'unknown'; text: string}
  /** Couldn't make out a name (covered, blurred): keep what we had. */
  | {kind: 'unread'; text: string}
  /** Two maps share this name and the street couldn't be read. */
  | {kind: 'unsure'; ids: string[]; name: string};

// A channel or room number ("<17>", often misread) and anything after it is cut off.
// Roman numerals are where reads go wrong most ("III" read as "ill", "Il" or "1l"): any word made only of
// i, l, 1 and | is read as that many I's.
const norm = (text: string) =>
  text
    .toLowerCase()
    .replace(/[<=].*$/s, ' ')
    .replace(/[^a-z0-9'| ]+/g, ' ')
    .split(/\s+/)
    .map(w =>
      /^[il1|]+$/.test(w) ? 'i'.repeat(w.length) : w.replace(/\|/g, ''),
    )
    .filter(Boolean)
    .join(' ');

/** How alike two strings are, 0..1 (1 - edit distance / longer length). */
export function likeness(first: string, second: string): number {
  if (first === second) return 1;
  if (!first.length || !second.length) return 0;
  let previousRow = Array.from({length: second.length + 1}, (_, j) => j);
  for (let i = 1; i <= first.length; i++) {
    const currentRow = [i];
    for (let j = 1; j <= second.length; j++)
      currentRow[j] = Math.min(
        previousRow[j] + 1,
        currentRow[j - 1] + 1,
        previousRow[j - 1] + (first[i - 1] === second[j - 1] ? 0 : 1),
      );
    previousRow = currentRow;
  }
  return 1 - previousRow[second.length] / Math.max(first.length, second.length);
}

interface Cand {
  street: string;
  name: string;
  id?: string;
  ns: string;
  ss: string;
}
let CANDS: Cand[] | null = null;
const cands = (): Cand[] =>
  (CANDS ??= [
    ...MAPS.map(m => ({
      street: m.street,
      name: m.name,
      id: m.id,
      ns: norm(m.name),
      ss: norm(m.street),
    })),
    ...PLACES.map(([street, name]) => ({
      street,
      name,
      ns: norm(name),
      ss: norm(street),
    })),
  ]);

/** The street and the map name from a read: two lines (open minimap) or "Street : Name" (folded). */
export function splitRead(text: string): {street: string; name: string} {
  // Junk read above the title (a stray mark) is dropped: the street and the name are the last two lines.
  const lines = text
    .split(/\n+/)
    .map(l => l.trim())
    .filter(l => /[a-z]{3}/i.test(l));
  if (lines.length >= 2)
    return {street: lines[lines.length - 2], name: lines[lines.length - 1]};
  const one = lines[0] ?? '';
  const i = one.indexOf(':');
  if (i > 0) return {street: one.slice(0, i), name: one.slice(i + 1)};
  return {street: '', name: one};
}

/**
 * A minimap read boiled down, for learned corrections: the same misread gives the same key.
 * Empty when there's too little to go on.
 */
export function readKey(text: string): string {
  const {street, name} = splitRead(text);
  const n = norm(name);
  return n.length < 3 ? '' : `${norm(street)}|${n}`.slice(0, 120);
}

/**
 * Our map (or town) for a minimap read, or what we couldn't place. `learned`: corrections players
 * made (read key → map id), which win over the guess for exactly that read.
 */
export function matchMapRead(
  text: string,
  learned?: Record<string, string> | null,
): MapMatch {
  if (learned) {
    const id = learned[readKey(text)];
    const m = id ? MAPS.find(x => x.id === id) : undefined;
    if (m) return {kind: 'map', id: m.id, name: m.name, score: 1};
  }
  const {street, name} = splitRead(text);
  const normalizedName = norm(name),
    normalizedStreet = norm(street);
  if (normalizedName.length < 3) return {kind: 'unread', text};
  // Junk read before or after the name (a stray mark, a misread channel number) is forgiven, a little less than a clean match.
  const nameLike = (c: Cand) =>
    Math.max(
      likeness(normalizedName, c.ns),
      normalizedName.length > c.ns.length + 2
        ? Math.max(
            likeness(normalizedName.slice(0, c.ns.length), c.ns),
            likeness(normalizedName.slice(-c.ns.length), c.ns),
          ) - 0.05
        : 0,
    );
  const scored = cands()
    .map(c => ({
      c,
      nl: nameLike(c),
      sl: normalizedStreet ? likeness(normalizedStreet, c.ss) : 0,
    }))
    .map(x => ({...x, score: x.nl + 0.3 * x.sl}))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  // The name has to be close on its own: a known street with an unknown name (Free Market rooms) is not a match.
  if (!best || best.nl < 0.72)
    return (normalizedName.match(/[a-z]{4,}/g) ?? []).length >= 2 &&
      (normalizedStreet.match(/[a-z]{4,}/g) ?? []).length >= 1
      ? {kind: 'unknown', text}
      : {kind: 'unread', text};
  // Same name on two streets, and the street didn't tell them apart.
  const twins = scored.filter(
    x => x.nl === best.nl && x.c.ns === best.c.ns && x.c.id,
  );
  if (twins.length > 1 && Math.abs(twins[0].score - twins[1].score) < 0.05)
    return {kind: 'unsure', ids: twins.map(x => x.c.id!), name: best.c.name};
  return best.c.id
    ? {kind: 'map', id: best.c.id, name: best.c.name, score: best.score}
    : {kind: 'town', name: best.c.name, score: best.score};
}
