export const POSITIONS = ['far left','mid left','center','mid right','far right'];
export const MAX_SCENE_DURATION_SECONDS = 8;
export type Position = typeof POSITIONS[number];
export const ROBUST_NEGATIVE = 'floating text, title card, character name overlay, labels, captions, lower thirds, text introduction, name tag, garbled text, gibberish, changed clothing, mutating clothes, extra hats, extra accessories, face distortion, bad anatomy, extra fingers, missing fingers, fused fingers, deformed hands, extra limbs, duplicate characters, wrong character identity, identity drift, wardrobe drift, prop drift, watermark, signature, blurry, low quality, jpeg artifacts, 2D illustration, flat shading, sketch, rough lineart, unstable composition, inconsistent background';

export function cleanPrompt(value: unknown) {
  return String(value ?? '').replace(/\r/g, '').replace(/\u0000/g, '').trim();
}

export function clampSceneDuration(value: unknown, fallback = 5) {
  const duration = Number(value);
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : fallback;
  return Math.max(1, Math.min(MAX_SCENE_DURATION_SECONDS, safeDuration));
}

export function fitSceneDuration(value: unknown, audio: unknown = '') {
  const audioText = String(audio ?? '');
  const sourceDialogues = extractDialogueAnchors(audioText);
  const quotedLines = [...audioText.matchAll(/[“"]([^”"]+)[”"]/g)].map((match) => match[1]);
  const wordCount = sourceDialogues.length
    ? sourceDialogues.reduce((sum, line) => sum + (line.dialogue.match(/\S+/g)?.length ?? 0), 0)
    : quotedLines.reduce((sum, line) => sum + (line.match(/\S+/g)?.length ?? 0), 0);
  const estimatedDialogueSeconds = wordCount ? wordCount / 2.8 + 0.6 : 0;
  const fitted = Math.max(clampSceneDuration(value), estimatedDialogueSeconds);
  return Math.min(MAX_SCENE_DURATION_SECONDS, Math.ceil(fitted * 2) / 2);
}

export function extractDialogueAnchors(audio: string): { speaker: string; dialogue: string }[] {
  const out: { speaker: string; dialogue: string }[] = [];
  const re = /\b([A-Z][A-Za-z0-9 _-]{0,32})\s*:\s*(?:“([^”]*)”|"([^"]*)"|([^\n]+?))(?=\s+\b[A-Z][A-Za-z0-9 _-]{0,32}\s*:\s*|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(audio))) {
    const speaker = m[1].trim();
    const dialogue = (m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (!speaker || /^(AUDIO|SFX|MUSIC|MODE)$/i.test(speaker)) continue;
    if (dialogue) out.push({ speaker, dialogue });
  }
  return out;
}

export function speakerNames(audio: string) {
  return [...new Set(extractDialogueAnchors(audio).map(x => x.speaker))];
}

function positionFor(name: string, positions: any[], index: number) {
  const found = positions.find((p: any) => String(p.character ?? '').toLowerCase() === name.toLowerCase());
  return POSITIONS.includes(found?.position) ? found.position : POSITIONS[Math.min(index, POSITIONS.length - 1)];
}

export function buildProductionPrompts(scene: any, options: any = {}, sourceDialogues: { speaker: string; dialogue: string }[] = []) {
  const positions = Array.isArray(scene.character_positions) ? scene.character_positions : [];
  const aiAnchors = Array.isArray(scene.dialogue_anchors) ? scene.dialogue_anchors : [];
  const anchors = sourceDialogues.length
    ? sourceDialogues.map((source, i) => {
        const aiAnchor = aiAnchors.find((a: any) => String(a.speaker ?? '').toLowerCase() === source.speaker.toLowerCase()) || aiAnchors[i] || {};
        const speaker = String(aiAnchor.speaker ?? source.speaker);
        return {
          speaker,
          position: POSITIONS.includes(aiAnchor.position) ? aiAnchor.position : positionFor(speaker, positions, i),
          dialogue: source.dialogue,
          delivery: String(aiAnchor.delivery ?? 'natural'),
          speaking_action: String(aiAnchor.speaking_action ?? 'performs the source action while speaking')
        };
      }).filter((a: any) => a.speaker)
    : aiAnchors.length
    ? aiAnchors.map((a: any, i: number) => ({
        speaker: String(a.speaker ?? ''),
        position: POSITIONS.includes(a.position) ? a.position : positionFor(String(a.speaker ?? ''), positions, i),
        dialogue: String(a.dialogue ?? ''),
        delivery: String(a.delivery ?? 'natural'),
        speaking_action: String(a.speaking_action ?? '')
      })).filter((a: any) => a.speaker)
    : sourceDialogues.map((d, i) => ({
        speaker: d.speaker,
        position: positionFor(d.speaker, positions, i),
        dialogue: d.dialogue,
        delivery: 'natural',
        speaking_action: 'performs the source action while speaking'
      }));

  const chars = Array.isArray(scene.characters) ? scene.characters.filter(Boolean).map(String) : [];
  const allNames = [...new Set([
    ...chars,
    ...positions.map((p: any) => String(p.character ?? '')).filter(Boolean),
    ...anchors.map((a: any) => String(a.speaker ?? '')).filter(Boolean)
  ])];
  const style = cleanPrompt(options.style) || 'High-quality 3D cinematic animation';
  const durationSeconds = fitSceneDuration(scene.duration_seconds, scene.audio);
  const camera = cleanPrompt(scene.camera) || 'medium wide shot, 35mm lens, slightly low angle for presence';
  const shot = cleanPrompt(scene.shot_type) || 'medium wide shot';
  const move = cleanPrompt(scene.camera_move) || 'static shot';
  const action = cleanPrompt(scene.action) || cleanPrompt(scene.visual);
  const setting = cleanPrompt(scene.location) || cleanPrompt(scene.visual) || 'Environment exactly as described in the source scene.';
  const background = cleanPrompt(scene.background) || 'Preserve the source environment, architecture, furniture, props, and background layout exactly.';
  const lighting = cleanPrompt(scene.lighting) || 'Soft, warm cinematic lighting consistent with the reference image.';

  const characterLine = allNames.length
    ? allNames.map((name, i) => `${name} (on the ${positionFor(name, positions, i)})`).join(', ')
    : 'Only characters explicitly supported by the source scene.';
  const blocking = allNames.length
    ? allNames.map((name, i) => {
        const p = positions.find((x: any) => String(x.character ?? '').toLowerCase() === name.toLowerCase());
        const note = cleanPrompt(p?.blocking_note);
        const locked = p?.locked !== false;
        return `${name} (on the ${positionFor(name, positions, i)})${locked ? ' [POSITION LOCKED]' : ''}${note ? ` ${note}` : ' remains strictly anchored in this position.'}`;
      }).join(' ') + ' Assign a different horizontal anchor to every distinct character in this scene. Keep recurring characters on their established anchor in every scene.'
    : 'Strictly preserve the source character placement and do not invent additional characters.';
  const actionLines = anchors.length
    ? anchors.map((a: any) => `${a.speaker} (on the ${a.position}) ${cleanPrompt(a.speaking_action) || 'performs the source action while speaking'}.`).join(' ')
    : `${allNames[0] || 'The subject'} performs the action exactly described in the source scene.`;

  const hasDialogue = anchors.length > 0;
  const audioLines = hasDialogue
    ? anchors.map((a: any) => `${a.speaker} (on the ${a.position}): "${cleanPrompt(a.dialogue)}"${a.delivery ? ` Delivery: ${cleanPrompt(a.delivery)}.` : ''}`).join('\n')
    : `SFX: ${cleanPrompt(scene.audio) || 'Natural cinematic ambience'}`;
  const timingInstructions = hasDialogue
    ? `Complete every original dialogue line exactly as written within ${durationSeconds} seconds. Use a clear, brisk natural pace when needed; do not add, omit, reorder, translate, shorten, or paraphrase any words. Never extend the clip to finish the dialogue.`
    : `Complete the source action within ${durationSeconds} seconds. Never extend the clip beyond its target or the 8-second hard maximum.`;

  const referenceLock = options.referenceImageProvided
    ? (options.referenceMode === 'rebuild'
      ? '🚨 REFERENCE REBUILD MODE: Reconstruct the character and environment around the uploaded reference image. Treat identity, facial features, hairstyle, wardrobe, body proportions, props, architecture, furniture, palette, and spatial layout as the strongest visual source of truth. Adapt only the scripted action and camera required for this scene. Prioritize maximum visual consistency; no generative system can guarantee mathematical 100% identity.\n'
      : '🚨 REFERENCE IMAGE LOCK: The uploaded reference image is the strict visual source of truth. Preserve character identity, facial features, hairstyle, wardrobe, body proportions, props, environment architecture, furniture, color relationships, and spatial layout. If the scene requires a new action or camera angle, adapt only what is necessary while keeping identity and set continuity consistent. No generative system can guarantee mathematical 100% identity; prioritize maximum visual consistency.\n')
    : '';

  const video = `[VISUAL]\nFraming: STRICTLY A ${shot.toUpperCase()}, ${camera.toUpperCase()} of ${characterLine}.\nDuration: target ${durationSeconds} seconds; absolute hard maximum 8 seconds. End at or before the target duration.\nCamera: ${camera}.\nCamera Move: ${move}.\nCharacters: ${characterLine}.\nBlocking: strictly anchored ${blocking}\nAction: ${actionLines} ${action ? `Overall action remains faithful to the source: ${action}` : ''}\nEnvironment: ${setting}\nStyle: ${style}.\nLighting: ${lighting}\n\n[TECH]\nCRITICAL MANDATE: Use the exact uploaded reference image as the strict structural base.\n${referenceLock} Preserve character identity, faces, clothing, props, environment layout, camera composition, and all director-controlled horizontal anchors perfectly. STRICT WARDROBE LOCK: Preserve exact clothing and faces from the reference image. Do not move a character to another anchor.\n\n[AUDIO]\nMode: ${hasDialogue ? 'DIALOGUE' : 'SFX_ONLY'}\nTiming: ${timingInstructions}\n${audioLines}\n\n[NEGATIVE]\n${ROBUST_NEGATIVE}`;

  const image = `[VISUAL]\nFraming: STRICTLY A ${shot.toUpperCase()}, ${camera.toUpperCase()} of ${characterLine}.\nBlocking: strictly anchored ${blocking}\nStyle: ${style}.\nSetting: ${setting}\nBackground: ${background}\nLighting: ${lighting}\n\n[TECH]\n🚨 CRITICAL MANDATE: Use the exact uploaded reference image as the strict structural base.\n${referenceLock} Lock the character identity, clothing, faces, props, camera composition, and environment layout perfectly to the reference. Preserve every director-controlled character anchor. Ensure the image is completely free of any text or typography.\n\n[NEGATIVE]\n${ROBUST_NEGATIVE}`;

  const characterAssets = Array.isArray(options.characterAssets) ? options.characterAssets : [];
  const characterReferenceNotes = characterAssets
    .filter((asset: any) => cleanPrompt(asset?.characterName) && cleanPrompt(asset?.name) && allNames.some((name) => name.toLowerCase() === cleanPrompt(asset.characterName).toLowerCase()))
    .map((asset: any) => `${cleanPrompt(asset.characterName)}: uploaded character reference photo (${cleanPrompt(asset.name)}). Preserve this character's identity and appearance; do not introduce the person from the photo as an extra character.`)
    .join(' ');
  const characterReferenceBlock = characterReferenceNotes
    ? `CHARACTER REFERENCE PHOTOS: ${characterReferenceNotes}`
    : '';
  const videoWithCharacterReferences = characterReferenceBlock
    ? video.replace('[TECH]\n', `[TECH]\n${characterReferenceBlock}\n`)
    : video;
  const imageWithCharacterReferences = characterReferenceBlock
    ? image.replace('[TECH]\n', `[TECH]\n${characterReferenceBlock}\n`)
    : image;

  return { video: videoWithCharacterReferences, image: imageWithCharacterReferences, anchors };
}
