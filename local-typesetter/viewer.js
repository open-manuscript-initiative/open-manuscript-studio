// SPDX-License-Identifier: AGPL-3.0-or-later
/* global window, parent, document, DOMParser, location, URL */
// Runs in a sandboxed document with an opaque origin, without Studio privileges.
// One immutable document per frame. Full pagination uses a fresh frame, never
// stale readiness events from the preceding on-demand rendering pass.
import { CoreViewer } from '@vivliostyle/core';

window.addEventListener('message', function connect(event) {
  if (event.source !== parent || event.data !== 'omi-typesetter/1' || !event.ports[0]) return;
  window.removeEventListener('message', connect);
  const port = event.ports[0];
  let failed = false;
  function fail() {
    if (failed) return;
    failed = true;
    port.postMessage({ type: 'error' });
  }
  window.addEventListener('error', event => { if (event.error) fail(); });
  window.addEventListener('unhandledrejection', fail);
  const viewport = document.getElementById('pages');
  const viewer = new CoreViewer({ viewportElement: viewport, window }, {
    pageViewMode: 'singlePage', renderAllPages: false, fitToScreen: true, allowScripts: false,
  });
  let opened = false;
  let all = false;
  let last = false;
  let current = 1;
  function pageState() {
    const pages = viewport.querySelectorAll('[data-vivliostyle-page-container]');
    const ready = opened && !failed && pages.length > 0 && ['interactive', 'complete'].includes(viewer.readyState);
    const printable = ready && all && viewer.readyState === 'complete';
    return { type: 'state', current, last, ready, printable, total: printable ? pages.length : null };
  }
  function report() {
    if (opened && !failed) port.postMessage(pageState());
  }
  viewer.addListener('nav', event => {
    const page = [...viewport.querySelectorAll('[data-vivliostyle-page-index]')].find(el => el.style.display === 'block');
    if (page) current = Number(page.getAttribute('data-vivliostyle-page-index')) + 1;
    if (typeof event.last === 'boolean') last = event.last;
    report();
  });
  viewer.addListener('readystatechange', report);
  viewer.addListener('error', fail);
  viewer.addListener('hyperlink', event => {
    if (event.internal) viewer.navigateToInternalUrl(event.href);
    else if (/^https?:\/\//i.test(event.href)) window.open(event.href, '_blank', 'noopener,noreferrer');
  });

  port.onmessageerror = fail;
  port.onmessage = ({ data }) => {
    if (failed) return;
    try {
      if (data?.type === 'open' && !opened && typeof data.html === 'string') {
        opened = true;
        all = data.preparePrint === true;
        const doc = new DOMParser().parseFromString(data.html, 'text/html');
        document.title = doc.title || 'Publication';
        viewer.loadDocument({ url: new URL('publication.html', location.href).href },
          { documentObject: doc }, { renderAllPages: all, allowScripts: false });
      } else if (data?.type === 'print' && pageState().printable) {
        window.print();
      } else if ((data?.type === 'previous' || data?.type === 'next') &&
          pageState().ready && (!all || pageState().printable)) {
        viewer.navigateToPage(data.type);
      }
    } catch { fail(); }
  };
  port.postMessage({ type: 'connected' });
});
