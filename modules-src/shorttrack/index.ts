import { prepareModuleTuning } from '../../engine/tuning/client';
import { START } from './start-settings';
const query = new URLSearchParams(location.search);
if (query.get('engine') === 'next' && query.get('scene') === 'test') {
  void import('./next/boot').then((next) => next.start());
} else {
  // The next renderer is a large download of its own: it is asked for here, alongside the page script, instead of
  // after the page script has run, so the two arrive together and the menu is not kept waiting for either.
  if (query.get('engine') !== 'classic') void import('./next/render/presenter').catch(() => undefined);
  void prepareModuleTuning('shorttrack', { start: START }).then((tuning) => {
    if (tuning.open) return import('./render-three/main.js');
    return undefined;
  });
}
