export const breakdownSchema = {
  type: 'object',
  properties: {
    project: { type: 'object', properties: {
      title: {type:'string'}, logline:{type:'string'}, genre:{type:'string'}, visual_style:{type:'string'}, total_duration_seconds:{type:'number'}, estimated_shots:{type:'integer'}
    }, required:['title','logline','genre','visual_style','total_duration_seconds','estimated_shots'] },
    global: { type:'object', properties:{ style_bible:{type:'string'}, character_bible:{type:'string'}, location_bible:{type:'string'}, continuity_rules:{type:'array',items:{type:'string'}}, negative_rules:{type:'array',items:{type:'string'}} }, required:['style_bible','character_bible','location_bible','continuity_rules','negative_rules'] },
    scenes: { type:'array', items:{ type:'object', properties:{
      id:{type:'string'}, scene_number:{type:'integer'}, title:{type:'string'}, source_text:{type:'string'}, visual:{type:'string'}, audio:{type:'string'}, camera:{type:'string'}, action:{type:'string'}, characters:{type:'array',items:{type:'string'}}, character_positions:{type:'array',items:{type:'object',properties:{character:{type:'string'},position:{type:'string',enum:['far left','mid left','center','mid right','far right']},blocking_note:{type:'string'}},required:['character','position','blocking_note']}}, location:{type:'string'}, time_of_day:{type:'string'}, lighting:{type:'string'}, mood:{type:'string'}, shot_type:{type:'string'}, duration_seconds:{type:'number'}, continuity_from_previous:{type:'string'}, veo_prompt:{type:'string'}, negative_prompt:{type:'string'}, confidence:{type:'number'}
    }, required:['id','scene_number','title','source_text','visual','audio','camera','action','characters','character_positions','location','time_of_day','lighting','mood','shot_type','duration_seconds','continuity_from_previous','veo_prompt','negative_prompt','confidence'] } }
  }, required:['project','global','scenes']
};
