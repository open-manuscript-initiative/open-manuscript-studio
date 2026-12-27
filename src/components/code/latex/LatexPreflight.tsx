import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { OmiSection } from '../../../types/omi';
import { destinations, forDestination, latexPreflight, type TexFinding } from '../../../editor/latexPreflight';
import { latexCopy } from '../../../i18n/latex';
import { latexReviewCopy } from '../../../i18n/latexReview';
import './latex.css';

function Review({ lang, findings, finish }: {
  lang: string; findings: TexFinding[]; finish: (accept: boolean) => void;
}) {
  const copy = latexReviewCopy(lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="omi-tex unavailable tex-preflight" aria-label={copy.title}
    onCancel={e => { e.preventDefault(); finish(false); }}>
    <strong>{copy.title} · {findings.length}</strong><p>{copy.help}</p>
    <ol key={offset} start={offset + 1}>{findings.slice(offset, offset + 30).map((item, i) =>
      <li key={i}><bdi>{item.file}</bdi> · {latexCopy(lang).line} {item.line} · {copy[item.reason]}</li>)}</ol>
    <footer>
      {findings.length > 30 && <>
        <button disabled={!offset} onClick={() => setOffset(offset - 30)}>‹</button>
        <button disabled={offset + 30 >= findings.length} onClick={() => setOffset(offset + 30)}>›</button>
      </>}
      <button onClick={() => finish(false)}>{copy.stop}</button>
      <button className="apply" onClick={() => finish(true)}>{copy.proceed}</button>
    </footer>
  </dialog>;
}

export function reviewLatexExport(sections: readonly OmiSection[], lang: string, format?: string) {
  const findings = forDestination(latexPreflight(sections), format);
  if (!findings.length) return true;
  return new Promise<boolean>((resolve, reject) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host, { onUncaughtError: error => { close(); reject(error); } });
    function close() { queueMicrotask(() => { root.unmount(); host.remove(); }); }
    root.render(<Review lang={lang} findings={findings} finish={allow => { close(); resolve(allow); }} />);
  });
}

export function Coverage({ lang, sections }: { lang: string; sections: readonly OmiSection[] }) {
  const [report, show] = useState<TexFinding[]>();
  const copy = latexReviewCopy(lang);
  return <details onToggle={e => { if (e.currentTarget.open) show(latexPreflight(sections)); }}>
    <summary>{copy.title}</summary>
    {report && <>{destinations.map(format => <strong key={format}>{format.toUpperCase()} · {forDestination(report, format).length} </strong>)}
      {!report.length ? <p>{copy.clean}</p> : <><p>{copy.help}</p><ol>{report.slice(0, 100).map((item, i) =>
        <li key={i}><bdi>{item.file}</bdi> · {latexCopy(lang).line} {item.line} · {copy[item.reason]} {item.only?.toUpperCase()}</li>)}</ol>
        {report.length > 100 && <p>+ {report.length - 100}</p>}</>}
    </>}
  </details>;
}
