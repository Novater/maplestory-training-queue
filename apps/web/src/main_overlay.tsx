import {movedHome} from './lib/home';
import {watchVersion} from './lib/version';
import {render} from 'preact';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/space-grotesk/700.css';
import './styles/overlay.scss';
import {isPhone, isTauri, watchTheme} from './lib/platform';
import {loadMe} from './lib/store';
import {Overlay} from './overlay/overlay';
import {lang, startTranslator} from './lib/i18n';

// In a browser tab or popup there's no game behind the page, so use a dark backdrop.
if (!isTauri) document.body.classList.add('browser');
// Inside the always-on-top window: the overlay fills the whole window (no gap below it).
if (new URLSearchParams(location.search).get('pip') === '1')
  document.body.classList.add('pip');
// On a phone: full-screen, like the always-on-top window.
else if (!isTauri && isPhone()) document.body.classList.add('pip', 'phone');
watchTheme();
void loadMe();
function Root() {
  return <Overlay key={lang.value} />;
}
if (!movedHome()) render(<Root />, document.getElementById('app')!);
startTranslator();

watchVersion();
