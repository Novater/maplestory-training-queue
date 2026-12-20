import { render } from 'preact';
import './styles/overlay.scss';
import { isTauri } from './lib/platform';
import { loadMe } from './lib/store';
import { Overlay } from './overlay/Overlay';
import { lang, startTranslator } from './lib/i18n';

// In a browser tab or popup there's no game behind the page, so use a dark backdrop.
if (!isTauri) document.body.classList.add('browser');
// Inside the always-on-top window: the overlay fills the whole window (no gap below it).
if (new URLSearchParams(location.search).get('pip') === '1') document.body.classList.add('pip');
void loadMe();
function Root() { return <Overlay key={lang.value} />; }
render(<Root />, document.getElementById('app')!);
startTranslator();
