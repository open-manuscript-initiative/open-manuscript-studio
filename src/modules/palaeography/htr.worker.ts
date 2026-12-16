import { pretrainedModel } from './pretrainedHtr';
import { evaluateHtr, readHtr, trainHtr, type HtrJob } from './htrJobs';

self.onmessage = ({ data }: MessageEvent<HtrJob>) => {
  if (data.action === 'start') self.postMessage(pretrainedModel(data.hand, data.profile));
  else if (data.action === 'benchmark') {
    const model = pretrainedModel(data.hand, data.profile);
    self.postMessage(evaluateHtr({ action: 'evaluate', page: data.page, ink: data.ink, model }));
  } else if (data.action === 'train') self.postMessage(trainHtr(data));
  else if (data.action === 'evaluate') self.postMessage(evaluateHtr(data));
  else self.postMessage(readHtr(data));
};
