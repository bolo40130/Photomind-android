import type { MetadataCandidatePhoto } from "./photoDatabase";

export type PerceptualPhoto = {
  id: string;
  creationTime: number;
  perceptualHash: string;
};

export type PerceptualGroupReference = {
  key: string;
  photoIds: string[];
  totalCount: number;
  maxRepresentativeDistance: number;
};

export type PerceptualCandidateGroup = PerceptualGroupReference & {
  photos: MetadataCandidatePhoto[];
};

type HashNode = {
  hash: string;
  indices: number[];
  children: Map<number, HashNode>;
};

function popcount32(value: number) {
  let bits = value >>> 0;
  bits -= (bits >>> 1) & 0x55555555;
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function hammingDistance(left: string, right: string) {
  const leftHigh = Number.parseInt(left.slice(0, 8), 16) >>> 0;
  const leftLow = Number.parseInt(left.slice(8, 16), 16) >>> 0;
  const rightHigh = Number.parseInt(right.slice(0, 8), 16) >>> 0;
  const rightLow = Number.parseInt(right.slice(8, 16), 16) >>> 0;
  return popcount32(leftHigh ^ rightHigh) + popcount32(leftLow ^ rightLow);
}

function addToTree(root: HashNode, hash: string, photoIndex: number) {
  let node = root;
  while (true) {
    const distance = hammingDistance(hash, node.hash);
    if (distance === 0) {
      node.indices.push(photoIndex);
      return;
    }
    const child = node.children.get(distance);
    if (child) {
      node = child;
    } else {
      node.children.set(distance, { hash, indices: [photoIndex], children: new Map() });
      return;
    }
  }
}

function findNeighbors(root: HashNode, hash: string, threshold: number, found: HashNode[]) {
  const pending: HashNode[] = [root];
  while (pending.length > 0) {
    const node = pending.pop() as HashNode;
    const distance = hammingDistance(hash, node.hash);
    if (distance <= threshold) found.push(node);
    const minimum = distance - threshold;
    const maximum = distance + threshold;
    for (const [edgeDistance, child] of node.children) {
      if (edgeDistance >= minimum && edgeDistance <= maximum) pending.push(child);
    }
  }
}

export function buildPerceptualGroups(
  photos: PerceptualPhoto[],
  threshold = 8,
  maxGroups = 200
): PerceptualGroupReference[] {
  if (photos.length < 2) return [];

  let root: HashNode | null = null;
  for (let index = 0; index < photos.length; index += 1) {
    const hash = photos[index].perceptualHash.toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(hash)) continue;
    if (!root) root = { hash, indices: [index], children: new Map() };
    else addToTree(root, hash, index);
  }
  if (!root) return [];

  const assigned = new Set<number>();
  const groups: PerceptualGroupReference[] = [];

  for (let index = 0; index < photos.length; index += 1) {
    if (assigned.has(index)) continue;
    const representative = photos[index];
    const representativeHash = representative.perceptualHash.toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(representativeHash)) {
      assigned.add(index);
      continue;
    }

    const neighbors: HashNode[] = [];
    findNeighbors(root, representativeHash, threshold, neighbors);
    const memberIndices = new Set<number>();
    for (const neighbor of neighbors) {
      for (const memberIndex of neighbor.indices) {
        if (!assigned.has(memberIndex)) memberIndices.add(memberIndex);
      }
    }

    if (memberIndices.size < 2) {
      assigned.add(index);
      continue;
    }

    const orderedIndices = Array.from(memberIndices).sort(
      (left, right) => photos[right].creationTime - photos[left].creationTime
    );
    const maxRepresentativeDistance = orderedIndices.reduce(
      (maximum, memberIndex) => Math.max(
        maximum,
        hammingDistance(representativeHash, photos[memberIndex].perceptualHash)
      ),
      0
    );

    for (const memberIndex of orderedIndices) assigned.add(memberIndex);
    groups.push({
      key: `phash-${representative.id}`,
      photoIds: orderedIndices.map((memberIndex) => photos[memberIndex].id),
      totalCount: orderedIndices.length,
      maxRepresentativeDistance
    });
  }

  return groups
    .sort((left, right) => right.totalCount - left.totalCount)
    .slice(0, maxGroups);
}
