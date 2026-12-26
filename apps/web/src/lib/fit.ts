// The overlay window's size: how tall it should be for what it shows.

/**
 * The height to resize the window to, or null to leave it. Taller content always grows the window
 * (even a few pixels: otherwise the bottom is cut off); a little extra room is left alone, so the
 * window doesn't twitch.
 */
export function fitHeight({
  content,
  now,
  nowW,
  w,
  avail,
  mini,
}: {
  content: number;
  now: number;
  nowW: number;
  w: number;
  avail: number;
  mini: boolean;
}): number | null {
  const want = Math.min(avail - 40, Math.max(mini ? 40 : 200, content));
  const widthOk = Math.abs(nowW - w) <= 4;
  if (widthOk && want <= now && now - want <= 24) return null; // fits, with at most a little room to spare
  return want;
}
