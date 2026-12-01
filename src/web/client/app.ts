// Entrada del panel: cada pantalla (Inicio, Historial) es una página; acá se arma lo común y se arranca la que corresponde.
import { initChrome } from './common.js';
import { startHistory } from './history.js';
import { startInbox } from './inbox.js';

initChrome();
await (document.body.dataset.view === 'log' ? startHistory() : startInbox());
