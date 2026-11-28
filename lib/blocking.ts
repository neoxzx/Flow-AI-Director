export const CHARACTER_POSITIONS = ['far left', 'mid left', 'center', 'mid right', 'far right'] as const;

type CharacterPosition = (typeof CHARACTER_POSITIONS)[number];

function characterKey(value: unknown) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function validPosition(value: unknown): value is CharacterPosition {
  return CHARACTER_POSITIONS.includes(value as CharacterPosition);
}

export function stabilizeCharacterBlocking(scenes: any[]) {
  const globalPositions = new Map<string, { character: string; position: CharacterPosition }>();

  return scenes.map((scene: any) => {
    const sourcePositions = Array.isArray(scene?.character_positions) ? scene.character_positions : [];
    const sourceByName = new Map<string, any>();
    for (const item of sourcePositions) {
      const key = characterKey(item?.character);
      if (key && !sourceByName.has(key)) sourceByName.set(key, item);
    }

    const names: string[] = [];
    const seen = new Set<string>();
    const candidates = [
      ...(Array.isArray(scene?.characters) ? scene.characters : []),
      ...sourcePositions.map((item: any) => item?.character),
      ...(Array.isArray(scene?.dialogue_anchors) ? scene.dialogue_anchors.map((item: any) => item?.speaker) : []),
    ];
    for (const candidate of candidates) {
      const name = String(candidate ?? '').trim().replace(/\s+/g, ' ');
      const key = characterKey(name);
      if (key && !seen.has(key)) {
        seen.add(key);
        names.push(name);
      }
    }

    const occupied = new Set<CharacterPosition>();
    for (const name of names) {
      const established = globalPositions.get(characterKey(name));
      if (established) occupied.add(established.position);
    }

    let defaultIndex = 0;
    for (const name of names) {
      const key = characterKey(name);
      if (globalPositions.has(key)) continue;

      const source = sourceByName.get(key);
      const preferred = validPosition(source?.position)
        ? source.position
        : CHARACTER_POSITIONS[Math.min(defaultIndex, CHARACTER_POSITIONS.length - 1)];
      let position = preferred;

      if (occupied.has(position)) {
        const preferredIndex = CHARACTER_POSITIONS.indexOf(preferred);
        const available = CHARACTER_POSITIONS
          .filter((candidate) => !occupied.has(candidate))
          .sort((a, b) => Math.abs(CHARACTER_POSITIONS.indexOf(a) - preferredIndex) - Math.abs(CHARACTER_POSITIONS.indexOf(b) - preferredIndex));
        if (available.length) position = available[0];
      }

      globalPositions.set(key, { character: name, position });
      occupied.add(position);
      defaultIndex += 1;
    }

    const character_positions = names.map((name) => {
      const key = characterKey(name);
      const established = globalPositions.get(key)!;
      const source = sourceByName.get(key);
      const note = String(source?.blocking_note ?? '').replace(/GLOBAL BLOCKING LOCK:[^.]*\./gi, '').trim();
      const globalLock = 'GLOBAL BLOCKING LOCK: keep the ' + established.position + ' screen anchor in every scene; do not switch sides or cross the frame.';
      return {
        character: established.character,
        position: established.position,
        blocking_note: [note, globalLock].filter(Boolean).join(' '),
        locked: true,
      };
    });

    const dialogue_anchors = (Array.isArray(scene?.dialogue_anchors) ? scene.dialogue_anchors : []).map((anchor: any) => {
      const established = globalPositions.get(characterKey(anchor?.speaker));
      return established ? { ...anchor, position: established.position } : anchor;
    });

    return {
      ...scene,
      characters: names,
      character_positions,
      dialogue_anchors,
    };
  });
}
