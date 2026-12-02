import type { MetadataCandidatePhoto } from "./photoDatabase";

export type PerceptualPhoto = MetadataCandidatePhoto & {
  perceptualHash: string;
};

export type PerceptualCandidateGroup = {
  key: string;
  photos: MetadataCandidatePhoto[];
  maxPairDistance: number;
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
  const distance = hammingDistance(hash, root.hash);
  if (distance <= threshold) found.push(root);
  const minimum = distance - threshold;
  const maximum = distance + threshold;
  for (const [edgeDistance, child] of root.children) {
    if (edgeDistance >= minimum && edgeDistance <= maximum) {
      findNeighbors(child, hash, threshold, found);
    }
  }
}

export function buildPerceptualGroups(
  photos: PerceptualPhoto[],
  threshold = 8,
  maxGroups = 200
): PerceptualCandidateGroup[] {
  if (photos.length < 2) return [];

  let root: HashNode | null = null;
  for (let index = 0; index < photos.length; index += 1) {
    const hash = photos[index].perceptualHash.toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(hash)) continue;
    if (!root) root = { hash, indices: [index], children: new Map() };
    else addToTree(root, hash, index);
  }
  if (!root) return [];

  const parents = photos.map((_, index) => index);
  const find = (value: number): number => {
    let current = value;
    while (parents[current] !== current) {
      parents[current] = parents[parents[current]];
      current = parents[current];
    }
    return current;
  };
  const union = (left: number, right: number) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parents[rightRoot] = leftRoot;
  };

  const visit = (node: HashNode) => {
    const neighbors: HashNode[] = [];
    findNeighbors(root as HashNode, node.hash, threshold, neighbors);
    for (const neighbor of neighbors) {
      if (neighbor === node) continue;
      for (const leftIndex of node.indices) {
        for (const rightIndex of neighbor.indices) union(leftIndex, rightIndex);
      }
    }
    for (const child of node.children.values()) visit(child);
  };
  visit(root);

  const components = new Map<number, number[]>();
  for (let index = 0; index < photos.length; index += 1) {
    if (!/^[0-9a-f]{16}$/i.test(photos[index].perceptualHash)) continue;
    const parent = find(index);
    const component = components.get(parent) ?? [];
    component.push(index);
    components.set(parent, component);
  }

  const groups: PerceptualCandidateGroup[] = [];
  for (const indices of components.values()) {
    if (indices.length < 2) continue;
    const members = indices.map((index) => photos[index]);
    let maxPairDistance = 0;
    for (let left = 0; left < members.length; left += 1) {
      for (let right = left + 1; right < members.length; right += 1) {
        maxPairDistance = Math.max(
          maxPairDistance,
          hammingDistance(members[left].perceptualHash, members[right].perceptualHash)
        );
      }
    }
    members.sort((left, right) => right.creationTime - left.creationTime);
    groups.push({
      key: `phash-${members[0].id}`,
      photos: members.map(({ perceptualHash: _hash, ...photo }) => photo),
      maxPairDistance
    });
  }

  return groups
    .sort((left, right) => right.photos.length - left.photos.length)
    .slice(0, maxGroups);
}
