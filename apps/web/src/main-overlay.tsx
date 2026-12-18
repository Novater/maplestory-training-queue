import { render } from 'preact';
import './styles/overlay.scss';
import { isTauri } from './lib/platform';
import { loadMe } from './lib/store';
import { Overlay } from './overlay/Overlay';

// In a browser tab or popup there's no game behind the page, so use a dark backdrop.
if (!isTauri) document.body.classList.add('browser');
void loadMe();
render(<Overlay />, document.getElementById('app')!);
