// Read-only search of the private course_index sheet. No AI call.
export const COURSE_HEADERS = ['lesson_id','instructor','course','volume','chapter','segment','start_time','end_time','gi_no_gi','position','opponent_posture','technique_type','search_terms','teaching_summary','evidence_level','source_url','access_status'];
export const REVIEWED_HEADERS = ['source_id','course_id','instructor','course','volume','player_chapter','chapter','gi_no_gi','position','opponent_posture','technique_type','teaching_summary','evidence_level','verified_start','source_url'];
const PARTIAL_REVIEW = 'ai reviewed machine transcript samples audio video not verified';
const STOP = new Set('a an and as at class for from how in is lesson me my of on or please the this to using versus vs want what when with work working'.split(' '));
const labels = {standing:'Standing opponent', seated:'Seated / kneeling / low opponent', other:'Posture not specified'};
const kinds = {entry:'Entry / transition', sweep:'Sweep', submission:'Submission', other:'Other / not specified'};
const val = value => String(value ?? '').trim();
const norm = value => val(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/\b(?:slx|single[\s-]+leg[\s-]+x)\b/g,' single leg x ').replace(/\bno[\s-]*gi\b/g,' nogi ').replace(/[^a-z0-9]+/g,' ').trim();
const tokens = value => [...new Set(norm(value).split(' ').filter(w=>w.length>1&&!STOP.has(w)).map(w=>w.replace(/(?:sweeps|sweeping)$/, 'sweep').replace(/^entries$/, 'entry').replace(/^submissions$/, 'submission')))];
const TOPICS = [
 ['single-leg-x',/\b(?:single leg x|ashi garami|straight ashi)\b/g],
 ['x-guard',/\b(?:full x(?: guard)?|x guard)\b/g],
 ['shin-to-shin',/\bshin(?: to)? shin\b/g],
 ['half-butterfly',/\b(?:half butterfly|butterfly half)\b/g],
 ['butterfly',/\bbutterfly\b/g],['spider',/\bspider\b/g],
 ['lasso',/\blasso\b/g],['octopus',/\boctopus\b/g],
 ['de-la-riva',/\b(?:de la riva|dlr)\b/g],
 ['k-guard',/\bk guard\b/g],['closed-guard',/\bclosed guard\b/g],
 ['half-guard',/\bhalf guard\b/g],['seated-guard',/\b(?:seated|sit up) guard\b/g]
];
function topicNames(value){
 let s=norm(value);const matches=[];
 for(const [name,re] of TOPICS){s=s.replace(re,()=>{matches.push(name);return ' ';});}
 return [...new Set(matches)];
}
const FACETS = [
 ['armbar',/\b(?:armbar|arm bar|juji gatame)s?\b/],
 ['triangle',/\btriangles?\b/],['omoplata',/\bomoplatas?\b/],
 ['kimura',/\bkimuras?\b/],['guillotine',/\bguillotines?\b/],
 ['back take',/\b(?:back takes?|take the back|taking the back)\b/],
 ['leg lock',/\b(?:leg locks?|ankle locks?|heel hooks?)\b/]
];
const facets = value => FACETS.filter(([,pattern])=>pattern.test(norm(value))).map(([name])=>name);
const BUFFER_WORDS = new Set('open full guard standing seated sitting kneeling low opponent opponents sweep submission entry gi nogi transition drill drills options attacks attack both all lists list potential partner side competitive useful best recommendations recommend practical'.split(' '));
function evidenceRank(value){
 const s=norm(value);
 if(s===PARTIAL_REVIEW)return 3;
 if(/time unverified/.test(s)&&/locator/.test(s))return 1;
 if(/unverified|unreviewed|not verified|machine transcript|transcript only|draft|uncertain/.test(s))return 0;
 if(/video|visually|watched|direct review/.test(s))return 4;
 if(/reviewed|verified transcript|official lesson|first hand/.test(s))return 3;
 if(/locator|time unverified/.test(s))return 1;
 if(/official|publish|outline|toc|chapter|index|catalog|title/.test(s))return 2;
 return 0;
}
function accessReady(value){
 const label=norm(value);
 if(/\b(?:awaiting|unverified|not verified|not confirmed|unknown|unavailable|locked|not purchased|not subscribed|not playable|expired|pending|unconfirmed|unconfirmed access)\b/.test(label))return false;
 return /\b(?:public|cataloged purchase|owned|purchased|subscribed|verified|confirmed|playable)\b/.test(label);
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
// Overlay only a unique publisher row with the same instructor, course, volume
// and chapter title, or the same verified start. Never guess from partial names.
export function mergeReviewedLessons(indexRows, snapshot){
 const missing=REVIEWED_HEADERS.filter(h=>!(snapshot.headerKeys||snapshot.headers||[]).includes(h));
 if(missing.length)throw Error('Reviewed lessons is missing expected columns: '+missing.join(', ')+'.');
 const grouped=new Map(),consumed=new Set(),ids=new Set();
 const courseKey=r=>[r.instructor,r.course].map(norm).join('|');
 const volume=r=>norm(r.volume).replace(/^volume /,'');
 const title=r=>norm(r.segment||r.chapter);
 for(const [i,r] of indexRows.entries()){
  const key=courseKey(r);
  if(!grouped.has(key))grouped.set(key,[]);
  grouped.get(key).push({r,i});
 }
 const reviewed=snapshot.rows.flatMap(r=>{
  const id=val(r.source_id);
  if(!id||ids.has(id)||!val(r.chapter)||!val(r.course)||!val(r.instructor))return [];
  ids.add(id);
  const rawTime=val(r.verified_start);
  const start=/^(?:\d{1,3}:)?\d{1,3}:[0-5]\d$/.test(rawTime)?rawTime:'';
  const sameCourse=grouped.get(courseKey(r))||[];
  const exact=sameCourse.filter(({r:base})=>volume(r)&&volume(r)===volume(base)&&
   (title(r)===title(base)||(start&&start===val(base.start_time))));
  const hit=exact.length===1&&!consumed.has(exact[0].i)?exact[0]:null;
  if(hit)consumed.add(hit.i);
  const base=hit?.r??{};
  return [{
   ...base,...r,lesson_id:'reviewed:'+id,chapter:r.chapter,segment:'',
   position:r.position||base.position,opponent_posture:r.opponent_posture||base.opponent_posture,
   technique_type:r.technique_type||base.technique_type,gi_no_gi:r.gi_no_gi||base.gi_no_gi,
   search_terms:[base.search_terms,base.segment].filter(Boolean).join(' '),
   start_time:start,end_time:'',source_url:courseURL(r.source_url)?r.source_url:base.source_url,
   access_status:r.access_status||base.access_status
  }];
 });
 return [...indexRows.filter((_,i)=>!consumed.has(i)),...reviewed];
}

export function matchCourseIndex(rows, query){
 // An explicit trailing exclusion is not a positive topic or a scoring term.
 const [positive,...exclusions]=val(query).split(/\s+(?:but\s+not|not|without|excluding|except(?:\s+for)?)\s+/i);
 const excludedTopics=exclusions.flatMap(topicNames),excludedFacets=exclusions.flatMap(facets);
 const terms=tokens(positive),anchors=topicNames(positive),requested=facets(positive);
 // "Seated guard" is the student's position, not necessarily the opponent's.
 const wantedPostures=postures(norm(positive).replace(/\b(?:seated|sitting) guard\b|\bboth\b/g,' ')).filter(p=>p!=='other');
 const wantedTypes=types(positive).filter(t=>t!=='other');
 const plainTerms=terms.filter(t=>!BUFFER_WORDS.has(t));
 const pathParts=anchors.length===2&&!/\b(?:or|and|versus|vs)\b/.test(norm(positive))
  ? positive.match(/^\s*(.*?)\s+(?:to|into)\s+(.+?)\s*$/i) : null;
 const strictPath=!!pathParts&&topicNames(pathParts[1]).length>0&&topicNames(pathParts[2]).length>0;
 const requestedTime=positive.match(/\b\d{1,3}:\d{2}(?::\d{2})?\b/)?.[0]||'';
 if(!terms.length&&!requestedTime)return {matches:[],groups:[],top:[]};
 const seen=new Set();
 const matches=rows.flatMap(row=>{
  const id=val(row.lesson_id), title=val(row.segment)||val(row.chapter)||val(row.course);
  if(!id||!title||seen.has(id))return [];
  const primary=[row.position,row.chapter,row.segment,row.search_terms].join(' ');
  const important=tokens(primary);
  const broad=tokens([row.course,row.instructor,row.opponent_posture,row.technique_type,row.gi_no_gi,row.teaching_summary].join(' '));
  const hits=terms.filter(t=>important.includes(t)||broad.includes(t));
  const foundTopics=topicNames(primary), foundFacets=facets([primary,row.technique_type].join(' '));
  if(excludedTopics.some(t=>foundTopics.includes(t))||excludedFacets.some(t=>foundFacets.includes(t)))return [];
  const anchorHits=anchors.filter(t=>foundTopics.includes(t));
  const facetHits=requested.filter(t=>foundFacets.includes(t));
  const timeHit=!!requestedTime&&val(row.start_time)===requestedTime;
  if(requestedTime&&!timeHit)return [];
  if(anchors.length&&(!anchorHits.length||(strictPath&&anchorHits.length<anchors.length)))return [];
  if(requested.length&&!facetHits.length)return [];
  if(!anchors.length&&!requested.length&&!timeHit&&(!hits.length||(plainTerms.length&&!plainTerms.some(t=>hits.includes(t)))))return [];
  seen.add(id);
  const rank=evidenceRank(row.evidence_level);
  const score=hits.reduce((sum,t)=>sum+(important.includes(t)?4:1),0)+anchorHits.length*12+facetHits.length*8;
  return [{id,title,row,rank,score,postures:postures(row.opponent_posture),types:types(row.technique_type),href:courseURL(row.source_url)}];
 }).sort((a,b)=>Number(b.rank>=2)-Number(a.rank>=2)||Number(b.rank>0)-Number(a.rank>0)||b.score-a.score||b.rank-a.rank||a.id.localeCompare(b.id));
 const groups=Object.entries(labels).flatMap(([p,posture])=>Object.entries(kinds).flatMap(([k,type])=>{
  const results=matches.filter(m=>m.postures.includes(p)&&m.types.includes(k));
  return results.length?[{posture,type,results}]:[];
 }));
 // Never present unreviewed or unlinked rows as a top pick.
 const candidates=matches.filter(m=>m.rank>=2&&m.href&&accessReady(m.row.access_status)&&
  (!wantedPostures.length||m.postures.some(p=>wantedPostures.includes(p)))&&
  (!wantedTypes.length||m.types.some(t=>wantedTypes.includes(t))));
 const top=candidates.slice(0,1);
 if(top.length){
  const other=wantedPostures.length!==1&&top[0].postures.length===1&&top[0].postures[0]!=='other'
   ? candidates.slice(1).find(m=>m.postures.some(p=>p!=='other'&&!top[0].postures.includes(p))) : null;
  if(other||candidates[1])top.push(other||candidates[1]);
 }
 return {matches,groups,top};
}
const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
function card(match){
 const {row,title,href}=match;const box=el('article');box.className='session';
 const subtitle=[row.instructor,row.course,row.volume&&'Volume '+row.volume,row.player_chapter&&('Player chapter '+row.player_chapter),row.chapter&&row.chapter!==title&&row.chapter].filter(Boolean).join(' · ');
 box.append(el('h4',title),el('p',subtitle));
 const start=val(row.start_time),end=val(row.end_time);
 const range=start?(end?start+'–'+end:start):(norm(row.evidence_level)===PARTIAL_REVIEW?'Start time not verified':'');
 box.append(el('p',[range,row.gi_no_gi,row.opponent_posture,row.technique_type,row.evidence_level||'Evidence not labeled',row.access_status||'Access not verified'].filter(Boolean).join(' · ')));
 if(val(row.teaching_summary))box.append(el('p',row.teaching_summary));
 if(href){const link=el('a','Open indexed source');link.href=href;link.target='_blank';link.rel='noopener noreferrer';box.append(link);}
 else box.append(el('p','No valid lesson or course link is recorded for this row.'));
 return box;
}
export function initCourseFinder({authorize,readIndex,readReviewed}){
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
   const [baseline,supplement]=await Promise.allSettled([
    Promise.resolve().then(readIndex),
    readReviewed?Promise.resolve().then(readReviewed):Promise.resolve(null)
   ]);
   if(baseline.status==='rejected')throw baseline.reason;
   const snapshot=baseline.value;
   const missing=COURSE_HEADERS.filter(h=>!(snapshot.headerKeys||snapshot.headers||[]).includes(h));
   if(missing.length)throw Error('The course index is missing expected columns: '+missing.join(', ')+'.');
   let rows=snapshot.rows,reviewedUnavailable=supplement.status==='rejected';
   if(supplement.status==='fulfilled'&&supplement.value){
    try{rows=mergeReviewedLessons(rows,supplement.value);}
    catch{reviewedUnavailable=true;}
   }
   const results=matchCourseIndex(rows,query);
   status.textContent=results.matches.length+' matching lesson'+(results.matches.length===1?'':'s')+' across '+rows.length+' indexed rows. This searches the private index, not your entire subscription account.'+(reviewedUnavailable?' Reviewed lesson notes could not be loaded; results are from the course index only.':'');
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