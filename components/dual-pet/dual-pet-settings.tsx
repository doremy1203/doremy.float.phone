"use client";

/* Sprites are canvas data URLs; next/image cannot optimise them. */
/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useState } from "react";
import { Toggle } from "@/components/ui/form";
import { loadDualPetSettings, saveDualPetSettings, subscribeDualPetSettings, PET_PART_LIMITS, resolveRoleLook, patchRoleLook, type DualPetSettings, type PetParts, type PetColors, type PetLookPreset } from "@/lib/dual-pet-settings";
import { useWardrobeOutfitReader, withPetOutfitColors, type PetOutfitColors } from "@/lib/wardrobe/pet-outfit-sync";
import { loadCustomActionCgs, saveCustomActionCgs, subscribeCustomActionCgs, fileToActionCg, type CustomActionCgs, type CustomActionKey } from "@/lib/dual-pet-custom";
import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import { MOOD_IDLE_DECAY, resolvePetCharacterId, settlePetMood } from "@/lib/dual-pet-mood";
import { PET_LINE_GROUPS, loadPetLines, normalizePetLineList, resetPetLines, savePetLines, subscribePetLines, type PetLineCategory, type PetLines } from "@/lib/dual-pet-lines";
import type { GeneratedPetLines } from "@/lib/dual-pet-lines-ai";
type PartKey=keyof PetParts;
const LABELS:Record<PartKey,string>={hair:"发型",features:"五官",clothing:"服装",accessory:"配饰"};
const COLOR_LABELS: Record<keyof PetColors,string> = { skin:"皮肤", hair:"头发", eyes:"眼睛", outfitMain:"衣服主色", outfitSecondary:"衣服副色", outfitAccent:"衣服点缀", outfitExtra:"衣服第四色", hairAccessory:"发饰", prop:"道具颜色" };
const COLOR_RECOMMENDATIONS: Record<keyof PetColors, string[]> = {
 skin:["#FBE4D8","#F2D2BE","#E8BFA4","#D69B7C","#A96F55","#704936"],
 hair:["#29252B","#49352F","#76513E","#A87552","#D6B88D","#E7E0D4","#A9A9B5","#C77D9A","#7895B8","#75628F"],
 eyes:["#332B29","#694A37","#8A6548","#557B69","#527A9B","#777C91","#85699B","#B56F78"],
 outfitMain:["#F5EBDD","#DDE8F4","#DDEADF","#EBD9E8","#E9D4C8","#39465F","#7A8FA8","#B96F83"],
 outfitSecondary:["#FFFFFF","#F3E8DD","#DCE4EC","#D7E4D9","#E7DDF0","#B9C6D5","#7A8292"],
 outfitAccent:["#D77F9E","#C9798E","#D5A24C","#7C8FB5","#8DA88B","#9A6D91","#B96B55"],
 outfitExtra:["#F0C36A","#D5A24C","#9BB7A2","#A9A0C5","#D7A9B8","#8A9AA8"],
 hairAccessory:["#E7C6D8","#D5A24C","#C9798E","#8DA88B","#8EA8C7","#B7A0C9"],
 prop:["#9AA0AA","#8B7566","#D5A24C","#7C8FB5","#8DA88B","#B77D91"]
};
const OUTFIT_RECOMMENDATIONS = [
 {name:"奶油学院",colors:{outfitMain:"#F1E5D2",outfitSecondary:"#FFF9EF",outfitAccent:"#8C6570",outfitExtra:"#C9A66B"}},
 {name:"雾蓝海盐",colors:{outfitMain:"#AFC5D8",outfitSecondary:"#EAF0F3",outfitAccent:"#526D86",outfitExtra:"#D6B78C"}},
 {name:"樱桃奶霜",colors:{outfitMain:"#D99AA8",outfitSecondary:"#F8E9E7",outfitAccent:"#873F55",outfitExtra:"#E7C47B"}},
 {name:"森林茶会",colors:{outfitMain:"#829985",outfitSecondary:"#E8E9D9",outfitAccent:"#465D50",outfitExtra:"#C6A16B"}},
 {name:"暮紫月光",colors:{outfitMain:"#A99ABF",outfitSecondary:"#EEEAF4",outfitAccent:"#625477",outfitExtra:"#D8B7C5"}},
 {name:"焦糖可可",colors:{outfitMain:"#B9825F",outfitSecondary:"#F0DDC5",outfitAccent:"#65483B",outfitExtra:"#D5B16E"}},
 {name:"黑白红",colors:{outfitMain:"#34343B",outfitSecondary:"#F4F1EC",outfitAccent:"#B84F59",outfitExtra:"#B9A6A0"}},
 {name:"薄荷汽水",colors:{outfitMain:"#9BCFC1",outfitSecondary:"#F2F5E9",outfitAccent:"#4E8D83",outfitExtra:"#F0C77C"}}
] as const;
const OUTFIT_SLOT_OF:Partial<Record<keyof PetColors,keyof PetOutfitColors>>={outfitMain:"main",outfitSecondary:"secondary",outfitAccent:"accent",outfitExtra:"extra"};
function PersonParts({target,roleTargetId,settings,update}:{target:"user"|"role";roleTargetId?:string;settings:DualPetSettings;update:(p:Partial<DualPetSettings>)=>void}){
 const resolvedRole = target==="role" ? resolveRoleLook(settings, roleTargetId && roleTargetId!=="__default__" ? roleTargetId : null) : null;
 const parts=target==="user"?settings.userParts:resolvedRole!.parts,colors=target==="user"?settings.userColors:resolvedRole!.colors;
 const roleWardrobeId = roleTargetId && roleTargetId!=="__default__" ? roleTargetId : resolvePetCharacterId(settings.roleCharacterId);
 const readOutfitColors=useWardrobeOutfitReader();
 const worn=useMemo<PetOutfitColors|null>(()=>settings.followWardrobeOutfit?readOutfitColors(target==="user"?"__user__":roleWardrobeId):null,[settings.followWardrobeOutfit,roleWardrobeId,target,readOutfitColors]);
 const wornColor=(k:keyof PetColors)=>{const slot=OUTFIT_SLOT_OF[k];return slot?worn?.[slot]:undefined;};
 const shownColors=useMemo(()=>withPetOutfitColors(colors,worn),[colors,worn]);
 const shown=(k:keyof PetColors)=>shownColors[k];
 const [activeColor,setActiveColor]=useState<keyof PetColors|null>(null);
 const [hexDraft,setHexDraft]=useState("#76566D");
 const patchLook=(patch:Partial<PetLookPreset>)=>update(patchRoleLook(settings, roleTargetId, patch));
 const patch=(k:PartKey,v:string)=>{ if(target==="user") update({userParts:{...settings.userParts,[k]:v}}); else patchLook({parts:{...parts,[k]:v}}); };
 const patchColor=(k:keyof PetColors,v:string)=>{ if(target==="user") update({userColors:{...settings.userColors,[k]:v}}); else patchLook({colors:{...colors,[k]:v}}); };
 const openColor=(k:keyof PetColors)=>{setHexDraft(colors[k]);setActiveColor(activeColor===k?null:k);};
 const saveSwatch=()=>{const value=hexDraft.trim();if(/^#[0-9a-f]{6}$/i.test(value)){update({customColorSwatches:[...new Set([...settings.customColorSwatches,value.toLowerCase()])].slice(-48)});patchColor(activeColor!,value.toLowerCase());}};
 const roleTargetName = roleTargetId && roleTargetId!=="__default__" ? loadCharacters().find(c=>c.id===roleTargetId)?.name || "角色" : "默认形象";
 return <div style={{display:"grid",gap:10,padding:12,border:"1px solid var(--c-border,#e5dce6)",borderRadius:16}}>
  <div className="card-featured-label">{target==="user"?"我的小人":`角色小人 · ${roleTargetName}`}</div>
  {worn&&<div className="card-featured-desc">衣服的四个颜色今天跟着衣橱里的穿搭。想手动定色，先关掉「衣服颜色跟随衣橱穿搭」。</div>}
  {(Object.keys(LABELS) as PartKey[]).map(k=><label key={k} style={{display:"grid",gap:4}}><span className="card-featured-label">{LABELS[k]}</span><select className="input" value={parts[k]} onChange={e=>patch(k,e.target.value)}>{k==="accessory"&&<option value="00">无</option>}{Array.from({length:PET_PART_LIMITS[k]},(_,i)=>String(i+1).padStart(2,"0")).map(id=><option key={id} value={id}>{LABELS[k]} {id}</option>)}</select></label>)}
  <div style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:8}}>
   {(Object.keys(COLOR_LABELS) as (keyof PetColors)[]).map(k=><div key={k} style={{display:"grid",gap:5,position:"relative",gridColumn:activeColor===k?"1 / -1":undefined,minWidth:0}}>
    <span className="card-featured-label">{COLOR_LABELS[k]}{wornColor(k)&&<span style={{marginLeft:6,color:"#c2678f"}}>· 今日穿搭</span>}</span>
    <button type="button" aria-label={`选择${COLOR_LABELS[k]}颜色`} aria-expanded={activeColor===k} onClick={()=>openColor(k)} style={{width:"100%",height:36,border:"1px solid #ded3df",borderRadius:10,background:shown(k),cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"space-between",padding:"0 9px",color:["#29252B","#332B29","#39465F","#49352F"].includes(shown(k).toUpperCase())?"#fff":"#55485a",fontSize:11,textShadow:"0 1px 2px #ffffff88"}}><span>{shown(k).toUpperCase()}</span><span>▾</span></button>
    {activeColor===k&&<div style={{gridColumn:"1 / -1",display:"grid",gap:8,padding:10,border:"1px solid #e5d9e6",borderRadius:12,background:"#fffafd",boxShadow:"0 8px 24px #34213a18",zIndex:3}}>
     <div className="card-featured-label">{COLOR_LABELS[k]} · 推荐色卡</div>
     <div style={{display:"grid",gridTemplateColumns:"repeat(6,minmax(0,1fr))",gap:6}}>
      {COLOR_RECOMMENDATIONS[k].map(color=><button key={color} type="button" aria-label={color} title={color} onClick={()=>{patchColor(k,color);setHexDraft(color);setActiveColor(null);}} style={{height:28,borderRadius:8,border:shown(k).toLowerCase()===color.toLowerCase()?"2px solid #6d5576":"1px solid #d9ced9",background:color}}/>)}
     </div>
     {(k==="outfitMain"||k==="outfitSecondary"||k==="outfitAccent"||k==="outfitExtra")&&<div style={{display:"grid",gap:7}}>
      <div className="card-featured-label">服装推荐配色 · 一键搭配</div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:7}}>
       {OUTFIT_RECOMMENDATIONS.map(preset=><button key={preset.name} type="button" onClick={()=>{const next={...colors,...preset.colors}; if(target==="user") update({userColors:next}); else patchLook({colors:next}); setActiveColor(null);}} style={{display:"grid",gap:6,padding:8,textAlign:"left",border:"1px solid #e4d8e5",borderRadius:11,background:"#fff",cursor:"pointer"}}>
        <span style={{fontSize:11,color:"#625265",fontWeight:600}}>{preset.name}</span>
        <span style={{display:"grid",gridTemplateColumns:"repeat(4,minmax(0,1fr))",gap:3}}>{Object.values(preset.colors).map((color,i)=><i key={i} style={{height:17,borderRadius:5,background:color,border:"1px solid #0000000c"}}/>)}</span>
       </button>)}
      </div>
     </div>}
     <div className="card-featured-label">自定义色号</div>
     <div style={{display:"grid",gridTemplateColumns:"1fr auto",gap:6}}>
      <input className="input" aria-label="自定义十六进制色号" value={hexDraft} onChange={e=>setHexDraft(e.target.value)} placeholder="#AABBCC" maxLength={7}/>
      <button type="button" onClick={()=>{if(/^#[0-9a-f]{6}$/i.test(hexDraft.trim())){patchColor(k,hexDraft.trim().toLowerCase());setActiveColor(null);}}} style={{border:0,borderRadius:9,padding:"6px 10px",fontSize:11,color:"#fff",background:"#9b6f8e"}}>应用</button>
     </div>
     <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:6}}><span className="card-featured-label">我的预设色</span><button type="button" onClick={saveSwatch} disabled={!/^#[0-9a-f]{6}$/i.test(hexDraft.trim())} style={{border:0,borderRadius:9,padding:"5px 8px",fontSize:10,color:"#7a5b70",background:"#f3e8f1",opacity:/^#[0-9a-f]{6}$/i.test(hexDraft.trim())?1:.45}}>保存为预设</button></div>
     <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
      {settings.customColorSwatches.map(color=><button key={color} type="button" title={color+" · 点击应用；电脑右键删除"} onClick={()=>{patchColor(k,color);setHexDraft(color);setActiveColor(null);}} onContextMenu={e=>{e.preventDefault();update({customColorSwatches:settings.customColorSwatches.filter(item=>item!==color)});}} style={{width:27,height:27,borderRadius:8,border:"1px solid #d9ced9",background:color}} onTouchStart={e=>{const el=e.currentTarget;el.dataset.longPress="";}} onTouchEnd={e=>{delete e.currentTarget.dataset.longPress;}}/>
      )}
      {settings.customColorSwatches.length===0&&<span className="card-featured-desc">输入色号后保存，之后每个颜色分类都能复用。</span>}
     </div>
    </div>}
   </div>)}
  </div>
 </div>;
}
const MOOD_BAND_TEXT: Record<string, string> = { happy: "开心", neutral: "平静", tired: "疲惫", sad: "伤心", angry: "生气" };
const chipButton: React.CSSProperties = { border: 0, borderRadius: 10, padding: "6px 9px", fontSize: 11, color: "#7a5b70", background: "#f6edf4", whiteSpace: "nowrap" };
function MoodCard({ settings, update }: { settings: DualPetSettings; update: (p: Partial<DualPetSettings>) => void }) {
 const [mood, setMood] = useState(() => settlePetMood(resolvePetCharacterId(settings.roleCharacterId)).record);
 const [, setCharactersTick] = useState(0);
 useEffect(() => {
  const refresh = () => setCharactersTick(tick => tick + 1);
  window.addEventListener(CHARACTERS_UPDATED_EVENT, refresh);
  return () => window.removeEventListener(CHARACTERS_UPDATED_EVENT, refresh);
 }, []);
 const boundId = resolvePetCharacterId(settings.roleCharacterId);
 useEffect(() => {
  setMood(settlePetMood(boundId).record);
  const timer = window.setInterval(() => setMood(settlePetMood(resolvePetCharacterId(settings.roleCharacterId)).record), 30000);
  return () => window.clearInterval(timer);
 }, [boundId, settings.roleCharacterId]);
 const boundName = boundId ? loadCharacters().find(character => character.id === boundId)?.name ?? "已删除的角色" : "自动（跟随聊天）";
 const decayText = MOOD_IDLE_DECAY.map(([minutes, loss]) => `${minutes < 60 ? `${minutes} 分钟` : `${minutes / 60} 小时`} −${loss}`).join("，");
 return <section className="app-card" style={{ padding: 16, display: "grid", gap: 12 }}>
  <div><div className="card-featured-label">心情值</div><div className="card-featured-desc">每个角色各有一份，起始 50。聊天时以角色本轮回复里状态栏的「心情值」为准；不聊天时按时间递减：{decayText}。70 以上开心，45 以上平静，低于 45 疲惫，低于 30 伤心，低于 15 生气，降档时弹出台词库里对应的气泡。</div></div>
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "8px 10px", borderRadius: 12, background: "#faf5f8", fontSize: 12, color: "#66576b" }}>
   <span>当前代表：{boundName}</span>
   <span style={{ color: "#c2678f", fontWeight: 700 }}>{mood.value} · {MOOD_BAND_TEXT[mood.band]}</span>
  </div>
  <label style={{ display: "grid", gap: 4 }}><span className="card-featured-label">角色绑定</span><select className="input" value={settings.roleCharacterId} onChange={event => update({ roleCharacterId: event.target.value })}><option value="">自动（跟随当前或最近私聊的角色）</option>{loadCharacters().map(character => <option key={character.id} value={character.id}>{character.name}</option>)}</select></label>
  <label style={{ display: "grid", gap: 4 }}><span className="card-featured-label">对话里读取的状态栏字段</span><input className="input" value={settings.moodStateNames} onChange={event => update({ moodStateNames: event.target.value })} placeholder="心情值,心情,好感度"/><span className="card-featured-desc">按优先级用逗号隔开，取角色本轮回复里第一个出现的字段。默认提示词已经带「心情值」；用自己的预设或状态栏时，把它的字段名写在这里。</span></label>
  <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">互动留痕写进聊天室</div><div className="card-featured-desc">戳、亲、抱、牵手、和好等每一次互动，都以系统条目记进该角色的私聊。关掉就不留记录。</div></div><Toggle checked={settings.recordInteractions} onChange={recordInteractions=>update({recordInteractions})}/></div>
 </section>;
}
function LineLibrary({ settings, update }: { settings: DualPetSettings; update: (p: Partial<DualPetSettings>) => void }) {
 const [lines, setLines] = useState<PetLines>(loadPetLines);
 const [open, setOpen] = useState<PetLineCategory | null>(PET_LINE_GROUPS[0].key);
 const [draft, setDraft] = useState<GeneratedPetLines | null>(null);
 const [draftFrom, setDraftFrom] = useState("");
 const [generating, setGenerating] = useState(false);
 const [generateError, setGenerateError] = useState("");
 useEffect(() => subscribePetLines(() => setLines(loadPetLines())), []);
 const saveCategory = (key: PetLineCategory, text: string) => setLines(savePetLines({ ...lines, [key]: text.split("\n").map(line => line.trim()).filter(Boolean) }));
 // The pet follows the open private chat until a character is bound explicitly.
 const authorId = resolvePetCharacterId(settings.roleCharacterId);
 const authorName = authorId ? loadCharacters().find(character => character.id === authorId)?.name ?? "已删除的角色" : "";
 // Writing lines needs the chat engine, which is only loaded when asked for.
 const generate = async () => {
  if (!authorId || generating) return;
  setGenerating(true); setGenerateError(""); setDraft(null);
  try {
   const { generatePetLinesWithCharacter } = await import("@/lib/dual-pet-lines-ai");
   const result = await generatePetLinesWithCharacter({ characterId: authorId, hint: settings.lineAiHint });
   if (!Object.keys(result.lines).length) throw new Error("AI 没有按要求写出台词，再试一次");
   setDraft(result.lines); setDraftFrom(`${result.characterName} · ${result.modelName}`);
  } catch (error) { setGenerateError(error instanceof Error ? error.message : "生成失败，请重试"); }
  finally { setGenerating(false); }
 };
 const adoptDraft = (replace: boolean) => {
  if (!draft) return;
  const next = { ...lines };
  for (const [key, value] of Object.entries(draft)) next[key as PetLineCategory] = replace ? value : normalizePetLineList([...next[key as PetLineCategory], ...value]);
  setLines(savePetLines(next)); setDraft(null);
 };
 return <section className="app-card" style={{ padding: 16, display: "grid", gap: 12 }}>
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><div><div className="card-featured-label">台词库</div><div className="card-featured-desc">角色小人随机台词库。</div></div><button type="button" onClick={() => setLines(resetPetLines())} style={chipButton}>全部恢复默认</button></div>
  <div style={{ display: "grid", gap: 8, padding: 12, borderRadius: 14, background: "#faf5f8" }}>
   <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><div><div className="card-featured-label">让角色自己写</div><div className="card-featured-desc">{authorId ? <>调用 {authorName} 聊天绑定的模型和人设，一次请求写完。可以编辑，追加或替换。</> : <>先在「心情值」里绑定角色，或者打开一次私聊。</>}</div></div><button type="button" onClick={generate} disabled={!authorId || generating} style={{ ...chipButton, opacity: authorId && !generating ? 1 : .5 }}>{generating ? "正在写…" : "生成台词"}</button></div>
   <textarea className="input" aria-label="生成要求" rows={3} value={settings.lineAiHint} onChange={event => update({ lineAiHint: event.target.value })} placeholder="额外要求（可不填），例如：带点口头禅、语气更黏人" style={{fontSize:12,lineHeight:1.6,whiteSpace:"pre-wrap",overflowWrap:"anywhere",resize:"vertical"}}/>
   {generateError && <div role="alert" style={{ fontSize: 11, color: "#b4546f" }}>{generateError}</div>}
  </div>
  {draft && <div data-testid="pet-lines-draft" style={{ display: "grid", gap: 8, padding: 12, border: "1px solid var(--c-border,#e5dce6)", borderRadius: 14 }}>
   <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}><span className="card-featured-label">{draftFrom} 写的台词</span><span style={{ display: "flex", gap: 6 }}>
    <button type="button" onClick={() => setDraft(null)} style={chipButton}>放弃</button>
    <button type="button" onClick={() => adoptDraft(false)} style={chipButton}>追加到台词库</button>
    <button type="button" onClick={() => adoptDraft(true)} style={{ ...chipButton, color: "#fff", background: "#c2678f" }}>替换这些分类</button>
   </span></div>
   {PET_LINE_GROUPS.filter(({ key }) => draft[key]).map(({ key, label }) => <label key={key} style={{ display: "grid", gap: 4 }}>
    <span className="card-featured-label">{label}</span>
    <textarea className="input" aria-label={`AI 写的台词：${label}`} rows={Math.min(9, Math.max(3, draft[key]!.length + 1))} value={draft[key]!.join("\n")} onChange={event => setDraft({ ...draft, [key]: event.target.value.split("\n") })} style={{ fontSize: 12, lineHeight: 1.6 }}/>
   </label>)}
  </div>}
  <div style={{ display: "grid", gap: 8 }}>
   {PET_LINE_GROUPS.map(({ key, label, hint }) => <div key={key} style={{ border: "1px solid var(--c-border,#e5dce6)", borderRadius: 14, padding: 10, display: "grid", gap: 8 }}>
    <button type="button" onClick={() => setOpen(open === key ? null : key)} style={{ border: 0, background: "transparent", padding: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, textAlign: "left" }}><span className="card-featured-label">{label}<span className="card-featured-desc" style={{ display: "block", fontWeight: 400 }}>{hint}</span></span><span className="card-featured-desc">{lines[key].length} 句 · {open === key ? "收起" : "点开加一句"}</span></button>
    {open === key && <textarea className="input" aria-label={label} rows={Math.min(16, Math.max(5, lines[key].length + 1))} wrap="soft" value={lines[key].join("\n")} onChange={event => saveCategory(key, event.target.value)} style={{ fontSize: 12, lineHeight: 1.7, whiteSpace:"pre-wrap", overflowWrap:"anywhere", resize:"vertical", minHeight:110 }}/>}
   </div>)}
  </div>
 </section>;
}
export function DualPetSettingsPanel(){
 const [settings,setSettings]=useState<DualPetSettings>(loadDualPetSettings);
 const [roleLookTarget,setRoleLookTarget]=useState<string>(() => { const initial=loadDualPetSettings(); return resolvePetCharacterId(initial.roleCharacterId) || "__default__"; });
 const [,setCharactersTick]=useState(0);
 const [customCgs,setCustomCgs]=useState<CustomActionCgs>(loadCustomActionCgs);
 const [uploadError,setUploadError]=useState("");
 useEffect(()=>subscribeDualPetSettings(()=>setSettings(loadDualPetSettings())),[]);
 useEffect(()=>subscribeCustomActionCgs(()=>setCustomCgs(loadCustomActionCgs())),[]);
 useEffect(()=>{ const refresh=()=>setCharactersTick(t=>t+1); window.addEventListener(CHARACTERS_UPDATED_EVENT,refresh); return ()=>window.removeEventListener(CHARACTERS_UPDATED_EVENT,refresh); },[]);
 const uploadCg=async(key:CustomActionKey,file:File|undefined)=>{
  if(!file) return;
  setUploadError("");
  try { const data=await fileToActionCg(file); setCustomCgs(saveCustomActionCgs({...customCgs,[key]:data})); }
  catch { setUploadError("这张图读不出来，换一张 PNG/JPG/WebP 试试。"); }
 };
 const clearCg=(key:CustomActionKey)=>{ const next={...customCgs}; delete next[key]; setCustomCgs(saveCustomActionCgs(next)); };
 const update=(patch:Partial<DualPetSettings>)=>{
  const next=saveDualPetSettings({...loadDualPetSettings(),...patch});
  setSettings(next);
 };
 const swapLooks=()=>{
  if(roleLookTarget==="__default__"){
   update({ userParts: settings.roleParts, roleParts: settings.userParts, userColors: settings.roleColors, roleColors: settings.userColors, userAppearance: settings.roleAppearance, roleAppearance: settings.userAppearance });
   return;
  }
  const roleLook=resolveRoleLook(settings, roleLookTarget);
  update({ userParts: roleLook.parts, userColors: roleLook.colors, userAppearance: roleLook.appearance, ...patchRoleLook(settings, roleLookTarget, { parts: settings.userParts, colors: settings.userColors, appearance: settings.userAppearance }) });
 };
 return <div style={{display:"grid",gap:16}}>
  <section className="app-card card-featured settings-toggle-card"><div className="card-featured-body"><div className="card-featured-label">启用双人桌宠</div><div className="card-featured-desc">Android 版使用独立悬浮窗；首次开启需授予悬浮窗权限。</div></div><Toggle checked={settings.enabled} onChange={enabled=>update({enabled})} className="settings-toggle-control"/></section>
  <section className="app-card" style={{padding:16,display:"grid",gap:14}}>
   <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">菜单中的收起动作</div><div className="card-featured-desc">长按角色小人，在菜单中收起为一个透明粉色悬浮球。</div></div><Toggle checked={settings.collapseActionEnabled} onChange={collapseActionEnabled=>update({collapseActionEnabled})}/></div>
   <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">互动位置</div><div className="card-featured-desc">自动：以你的小人位置为准，角色自己走过去互动；你的小人原地不动，也不会再被拉到屏幕顶部。想固定到顶部/底部可手动选择。</div></div><select value={settings.interactionPosition} onChange={e=>update({interactionPosition:e.target.value as DualPetSettings["interactionPosition"]})} className="input"><option value="auto">自动（原地互动）</option><option value="top">屏幕顶部</option><option value="bottom">屏幕底部</option></select></div>
   <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">单击我的小人</div><div className="card-featured-desc">点一下你自己的小人时做什么。</div></div><select value={settings.userTapAction} onChange={e=>update({userTapAction:e.target.value as DualPetSettings["userTapAction"]})} className="input"><option value="message">给角色发消息</option><option value="screenshot">发截图和消息</option><option value="float">回到 Float</option></select></div>
   <label><div className="card-featured-label">桌宠大小</div><input type="range" min=".75" max="1.35" step=".05" value={settings.scale} onChange={e=>update({scale:Number(e.target.value)})} style={{width:"100%"}}/></label>
   <label><div className="card-featured-label">不透明度 · {Math.round(settings.opacity*100)}%</div><input type="range" min=".35" max="1" step=".05" value={settings.opacity} onChange={e=>update({opacity:Number(e.target.value)})} style={{width:"100%"}}/></label>
   <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">角色主动互动</div><div className="card-featured-desc">角色偶尔主动靠近、拥抱或安慰。</div></div><Toggle checked={settings.allowAutonomousInteractions} onChange={allowAutonomousInteractions=>update({allowAutonomousInteractions})}/></div>
   <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">主动互动频率</div></div><select value={settings.interactionFrequency} onChange={e=>update({interactionFrequency:e.target.value as DualPetSettings["interactionFrequency"]})} className="input"><option value="low">少一些</option><option value="normal">正常</option><option value="high">多一些</option></select></div>
    <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">互动后 AI 聊天回应</div></div><select value={settings.interactionAiReplyEvery} onChange={e=>update({interactionAiReplyEvery:Number(e.target.value) as DualPetSettings["interactionAiReplyEvery"]})} className="input"><option value={4}>每 4 次内</option><option value={6}>每 6 次内</option><option value={8}>每 8 次内</option><option value={10}>每 10 次内</option><option value={12}>每 12 次内</option><option value={16}>每 16 次内</option><option value={20}>每 20 次内</option></select></div>
    {/* AI replies are triggered by actual interaction actions, never by taps; no tap-frequency control. */}
  </section>
  <section className="app-card" style={{padding:16,display:"grid",gap:12}}><div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}><div><div className="card-featured-label">自由组合</div></div><button type="button" onClick={swapLooks} style={{border:0,borderRadius:10,padding:"6px 9px",fontSize:11,color:"#7a5b70",background:"#f6edf4",whiteSpace:"nowrap"}}>交换两人外观</button></div>
   <div className="flex items-center justify-between gap-3"><div><div className="card-featured-label">衣服颜色跟随衣橱穿搭</div><div className="card-featured-desc">两个小人的衣服跟着互动衣橱里的今日穿搭换色：主色是上衣，副色是裤子或裙子，点缀是鞋包配饰，第四色是内搭。今天没有穿搭时用下面手动设的颜色。</div></div><Toggle checked={settings.followWardrobeOutfit} onChange={followWardrobeOutfit=>update({followWardrobeOutfit})}/></div>
   <label style={{display:"grid",gap:4}}><span className="card-featured-label">角色外观预设</span><select className="input" value={roleLookTarget} onChange={e=>setRoleLookTarget(e.target.value)}><option value="__default__">默认形象（未单独配置的角色）</option>{loadCharacters().map(character=><option key={character.id} value={character.id}>{character.name}</option>)}</select><span className="card-featured-desc">每个角色的发型、五官、服装、配饰款式与全部颜色独立保存。任意角色调用桌宠工具时会自动切到该角色并使用这里的预设。</span></label>
   <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr)",gap:12}}><PersonParts target="user" settings={settings} update={update}/><PersonParts target="role" roleTargetId={roleLookTarget} settings={settings} update={update}/></div></section>
  <MoodCard settings={settings} update={update}/>
  <LineLibrary settings={settings} update={update}/>
  <section className="app-card" style={{padding:16,display:"grid",gap:12}}>
   <div><div className="card-featured-label">内置双人动作造型</div></div>
   <div style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:8}}>
    <label style={{display:"grid",gap:4}}><span className="card-featured-label">角色互动造型</span><select className="input" value={settings.kissRoleVariant} onChange={e=>update({kissRoleVariant:e.target.value as DualPetSettings["kissRoleVariant"]})}>{"01,02,03".split(",").map(v=><option key={v} value={v}>A{v}</option>)}</select></label>
    <label style={{display:"grid",gap:4}}><span className="card-featured-label">用户互动造型</span><select className="input" value={settings.kissUserVariant} onChange={e=>update({kissUserVariant:e.target.value as DualPetSettings["kissUserVariant"]})}>{"01,02,03".split(",").map(v=><option key={v} value={v}>B{v}</option>)}</select></label>
   </div>
   <div><div className="card-featured-label">自定义双人动作图</div><div className="card-featured-desc">只覆盖动作瞬间，平时仍是可换装的拼装小人。每张画两个人，透明背景；横图、方图都可以，动作结束自动回拼装。图片只存本机。</div></div>
   <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:10}}>
    {([["kiss","亲亲"],["hug","抱抱"],["bonk","爆锤"]] as [CustomActionKey,string][]).map(([key,label])=><div key={key} style={{display:"grid",gap:6,padding:9,border:"1px solid var(--c-border,#e5dce6)",borderRadius:14}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:6}}><span className="card-featured-label">{label}</span>{customCgs[key]&&<button type="button" onClick={()=>clearCg(key)} style={{border:0,borderRadius:9,padding:"3px 7px",fontSize:10,color:"#9b6079",background:"#f8edf3"}}>删除</button>}</div>
      {customCgs[key]?<img src={customCgs[key]} alt={`${label}双人动作`} style={{width:"100%",aspectRatio:"2 / 1",objectFit:"contain",borderRadius:9,background:"#faf6f8"}}/>:<div style={{width:"100%",aspectRatio:"2 / 1",display:"grid",placeItems:"center",borderRadius:9,background:"#faf6f8",color:"#b7a7b4",fontSize:10}}>未上传</div>}
      <label style={{textAlign:"center",borderRadius:10,padding:"5px 7px",fontSize:11,color:"#66576b",background:"#f6edf4",cursor:"pointer"}}>{customCgs[key]?"替换图片":"上传双人图"}<input type="file" accept="image/png,image/jpeg,image/webp" style={{display:"none"}} onChange={event=>{void uploadCg(key,event.target.files?.[0]);event.currentTarget.value="";}}/></label>
    </div>)}
   </div>
   {uploadError&&<div style={{fontSize:11,color:"#b4546f"}}>{uploadError}</div>}
  </section>
  <p style={{color:"var(--c-text-muted)",fontSize:12,lineHeight:1.6}}>桌宠只在本机显示，默认关闭。单击角色小人会出现台词气泡；长按小人打开互动菜单。亲密互动后可以持续牵手，向外拖动小人才能分开。互动时两只小人的表情都会临时变化，结束后各自回到基础表情：角色的基础表情由心情值决定，用户的只由「我的表情」决定；你选了生气，角色会来道歉。角色在聊天里也能用「桌宠互动」工具主动来抱你、亲你或牵你的手。</p>
 </div>;
}