'use client';
import {useEffect,useMemo,useState} from 'react';
import {buildProductionPrompts, extractDialogueAnchors, fitSceneDuration, MAX_SCENE_DURATION_SECONDS} from '@/lib/prompt-engine';
import {createClient} from '@/lib/supabase-browser';
import {authFetch} from '@/lib/auth-client';
import {APP_NAME, APP_LOGO_TEXT, APP_LOGO_EMOJI} from '@/lib/branding';
import {CharacterAsset, loadCharacterAssets, saveCharacterAssets} from '@/lib/asset-store';
import {DEFAULT_TEXT_MODEL, TEXT_MODELS, IMAGE_MODEL} from '@/lib/gemini-models';
import {stabilizeCharacterBlocking} from '@/lib/blocking';

type CharacterPosition={character:string;position:'far left'|'mid left'|'center'|'mid right'|'far right';blocking_note:string;locked?:boolean};
type DialogueAnchor={speaker:string;position:CharacterPosition['position'];dialogue:string;delivery:string;speaking_action:string};
type Scene={id:string;scene_number:number;title:string;source_text:string;visual:string;audio:string;camera:string;action:string;characters:string[];character_positions:CharacterPosition[];dialogue_anchors:DialogueAnchor[];location:string;time_of_day:string;lighting:string;mood:string;shot_type:string;duration_seconds:number;continuity_from_previous:string;veo_prompt:string;image_prompt:string;negative_prompt:string;confidence:number;reference_image?:{dataUrl:string;name:string;mimeType:string}|null};
type Data={project:any;global:any;scenes:Scene[]};
type HistoryItem={id:string;title:string;createdAt:string;model:string;script:string;pdfFileName?:string;options:any;data:Data;breakdownPrompt?:string;referenceImage?:{dataUrl:string;name:string;mimeType:string}|null};
type UploadedPdf={name:string;dataUrl:string;size:number};

async function readSceneResponse(response: Response) {
  let result;
  try { result = await response.json(); } catch { /* Hosting errors can be plain text. */ }
  if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  if (response.status === 504) throw new Error('Server kehabisan waktu. Coba breakdown dengan lebih sedikit scene.');
  if (response.status === 413) throw new Error('Upload terlalu besar. Kurangi ukuran PDF atau foto karakter.');
  throw new Error(`Server mengembalikan respons yang tidak bisa dibaca (HTTP ${response.status}). Coba lagi. Jika berulang, cek log deployment.`);
}

function normalizeSceneDurations(data:Data|null,options:any={}):Data|null{
 if(!data||!Array.isArray(data.scenes))return data;
 const stableScenes=stabilizeCharacterBlocking(data.scenes);
 const scenes=stableScenes.map(scene=>{
  const bounded={...scene,duration_seconds:fitSceneDuration(scene.duration_seconds,scene.audio)};
  const generated=buildProductionPrompts(bounded,options,extractDialogueAnchors(bounded.audio||''));
  return {...bounded,veo_prompt:generated.video,image_prompt:generated.image,dialogue_anchors:generated.anchors};
 });
 const total=scenes.reduce((sum,scene)=>sum+scene.duration_seconds,0);
 return {...data,project:{...(data.project||{}),total_duration_seconds:total},scenes};
}

function selectCharacterAssetsForScene(scene:Scene|undefined,assets:CharacterAsset[]){
 if(!scene)return {assets:[],hasExactMatch:false};
 const names=new Set([...(scene.characters||[]),...(scene.character_positions||[]).map(position=>position.character),...(scene.dialogue_anchors||[]).map(anchor=>anchor.speaker)].map(name=>String(name).trim().toLowerCase()).filter(Boolean));
 const exactMatches=assets.filter(asset=>names.has(asset.characterName.trim().toLowerCase()));
 return {assets:exactMatches.length?exactMatches:assets,hasExactMatch:exactMatches.length>0};
}

async function compressCharacterAsset(asset:CharacterAsset,maxSide:number,quality:number):Promise<CharacterAsset>{
 const image=await new Promise<HTMLImageElement>((resolve,reject)=>{const element=new Image();element.onload=()=>resolve(element);element.onerror=()=>reject(new Error(`Foto ${asset.characterName} tidak bisa dibaca untuk dikirim.`));element.src=asset.dataUrl});
 const scale=Math.min(1,maxSide/Math.max(image.width,image.height));
 const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
 const context=canvas.getContext('2d');if(!context)throw new Error('Canvas tidak tersedia untuk menyiapkan foto karakter.');
 context.drawImage(image,0,0,canvas.width,canvas.height);
 return {...asset,dataUrl:canvas.toDataURL('image/jpeg',quality),mimeType:'image/jpeg'};
}

const POSITIONS=['far left','mid left','center','mid right','far right'] as const;
const starter=`SCENE 1 (8 detik) VISUAL: INT. Studio kecil saat pagi. Kamera mengikuti seorang kreator berjalan memasuki studio. | AUDIO: Kreator: “Oke, hari ini kita bongkar bagaimana video ini dibuat.”\n\nSCENE 2 (6 detik) VISUAL: Kreator berhenti di depan meja editing, membuka laptop, lalu menunjuk timeline. | AUDIO: Kreator: “Semua dimulai dari satu naskah sederhana.”\n\nSCENE 3 (5 detik) VISUAL: Close-up layar laptop memperlihatkan pipeline shot yang tersusun rapi. | AUDIO: Kreator: “Setelah itu, setiap adegan kita pecah menjadi shot yang jelas.”`;

export default function Home(){
 const [title,setTitle]=useState('Flow AI Director Project');
 const [referenceMode,setReferenceMode]=useState<'strict'|'rebuild'>('strict');
 const [script,setScript]=useState(starter); const [apiKey,setApiKey]=useState('');
 const [model,setModel]=useState<string>(DEFAULT_TEXT_MODEL); const [genre,setGenre]=useState('Cinematic realism');
 const [dialogue,setDialogue]=useState('Natural dialogue'); const [action,setAction]=useState('Naturalistic');
 const [camera,setCamera]=useState('Cinematic controlled'); const [style,setStyle]=useState('Cinematic realism'); const [bypass,setBypass]=useState(false);
 const [data,setData]=useState<Data|null>(null);
 const [referenceImage,setReferenceImage]=useState<{dataUrl:string;name:string;mimeType:string}|null>(null);
 const [generatedImage,setGeneratedImage]=useState<{sceneId:string;dataUrl:string}|null>(null);
 const [imageGenerating,setImageGenerating]=useState(false);
 const [imageError,setImageError]=useState<{sceneId:string;message:string}|null>(null);
  const [pdfFile,setPdfFile]=useState<UploadedPdf|null>(null);
  const [characterAssets,setCharacterAssets]=useState<CharacterAsset[]>([]);
  const [newCharacterName,setNewCharacterName]=useState('');
  const [assetBusy,setAssetBusy]=useState(false);
  const [assetsLoaded,setAssetsLoaded]=useState(false);
 const [preview,setPreview]=useState<{kind:'video'|'image';scene:Scene}|null>(null);
 const [newCharacter,setNewCharacter]=useState('');
 const [referenceBusy,setReferenceBusy]=useState(false); const [selected,setSelected]=useState(0); const [tab,setTab]=useState('Overview');
 const [busy,setBusy]=useState(false); const [regenerating,setRegenerating]=useState(false); const [error,setError]=useState(''); const [toast,setToast]=useState(''); const [history,setHistory]=useState<HistoryItem[]>([]); const [showHistory,setShowHistory]=useState(false);
 const [authLoading,setAuthLoading]=useState(true); const [user,setUser]=useState<any>(null); const [profile,setProfile]=useState<any>(null); const [isAdmin,setIsAdmin]=useState(false); const [apiKeySaved,setApiKeySaved]=useState(false); const [apiKeyManagedByServer,setApiKeyManagedByServer]=useState(false); const [apiKeySaving,setApiKeySaving]=useState(false); const [apiKeyLoaded,setApiKeyLoaded]=useState(false);
 useEffect(()=>{
  const supabase=createClient();
  (async()=>{
   try{
    const {data:sessionData}=await supabase.auth.getSession();
    if(!sessionData.session){window.location.href='/login';return;}
    setUser(sessionData.session.user);
    const me=await fetch('/api/me',{headers:{Authorization:`Bearer ${sessionData.session.access_token}`}});
    const mj=await me.json();
    if(!me.ok) throw new Error(mj.error||'Gagal memuat profil.');
    setProfile(mj.profile); setIsAdmin(!!mj.isAdmin);
    if(!mj.profile?.approved && !mj.isAdmin){setError('Akun Anda masih menunggu persetujuan admin.');}
    const key=await authFetch('/api/settings/api-key');
    const kj=await key.json();
    if(key.ok) setApiKeySaved(!!kj.configured); if(kj.usesServerKey){setApiKeyManagedByServer(true);setApiKeySaved(true);} if(kj.requiresGeminiKey)setError('API key lama bukan Gemini. Masukkan Gemini API key dari Google AI Studio.'); setApiKeyLoaded(true);
     const saved=localStorage.getItem('flow-director-project');if(saved){const p=JSON.parse(saved);setData(normalizeSceneDurations(p.data||null,{style:p.data?.project?.visual_style||style,referenceImageProvided:!!p.referenceImage,referenceMode:p.referenceMode||'strict'}));setTitle(p.title||'Flow AI Director Project');setScript(p.script??starter);setReferenceImage(p.referenceImage||null);setReferenceMode(p.referenceMode||'strict');}
    const h=JSON.parse(localStorage.getItem('flow-director-history')||'[]');if(Array.isArray(h))setHistory(h);
   }catch(e:any){setError(e.message||'Gagal memuat sesi.');}finally{setAuthLoading(false);}
  })();
  return ()=>{};
 },[]);
  useEffect(()=>{
   if(!user?.id)return;
   let active=true;setAssetsLoaded(false);
   loadCharacterAssets(user.id).then(items=>{if(active)setCharacterAssets(items)}).catch(e=>{if(active)setError(e.message||'Gagal memuat aset karakter.')}).finally(()=>{if(active)setAssetsLoaded(true)});
   return ()=>{active=false};
  },[user?.id]);
  useEffect(()=>{if(user?.id&&assetsLoaded)saveCharacterAssets(user.id,characterAssets).catch(e=>setError(e.message||'Gagal menyimpan aset karakter.'))},[user?.id,assetsLoaded,characterAssets]);
  useEffect(()=>{if(data)localStorage.setItem('flow-director-project',JSON.stringify({title,data,script:pdfFile?'':script,referenceImage,referenceMode}))},[data,title,script,pdfFile,referenceImage,referenceMode]);
  useEffect(()=>{
   setGeneratedImage(null);
   setData(previous=>{
    if(!previous)return previous;
    let changed=false;
    const scenes=previous.scenes.map(item=>{
     const generated=buildProductionPrompts(item,{style,referenceImageProvided:!!referenceImage,referenceMode,characterAssets},extractDialogueAnchors(item.audio||''));
     if(item.veo_prompt===generated.video&&item.image_prompt===generated.image)return item;
     changed=true;
     return {...item,veo_prompt:generated.video,image_prompt:generated.image,dialogue_anchors:generated.anchors};
    });
    return changed?{...previous,scenes}:previous;
   });
  },[characterAssets,referenceImage,referenceMode,style]);
 async function saveApiKey() {
   if (!apiKey.trim() || apiKeySaving) return;
   setApiKeySaving(true);
   try {
     const response = await authFetch('/api/settings/api-key', {
       method: 'PUT', headers: {'Content-Type':'application/json'},
       body: JSON.stringify({apiKey: apiKey.trim()})
     });
     const result = await response.json();
     if (!response.ok) throw new Error(result.error || 'API key gagal disimpan.');
     setApiKeySaved(true);
     setApiKeyManagedByServer(false);
     setApiKey('');
     setError('');
     toastMsg('Gemini API key tersimpan.');
   } catch (e:any) { setError(e.message || 'API key gagal disimpan.'); }
   finally { setApiKeySaving(false); }
 }
 const scenes=data?.scenes||[]; const scene=scenes[selected]; const characterAssetSelection=selectCharacterAssetsForScene(scene,characterAssets); const matchingCharacterAssets=characterAssetSelection.assets;
 const duration=useMemo(()=>scenes.reduce((a,s)=>a+Number(s.duration_seconds||0),0),[scenes]);
  function updateScene(p:Partial<Scene>){
  if(!data)return;
  const updatedScenes=data.scenes.map((s,i)=>{
    if(i!==selected)return s;
    const next={...s,...p};
    if(Object.prototype.hasOwnProperty.call(p,'audio')){const characters=[...(next.characters||[])];const dialogue_anchors=[...(next.dialogue_anchors||[])];for(const source of extractDialogueAnchors(String(next.audio||''))){if(!characters.some(name=>String(name).trim().toLowerCase()===source.speaker.toLowerCase()))characters.push(source.speaker);if(!dialogue_anchors.some(anchor=>String(anchor.speaker).trim().toLowerCase()===source.speaker.toLowerCase()))dialogue_anchors.push({speaker:source.speaker,position:'far left',dialogue:source.dialogue,delivery:'natural',speaking_action:'performs the source action while speaking'});}next.characters=characters;next.dialogue_anchors=dialogue_anchors;}
    if(Object.prototype.hasOwnProperty.call(p,'duration_seconds')||Object.prototype.hasOwnProperty.call(p,'audio'))next.duration_seconds=fitSceneDuration(p.duration_seconds??next.duration_seconds,next.audio);
    const promptFields=['duration_seconds','visual','audio','characters','character_positions','dialogue_anchors','camera','camera_move','action','location','background','lighting','shot_type','mood'];
    const shouldRefresh=Object.keys(p).some(k=>promptFields.includes(k));
    if(!shouldRefresh)return next;
    const generated=buildProductionPrompts(next,{style,referenceImageProvided:!!referenceImage,referenceMode,characterAssets},extractDialogueAnchors(next.audio||''));
    return {...next,veo_prompt:generated.video,image_prompt:generated.image,dialogue_anchors:generated.anchors,negative_prompt:next.negative_prompt||''};
  });
  const blockingChanged=['characters','character_positions','dialogue_anchors','audio'].some(key=>Object.prototype.hasOwnProperty.call(p,key));
  if(blockingChanged){
    const stableScenes=stabilizeCharacterBlocking(updatedScenes);
    setData(normalizeSceneDurations({...data,scenes:stableScenes},{style,referenceImageProvided:!!referenceImage,referenceMode,characterAssets}));
    return;
  }
  setData({...data,scenes:updatedScenes});
}
 function updatePosition(index:number,p:Partial<CharacterPosition>){
  if(!scene||!data)return;
  const target=scene.character_positions?.[index];
  if(!target)return;
  const key=target.character.trim().replace(/\s+/g,' ').toLowerCase();
  const position=p.position||target.position;
  const updatedScenes=data.scenes.map(item=>{
    const appears=[...(item.characters||[]),...(item.character_positions||[]).map(x=>x.character),...(item.dialogue_anchors||[]).map(x=>x.speaker)]
      .some(name=>String(name||'').trim().replace(/\s+/g,' ').toLowerCase()===key);
    if(!appears)return item;
    const oldPositions=item.character_positions||[];
    const hasPosition=oldPositions.some(x=>String(x.character||'').trim().replace(/\s+/g,' ').toLowerCase()===key);
    const character_positions=hasPosition
      ? oldPositions.map(x=>String(x.character||'').trim().replace(/\s+/g,' ').toLowerCase()===key?{...x,...p,character:target.character,position,locked:true}:x)
      : [...oldPositions,{...target,...p,character:target.character,position,locked:true}];
    const dialogue_anchors=(item.dialogue_anchors||[]).map(anchor=>String(anchor.speaker||'').trim().replace(/\s+/g,' ').toLowerCase()===key?{...anchor,position}:anchor);
    return {...item,character_positions,dialogue_anchors};
  });
  const stableScenes=stabilizeCharacterBlocking(updatedScenes);
  setData(normalizeSceneDurations({...data,scenes:stableScenes},{style,referenceImageProvided:!!referenceImage,referenceMode,characterAssets}));
  toastMsg(target.character+' blocking diperbarui di semua scene.');
}
 function syncCharacters(){if(!scene)return;const existing=scene.character_positions||[];const positions=scene.characters.map((c,i)=>existing.find(p=>p.character===c)||({character:c,position:POSITIONS[Math.min(i,4)],blocking_note:''} as CharacterPosition));updateScene({character_positions:positions})}
 async function handleReference(file:File){
  if(!file.type.startsWith('image/')){setError('Gambar acuan harus berupa JPG, PNG, WEBP, atau format gambar yang didukung browser.');return;}
  setReferenceBusy(true);setError('');
  try{
    const url=await new Promise<string>((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(String(fr.result));fr.onerror=reject;fr.readAsDataURL(file)});
    const img=await new Promise<HTMLImageElement>((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=reject;im.src=url});
    const max=1600;const scale=Math.min(1,max/Math.max(img.width,img.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas tidak tersedia.');ctx.drawImage(img,0,0,canvas.width,canvas.height);const dataUrl=canvas.toDataURL('image/jpeg',0.84);setReferenceImage({dataUrl,name:file.name,mimeType:'image/jpeg'});toastMsg('Gambar acuan siap dan akan dikirim sebagai reference image.');
  }catch(e:any){setError(e.message||'Gagal membaca gambar acuan.')}finally{setReferenceBusy(false)}
}
async function handleSceneReference(file:File){
  if(!scene)return;
  if(!file.type.startsWith('image/')){setError('Gambar acuan scene harus berupa file gambar.');return;}
  try{const url=await new Promise<string>((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(String(fr.result));fr.onerror=reject;fr.readAsDataURL(file)});const img=await new Promise<HTMLImageElement>((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=reject;im.src=url});const max=1600;const scale=Math.min(1,max/Math.max(img.width,img.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas tidak tersedia.');ctx.drawImage(img,0,0,canvas.width,canvas.height);const dataUrl=canvas.toDataURL('image/jpeg',0.84);updateScene({reference_image:{dataUrl,name:file.name,mimeType:'image/jpeg'}});toastMsg('Scene reference tersimpan. Klik Regenerate agar AI membaca gambar ini.');}catch(e:any){setError(e.message||'Gagal membaca gambar scene.')}}
 async function handlePdfUpload(file:File){
   if(file.type!=='application/pdf'&&!file.name.toLowerCase().endsWith('.pdf')){setError('Pilih file PDF.');return;}
   if(file.size>2.5*1024*1024){setError('Ukuran PDF maksimal 2.5 MB.');return;}
   setError('');
   try{const raw=await new Promise<string>((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(String(fr.result));fr.onerror=reject;fr.readAsDataURL(file)});const encoded=raw.slice(raw.indexOf(',')+1);if(!encoded)throw new Error('Isi PDF tidak terbaca.');const dataUrl='data:application/pdf;base64,'+encoded;setPdfFile({name:file.name,dataUrl,size:file.size});toastMsg('PDF siap diproses oleh Gemini.');}
   catch(e:any){setError(e.message||'Gagal membaca PDF.')}
 }
 async function handleCharacterAsset(file:File){
   if(!newCharacterName.trim()){setError('Isi nama karakter sebelum mengunggah fotonya.');return;}
   if(characterAssets.length>=5){setError('Maksimal 5 foto karakter tersimpan.');return;}
   if(!file.type.startsWith('image/')){setError('Aset karakter harus berupa file gambar.');return;}
   setAssetBusy(true);setError('');
   try{
     const url=await new Promise<string>((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(String(fr.result));fr.onerror=reject;fr.readAsDataURL(file)});
     const img=await new Promise<HTMLImageElement>((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=reject;im.src=url});
     const max=1024;const scale=Math.min(1,max/Math.max(img.width,img.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas tidak tersedia.');ctx.drawImage(img,0,0,canvas.width,canvas.height);
     const asset:CharacterAsset={id:crypto.randomUUID(),characterName:newCharacterName.trim().replace(/\s+/g,' ').slice(0,80),name:file.name.replace(/[\r\n]/g,' ').slice(0,120),dataUrl:canvas.toDataURL('image/jpeg',0.82),mimeType:'image/jpeg'};
     setCharacterAssets(items=>[...items,asset]);setNewCharacterName('');toastMsg('Foto karakter disimpan di browser.');
   }catch(e:any){setError(e.message||'Gagal membaca foto karakter.')}finally{setAssetBusy(false)}
 }
 function removeCharacterAsset(id:string){setCharacterAssets(items=>items.filter(asset=>asset.id!==id))}
function addCharacter(){if(!scene)return;const name=newCharacter.trim();if(!name)return;const chars=Array.from(new Set([...(scene.characters||[]),name]));const positions=[...(scene.character_positions||[])];if(!positions.some(p=>p.character.toLowerCase()===name.toLowerCase()))positions.push({character:name,position:'center',blocking_note:'Maintain exact character identity and this horizontal anchor.',locked:true});updateScene({characters:chars,character_positions:positions});setNewCharacter('');toastMsg(`${name} ditambahkan ke scene.`)}
function removeCharacter(name:string){if(!scene)return;updateScene({characters:(scene.characters||[]).filter(c=>c!==name),character_positions:(scene.character_positions||[]).filter(p=>p.character!==name),dialogue_anchors:(scene.dialogue_anchors||[]).filter(d=>d.speaker!==name)})}
function renameCharacterGlobally(oldName:string,newName:string){
  if(!data)return;
  const oldKey=oldName.trim().toLowerCase(), nextName=newName.trim();
  if(!oldKey||!nextName||oldKey===nextName.toLowerCase())return;
  const nextScenes=data.scenes.map(s=>{
    const has=s.characters?.some(c=>String(c).trim().toLowerCase()===oldKey)||s.character_positions?.some(p=>String(p.character).trim().toLowerCase()===oldKey)||s.dialogue_anchors?.some(d=>String(d.speaker).trim().toLowerCase()===oldKey);
    if(!has)return s;
    const characters=Array.from(new Set((s.characters||[]).map(c=>String(c).trim().toLowerCase()===oldKey?nextName:c)));
    const character_positions=(s.character_positions||[]).map(p=>String(p.character).trim().toLowerCase()===oldKey?{...p,character:nextName}:p);
    const dialogue_anchors=(s.dialogue_anchors||[]).map(d=>String(d.speaker).trim().toLowerCase()===oldKey?{...d,speaker:nextName}:d);
    const next={...s,characters,character_positions,dialogue_anchors};
    const generated=buildProductionPrompts(next,{style,referenceImageProvided:!!referenceImage,referenceMode,characterAssets},extractDialogueAnchors(next.audio||''));
    return {...next,veo_prompt:generated.video,image_prompt:generated.image,dialogue_anchors:generated.anchors};
  });
  setData({...data,scenes:nextScenes});
  toastMsg(`${oldName} → ${nextName} diperbarui di semua scene.`);
}
function renameCharacterInScene(oldName:string){
  if(!scene)return;
  const next=window.prompt(`Ganti nama karakter \"${oldName}\" menjadi:`,oldName);
  if(next&&next.trim()&&next.trim().toLowerCase()!==oldName.trim().toLowerCase())renameCharacterGlobally(oldName,next.trim());
}
function previewPrompt(kind:'video'|'image'){if(scene)setPreview({kind,scene})}
function runPrompt(kind:'video'|'image'){if(!scene)return;const prompt=kind==='video'?scene.veo_prompt:(scene.image_prompt||'');copy(prompt);toastMsg(`${kind==='video'?'Video':'Image'} prompt siap dipakai — sudah disalin.`)}
async function generateImageFromCharacter(){
  if(!scene)return;
  if(!assetsLoaded){setError('Foto Character Photo Assets masih dimuat. Tunggu sebentar lalu coba lagi.');return;}
  if(!matchingCharacterAssets.length){setError('Belum ada foto karakter tersimpan. Tambahkan foto di Character Photo Assets pada Director Controls.');return;}
  if(!scene.image_prompt?.trim()){setError('Image Prompt scene ini masih kosong.');return;}
  setGeneratedImage(prev=>prev?.sceneId===scene.id?null:prev);setImageGenerating(true);setImageError(null);setError('');
  try{
    let payload={imagePrompt:scene.image_prompt,assetMatchMode:characterAssetSelection.hasExactMatch?'exact':'general',characterAssets:matchingCharacterAssets.map(asset=>({characterName:asset.characterName,name:asset.name,dataUrl:asset.dataUrl}))};
    let requestBody=JSON.stringify(payload);
    if(new Blob([requestBody]).size>3.5*1024*1024){
      for(const [maxSide,quality] of [[768,0.72],[640,0.6]] as const){
        const compressed=await Promise.all(matchingCharacterAssets.map(asset=>compressCharacterAsset(asset,maxSide,quality)));
        payload={...payload,characterAssets:compressed.map(asset=>({characterName:asset.characterName,name:asset.name,dataUrl:asset.dataUrl}))};
        requestBody=JSON.stringify(payload);
        if(new Blob([requestBody]).size<=3.5*1024*1024)break;
      }
    }
    if(new Blob([requestBody]).size>4*1024*1024)throw new Error('Foto karakter masih terlalu besar setelah dikompres. Kurangi jumlah foto Character Photo Assets.');
    const response=await authFetch('/api/generate-image',{method:'POST',headers:{'Content-Type':'application/json'},body:requestBody});
    const result=await response.json().catch(()=>null);
    if(!response.ok){
      if(response.status===504)throw new Error('Waktu proses server habis sebelum gambar selesai. Coba lagi; kalau berulang, deployment perlu mendukung proses gambar yang lebih lama.');
      if(response.status===413)throw new Error(result?.error||'Foto karakter terlalu besar untuk dikirim. Kurangi jumlah foto atau ukuran file.');
      throw new Error(result?.error||`Server gambar membalas HTTP ${response.status} tanpa detail. Coba lagi.`);
    }
    if(typeof result?.imageDataUrl!=='string'||!/^data:image\/(?:png|jpeg|webp);base64,/i.test(result.imageDataUrl))throw new Error('Server tidak mengembalikan file gambar yang valid.');
    setGeneratedImage({sceneId:scene.id,dataUrl:result.imageDataUrl});
    toastMsg('Gambar scene berhasil dibuat dari foto karakter.');
  }catch(error:any){setImageError({sceneId:scene.id,message:error.message||'Gagal membuat gambar dari foto karakter.'})}finally{setImageGenerating(false)}
}
async function run(){setBusy(true);setError('');try{const useImageReferences=!pdfFile;const payload={script:pdfFile?'':script,title,model,pdfFile,characterAssets:useImageReferences?characterAssets:[],referenceImage:useImageReferences?referenceImage:null,options:{genre,dialogue,action,camera,style,bypassVoice:bypass,referenceImageProvided:useImageReferences&&!!referenceImage,referenceMode}};if(new Blob([JSON.stringify(payload)]).size>4*1024*1024)throw new Error('Ukuran total upload maksimal 4 MB. Kurangi ukuran PDF atau foto.');const r=await authFetch('/api/breakdown',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const j=await readSceneResponse(r);if(!r.ok)throw new Error(j.error||'Gagal');const normalizedData=normalizeSceneDurations(j.data,{style,referenceImageProvided:!!referenceImage,referenceMode,characterAssets});setData(normalizedData);setGeneratedImage(null);setSelected(0);setTab('Overview');if(j.failures?.length){setError(`Sebagian scene memakai fallback: ${j.failures.map((x:any)=>`Scene ${x.scene_number}: ${x.finishReason||x.error||'gagal'}`).join(' | ')}`)}const item:HistoryItem={id:crypto.randomUUID(),title:title.trim()||j.data?.project?.title||'Untitled Breakdown',createdAt:new Date().toISOString(),model,script:pdfFile?'':script,pdfFileName:pdfFile?.name,options:{genre,dialogue,action,camera,style,bypassVoice:bypass,referenceMode},data:normalizedData||j.data,breakdownPrompt:j.breakdown_prompt,referenceImage};const next=[item,...history].slice(0,30);setHistory(next);localStorage.setItem('flow-director-history',JSON.stringify(next));toastMsg(j.failures?.length ? `Breakdown selesai; ${j.failures.length} scene fallback. Cek detail.` : 'Breakdown selesai dan masuk History.')}catch(e:any){setError(e.message||'Gagal memproses.')}finally{setBusy(false)}}
 async function regenerateScene(){
  if(!scene||regenerating)return;
  setRegenerating(true); setError('');
  try{
     const payload={
      model,scene,previousScene:scenes[selected-1]||null,nextScene:scenes[selected+1]||null,global:data?.global||{},characterAssets,
      options:{genre,dialogue,action,camera,style,bypassVoice:bypass,referenceImageProvided:!!(scene.reference_image||referenceImage),referenceMode},referenceImage:scene.reference_image||referenceImage
     };
     if(new Blob([JSON.stringify(payload)]).size>4*1024*1024)throw new Error('Ukuran total upload maksimal 4 MB. Kurangi ukuran foto.');
     const r=await authFetch('/api/regenerate-scene',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const j=await readSceneResponse(r);
    if(!r.ok){
      const detail=[j.error,j.finishReason&&`Finish: ${j.finishReason}`,j.finishMessage].filter(Boolean).join(' · ');
      throw new Error(detail||'Gagal regenerate scene.');
    }
    if(!j.data)throw new Error('Model tidak mengembalikan scene baru.');
    setData(prev=>prev?normalizeSceneDurations({...prev,scenes:prev.scenes.map((s,i)=>i===selected?j.data:s)},{style,referenceImageProvided:!!referenceImage,referenceMode,characterAssets}):prev);
    setGeneratedImage(prev=>prev?.sceneId===scene.id?null:prev);
    toastMsg(`Scene ${String(scene.scene_number).padStart(2,'0')} berhasil diregenerate.`);
  }catch(e:any){setError(e.message||'Gagal regenerate scene.')}finally{setRegenerating(false)}
}

function toastMsg(x:string){setToast(x);setTimeout(()=>setToast(''),2200)}
 function copy(text:string){navigator.clipboard.writeText(text);toastMsg('Disalin ke clipboard.')}
 function download(){if(!data)return;const blob=new Blob([JSON.stringify({title,data,script,referenceImage,referenceMode},null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${(title||'flow-project').replace(/\s+/g,'-').toLowerCase()}.json`;a.click();URL.revokeObjectURL(a.href)}
 function loadHistory(item:HistoryItem){setTitle(item.title);setScript(item.pdfFileName?'':item.script);setPdfFile(null);setGeneratedImage(null);setData(normalizeSceneDurations(item.data,{style:item.options?.style||item.data?.project?.visual_style||style,referenceImageProvided:!!item.referenceImage,referenceMode:item.options?.referenceMode||'strict',characterAssets}));setReferenceImage(item.referenceImage||null);setReferenceMode(item.options?.referenceMode||'strict');setSelected(0);setTab('Overview');setShowHistory(false);toastMsg('Breakdown history dimuat.')}
 function deleteHistory(id:string){const next=history.filter(x=>x.id!==id);setHistory(next);localStorage.setItem('flow-director-history',JSON.stringify(next))}
 function newProject(){setData(null);setPdfFile(null);setReferenceImage(null);setReferenceMode('strict');setSelected(0);setScript('');setTitle('Untitled Flow Project');setTab('Overview');localStorage.removeItem('flow-director-project')}
 if(authLoading)return <main className="auth-shell"><div className="auth-card"><div className="brand-mark">{APP_LOGO_TEXT||APP_LOGO_EMOJI}</div><h1>Loading Studio…</h1><p>Memeriksa sesi dan memuat API key terenkripsi.</p></div></main>;
 if(!user)return <main className="auth-shell"><div className="auth-card"><div className="brand-mark">{APP_LOGO_TEXT||APP_LOGO_EMOJI}</div><h1>Login diperlukan</h1><p>Sesi belum aktif.</p><button className="btn primary auth-submit" onClick={()=>window.location.href='/login'}>GO TO LOGIN</button></div></main>;
 if(profile && !profile.approved && !isAdmin)return <main className="auth-shell"><div className="auth-card"><div className="brand-mark">{APP_LOGO_TEXT||APP_LOGO_EMOJI}</div><div className="eyebrow">ACCOUNT PENDING</div><h1>Menunggu persetujuan</h1><p>Akun <b>{profile.username}</b> sudah terdaftar. Admin perlu menerima akun ini sebelum studio dapat digunakan.</p><button className="btn" onClick={async()=>{await createClient().auth.signOut();window.location.href='/login'}}>Logout</button></div></main>;
 return <div className="app">
  <header className="topbar"><div className="brand"><div className="logo">{APP_LOGO_TEXT||APP_LOGO_EMOJI}</div><div><strong>{APP_NAME}</strong><span>Script Breakdown Studio</span></div></div><div className="top-actions"><span className="pill">{model}</span><span className="pill">{user?.email||profile?.username||'user'}</span>{isAdmin&&<button className="btn" onClick={()=>window.location.href='/admin'}>⚙ Admin</button>}<button className="btn" onClick={()=>setShowHistory(true)}>🕘 History ({history.length})</button><button className="btn" onClick={newProject}>＋ New</button><button className="btn" onClick={async()=>{await createClient().auth.signOut();window.location.href='/login'}}>Logout</button></div></header>
  <main className="shell">
   <aside className="panel side"><div className="panel-head"><div><div className="eyebrow">Project</div><h3>Director Controls</h3></div><span className="status"><i className="dot"/> Ready</span></div><div className="side-content">
    <div className="field"><label>BREAKDOWN TITLE</label><input className="input" value={title} onChange={e=>setTitle(e.target.value)} placeholder="Contoh: Anton — Finding Happiness"/></div>
    <div className="field"><label>GEMINI API KEY — GOOGLE AI STUDIO</label><input className="input" type="password" disabled={apiKeySaving} value={apiKey} onChange={e=>{setError('' );setApiKey(e.target.value)}} placeholder={apiKeySaved ? "••••••••  ·  Tempel key baru untuk mengganti" : "Paste Gemini API key dari Google AI Studio…"}/><button className="btn" onClick={saveApiKey} disabled={!apiKeyLoaded || !apiKey.trim() || apiKeySaving}>Simpan key</button><div className="footer-note" style={{padding:'7px 0 0',border:0}}>{apiKeySaving?'⏳ Menyimpan terenkripsi…':apiKey.trim()?'Klik Simpan key untuk memakai key ini.':apiKeyManagedByServer?'✓ Menggunakan API key server.':apiKeySaved?'✓ Gemini API key tersimpan terenkripsi di server.':'Buat Gemini API key di Google AI Studio lalu masukkan di sini.'}</div></div>
    <div className="field reference-card"><label>MASTER REFERENCE IMAGE</label><div className="reference-upload">{referenceImage?<><img src={referenceImage.dataUrl} alt="Reference"/><div className="reference-meta"><b>{referenceImage.name}</b><span>AI akan membaca karakter, wardrobe, wajah, properti, dan layout sebagai sumber acuan.</span><button className="btn danger" onClick={()=>setReferenceImage(null)}>Remove Reference</button></div></>:<label className="upload-drop"><input type="file" accept="image/*" onChange={e=>e.target.files?.[0]&&handleReference(e.target.files[0])} hidden/><b>{referenceBusy?'⏳ Memproses…':'＋ Upload gambar acuan'}</b><span>JPG / PNG / WEBP · dikompresi otomatis</span></label>}</div><div className="footer-note" style={{padding:'7px 0 0',border:0}}>Reference image dipakai sebagai visual source-of-truth. AI diarahkan menjaga identitas dan layout semaksimal mungkin; hasil generatif tetap tidak bisa dijamin 100% identik.</div><div className="field" style={{marginTop:9,marginBottom:0}}><label>REFERENCE MODE</label><select className="select" value={referenceMode} onChange={e=>setReferenceMode(e.target.value as 'strict'|'rebuild')}><option value="strict">Strict Lock — preserve character + set</option><option value="rebuild">Rebuild from Reference — adapt scene to reference</option></select></div></div>
    <div className="field reference-card"><label>CHARACTER PHOTO ASSETS ({characterAssets.length}/5)</label><div className="row"><input className="input" value={newCharacterName} onChange={e=>setNewCharacterName(e.target.value)} placeholder="Nama karakter, mis. Raka"/><label className="btn"><input type="file" accept="image/*" hidden disabled={assetBusy||characterAssets.length>=5} onChange={e=>{if(e.target.files?.[0])handleCharacterAsset(e.target.files[0]);e.target.value=''}}/>{assetBusy?'⏳ Memproses…':'＋ Upload Foto'}</label></div><div className="reference-asset-list">{characterAssets.map(asset=><div className="reference-mini" key={asset.id}><img src={asset.dataUrl} alt={asset.characterName}/><div><b>{asset.characterName}</b><span>{asset.name}</span></div><button className="btn danger" onClick={()=>removeCharacterAsset(asset.id)}>Remove</button></div>)}</div><div className="footer-note" style={{padding:'7px 0 0',border:0}}>Foto disimpan di browser ini dan dikirim ke Gemini saat breakdown. Untuk Flow/Veo, unggah foto yang sama di generator agar bisa dipakai sebagai referensi visual.</div></div><div className="field"><label>AI MODEL</label><select className="select" value={model} onChange={e=>setModel(e.target.value)}>{TEXT_MODELS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></div>
    <div className="field"><label>VISUAL GENRE</label><select className="select" value={genre} onChange={e=>setGenre(e.target.value)}><option>Cinematic realism</option><option>Commercial</option><option>Documentary</option><option>Anime-inspired</option><option>Stylized 3D</option></select></div>
    <div className="row"><div className="field"><label>DIALOGUE</label><select className="select" value={dialogue} onChange={e=>setDialogue(e.target.value)}><option>Natural dialogue</option><option>Voice-over</option><option>Silent visual</option></select></div><div className="field"><label>ACTION</label><select className="select" value={action} onChange={e=>setAction(e.target.value)}><option>Naturalistic</option><option>Energetic</option><option>Minimal</option></select></div></div>
    <div className="field"><label>CAMERA LANGUAGE</label><select className="select" value={camera} onChange={e=>setCamera(e.target.value)}><option>Cinematic controlled</option><option>Handheld documentary</option><option>Dynamic commercial</option><option>Static composed</option></select></div>
    <div className="field"><label>GLOBAL STYLE</label><select className="select" value={style} onChange={e=>setStyle(e.target.value)}><option>Cinematic realism</option><option>Soft natural light</option><option>High contrast film</option><option>Clean studio</option></select></div>
    <label className="check" style={{display:'flex',gap:8,alignItems:'center',marginBottom:12}}><input type="checkbox" checked={bypass} onChange={e=>setBypass(e.target.checked)}/> Bypass voice global</label>
    <button className="btn primary" style={{width:'100%',padding:12}} disabled={busy || apiKeySaving || !!apiKey.trim()} onClick={run}>{busy?'⏳ ANALYZING PIPELINE…':'🚀 EXECUTE BREAKDOWN'}</button>{error&&<div className="error">{error}</div>}
   </div></aside>
   <section className="panel main"><div className="hero"><div><div className="eyebrow">Input → AI Breakdown → Shot Pipeline</div><h1>Bedah Naskah</h1><p>Paste pipeline <b>SCENE → VISUAL → AUDIO</b>. Sistem menjaga urutan, visual, dan dialog asli, lalu membatasi setiap prompt video maksimal 8 detik.</p></div><div className="hero-actions"><button className="btn" onClick={()=>setScript(starter)}>Load demo</button><button className="btn" onClick={download} disabled={!data}>Export JSON</button></div></div>
    <div className="stats"><div className="stat"><b>{scenes.length}</b><span>SHOTS / SCENES</span></div><div className="stat"><b>{duration.toFixed(1)}s</b><span>EST. DURATION</span></div><div className="stat"><b>{data?.project?.genre||'—'}</b><span>GENRE</span></div><div className="stat"><b>{data?Math.round((scenes.reduce((a,s)=>a+s.confidence,0)/Math.max(1,scenes.length))*100)+'%':'—'}</b><span>AI CONFIDENCE</span></div></div>
    <div className="pipeline"><div className="field"><label>ORIGINAL AV SCRIPT / PIPELINE INPUT</label><div className="detail-section" style={{marginBottom:12}}><label>UPLOAD SCRIPT PDF</label><div className="reference-upload">{pdfFile?<div className="reference-mini"><div><b>{pdfFile.name}</b><span>{(pdfFile.size/1024/1024).toFixed(1)} MB · PDF dipakai sebagai sumber utama</span></div><button className="btn danger" onClick={()=>setPdfFile(null)}>Remove PDF</button></div>:<label className="upload-drop"><input type="file" accept="application/pdf,.pdf" onChange={e=>e.target.files?.[0]&&handlePdfUpload(e.target.files[0])} hidden/><b>＋ Upload naskah PDF</b><span>Maksimal 2.5 MB · PDF dikirim ke Gemini saat breakdown</span></label>}</div><div className="footer-note" style={{padding:"7px 0 0",border:0}}>Jika PDF terpilih, PDF menjadi sumber breakdown dan teks di bawah diabaikan. Foto dan master reference tetap tersimpan; Character Photo Assets otomatis dipakai saat Generate Image.</div></div><textarea className="textarea pipeline-input" value={script} onChange={e=>setScript(e.target.value)} placeholder="SCENE 1 (8 detik) VISUAL: ... | AUDIO: ..."/></div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',margin:'15px 0 9px'}}><div><div className="eyebrow">Editor Shot Pipeline</div><strong style={{fontSize:13}}>{scenes.length?`${scenes.length} production shots generated`:'Belum ada breakdown'}</strong></div><div className="tagrow"><span className="tag">Continuity</span><span className="tag">Veo-ready</span><span className="tag">Character blocking</span></div></div>
      <div className="scene-list">{scenes.length?scenes.map((s,i)=><div key={s.id} className={'scene '+(i===selected?'active':'')}><div className="scene-head"><button className="scene-num" onClick={()=>setSelected(i)}>{String(i+1).padStart(2,'0')}</button><div className="scene-title" onClick={()=>setSelected(i)}><b>{s.title}</b><span>{s.shot_type} · {s.duration_seconds}s · {Math.round(s.confidence*100)}% confidence</span></div><div style={{display:'flex',gap:6}}><button className="btn ghost" onClick={()=>previewPrompt('video')}>Preview Video</button><button className="btn ghost" onClick={()=>previewPrompt('image')}>Preview Image</button>{i===selected&&<button className="btn" onClick={regenerateScene} disabled={regenerating}>{regenerating?'⏳ Regenerating…':'↻ Regenerate Scene'}</button>}</div></div>{i===selected&&<div className="scene-body"><div className="shot-card"><h4>Visual</h4><p>{s.visual}</p></div><div className="shot-card"><h4>Audio</h4><p>{s.audio}</p></div><div className="shot-card"><h4>Camera</h4><p>{s.camera}</p></div><div className="shot-card"><h4>Blocking</h4><p>{(s.character_positions||[]).map(p=>`${p.character}: ${p.position}`).join(' · ')||'Belum ada posisi'}</p></div></div>}</div>):<div className="empty">Belum ada shot. Masukkan naskah lalu klik <b>Execute Breakdown</b>.</div>}</div>
    </div>
   </section>
   <aside className="panel right"><div className="panel-head"><div><div className="eyebrow">Inspector</div><h3>Scene Director</h3></div><span className="pill">{scene?`SCENE ${String(selected+1).padStart(2,'0')}`:'—'}</span></div><div className="right-content">{scene?<><div className="tabs">{['Overview','Blocking','Veo Prompt','Image Prompt','Continuity','Source'].map(t=><button key={t} className={'tab '+(tab===t?'active':'')} onClick={()=>setTab(t)}>{t}</button>)}</div><h2 className="detail-title">{scene.title}</h2><div className="detail-sub">{scene.location} · {scene.time_of_day} · {scene.lighting}</div>
      {tab==='Overview'&&<><div className="detail-section"><label>CHARACTERS</label><div className="tagrow">{scene.characters.map(c=><span className="tag" key={c}>{c}</span>)}</div></div><div className="detail-section"><label>VISUAL</label><textarea className="textarea smalltextarea" value={scene.visual} onChange={e=>updateScene({visual:e.target.value})}/></div><div className="detail-section"><label>AUDIO</label><textarea className="textarea smalltextarea" value={scene.audio} onChange={e=>updateScene({audio:e.target.value})}/></div><div className="detail-section"><label>DIALOGUE / SPEAKER ANCHORS</label><div className="blocking-help">Setiap pembicara harus jelas: siapa, posisi di frame, dialog exact, dan aksi saat berbicara.</div>{(scene.dialogue_anchors||[]).map((d,i)=><div className="blocking-row" key={`${d.speaker}-${i}`}><div className="blocking-character"><b>{d.speaker}</b><span>{d.dialogue||'No exact line captured'}</span></div><span className="tag">🔒 {d.position} · follows global character blocking</span><input className="input" value={d.speaking_action} onChange={e=>{const a=[...(scene.dialogue_anchors||[])];a[i]={...a[i],speaking_action:e.target.value};updateScene({dialogue_anchors:a})}} placeholder="What is the speaker doing while speaking?"/></div>)}</div><div className="detail-section"><label>SCENE ACTIONS</label><button className="btn primary" style={{width:'100%'}} onClick={regenerateScene} disabled={regenerating}>{regenerating?'⏳ REGENERATING…':'↻ REGENERATE SCENE ONLY'}</button></div><div className="detail-section"><label>MOOD / SHOT</label><div className="checks"><div className="check on">Mood: {scene.mood}</div><div className="check on">Shot: {scene.shot_type}</div></div></div></>}
      {tab==='Blocking'&&<><div className="detail-section"><label>CHARACTER POSITION / BLOCKING LOCK</label><div className="blocking-help">Karakter dideteksi AI dari VISUAL + AUDIO saat breakdown. Pilih satu anchor per karakter; perubahan posisi di sini diterapkan ke semua scene tempat karakter itu muncul. Regenerate dan posisi dialog mengikuti global lock ini. Rename akan memperbarui nama karakter, posisi, speaker, dialog anchor, dan prompt di semua scene yang memakai karakter tersebut. Pilihan: <b>far left · mid left · center · mid right · far right</b>.</div>{(scene.character_positions||[]).map((p,i)=><div className="blocking-row blocking-row-lock" key={`${p.character}-${i}`}><div className="blocking-character"><b>{p.character}</b><span>{p.locked!==false?'🔒 POSITION LOCKED':'Position editable'}</span></div><select className="select" value={p.position} onChange={e=>updatePosition(i,{position:e.target.value as CharacterPosition['position']})}>{POSITIONS.map(x=><option key={x}>{x}</option>)}</select><input className="input" value={p.blocking_note} onChange={e=>updatePosition(i,{blocking_note:e.target.value})} placeholder="Blocking note…"/><span className="btn lock-on">🔒 LOCKED IN ALL SCENES</span><button className="btn" onClick={()=>renameCharacterInScene(p.character)}>✎ Rename</button><button className="btn danger" onClick={()=>removeCharacter(p.character)}>×</button></div>)}<div className="add-character"><input className="input" value={newCharacter} onChange={e=>setNewCharacter(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addCharacter()} placeholder="Nama karakter baru…"/><button className="btn primary" onClick={addCharacter}>＋ Add Character</button><button className="btn" onClick={syncCharacters}>↻ Sync</button></div></div><div className="position-map"><span>FAR LEFT</span><span>MID LEFT</span><span>CENTER</span><span>MID RIGHT</span><span>FAR RIGHT</span></div><p style={{fontSize:11,color:'var(--muted)',margin:'8px 0'}}>Setiap karakter yang muncul bersama mendapat posisi berbeda; karakter yang sama mempertahankan posisinya di semua scene.</p><div className="reference-mini">{referenceImage?<><img src={referenceImage.dataUrl} alt="Reference"/><div><b>Reference image aktif</b><span>Character + background lock akan dimasukkan ke prompt.</span></div></>:<div><b>Belum ada reference image</b><span>Upload dari Director Controls untuk meningkatkan konsistensi.</span></div>}</div></>}
      {tab==='Veo Prompt'&&<><div className="preview-actions"><button className="btn primary" onClick={()=>previewPrompt('video')}>👁 Preview Video Prompt</button><button className="btn" onClick={()=>runPrompt('video')}>▶ Prepare / Run Prompt</button><button className="btn" onClick={regenerateScene} disabled={regenerating}>{regenerating?'⏳ REGENERATING…':'↻ Regenerate Scene'}</button></div><div className="detail-section"><label>VIDEO / FLOW PROMPT</label><textarea className="textarea" style={{minHeight:380}} value={scene.veo_prompt} onChange={e=>updateScene({veo_prompt:e.target.value})}/></div><button className="btn purple" style={{width:'100%',marginBottom:10}} onClick={()=>copy(scene.veo_prompt)}>Copy Video Prompt</button><div className="detail-section"><label>NEGATIVE PROMPT</label><textarea className="textarea smalltextarea" value={scene.negative_prompt} onChange={e=>updateScene({negative_prompt:e.target.value})}/></div></>}
      {tab==='Image Prompt'&&<><div className="preview-actions"><button className="btn primary" onClick={()=>previewPrompt('image')}>👁 Preview Image Prompt</button><button className="btn" onClick={()=>runPrompt('image')}>▶ Prepare / Run Prompt</button></div><div className="detail-section"><label>IMAGE / REFERENCE PROMPT</label><div className="blocking-help">Prompt ini dipakai untuk membuat gambar scene. Foto di Character Photo Assets akan dipakai otomatis tanpa upload ulang.</div><div className="blocking-help">Model gambar: {IMAGE_MODEL.label}</div><div className="blocking-help">{!assetsLoaded?'Memuat foto karakter tersimpan…':matchingCharacterAssets.length?(characterAssetSelection.hasExactMatch?'Foto karakter aktif: '+matchingCharacterAssets.map(asset=>asset.characterName).join(', ')+'.':'Nama foto tidak sama persis dengan karakter scene; foto Character Photo Assets yang tersimpan akan dipakai sebagai referensi umum.'):'Belum ada foto tersimpan. Tambahkan foto di Character Photo Assets pada Director Controls.'}</div><textarea className="textarea" style={{minHeight:360}} value={scene.image_prompt||''} onChange={e=>{setGeneratedImage(prev=>prev?.sceneId===scene.id?null:prev);setImageError(null);updateScene({image_prompt:e.target.value})}}/></div><div className="preview-actions"><button className="btn purple" onClick={()=>copy(scene.image_prompt||'')}>Copy Image Prompt</button><button className="btn primary" onClick={generateImageFromCharacter} disabled={imageGenerating||!assetsLoaded||!matchingCharacterAssets.length}>{imageGenerating?'⏳ GENERATING IMAGE…':'✦ Generate dengan '+IMAGE_MODEL.label}</button></div><div className="detail-section"><label>GENERATED IMAGE RESULT</label>{imageError?.sceneId===scene.id?<div className="error" role="alert">{imageError.message}</div>:generatedImage?.sceneId===scene.id?<><img src={generatedImage.dataUrl} alt={'Generated image for '+scene.title} style={{display:'block',width:'100%',height:'auto',borderRadius:12,border:'1px solid var(--line)'}}/><a className="btn primary" style={{display:'inline-flex',marginTop:10,textDecoration:'none'}} href={generatedImage.dataUrl} download={'scene-'+String(scene.scene_number).padStart(2,'0')+'-image.'+(generatedImage.dataUrl.match(/^data:image\/(png|jpeg|webp);/i)?.[1]||'png')}>⬇ Download Image</a><div className="footer-note" style={{padding:'8px 0 0',border:0}}>Gambar ini hanya ada di sesi browser ini. Unduh gambar untuk menyimpannya.</div></>:<div className="empty" style={{padding:20,fontSize:11}}>{imageGenerating?'Gambar sedang dibuat…':'Hasil gambar dari foto karakter akan tampil di sini.'}</div>}</div></>}{tab==='Continuity'&&<><div className="detail-section"><label>FROM PREVIOUS SHOT</label><div className="detail-box">{scene.continuity_from_previous||'No explicit dependency.'}</div></div><div className="detail-section"><label>GLOBAL STYLE BIBLE</label><div className="detail-box">{data?.global?.style_bible}</div></div><div className="detail-section"><label>CONTINUITY RULES</label><div className="tagrow">{(data?.global?.continuity_rules||[]).map((x:string)=><span className="tag" key={x}>{x}</span>)}</div></div></>}
      {tab==='Source'&&<><div className="detail-section"><label>SCENE REFERENCE IMAGE</label><div className="reference-mini">{scene.reference_image?<><img src={scene.reference_image.dataUrl} alt="Scene reference"/><div><b>{scene.reference_image.name}</b><span>Override reference aktif untuk scene ini.</span></div><button className="btn danger" onClick={()=>updateScene({reference_image:null})}>Remove</button></>:<><div><b>Gunakan master reference atau upload override.</b><span>Scene reference akan diprioritaskan saat regenerate.</span></div><label className="btn"><input type="file" accept="image/*" hidden onChange={e=>e.target.files?.[0]&&handleSceneReference(e.target.files[0])}/>＋ Upload Scene Reference</label></>}</div></div><div className="detail-section"><label>ORIGINAL SOURCE</label><div className="detail-box">{scene.source_text}</div></div><div className="detail-section"><label>EDITABLE METADATA</label><div className="blocking-help">Durasi tiap prompt maksimal {MAX_SCENE_DURATION_SECONDS} detik. Dialog dan isi naskah asli tetap dipertahankan.</div><div className="row"><input className="input" type="number" min={1} max={MAX_SCENE_DURATION_SECONDS} step={0.5} value={scene.duration_seconds} onChange={e=>updateScene({duration_seconds:fitSceneDuration(e.target.value,scene.audio)})}/><input className="input" value={scene.shot_type} onChange={e=>updateScene({shot_type:e.target.value})}/></div></div></>}
    </>:<div className="empty">Pilih sebuah shot untuk membuka inspector.</div>}</div><div className="footer-note">Tip: edit posisi karakter dan prompt per-shot tanpa breakdown ulang. API key tersimpan terenkripsi di server; project/history lokal di browser untuk draft cepat.</div></aside>
  </main>
  {preview&&<div className="modal-backdrop" onClick={()=>setPreview(null)}><div className="preview-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><div className="eyebrow">Prompt Preview</div><h2>{preview.kind==='video'?'Video / Flow Prompt':'Image / Reference Prompt'} · Scene {String(preview.scene.scene_number).padStart(2,'0')}</h2></div><button className="btn" onClick={()=>setPreview(null)}>✕</button></div><div className="preview-grid"><div className="preview-reference">{(preview.scene.reference_image||referenceImage)?<><img src={(preview.scene.reference_image||referenceImage)!.dataUrl} alt="Reference preview"/><span>{preview.scene.reference_image?'Scene override reference':'Master reference'}</span></>:<div className="empty">No reference image uploaded.</div>}<div className="preview-locks"><b>Director locks</b><span>{(preview.scene.character_positions||[]).filter(p=>p.locked!==false).length} position locks</span><span>{(preview.scene.reference_image||referenceImage)?'Reference identity + environment lock ON':'Reference lock OFF'}</span></div></div><div className="preview-prompt"><textarea className="textarea" value={preview.kind==='video'?preview.scene.veo_prompt:(preview.scene.image_prompt||'')} onChange={e=>{const key=preview.kind==='video'?'veo_prompt':'image_prompt';setData(prev=>prev?{...prev,scenes:prev.scenes.map(s=>s.id===preview.scene.id?{...s,[key]:e.target.value}:s)}:prev);setPreview(prev=>prev?{...prev,scene:{...prev.scene,[key]:e.target.value}}:prev)}}/><div className="preview-actions"><button className="btn purple" onClick={()=>copy(preview.kind==='video'?preview.scene.veo_prompt:(preview.scene.image_prompt||''))}>Copy</button><button className="btn primary" onClick={()=>runPrompt(preview.kind)}>▶ Prepare / Run Prompt</button><button className="btn" onClick={()=>setPreview(null)}>Back to Editor</button></div></div></div><div className="footer-note">Preview ini adalah tahap review. Tombol Prepare / Run menyalin prompt final agar lu bisa menjalankannya di generator yang lu gunakan. Integrasi eksekusi langsung ke Flow/Veo membutuhkan endpoint/API generator yang sesuai.</div></div></div>}
  {showHistory&&<div className="modal-backdrop" onClick={()=>setShowHistory(false)}><div className="history-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><div className="eyebrow">Local browser history</div><h2>Breakdown History & Prompt</h2></div><button className="btn" onClick={()=>setShowHistory(false)}>✕</button></div>{history.length?<div className="history-list">{history.map(item=><div className="history-item" key={item.id}><div className="history-main"><b>{item.title}</b><span>{new Date(item.createdAt).toLocaleString()} · {item.model} · {item.data?.scenes?.length||0} scenes</span><small>{item.pdfFileName?'PDF: '+item.pdfFileName:item.script.slice(0,220)+(item.script.length>220?'…':'')}</small></div><div className="history-actions"><button className="btn primary" onClick={()=>loadHistory(item)}>Load</button><button className="btn" onClick={()=>copy(item.breakdownPrompt||item.data?.scenes?.[0]?.veo_prompt||'')}>Copy Prompt</button><button className="btn danger" onClick={()=>deleteHistory(item.id)}>Delete</button></div></div>)}</div>:<div className="empty">Belum ada history. Setiap Execute Breakdown akan otomatis membuat snapshot di sini.</div>}<div className="footer-note">History draft disimpan lokal di browser, maksimal 30 breakdown terakhir. API key disimpan terenkripsi di server.</div></div></div>}
  {toast&&<div className="toast">✓ {toast}</div>}
 </div>
}
