import { signal } from '@preact/signals';

export const path = signal(location.pathname);

export function go(to: string) {
  if (to === location.pathname + location.search) return;
  history.pushState(null, '', to);
  path.value = location.pathname;
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => (path.value = location.pathname));

/** Internal links without a page load. */
export function onLink(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest('a');
  if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const href = a.getAttribute('href');
  if (!href || !href.startsWith('/') || href.startsWith('/auth/')) return;
  e.preventDefault();
  go(href);
}
