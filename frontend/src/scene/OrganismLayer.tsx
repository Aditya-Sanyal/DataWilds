import { useMemo } from 'react';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';
import { OrganismNode } from './OrganismNode';

export function OrganismLayer() {
  const orgTopologyVersion = useUIStore((s) => s.orgTopologyVersion);

  const organismIds = useMemo(() => {
    void orgTopologyVersion;
    return Array.from(simFrameBuffer.organisms.keys()).sort();
  }, [orgTopologyVersion]);

  return (
    <group>
      {organismIds.map((id) => (
        <OrganismNode key={id} organismId={id} />
      ))}
    </group>
  );
}
