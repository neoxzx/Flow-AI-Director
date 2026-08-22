export const regenerateSceneSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    scene_number: { type: 'integer' },
    title: { type: 'string' },
    source_text: { type: 'string' },
    visual: { type: 'string' },
    audio: { type: 'string' },
    camera: { type: 'string' },
    action: { type: 'string' },
    characters: { type: 'array', items: { type: 'string' } },
    character_positions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          character: { type: 'string' },
          position: { type: 'string', enum: ['far left','mid left','center','mid right','far right'] },
          blocking_note: { type: 'string' },
          locked: { type: 'boolean' }
        },
        required: ['character','position','blocking_note','locked']
      }
    },
    dialogue_anchors: { type: 'array', items: { type: 'object', properties: { speaker: { type: 'string' }, position: { type: 'string', enum: ['far left','mid left','center','mid right','far right'] }, dialogue: { type: 'string' }, delivery: { type: 'string' }, speaking_action: { type: 'string' } }, required: ['speaker','position','dialogue','delivery','speaking_action'] } },
    location: { type: 'string' },
    time_of_day: { type: 'string' },
    lighting: { type: 'string' },
    mood: { type: 'string' },
    shot_type: { type: 'string' },
    duration_seconds: { type: 'number' },
    continuity_from_previous: { type: 'string' },
    veo_prompt: { type: 'string' },
    image_prompt: { type: 'string' },
    negative_prompt: { type: 'string' },
    confidence: { type: 'number' }
  },
  required: [
    'id','scene_number','title','source_text','visual','audio','camera','action',
    'characters','character_positions','dialogue_anchors','location','time_of_day','lighting','mood',
    'shot_type','duration_seconds','continuity_from_previous','veo_prompt','image_prompt',
    'negative_prompt','confidence'
  ]
};
