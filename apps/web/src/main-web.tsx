import { render } from 'preact';
import './styles/web.scss';
import { loadMe } from './lib/store';
import { App } from './web/App';

void loadMe();
render(<App />, document.getElementById('app')!);
