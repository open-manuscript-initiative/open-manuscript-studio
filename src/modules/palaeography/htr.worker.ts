import { latinModel } from './medievalLatin';
import { evaluateHtr, readHtr, trainHtr, type HtrJob } from './htrJobs';

self.onmessage = ({ data }: MessageEvent<HtrJob>) => {
  if (data.action === 'latin') self.postMessage(latinModel(data.hand));
  else if (data.action === 'train') self.postMessage(trainHtr(data));
  else if (data.action === 'evaluate') self.postMessage(evaluateHtr(data));
  else self.postMessage(readHtr(data));
};
