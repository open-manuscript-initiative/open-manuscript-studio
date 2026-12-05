import { reduceVolumeWorkingPublication, type prepareVolumeWorkingPublication, type VolumeWorkingStoreSnapshot } from './volumeWorkingFormatting';

type Publication = NonNullable<ReturnType<typeof prepareVolumeWorkingPublication>>;
type Patch = NonNullable<ReturnType<typeof reduceVolumeWorkingPublication>>;

/** The production adapter must publish editor states, grouped native history
 * and this canonical patch together, without exposing intermediate states.
 * A sequence of independent dispatches or Zustand writes is not sufficient. */
export interface CoordinatedVolumePublicationPort {
  read(): VolumeWorkingStoreSnapshot;
  publish(patch: Patch, validate: () => boolean): 'applied' | 'blocked' | 'uncertain';
  scheduleCheckpoint(): void;
}

export function createCoordinatedVolumePublisher(port: CoordinatedVolumePublicationPort) {
  let busy = false;
  let quarantined = false;
  return {
    publish(publication: Publication): 'applied' | 'blocked' | 'unchanged' | 'uncertain' {
      if (busy || quarantined) return 'blocked';
      busy = true;
      let attempted = false;
      try {
        const patch = reduceVolumeWorkingPublication(port.read(), publication);
        if (!patch) return 'blocked';
        if (!publication.events.length) return 'unchanged';
        const validate = () => reduceVolumeWorkingPublication(port.read(), publication) !== null;
        if (!validate()) return 'blocked';
        attempted = true;
        const result = port.publish(patch, validate);
        if (result === 'uncertain') quarantined = true;
        if (result !== 'applied') return result;
        const after = port.read();
        if (after.manuscript !== patch.manuscript || after.pendingChangeSet !== patch.pendingChangeSet || !after.hasOpenDocument) {
          quarantined = true;
          return 'uncertain';
        }
        // The existing idle checkpoint is armed only after confirmed publication.
        port.scheduleCheckpoint();
        return 'applied';
      } catch {
        if (attempted) { quarantined = true; return 'uncertain'; }
        return 'blocked';
      } finally { busy = false; }
    },
    get quarantined() { return quarantined; },
  };
}
