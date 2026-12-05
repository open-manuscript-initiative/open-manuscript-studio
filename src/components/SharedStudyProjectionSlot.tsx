import { useLayoutEffect, useRef } from 'react';
import type { SharedStudyConfiguration, SharedStudyOwner, SharedStudySurface } from '../workspace/sharedStudySurface';

export function SharedStudyProjectionSlot({ surface, owner, configuration }: {
  surface: SharedStudySurface; owner: SharedStudyOwner; configuration: SharedStudyConfiguration;
}) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef(configuration); current.current = configuration;
  const projection = useRef<ReturnType<SharedStudySurface['project']>>(null);
  useLayoutEffect(() => {
    if (!host.current) return;
    const lease = surface.project(owner, host.current, current.current);
    projection.current = lease;
    return () => { lease?.release(); projection.current = null; };
  }, [surface, owner]);
  useLayoutEffect(() => { projection.current?.update(configuration); }, [configuration]);
  return <div ref={host} data-shared-study-projection="true" style={{ display: 'contents' }} />;
}
