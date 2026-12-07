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

type HashParts = {
  high: number;
  low: number;
};

type HashNode = HashParts & {
  indices: number[];
  children: Map<number, HashNode>;
};

function popcount32(value: number) {
  let bits = value >>> 0;
  bits -= (bits >>> 1) & 0x55555555;
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function parseHash(hash: string): HashParts | null {
  const normalized = hash.toLowerCase();
  if (!/^[0-9a-f]{16}$/.test(normalized)) return null;
  return {
    high: Number.parseInt(normalized.slice(0, 8), 16) >>> 0,
    low: Number.parseInt(normalized.slice(8, 16), 16) >>> 0
  };
}

function hammingDistance(left: HashParts, right: HashParts) {
  return popcount32(left.high ^ right.high) + popcount32(left.low ^ right.low);
}

function addToTree(root: HashNode, hash: HashParts, photoIndex: number) {
  let node = root;
  while (true) {
    const distance = hammingDistance(hash, node);
    if (distance === 0) {
      node.indices.push(photoIndex);
      return;
    }
    const child = node.children.get(distance);
    if (child) {
      node = child;
    } else {
      node.children.set(distance, {
        ...hash,
        indices: [photoIndex],
        children: new Map()
      });
      return;
    }
  }
}

function findNeighbors(root: HashNode, hash: HashParts, threshold: number, found: HashNode[]) {
  const pending: HashNode[] = [root];
  while (pending.length > 0) {
    const node = pending.pop() as HashNode;
    const distance = hammingDistance(hash, node);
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
  maxGroups = Number.POSITIVE_INFINITY
): PerceptualGroupReference[] {
  if (photos.length < 2) return [];

  let root: HashNode | null = null;
  for (let index = 0; index < photos.length; index += 1) {
    const hash = parseHash(photos[index].perceptualHash);
    if (!hash) continue;
    if (!root) {
      root = {
        ...hash,
        indices: [index],
        children: new Map()
      };
    } else {
      addToTree(root, hash, index);
    }
  }
  if (!root) return [];

  // Every photo index belongs to exactly one terminal hash node. A byte array
  // is substantially lighter than a Set<number> for large local libraries.
  const assigned = new Uint8Array(photos.length);
  const groups: PerceptualGroupReference[] = [];

  for (let index = 0; index < photos.length; index += 1) {
    if (assigned[index] === 1) continue;
    const representative = photos[index];
    const representativeHash = parseHash(representative.perceptualHash);
    if (!representativeHash) {
      assigned[index] = 1;
      continue;
    }

    const neighbors: HashNode[] = [];
    findNeighbors(root, representativeHash, threshold, neighbors);
    const memberIndices: number[] = [];
    for (const neighbor of neighbors) {
      for (const memberIndex of neighbor.indices) {
        if (assigned[memberIndex] === 0) memberIndices.push(memberIndex);
      }
    }

    if (memberIndices.length < 2) {
      assigned[index] = 1;
      continue;
    }

    const orderedIndices = memberIndices.sort(
      (left, right) => photos[right].creationTime - photos[left].creationTime
    );
    let maxRepresentativeDistance = 0;
    for (const memberIndex of orderedIndices) {
      const memberHash = parseHash(photos[memberIndex].perceptualHash);
      if (memberHash) {
        maxRepresentativeDistance = Math.max(
          maxRepresentativeDistance,
          hammingDistance(representativeHash, memberHash)
        );
      }
      assigned[memberIndex] = 1;
    }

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
