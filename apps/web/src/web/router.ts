import {signal} from '@preact/signals';

export const path = signal(location.pathname);

export function go(target: string) {
  if (target === location.pathname + location.search) return;
  history.pushState(null, '', target);
  path.value = location.pathname;
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => (path.value = location.pathname));

/** Internal links without a page load. */
export function onLink(event: MouseEvent) {
  const anchor = (event.target as HTMLElement).closest('a');
  if (
    !anchor ||
    anchor.target ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey
  )
    return;
  const href = anchor.getAttribute('href');
  // /auth and the overlay view are their own pages, not this app's.
  if (
    !href ||
    !href.startsWith('/') ||
    href.startsWith('/auth/') ||
    /^\/overlay(\?|$)/.test(href)
  )
    return;
  event.preventDefault();
  go(href);
}
