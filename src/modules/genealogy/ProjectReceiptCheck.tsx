import { useRef, useState } from 'react';
import type { GraphCopy } from './copy';
import { readLinkedProjectBytes, type ProjectCloudSyncSnapshot } from './projectCloudSync';
import { MAX_RESEARCH_PROJECT_BYTES } from './projectFile';
import { prepareVerifiedProjectBackup, receiptLimit, reviewProjectReceipt } from './projectReadback';
import { downloadBlobInBrowser } from '../../services/browserBlobDownload';
import { isNativeStudio } from '../../services/nativeManuscriptFile';

interface Props {
  storageKey: string;
  snapshot: ProjectCloudSyncSnapshot;
  t: GraphCopy;
}

type Check = Awaited<ReturnType<typeof reviewProjectReceipt>> | { code: 'READ_ERROR' | 'CHECKING' };

export function ProjectReceiptCheck(props: Props) {
  const [open, setOpen] = useState(false);
  const inputKey = props.snapshot.status === 'disconnected' ? 'offline' : 'linked';
  return <details className="graph-receipt-check" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{props.t.checkReceipt}</summary>
    {open && <ReceiptInputs key={inputKey + props.t.checkReceipt} {...props} />}
  </details>;
}

async function bytes(file: File) {
  return new Uint8Array(await file.arrayBuffer());
}

function ReceiptInputs({ storageKey, snapshot, t }: Props) {
  const canReadLink = snapshot.status === 'synced' || snapshot.status === 'conflict';
  const [manual, setManual] = useState(!canReadLink);
  const [project, setProject] = useState<File>();
  const [receipt, setReceipt] = useState<File>();
  const [original, setOriginal] = useState<File>();
  const [result, setResult] = useState<{ check: Check; link?: ProjectCloudSyncSnapshot; rescue?: Blob }>();
  const request = useRef(0);
  const current = result?.link && result.link !== snapshot ? undefined : result;
  const check = current?.check;
  const [deliveryError, setDeliveryError] = useState(false);
  const messages = {
    RECEIPT_MATCH: t.receiptMatch, ORIGINAL_MATCH: t.receiptBoth, FILE_MISMATCH: t.receiptDifferent,
    ORIGINAL_MISMATCH: t.receiptPrimary, ORIGINAL_ONLY_MATCH: t.receiptBackup, NEITHER_MATCH: t.receiptNeither,
    RECEIPT_INVALID: t.receiptInvalid, RESOURCE_LIMIT: t.receiptLimit, READ_ERROR: t.receiptUnreadable,
    CHECKING: t.receiptChecking,
  };

  function reset() {
    request.current++;
    setResult(undefined);
    setDeliveryError(false);
  }

  async function verify() {
    if (!receipt || (manual ? !project : !canReadLink)) return;
    const id = ++request.current;
    setDeliveryError(false);
    function show(value: Check, rescue?: Blob) {
      if (request.current === id) setResult({ check: value, link: manual ? undefined : snapshot, rescue });
    }
    if (receipt.size > receiptLimit || (original && original.size > MAX_RESEARCH_PROJECT_BYTES) ||
        (manual && project && project.size > MAX_RESEARCH_PROJECT_BYTES)) return show({ code: 'RESOURCE_LIMIT' });
    show({ code: 'CHECKING' });
    try {
      const record = await bytes(receipt);
      const backup = original && await bytes(original);
      if (request.current !== id) return;
      const file = manual && project ? await bytes(project) : await readLinkedProjectBytes(storageKey, snapshot);
      const review = await reviewProjectReceipt(file, record, backup);
      const rescue = review.code === 'ORIGINAL_ONLY_MATCH' && backup
        ? await prepareVerifiedProjectBackup(backup, record) : undefined;
      show(review, rescue);
    } catch (e) {
      show({ code: e instanceof Error && e.message === 'readback' ? 'RESOURCE_LIMIT' : 'READ_ERROR' });
    }
  }

  function picker(label: string, setFile: (value?: File) => void) {
    return <label key={label}>{label}<input type="file" accept=".json,application/json"
      onChange={event => { reset(); setFile(event.currentTarget.files?.[0]); }} /></label>;
  }
  return <div>
    <p>{t.receiptScope}</p>
    {(canReadLink || !manual) && <label className="receipt-use-link">
      <input type="checkbox" checked={!manual} onChange={event => {
        reset(); setProject(undefined); setManual(!event.currentTarget.checked);
      }} />{t.receiptLinked} · {snapshot.fileName}
    </label>}
    {!manual && !canReadLink && <p>{t.receiptUnreadable}</p>}
    {manual && picker(t.receiptProject, setProject)}
    {picker(t.receiptInput, setReceipt)}
    {picker(t.receiptOriginal, setOriginal)}
    <button type="button" disabled={!receipt || (manual ? !project : !canReadLink) || check?.code === 'CHECKING'}
      onClick={() => void verify()}>{t.receiptVerify}</button>
    <div role="status">{check && <>
      <strong>{messages[check.code]}</strong>
      {'sha256' in check && <p>{t.receiptProject} · {check.sizeBytes} B · SHA-256 <code>{check.sha256}</code></p>}
      {check.code === 'ORIGINAL_ONLY_MATCH' && !current?.rescue && <p>{t.receiptRescueInvalid}</p>}
      {deliveryError && <p>{t.receiptError}</p>}
    </>}</div>
    {current?.rescue && isNativeStudio() && <p>{t.receiptRescueBrowser}</p>}
    {current?.rescue && !isNativeStudio() && <>
      <p>{t.receiptRescueScope}</p>
      <button type="button" onClick={() => {
        setDeliveryError(false);
        try {
          // Blob was independently validated and is immutable. A changed input,
          // link snapshot or closed panel removes this action before any download.
          downloadBlobInBrowser(current.rescue!, 'OMI-project-rescue.json');
        } catch { setDeliveryError(true); }
      }}>{t.receiptRescueDownload}</button>
    </>}
  </div>;
}
