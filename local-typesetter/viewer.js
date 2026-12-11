// SPDX-License-Identifier: AGPL-3.0-or-later
/* global window, parent, document, DOMParser, location, URL */
// Runs in a sandboxed document with an opaque origin, without Studio privileges.
import { CoreViewer } from '@vivliostyle/core';

window.addEventListener('message', function connect(event) {
  if (event.source !== parent || event.data !== 'omi-typesetter/1' || !event.ports[0]) return;
  window.removeEventListener('message', connect);
  const port = event.ports[0];
  window.addEventListener('error', event => { if (event.error) port.postMessage({ type: 'error' }); });
  const viewport = document.getElementById('pages');
  const viewer = new CoreViewer({ viewportElement: viewport, window }, {
    pageViewMode: 'singlePage', renderAllPages: false, fitToScreen: true, allowScripts: false,
  });
  let source;
  let all = false;
  let last = false;
  let current = 1;
  function report() {
    port.postMessage({ type: 'state', current, last,
      ready: ['interactive', 'complete'].includes(viewer.readyState),
      printable: all && viewer.readyState === 'complete' });
  }
  viewer.addListener('nav', event => {
    const page = [...viewport.querySelectorAll('[data-vivliostyle-page-index]')].find(el => el.style.display === 'block');
    if (page) current = Number(page.getAttribute('data-vivliostyle-page-index')) + 1;
    if (typeof event.last === 'boolean') last = event.last;
    report();
  });
  viewer.addListener('readystatechange', report);
  viewer.addListener('error', () => port.postMessage({ type: 'error' }));
  viewer.addListener('hyperlink', event => {
    if (event.internal) viewer.navigateToInternalUrl(event.href);
    else if (/^https?:\/\//i.test(event.href)) window.open(event.href, '_blank', 'noopener,noreferrer');
  });

  function layout() {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    document.title = doc.title || 'Publication';
    viewer.loadDocument({ url: new URL('publication.html', location.href).href },
      { documentObject: doc }, { renderAllPages: all, allowScripts: false });
  }
  port.postMessage({ type: 'connected' });
  port.onmessage = ({ data }) => {
    if (data.type === 'open' && source === undefined && typeof data.html === 'string') {
      source = data.html;
      all = data.preparePrint === true;
      layout();
    } else if (data.type === 'paginate' && source && !all) {
      all = true;
      layout();
    } else if (data.type === 'print' && all && viewer.readyState === 'complete') {
      window.print();
    } else if (data.type === 'previous' || data.type === 'next') {
      viewer.navigateToPage(data.type);
    }
  };
});
