import {movedHome} from './lib/home';
import {watchVersion} from './lib/version';
import {render} from 'preact';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/700.css';
import './styles/web.scss';
import {loadMe} from './lib/store';
import {App} from './web/app';
import {lang, startTranslator} from './lib/i18n';

void loadMe();
// Re-mount on a language change so text fields re-measure their labels.
function Root() {
  return <App key={lang.value} />;
}
if (!movedHome()) render(<Root />, document.getElementById('app')!);
startTranslator();

watchVersion();
