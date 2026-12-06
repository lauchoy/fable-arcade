export const CLOSED_POSE = { dome: 0, coil: 0, fluid: 0, aim: 0.7 };

export function stepPose(current, target, dt, reducedMotion) {
  // The assembled speaker nests the parts; cut to the exploded layout rather than moving through them.
  if (reducedMotion || current === CLOSED_POSE || target === CLOSED_POSE) return target;
  return Object.fromEntries(Object.entries(target).map(([key, value]) => {
    const diff = value - current[key];
    return [key, Math.abs(diff) < 0.01 ? value : current[key] + diff * Math.min(1, dt * 9)];
  }));
}

export function speakerPoseNodes(nodes) {
  return nodes.flatMap(node => {
    const { id } = node;
    if (id === 'dome' || id === 'coil') return [[node, id]];
    if (id === 'rim' || id === 'pool' || id.startsWith('spike-')) return [[node, 'fluid']];
    return [];
  });
}
