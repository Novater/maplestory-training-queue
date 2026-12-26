// The site's own address. A page opened at the old one (workers.dev) moves there, still signed in
// (the server does the move: /auth/move). Not the overlay's own windows: the page that opened them moves.
export function movedHome(): boolean {
  try {
    const params = new URLSearchParams(location.search);
    if (params.has('stay')) sessionStorage.setItem('tq.stay', '1'); // no address of its own yet: stop asking
    if (
      !location.hostname.endsWith('.workers.dev') ||
      window.top !== window ||
      params.has('pip') ||
      params.has('win') ||
      sessionStorage.getItem('tq.stay')
    )
      return false;
    location.replace(
      `/auth/move?r=${encodeURIComponent(location.pathname + location.search + location.hash)}`,
    );
    return true;
  } catch {
    return false;
  }
}
