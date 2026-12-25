import { movedHome } from './lib/home';
import { watchVersion } from './lib/version';
import { render } from 'preact';
import './styles/web.scss';
import { loadMe } from './lib/store';
import { App } from './web/App';
import { lang, startTranslator } from './lib/i18n';

void loadMe();
// Re-mount on a language change so text fields re-measure their labels.
function Root() { return <App key={lang.value} />; }
if (!movedHome()) render(<Root />, document.getElementById('app')!);
startTranslator();

watchVersion();
