// How-it-works guides: one picture per role, in the app's language. Public (no sign-in needed),
// so it can be linked from Discord, the sign-in page, the home page and the overlay.
import { lang } from '../lib/i18n';
import { me } from '../lib/store';
import { go, path } from './router';

export function GuidePage() {
  const tab: 'player' | 'leader' = path.value.startsWith('/guide/leader') ? 'leader' : 'player';
  const src = `/guide/${tab}-${lang.value === 'vi' ? 'vi' : 'en'}.webp`;
  return (
    <div class="page guide-page">
      <div class="guide-page__head">
        <h1>How it works</h1>
        <div class="guide-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'player'} class={tab === 'player' ? 'on' : ''} onClick={() => go('/guide')}>Player guide</button>
          <button type="button" role="tab" aria-selected={tab === 'leader'} class={tab === 'leader' ? 'on' : ''} onClick={() => go('/guide/leader')}>Party leader guide</button>
        </div>
        <span class="grow" />
        <a class="small" href={src} target="_blank" rel="noopener">Open full size</a>
        {!me.value && <a class="small" href="/">Sign in</a>}
      </div>
      <a href={src} target="_blank" rel="noopener" title="Open full size">
        <img class="guide-page__img" src={src} alt={tab === 'leader' ? 'Party leader guide: 8 steps with screenshots of the overlay' : 'Player guide: 8 steps with screenshots of the overlay'} />
      </a>
    </div>
  );
}

/** A noticeable "how it works" strip with both guides. */
export function GuideLinks() {
  return (
    <div class="guide-links">
      <span class="guide-links__q">New here?</span>
      <a class="guide-links__b" href="/guide">Player guide</a>
      <a class="guide-links__b" href="/guide/leader">Party leader guide</a>
    </div>
  );
}
