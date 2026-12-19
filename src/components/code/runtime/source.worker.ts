import { execute } from './execute';
import type { Job, Result } from './protocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Job>) => void) | null;
  postMessage: (result: Result) => void;
};
scope.onmessage = async ({ data }) => {
  scope.onmessage = null;
  scope.postMessage(await execute(data));
};
