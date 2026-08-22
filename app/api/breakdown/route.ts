import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { sceneAnalysisSchema } from '@/lib/analysis-schema';
import { POSITIONS, ROBUST_NEGATIVE, buildProductionPrompts, cleanPrompt, extractDialogueAnchors, speakerNames } from '@/lib/prompt-engine';
import { getGeminiKeyForUser } from '@/lib/gemini-auth';

export const runtime = 'nodejs';

function clean(v: unknown) { return String(v ?? '').replace(/\u0000/g,'').replace(/\r/g,'').trim(); }

function imagePart(dataUrl: unknown) {
  const raw=clean(dataUrl);
  const m=raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if(!m) return null;
  return {inlineData:{mimeType:m[1],data:m[2]}};
}

type ParsedScene = {
  scene_number:number; duration_seconds:number|null; visual:string; audio:string; source_text:string;
};

function parsePipeline(script:string): ParsedScene[] {
  const normalized=clean(script);
  const matches=[...normalized.matchAll(/(^|\n)\s*SCENE\s+(\d+)\s*(?:\((\d+(?:\.\d+)?)\s*(?:detik|sec|seconds?)\))?\s*/gim)];
  if(!matches.length) return [];
  const out:ParsedScene[]=[];
  for(let i=0;i<matches.length;i++){
    const m=matches[i];
    const start=(m.index??0)+m[0].length;
    const end=i+1<matches.length?(matches[i+1].index??normalized.length):normalized.length;
    const block=normalized.slice(start,end).trim();
    const duration=m[3]?Number(m[3]):null;
    const vm=block.match(/VISUAL\s*:\s*/i), am=block.match(/AUDIO\s*:\s*/i);
    if(!vm||!am) continue;
    const vi=vm.index!+vm[0].length, ai=am.index!;
    const visual=block.slice(vi,ai).replace(/\|\s*$/,'').trim();
    const audio=block.slice(am.index!+am[0].length).trim();
    out.push({
      scene_number:Number(m[2]), duration_seconds:duration, visual, audio,
      source_text:`SCENE ${m[2]}${duration!==null?` (${duration} detik)`:''} VISUAL: ${visual} | AUDIO: ${audio}`
    });
  }
  return out;
}


function extractJson(text:string){
  const t=clean(text);
  try{return JSON.parse(t)}catch{}
  const f=t.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if(f){try{return JSON.parse(f[1].trim())}catch{}}
  const a=t.indexOf('{'), b=t.lastIndexOf('}');
  if(a>=0&&b>a){try{return JSON.parse(t.slice(a,b+1))}catch{}}
  throw new Error('INVALID_JSON');
}

function fallbackScene(s:ParsedScene,i:number, options:any={}, referenceImageProvided=false):any{
  const sourceDialogues=extractDialogueAnchors(s.audio);
  const anchors=sourceDialogues.map((d,index)=>({speaker:d.speaker,position:POSITIONS[Math.min(index,POSITIONS.length-1)],dialogue:d.dialogue,delivery:'natural',speaking_action:'performs the source action while speaking'}));
  const chars=[...new Set(sourceDialogues.map(d=>d.speaker))];
  const positions=chars.map((character,index)=>({character,position:POSITIONS[Math.min(index,POSITIONS.length-1)],blocking_note:'Maintain this exact horizontal anchor throughout the shot.'}));
  const scene:any={id:`scene-${String(s.scene_number).padStart(3,'0')}`,scene_number:s.scene_number,title:`Scene ${s.scene_number}`,source_text:s.source_text,visual:s.visual,audio:s.audio,camera:'medium wide shot, 35mm lens, slightly low angle for presence',camera_move:'static shot',action:s.visual,characters:chars,character_positions:positions,dialogue_anchors:anchors,location:s.visual,background:'Preserve the source environment and all visible background elements exactly.',time_of_day:'As described in source',lighting:'Soft cinematic lighting consistent with the source scene.',mood:'Naturalistic',shot_type:'medium wide shot',duration_seconds:s.duration_seconds??5,continuity_from_previous:'Maintain continuity with adjacent scenes.',negative_prompt:ROBUST_NEGATIVE,confidence:0.6};
  const prompts=buildProductionPrompts(scene,{...options,referenceImageProvided},sourceDialogues); scene.veo_prompt=prompts.video; scene.image_prompt=prompts.image; scene.dialogue_anchors=prompts.anchors; return scene;
}

export async function POST(req:NextRequest){
  try{
    const body=await req.json();
    const script=clean(body.script);
    let apiKey=clean(body.apiKey||process.env.GEMINI_API_KEY);
    try { const auth = await getGeminiKeyForUser(req, apiKey); apiKey = auth.apiKey; } catch (authErr:any) { const status=Number(authErr?.status||500); const msg=authErr?.message; const map:any={AUTH_REQUIRED:'Login diperlukan.',ACCOUNT_PENDING:'Akun belum disetujui admin.',API_KEY_REQUIRED:'API key Gemini belum tersimpan. Masukkan API key sekali lalu simpan.'}; return NextResponse.json({error:map[msg]||msg||'Authentication failed.'},{status}); }
    const model=clean(body.model||'gemini-3.6-flash');
    const allowedModels=new Set(['gemini-3.6-flash','gemini-3.5-flash','gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-2.5-flash']);
    if(!allowedModels.has(model)) return NextResponse.json({error:'Model tidak tersedia di aplikasi ini. Pilih model stabil dari daftar.'},{status:400});
    const options=body.options||{};
    const referencePart=imagePart(body.referenceImage?.dataUrl);
    if(body.referenceImage?.dataUrl && !referencePart) return NextResponse.json({error:'Gambar acuan tidak valid. Upload ulang JPG/PNG/WEBP.'},{status:400});
    if(!script)return NextResponse.json({error:'Naskah belum diisi.'},{status:400});
    if(!apiKey)return NextResponse.json({error:'API key Gemini belum diisi.'},{status:400});
    if(script.length>120000)return NextResponse.json({error:'Naskah terlalu panjang.'},{status:413});

    const parsed=parsePipeline(script);
    if(!parsed.length)return NextResponse.json({error:'Pipeline tidak terbaca. Pastikan memakai SCENE X (durasi) VISUAL: ... | AUDIO: ...'},{status:400});

    const ai=new GoogleGenAI({apiKey});
    const scenes:any[]=[];
    const failures:any[]=[];
    const started=Date.now();

    for(let i=0;i<parsed.length;i++){
      const s=parsed[i];
      const dialogueSpeakers=speakerNames(s.audio);
      const prev=scenes[i-1]||null;
      const nextSource=parsed[i+1]||null;
      const prompt=`You are a senior film director and generative-video breakdown supervisor.
Analyze ONE production scene only. Return exactly one JSON object matching the supplied schema.

REFERENCE IMAGE: ${referencePart ? (options.referenceMode==='rebuild' ? 'An uploaded reference image is attached. REBUILD THE SCENE AROUND THIS REFERENCE: treat character identity, face, hair, wardrobe, proportions, props, architecture, furniture, palette and spatial layout as the strongest visual source of truth. Adapt only the scripted action/camera needed for this scene.' : 'An uploaded reference image is attached. Treat it as the strict visual source of truth for identity, wardrobe, props, environment and spatial layout. Do not invent a different person or redesign the set.') : 'No reference image supplied.'}

SOURCE OF TRUTH — NEVER CHANGE:
scene_number: ${s.scene_number}
duration_seconds: ${s.duration_seconds===null?'not specified':s.duration_seconds}
VISUAL: ${s.visual}
AUDIO: ${s.audio}
SOURCE TEXT: ${s.source_text}

RULES:
- Preserve visual and audio faithfully. Do not rewrite, translate, shorten, censor, or invent dialogue.
- Do not invent plot events, characters, props, locations, or actions unsupported by the source.
- Infer only cinematography: framing, shot type, camera movement, lighting, mood, staging and a production-ready Veo/Flow prompt.
- List every character clearly present or explicitly named. Use one blocking position per character: far left, mid left, center, mid right, far right.
- Character positions are director blocking metadata.
- Every speaker named in the AUDIO must appear in dialogue_anchors. For each dialogue anchor, state the speaker's exact character name, their exact horizontal position, the exact dialogue text, delivery, and what they are doing while speaking.
- If a speaker is not speaking in a shot, do not assign dialogue to them. If multiple speakers occur, keep each line attached to the correct speaker.
- In the generated prompts, NEVER write generic phrases such as "the character says" when a named speaker is available. Always write: SpeakerName (on the far left/mid left/center/mid right/far right): "exact dialogue".
- The VIDEO [AUDIO] section must explicitly identify who speaks and where they are: SpeakerName (on the [position]): "exact source dialogue".
- The VIDEO [VISUAL] Characters and Blocking sections must repeat the same anchors and identify who is acting, who is speaking, and who remains silent.
- Keep duration exactly if supplied.
- Maintain continuity with the previous scene if useful.
- If this is a phone/message screen scene, preserve the supplied on-screen text exactly in the visual/source context and avoid inventing UI.
- Return JSON only. Do not generate video/image prompt strings; the application will build them deterministically from the analyzed fields.
- The video [VISUAL] must contain: Style, Camera, Camera Move, Characters, Blocking, Action, Environment. In Action, explicitly name the acting character and their position for every major action (for example: 'Anton (in the center) places the iPad on the bed').
- The video [TECH] must contain: Base: Animate from exact referenced image. and STRICT WARDROBE LOCK.
- The video [AUDIO] must contain Mode and either Dialogue or SFX/SFX_ONLY as appropriate. For every spoken line, use the exact format 'SpeakerName (on the [position]): "exact dialogue"' and preserve the source wording exactly. If the source contains dialogue, preserve the dialogue text exactly; if it says (Hening), use Mode: SFX_ONLY and SFX: silence/room tone.
- The video [NEGATIVE] must be a comma-separated list of common generation failures and must include text overlays, identity/wardrobe drift, anatomy/hand errors, duplicate characters, watermark, blur, low quality, and unwanted art styles.
- The image prompt MUST use exactly these section headers: [VISUAL], [TECH], [NEGATIVE].
- The image [VISUAL] must contain: Framing, Blocking, Style, Setting, Background, Lighting.
- The image [TECH] must explicitly mandate exact reference-image structural fidelity, identity/clothing/environment locks, and no typography.
- The image [NEGATIVE] should use the same robust continuity/artifact prevention list.
- Repeat character names with their left/right/center anchors wherever useful; do not rely only on a separate position field. Use anchors consistently: far left, mid left, center, mid right, far right.
- For veo_prompt, write production-ready natural English prose, not shorthand. Explicitly state mouth/dialogue constraints when relevant (e.g. mouth strictly closed when the character is not speaking).
- For image_prompt, write a clean still-image prompt that describes the exact frame, not an animation. Preserve the same blocking and character anchors as the video prompt.

EXTRACTED SPEAKER LABELS FROM AUDIO (SOURCE OF TRUTH):
${dialogueSpeakers.length ? dialogueSpeakers.map((name)=>`- ${name}`).join('\n') : '- No explicit named speaker label detected; use only names supported by the visual/source.'}

PROJECT STYLE:
Genre: ${options.genre||'Cinematic realism'}
Dialogue: ${options.dialogue||'Natural dialogue'}
Action: ${options.action||'Naturalistic'}
Camera: ${options.camera||'Cinematic controlled'}
Style: ${options.style||'Cinematic realism'}

PREVIOUS BREAKDOWN:
${prev?JSON.stringify(prev):'None'}

NEXT SCENE SOURCE:
${nextSource?JSON.stringify(nextSource):'None'}`;

      try{
        const contents:any = referencePart ? {parts:[referencePart,{text:prompt}]} : prompt;
        const response=await ai.models.generateContent({
          model,
          contents,
          config:{responseMimeType:'application/json',responseSchema:sceneAnalysisSchema as any,maxOutputTokens:4096}
        });
        const text=clean(response.text);
        if(!text){
          const c=response.candidates?.[0];
          failures.push({scene_number:s.scene_number,finishReason:c?.finishReason||'UNKNOWN',finishMessage:c?.finishMessage||''});
          scenes.push(fallbackScene(s,i,options,!!referencePart));
          continue;
        }
        let result;
        try{result=extractJson(text)}catch{
          failures.push({scene_number:s.scene_number,error:'INVALID_JSON',raw:text.slice(0,1000)});
          scenes.push(fallbackScene(s,i,options,!!referencePart));
          continue;
        }
        // hard source-of-truth normalization
        result.id=`scene-${String(s.scene_number).padStart(3,'0')}`;
        result.scene_number=s.scene_number;
        result.source_text=s.source_text;
        result.visual=s.visual;
        result.audio=s.audio;
        result.image_prompt='';
        result.veo_prompt='';
        result.camera_move=String(result.camera_move||'static shot');
        result.background=String(result.background||result.location||s.visual);
        result.duration_seconds=s.duration_seconds??Number(result.duration_seconds||5);
        result.characters=Array.isArray(result.characters)?result.characters:[];
        result.character_positions=Array.isArray(result.character_positions)?result.character_positions.map((p:any)=>({
          character:String(p.character||''), position:['far left','mid left','center','mid right','far right'].includes(String(p.position))?String(p.position):'center',
          blocking_note:String(p.blocking_note||''), locked:p.locked!==false
        })).filter((p:any)=>p.character):[];
        const positionMap=new Map(result.character_positions.map((p:any)=>[p.character,p.position]));
        result.dialogue_anchors=Array.isArray(result.dialogue_anchors)?result.dialogue_anchors.map((d:any)=>({
          speaker:String(d.speaker||''),
          position:['far left','mid left','center','mid right','far right'].includes(String(d.position))?String(d.position):(positionMap.get(String(d.speaker||''))||'center'),
          dialogue:String(d.dialogue||''),
          delivery:String(d.delivery||'natural'),
          speaking_action:String(d.speaking_action||'')
        })).filter((d:any)=>d.speaker):[];
        // Guarantee that explicitly labelled speakers are represented even if the model omitted an anchor.
        for(const speaker of dialogueSpeakers){
          if(!result.dialogue_anchors.some((d:any)=>d.speaker===speaker)){
            result.dialogue_anchors.push({speaker,position:positionMap.get(speaker)||'center',dialogue:'',delivery:'natural',speaking_action:''});
          }
        }
        result.confidence=Math.max(0,Math.min(1,Number(result.confidence??0.8)));
        const generated=buildProductionPrompts(result,{...options,referenceImageProvided:!!referencePart},extractDialogueAnchors(s.audio));
        result.dialogue_anchors=generated.anchors;
        result.veo_prompt=generated.video;
        result.image_prompt=generated.image;
        result.negative_prompt=ROBUST_NEGATIVE;
        scenes.push(result);
      }catch(err:any){
        failures.push({scene_number:s.scene_number,error:clean(err?.message||err)});
        scenes.push(fallbackScene(s,i,options,!!referencePart));
      }
    }

    const total=scenes.reduce((a,s)=>a+Number(s.duration_seconds||0),0);
    const data={
      project:{
        title:clean(body.title)||`Flow Breakdown — ${parsed.length} Scenes`,
        logline:'Professional scene breakdown generated from the creator pipeline.',
        genre:options.genre||'Cinematic realism',
        visual_style:options.style||'Cinematic realism',
        total_duration_seconds:total,
        estimated_shots:scenes.length
      },
      global:{
        style_bible:options.style||'Cinematic realism',
        character_bible:'Characters are preserved from the source pipeline and scene-level breakdowns.',
        location_bible:'Locations are preserved from source descriptions.',
        continuity_rules:['Preserve recurring character identity, wardrobe and props.','Respect scene order and supplied durations.'],
        negative_rules:['No extra characters.','No wardrobe or prop drift.','No text artifacts.']
      },
      scenes
    };
    return NextResponse.json({
      data, model, parsed_scene_count:parsed.length, processed_scene_count:scenes.length,
      failures, elapsed_ms:Date.now()-started,
      breakdown_prompt:'Per-scene structured breakdown. Each scene is processed independently to improve reliability.'
    });
  }catch(err:any){
    console.error(err);
    const message=clean(err?.message||'Server error');
    if(/api.?key|unauth|401|permission/i.test(message)) return NextResponse.json({error:'API key Gemini tidak valid atau akses model ditolak.',detail:message},{status:401});
    if(/quota|rate.?limit|429/i.test(message)) return NextResponse.json({error:'Kuota atau rate limit Gemini tercapai. Coba lagi beberapa saat.',detail:message},{status:429});
    if(/schema|response.?format|invalid argument|400/i.test(message)) return NextResponse.json({error:'Konfigurasi structured output ditolak oleh Gemini.',detail:message},{status:502});
    return NextResponse.json({error:message},{status:500});
  }
}
