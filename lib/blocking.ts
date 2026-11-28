

export const CHARACTER_POSITIONS = ['far left', 'mid left', 'center', 'mid right', 'far right'] as const;

type CharacterPosition = (typeof CHARACTER_POSITIONS)[number];
type CharacterRecord = {
  character: string;
  preferred?: CharacterPosition;
  order: number;
  neighbors: Set<string>;
};

function characterKey(value: unknown) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function validPosition(value: unknown): value is CharacterPosition {
  return CHARACTER_POSITIONS.includes(value as CharacterPosition);
}

function preferredPositions(record: CharacterRecord) {
  const preferred = record.preferred || CHARACTER_POSITIONS[record.order % CHARACTER_POSITIONS.length];
  const preferredIndex = CHARACTER_POSITIONS.indexOf(preferred);
  return [...CHARACTER_POSITIONS].sort((left, right) =>
    Math.abs(CHARACTER_POSITIONS.indexOf(left) - preferredIndex) -
      Math.abs(CHARACTER_POSITIONS.indexOf(right) - preferredIndex) ||
    CHARACTER_POSITIONS.indexOf(left) - CHARACTER_POSITIONS.indexOf(right)
  );
}

export function stabilizeCharacterBlocking(scenes: any[]) {
  const records = new Map<string, CharacterRecord>();
  const sceneNames: string[][] = [];

  for (const scene of scenes) {
    const sourcePositions = Array.isArray(scene?.character_positions) ? scene.character_positions : [];
    const sourceByName = new Map<string, any>();
    for (const item of sourcePositions) {
      const key = characterKey(item?.character);
      if (key && !sourceByName.has(key)) sourceByName.set(key, item);
    }

    const sourceAnchors = Array.isArray(scene?.dialogue_anchors) ? scene.dialogue_anchors : [];
    const anchorByName = new Map<string, any>();
    for (const item of sourceAnchors) {
      const key = characterKey(item?.speaker);
      if (key && !anchorByName.has(key)) anchorByName.set(key, item);
    }


    const names: string[] = [];
    const seen = new Set<string>();
    const candidates = [
      ...(Array.isArray(scene?.characters) ? scene.characters : []),
      ...sourcePositions.map((item: any) => item?.character),
      ...sourceAnchors.map((item: any) => item?.speaker),

    ];

    for (const candidate of candidates) {
      const name = String(candidate ?? '').trim().replace(/\s+/g, ' ');
      const key = characterKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push(name);

      if (!records.has(key)) {
        records.set(key, {
          character: name,
          order: records.size,
          neighbors: new Set<string>(),
        });
      }
      const record = records.get(key)!;
      const suggested = sourceByName.get(key)?.position ?? anchorByName.get(key)?.position;
      if (!record.preferred && validPosition(suggested)) record.preferred = suggested;
    }

    for (let left = 0; left < names.length; left += 1) {
      for (let right = left + 1; right < names.length; right += 1) {
        const leftKey = characterKey(names[left]);
        const rightKey = characterKey(names[right]);
        records.get(leftKey)?.neighbors.add(rightKey);
        records.get(rightKey)?.neighbors.add(leftKey);
      }
    }
    sceneNames.push(names.map(characterKey));
  }

  const assigned = new Map<string, CharacterPosition>();
  let searchStates = 0;
  const maxSearchStates = 25000;

  function solveColoring(): boolean {
    if (assigned.size === records.size) return true;
    searchStates += 1;
    if (searchStates > maxSearchStates) return false;

    let nextKey = '';
    let highestSaturation = -1;
    let highestDegree = -1;
    let earliestOrder = Number.MAX_SAFE_INTEGER;

    for (const [key, record] of records) {
      if (assigned.has(key)) continue;
      const neighborColors = new Set(
        [...record.neighbors].map((neighbor) => assigned.get(neighbor)).filter(Boolean)
      );
      const saturation = neighborColors.size;
      const degree = record.neighbors.size;
      if (
        saturation > highestSaturation ||
        (saturation === highestSaturation && degree > highestDegree) ||
        (saturation === highestSaturation && degree === highestDegree && record.order < earliestOrder)
      ) {
        nextKey = key;
        highestSaturation = saturation;
        highestDegree = degree;
        earliestOrder = record.order;
      }
    }

    const record = records.get(nextKey)!;
    const unavailable = new Set(
      [...record.neighbors].map((neighbor) => assigned.get(neighbor)).filter(Boolean)
    );
    for (const position of preferredPositions(record)) {
      if (unavailable.has(position)) continue;
      assigned.set(nextKey, position);
      if (solveColoring()) return true;
      assigned.delete(nextKey);
    }
    return false;
  }

  const hasUniqueColoring = solveColoring();
  if (!hasUniqueColoring) {
    assigned.clear();
    for (const [key, record] of records) {
      const unavailable = new Set(
        [...record.neighbors].map((neighbor) => assigned.get(neighbor)).filter(Boolean)
      );
      const position = preferredPositions(record).find((candidate) => !unavailable.has(candidate))
        || preferredPositions(record)[0];
      assigned.set(key, position);
    }
  }

  return scenes.map((scene, sceneIndex) => {
    const sourcePositions = Array.isArray(scene?.character_positions) ? scene.character_positions : [];
    const sourceByName = new Map<string, any>();
    for (const item of sourcePositions) {
      const key = characterKey(item?.character);
      if (key && !sourceByName.has(key)) sourceByName.set(key, item);
    }

    const names = sceneNames[sceneIndex] || [];
    const character_positions = names.map((key) => {
      const established = records.get(key)!;
      const position = assigned.get(key)!;
      const source = sourceByName.get(key);
      const note = String(source?.blocking_note ?? '').replace(/GLOBAL BLOCKING LOCK:[^.]*\./gi, '').trim();
      const globalLock = 'GLOBAL BLOCKING LOCK: keep the ' + position + ' screen anchor in every scene; do not switch sides or cross the frame.';
      return {
        character: established.character,
        position,
        blocking_note: [note, globalLock].filter(Boolean).join(' '),
        locked: true,
      };
    });

    const positionsByCharacter = new Map(character_positions.map((item) => [characterKey(item.character), item.position]));
    const dialogue_anchors = (Array.isArray(scene?.dialogue_anchors) ? scene.dialogue_anchors : []).map((anchor: any) => {
      const position = positionsByCharacter.get(characterKey(anchor?.speaker));
      return position ? { ...anchor, position } : anchor;
    });

    return {
      ...scene,
      characters: names.map((key) => records.get(key)!.character),
      character_positions,
      dialogue_anchors,
    };
  });
}
