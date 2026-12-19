import { render } from 'preact';
import './styles/overlay.scss';
import { isTauri } from './lib/platform';
import { loadMe } from './lib/store';
import { Overlay } from './overlay/Overlay';
import { lang, startTranslator } from './lib/i18n';

// In a browser tab or popup there's no game behind the page, so use a dark backdrop.
if (!isTauri) document.body.classList.add('browser');
void loadMe();
function Root() { return <Overlay key={lang.value} />; }
render(<Root />, document.getElementById('app')!);
startTranslator();
