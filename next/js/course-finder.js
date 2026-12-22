// Read-only search of the private course_index sheet. No AI call.
export const COURSE_HEADERS = ['lesson_id','instructor','course','volume','chapter','segment','start_time','end_time','gi_no_gi','position','opponent_posture','technique_type','search_terms','teaching_summary','evidence_level','source_url','access_status'];
const STOP = new Set('a an and as at class for from how in is lesson me my of on or please the this to using versus vs want what when with work working'.split(' '));
const labels = {standing:'Standing opponent', seated:'Seated / kneeling / low opponent', other:'Posture not specified'};
const kinds = {entry:'Entry / transition', sweep:'Sweep', submission:'Submission', other:'Other / not specified'};
const val = value => String(value ?? '').trim();
const norm = value => val(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/\b(?:slx|single[\s-]+leg[\s-]+x)\b/g,' single leg x ').replace(/\bno[\s-]*gi\b/g,' nogi ').replace(/[^a-z0-9]+/g,' ').trim();
const tokens = value => [...new Set(norm(value).split(' ').filter(w=>w.length>1&&!STOP.has(w)).map(w=>w.replace(/(?:sweeps|sweeping)$/, 'sweep').replace(/^entries$/, 'entry').replace(/^submissions$/, 'submission')))];
function evidenceRank(value){
 const s=norm(value);
 if(/unverified|unreviewed|not verified|machine transcript|transcript only|draft|uncertain/.test(s))return 0;
 if(/video|visually|watched|direct review/.test(s))return 4;
 if(/reviewed|verified transcript|official lesson|first hand/.test(s))return 3;
 if(/official|publish|outline|toc|chapter|index|catalog|title/.test(s))return 2;
 return 0;
}
function postures(value){
 const s=norm(value),p=[];
 if(/\b(?:standing|upright|on feet|on their feet)\b/.test(s))p.push('standing');
 if(/\b(?:seated|sitting|kneeling|kneels|low|on knees|on their knees)\b/.test(s))p.push('seated');
 if(/\bboth\b/.test(s))return ['standing','seated'];
 return p.length?p:['other'];
}
function types(value){
 const s=norm(value),k=[];
 if(/\b(?:entry|entries|transition|transitions)\b/.test(s))k.push('entry');
 if(/\b(?:sweep|sweeps|reversal|reversals)\b/.test(s))k.push('sweep');
 if(/\b(?:submission|submissions|finish|finishes)\b/.test(s))k.push('submission');
 if(/\b(?:follow up|control|back take)\b/.test(s))k.push('other');
 return k.length?k:['other'];
}
export function courseURL(value){
 try{
  const url=new URL(val(value));
  if(url.protocol!=='https:'||url.username||url.password||url.pathname==='/')return null;
  const host=url.hostname.toLowerCase().replace(/^www\./,'');
  if(['youtube.com','m.youtube.com'].includes(host)&&
    !(url.pathname==='/watch'&&/^[\w-]{11}$/.test(url.searchParams.get('v')||''))&&
    !/^\/(?:shorts|embed)\/[\w-]{11}\/?$/.test(url.pathname))return null;
  if(host==='youtu.be'&&!/^\/[\w-]{11}\/?$/.test(url.pathname))return null;
  return url.href;
 }catch{return null;}
}
export function matchCourseIndex(rows, query){
 const terms=tokens(query), positionTerms=terms.filter(t=>!['open','guard','standing','seated','sitting','kneeling','opponent','sweep','submission','entry','gi','nogi','transition','drill','drills','options','attacks','attack','both'].includes(t));
 if(!terms.length)return {matches:[],groups:[],top:[]};
 const seen=new Set();
 const matches=rows.flatMap(row=>{
  const id=val(row.lesson_id), title=val(row.segment)||val(row.chapter)||val(row.course);
  if(!id||!title||seen.has(id))return [];
  const important=tokens([row.position,row.chapter,row.segment,row.search_terms].join(' '));
  const broad=tokens([row.course,row.instructor,row.opponent_posture,row.technique_type,row.gi_no_gi,row.teaching_summary].join(' '));
  const hits=terms.filter(t=>important.includes(t)||broad.includes(t));
  if(!hits.length||(positionTerms.length&&!positionTerms.some(t=>hits.includes(t))))return [];
  seen.add(id);
  const rank=evidenceRank(row.evidence_level);
  const score=hits.reduce((sum,t)=>sum+(important.includes(t)?4:1),0);
  return [{id,title,row,rank,score,postures:postures(row.opponent_posture),types:types(row.technique_type),href:courseURL(row.source_url)}];
 }).sort((a,b)=>Number(b.rank>0)-Number(a.rank>0)||b.score-a.score||b.rank-a.rank||a.id.localeCompare(b.id));
 const groups=Object.entries(labels).flatMap(([p,posture])=>Object.entries(kinds).flatMap(([k,type])=>{
  const results=matches.filter(m=>m.postures.includes(p)&&m.types.includes(k));
  return results.length?[{posture,type,results}]:[];
 }));
 // Never present unreviewed or unlinked rows as a top pick.
 const candidates=matches.filter(m=>m.rank>0&&m.href);
 const top=candidates.slice(0,1);
 if(top.length){
  const other=top[0].postures.length===1&&top[0].postures[0]!=='other'
   ? candidates.slice(1).find(m=>m.postures.some(p=>p!=='other'&&!top[0].postures.includes(p))) : null;
  if(other||candidates[1])top.push(other||candidates[1]);
 }
 return {matches,groups,top};
}
const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
function card(match){
 const {row,title,href}=match;const box=el('article');box.className='session';
 const subtitle=[row.instructor,row.course,row.volume&&'Volume '+row.volume,row.chapter&&row.chapter!==title&&row.chapter].filter(Boolean).join(' · ');
 box.append(el('h4',title),el('p',subtitle));
 const start=val(row.start_time),end=val(row.end_time);
 const range=start?(end?start+'–'+end:start):'';
 box.append(el('p',[range,row.gi_no_gi,row.opponent_posture,row.technique_type,row.evidence_level||'Evidence not labeled',row.access_status||'Access not verified'].filter(Boolean).join(' · ')));
 if(val(row.teaching_summary))box.append(el('p',row.teaching_summary));
 if(href){const link=el('a','Open indexed source');link.href=href;link.target='_blank';link.rel='noopener noreferrer';box.append(link);}
 else box.append(el('p','No valid lesson or course link is recorded for this row.'));
 return box;
}
export function initCourseFinder({authorize,readIndex}){
 const form=document.getElementById('course-finder-form'), input=document.getElementById('course-finder-query'), status=document.getElementById('course-finder-status'), output=document.getElementById('course-finder-results');
 if(!form||!input||!status||!output)return;
 const button=form.querySelector('button');
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const query=input.value.trim();
  if(!tokens(query).length){status.textContent='Enter a specific topic, such as butterfly guard.';return;}
  button.disabled=true;input.readOnly=true;output.replaceChildren();
  status.textContent='Reading the private course index from Google Sheets…';
  try{
   await authorize();
   const snapshot=await readIndex();
   const missing=COURSE_HEADERS.filter(h=>!(snapshot.headerKeys||snapshot.headers||[]).includes(h));
   if(missing.length)throw Error('The course index is missing expected columns: '+missing.join(', ')+'.');
   const results=matchCourseIndex(snapshot.rows,query);
   status.textContent=results.matches.length+' matching lesson'+(results.matches.length===1?'':'s')+' across '+snapshot.rows.length+' indexed rows. This searches the private index, not your entire subscription account.';
   if(!results.matches.length){output.append(el('p','No matching lessons are indexed yet. Try a shorter topic.'));return;}
   if(results.top.length){output.append(el('h3','Start here'),...results.top.map(card));}
   else output.append(el('p','No linked, ranked picks yet. Review the indexed matches below.'));
   const all=el('details');all.append(el('summary','All matches ('+results.matches.length+')'));
   for(const group of results.groups){
    all.append(el('h3',group.posture+' · '+group.type),...group.results.map(card));
   }
   output.append(all);
  }catch(error){
   const message=String(error?.message||'Unable to read the sheet.');
   status.textContent='Could not load the private course index. Check the Google connection and that the course_index tab is ready. '+message;
  }finally{button.disabled=false;input.readOnly=false;}
 });
}