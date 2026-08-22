export const sceneAnalysisSchema = {
  type: 'object',
  properties: {
    id: {type:'string'}, scene_number:{type:'integer'}, title:{type:'string'},
    camera:{type:'string'}, camera_move:{type:'string'}, action:{type:'string'},
    characters:{type:'array',items:{type:'string'}},
    character_positions:{type:'array',items:{type:'object',properties:{character:{type:'string'},position:{type:'string',enum:['far left','mid left','center','mid right','far right']},blocking_note:{type:'string'},locked:{type:'boolean'}},required:['character','position','blocking_note','locked']}},
    dialogue_anchors:{type:'array',items:{type:'object',properties:{speaker:{type:'string'},position:{type:'string',enum:['far left','mid left','center','mid right','far right']},dialogue:{type:'string'},delivery:{type:'string'},speaking_action:{type:'string'}},required:['speaker','position','dialogue','delivery','speaking_action']}},
    location:{type:'string'}, background:{type:'string'}, time_of_day:{type:'string'}, lighting:{type:'string'}, mood:{type:'string'}, shot_type:{type:'string'},
    continuity_from_previous:{type:'string'}, confidence:{type:'number'}
  },
  required:['id','scene_number','title','camera','camera_move','action','characters','character_positions','dialogue_anchors','location','background','time_of_day','lighting','mood','shot_type','continuity_from_previous','confidence']
};
