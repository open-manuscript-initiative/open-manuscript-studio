import { TerminalSync, type SyncProps } from './TerminalSync';
import type { FileSync } from './runtime/terminalFiles';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Eraser, Maximize2, Minimize2, Square, SquareTerminal } from 'lucide-react';
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import { terminalCopy } from '../../i18n/interactiveTerminal';
import { codeTools } from '../../i18n/codeTools';
import { openTerminal, type Pairing, type Toolchain } from './runtime/toolchain';

type Phase = 'idle' | 'starting' | 'running' | 'closed' | 'failed';

// Owned by CodeSession, above the editor keyed by file. Reattach the same
// xterm element on tab switches so the scrollback and alternate screen survive.
class Shell {
  terminal?: Terminal;
  fit?: FitAddon;
  names: string[] = [];
  sync?: FileSync;
  private phase: Phase = 'idle';
  private active?: AbortController;
  private listeners = new Set<() => void>();
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };
  snapshot = () => this.phase;
  private publish(phase: Phase) {
    this.phase = phase;
    this.listeners.forEach(notify => notify());
  }
  stop = () => {
    this.active?.abort();
    this.active = undefined;
    this.sync = undefined;
    if (this.terminal) this.terminal.options.disableStdin = true;
    this.publish('closed');
  };
  dispose = () => {
    this.active?.abort();
    this.active = undefined;
    this.sync = undefined;
    this.terminal?.dispose();
    this.terminal = undefined;
    this.fit = undefined;
    this.names = [];
    this.publish('idle');
  };
  async start(tools: Toolchain) {
    if (this.active) return;
    this.dispose();
    const controller = this.active = new AbortController();
    const { signal } = controller;
    this.names = tools.files.map(f => f.name);
    this.publish('starting');
    try {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css'),
      ]);
      if (signal.aborted) return;
      const term = this.terminal = new Terminal({
        cursorBlink: true, fontSize: 14, scrollback: 3000, screenReaderMode: true,
        theme: { background: '#101923', foreground: '#e5edf5', cursor: '#70ddc8' },
        linkHandler: { activate() { /* Guest escape codes cannot navigate Studio. */ } },
      });
      this.fit = new FitAddon();
      term.loadAddon(this.fit);
      const size = () => ({ cols: term.cols, rows: term.rows });
      const exchange = await openTerminal(tools, size(), signal);
      if (signal.aborted) return;
      this.sync = exchange.sync;
      let keys = new Uint8Array(), resized = false, idle = 0;
      let wake: (() => void) | undefined;
      const input = (bytes: Uint8Array) => {
        if (signal.aborted) return;
        if (keys.length + bytes.length > 131072) {
          this.stop();
          this.publish('failed');
          return;
        }
        const pending = new Uint8Array(keys.length + bytes.length);
        pending.set(keys);
        pending.set(bytes, keys.length);
        keys = pending;
        wake?.();
      };
      term.onData(data => input(new TextEncoder().encode(data)));
      term.onBinary(data => input(Uint8Array.from(data, c => c.charCodeAt(0))));
      term.onResize(() => { resized = true; wake?.(); });
      signal.addEventListener('abort', () => wake?.(), { once: true });
      this.publish('running');
      while (!signal.aborted) {
        const chunk = keys.subarray(0, 16384);
        keys = keys.subarray(chunk.length);
        resized = false;
        const { output, closed } = await exchange(chunk, size());
        if (signal.aborted) return;
        // Wait for the renderer before accepting more output from a fast writer.
        if (output.length) await new Promise<void>(resolve => { term.write(output, resolve); });
        if (signal.aborted) return;
        if (closed) return this.stop();
        if (keys.length || resized || output.length === 32768) continue;
        idle = chunk.length || output.length ? 0 : Math.min(idle + 1, 5);
        // Input wakes an idle poll immediately. Only one frame is in flight.
        await new Promise<void>(resolve => {
          const timer = setTimeout(() => wake?.(), 12 * 2 ** idle);
          wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
        });
      }
    } catch {
      if (signal.aborted) return;
      this.stop();
      this.publish('failed');
    }
  }
}

export function useTerminal(pairing: Pairing | undefined, owner: string | null) {
  const [shell] = useState(() => new Shell());
  const [visible, show] = useState(false);
  const phase = useSyncExternalStore(shell.subscribe, shell.snapshot);
  useLayoutEffect(() => {
    window.addEventListener('pagehide', shell.stop);
    return () => {
      window.removeEventListener('pagehide', shell.stop);
      shell.dispose();
    };
  }, [shell, pairing, owner]);
  return { shell, visible, show, phase };
}

export function TerminalPanel({ session, lang, tools, configure, disabled, hide, projectSync }: {
  projectSync: SyncProps;
  session: ReturnType<typeof useTerminal>; lang: string; tools?: Toolchain;
  configure: () => void; disabled: boolean; hide: () => void;
}) {
  const { shell, phase } = session;
  const [expanded, expand] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const copy = terminalCopy(lang);
  const available = !!tools?.pairing.interactiveTerminal && !tools.pairing.remote;
  const active = phase === 'running' || phase === 'starting';
  const names = active ? shell.names : tools?.files.map(f => f.name);
  const term = phase === 'starting' ? undefined : shell.terminal;
  useLayoutEffect(() => {
    const host = root.current;
    if (!host || !term) return;
    if (term.element) host.appendChild(term.element);
    else term.open(host);
    const resize = () => {
      if (!host.clientWidth || !host.clientHeight) return;
      const size = shell.fit?.proposeDimensions();
      if (size) term.resize(Math.min(500, size.cols), Math.min(250, size.rows));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    if (phase === 'running') term.focus();
    return () => { observer.disconnect(); term.element?.remove(); };
  }, [shell, term, phase]);

  return <section className="code-terminal" data-expanded={expanded} aria-label={copy.title}
    onKeyDown={event => event.stopPropagation()}>
    <div className="code-tools">
      <SquareTerminal aria-hidden="true" size={17} />
      <strong>{copy.short}</strong>
      {phase !== 'idle' && <span role={phase === 'failed' ? 'alert' : 'status'}>{copy[phase]}</span>}
      {!active && available && <button type="button" disabled={disabled} onClick={() => void shell.start(tools!)}>{copy.start}</button>}
      {phase === 'running' && <button type="button" aria-label={copy.interrupt} title={copy.interrupt}
        onClick={() => { term?.input('\x03'); term?.focus(); }}>Ctrl+C</button>}
      {term && <button type="button" title={copy.clear} aria-label={copy.clear} onClick={() => { term.clear(); term.focus(); }}><Eraser /></button>}
      {active && <button type="button" title={copy.stop} aria-label={copy.stop} onClick={shell.stop}><Square /></button>}
      <button type="button" title={expanded ? copy.restore : copy.expand} aria-label={expanded ? copy.restore : copy.expand}
        onClick={() => expand(!expanded)}>{expanded ? <Minimize2 /> : <Maximize2 />}</button>
      <button type="button" title={copy.hide} aria-label={copy.hide} onClick={hide}><ChevronDown /></button>
    </div>
    {!available ? <div className="code-tools">{copy.setup}
      <button type="button" onClick={configure}>{codeTools(lang).title}</button></div> :
      <div className="terminal-info">
        {!active && <p>{copy.help} {copy.limits}</p>}
        <details><summary>{copy.files} ({names?.length}) · {names?.[0]}</summary>
          {active && <p>{copy.help} {copy.limits}</p>}
          <ul>{names?.map((name, i) => <li key={i}>{name}</li>)}</ul>
        </details>
      </div>}
    {phase === 'running' && shell.sync && <TerminalSync {...projectSync} lang={lang} sync={shell.sync} disabled={disabled} />}
    {term && <div className="terminal-screen" ref={root} dir="ltr"
      onPasteCapture={event => {
        if (/[\r\n]/.test(event.clipboardData.getData('text/plain')) && !window.confirm(copy.paste)) {
          event.stopPropagation();
          event.preventDefault();
        }
      }} />}
  </section>;
}
