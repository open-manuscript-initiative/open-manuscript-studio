import { unpackPublicationBlocks } from './publicationPaginationTransfer';
import { createPublicationPaginationEngine, type PublicationWorkerRequest, type PublicationWorkerResponse } from './publicationPaginationEngine';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PublicationWorkerRequest>) => void) | null;
  postMessage: (response: PublicationWorkerResponse) => void;
};
let engine: ReturnType<typeof createPublicationPaginationEngine> | undefined;
scope.onmessage = ({ data }) => {
  if (data.kind === 'configure') {
    engine = createPublicationPaginationEngine(data.configuration);
    return;
  }
  if (data.kind === 'clear') { engine?.clear(); return; }
  try {
    if (!engine) throw new Error('Publication pagination is not configured');
    const blocks = data.kind === 'paginate-packed' ? unpackPublicationBlocks(data.packet) : data.blocks;
    scope.postMessage({ id: data.id, result: engine(blocks, data.footnotes, data.budgetBytes) });
  } catch {
    scope.postMessage({ id: data.id, failed: true });
  }
};
