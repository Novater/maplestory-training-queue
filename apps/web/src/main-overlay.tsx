import { render } from 'preact';
import './styles/overlay.scss';
import { loadMe } from './lib/store';
import { Overlay } from './overlay/Overlay';

void loadMe();
render(<Overlay />, document.getElementById('app')!);
