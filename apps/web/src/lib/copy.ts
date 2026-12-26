/** Copy text to the clipboard (with an old-browser fallback). True if it worked. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall back */
  }
  try {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch {
    return false;
  }
}

/** A saved session's report page. */
export const reportLink = (id: string) => `${location.origin}/s/${id}`;

/** A player's page (sessions and parses). */
export const playerLink = (ign: string) =>
  `${location.origin}/p/${encodeURIComponent(ign)}`;
