// Isolated Tauri test frontend. The file selection and import run in the production component.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { GenealogyNetworkPanel } from '../../src/modules/genealogy/GenealogyNetworkPanel';

const root = document.getElementById('root')!;
const output = document.getElementById('result')!;
createRoot(root).render(<GenealogyNetworkPanel mode="network" storageKey="native-picker-fixture" />);
function signal(title: string) {
  if (output.textContent === title) return;
  output.textContent = title;
  console.info('[network-picker] ' + title);
  void getCurrentWindow().setTitle(title).catch(() => { /* Android exposes the DOM through accessibility. */ });
}
root.addEventListener('change', event => {
  const input = event.target;
  if (input instanceof HTMLInputElement && input.type === 'file' && input.files?.length) {
    signal('Network picker selected ' + input.files[0].name);
  }
}, true);
let ready = false, accepted = false;
const observer = new MutationObserver(() => {
  const input = root.querySelector<HTMLInputElement>('input[type=file]');
  if (!ready && input && !input.matches(':disabled')) {
    ready = true;
    input.focus();
    signal('Network picker ready');
  }
  const error = root.querySelector('[role=alert]');
  if (error?.textContent) signal('Network picker error: ' + error.textContent.slice(0, 100));
  const preview = root.querySelector('.genealogy-import-preview');
  if (!accepted && preview?.textContent?.includes('gephi-917-mixed.graphml') && preview.textContent.includes('3 / 4')) {
    const add = [...preview.querySelectorAll('button')].find(button => button.textContent === 'Add to this project');
    if (add) { accepted = true; add.click(); }
  }
  if (accepted && root.querySelectorAll('.genealogy-node').length === 3 && root.textContent?.includes('Sárospatak')) {
    observer.disconnect();
    signal('Network picker passed');
  }
});
observer.observe(root, { subtree: true, childList: true, attributes: true });
