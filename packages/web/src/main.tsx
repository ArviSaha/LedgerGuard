import '@fontsource-variable/inter';
import './styles/globals.css';

import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

const container = document.getElementById('root');

if (container === null) {
  throw new Error(
    '[LedgerGuard] Root container element (#root) not found in document. ' +
    'Ensure index.html contains <div id="root"></div>.'
  );
}

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

