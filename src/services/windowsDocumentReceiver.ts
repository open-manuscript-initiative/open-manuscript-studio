/** A single process activation belongs to the first authenticated account.
 * Replayed React effects share work; a different account cannot receive it. */
export function createWindowsDocumentReceiver<T>(port: {
  read: () => Promise<Uint8Array>;
  parse: (bytes: Uint8Array, admit: (document: T) => void) => Promise<T>;
  isCurrentOwner: (id: string) => boolean;
}) {
  type Receiver = { admit: (document: T) => void; open: (document: T) => void; error: (error: unknown) => void };
  let owner: string | undefined;
  let receiver: Receiver | undefined;
  let request: Promise<T | null> | undefined;
  let delivered = false;
  return (ownerId: string, admit: Receiver['admit'], open: Receiver['open'], error: Receiver['error']): (() => void) => {
    if (delivered) return () => {};
    if (owner !== undefined && owner !== ownerId) {
      delivered = true;
      receiver = undefined;
      request = undefined;
      return () => {};
    }
    owner = ownerId;
    const current = { admit, open, error };
    receiver = current;
    if (!request) {
      request = port.read().then(bytes => !delivered && bytes.length && port.isCurrentOwner(ownerId)
        ? port.parse(bytes, document => {
          if (delivered || !receiver || !port.isCurrentOwner(ownerId)) throw new Error('The active account changed during document opening.');
          receiver.admit(document);
        }) : null);
    }
    void request.then(document => {
      if (receiver !== current || delivered || !port.isCurrentOwner(ownerId)) return;
      delivered = true;
      request = undefined;
      if (document !== null) {
        try { current.open(document); } catch (cause) { current.error(cause); }
      }
    }).catch(cause => {
      if (receiver !== current || delivered || !port.isCurrentOwner(ownerId)) return;
      delivered = true;
      request = undefined;
      current.error(cause);
    });
    return () => { if (receiver === current) receiver = undefined; };
  };
}
