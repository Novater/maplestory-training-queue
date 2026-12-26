/** 31 characters: no 0, O, 1, I or L, so codes are easy to read aloud and type. */
export const INVITE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const INVITE_LENGTH = 8;

export function makeInviteCode(rand: (n: number) => Uint8Array): string {
  // Rejection sampling keeps every character equally likely.
  const out: string[] = [];
  while (out.length < INVITE_LENGTH) {
    for (const b of rand(16)) {
      if (b < 248 && out.length < INVITE_LENGTH)
        out.push(INVITE_ALPHABET[b % 31]);
    }
  }
  return out.join('');
}

/** Normalise what a player typed: case-insensitive, spaces and dashes ignored. */
export function normalizeInvite(input: string): string | null {
  const c = input.toUpperCase().replace(/[\s-]/g, '');
  if (c.length !== INVITE_LENGTH) return null;
  for (const character of c)
    if (!INVITE_ALPHABET.includes(character)) return null;
  return c;
}
