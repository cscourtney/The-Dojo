import test from 'node:test';
import assert from 'node:assert/strict';
import {COURSE_HEADERS,REVIEWED_HEADERS,courseURL, initCourseFinder, matchCourseIndex,mergeReviewedLessons} from '../next/js/course-finder.js';
const source_url='https://example.org/catalog/course';
const row=(over={})=>({lesson_id:'seated',segment:'Butterfly hook sweep',position:'butterfly guard',opponent_posture:'low (study branch)',technique_type:'control; sweep; back take',evidence_level:'Publisher outline',access_status:'Cataloged purchase',source_url,...over});
test('groups and gives both study postures, labels retained; unrelated guard excluded',()=>{
 const rows=[row(),row({lesson_id:'standing',segment:'Butterfly to single-leg X',opponent_posture:'standing (study branch)',technique_type:'entry; sweep'}),row({lesson_id:'other',segment:'Closed guard sweep',position:'closed guard'})];
 const r=matchCourseIndex(rows,'butterfly guard');
 assert.equal(r.matches.length,2);
 assert.deepEqual(new Set(r.top.map(x=>x.id)),new Set(['standing','seated']));
 assert.ok(r.groups.some(g=>g.posture.includes('Standing')&&g.type==='Sweep'));
 assert.ok(r.groups.some(g=>g.posture.includes('Seated')&&g.type==='Sweep'));
 assert.ok(r.top.some(x=>x.row.opponent_posture==='low (study branch)'));
});
test('skips unreviewed and invalid-link records in top picks, but preserves their matches',()=>{
 const rows=[row({lesson_id:'unreviewed',evidence_level:'machine_transcript_unreviewed'}),row({lesson_id:'invalid',source_url:'javascript:alert(1)'}),row({lesson_id:'good',evidence_level:'Publisher description'})];
 const r=matchCourseIndex(rows,'butterfly');
 assert.equal(r.matches.length,3);
 assert.deepEqual(r.top.map(x=>x.id),['good']);
 assert.equal(matchCourseIndex(rows,'not-a-real-technique').matches.length,0);
});
test('accepts specific HTTPS source paths, never bare URLs or nonvideo YouTube paths',()=>{
 assert.equal(courseURL('https://example.org/'),null);
 assert.equal(courseURL('https://www.youtube.com/@channel'),null);
 assert.equal(courseURL('https://youtu.be/x'),null);
 assert.equal(courseURL('https://youtu.be/-p4MDd1PEQk?t=12'),'https://youtu.be/-p4MDd1PEQk?t=12');
 assert.equal(courseURL(source_url),source_url);
});

test('anchor and named outcomes are not generic alternatives; explicit outcome alternatives work',()=>{
 const rows=[
  row({lesson_id:'fake',chapter:'Mount armbar',segment:'',position:'mount',technique_type:'submission'}),
  row({lesson_id:'real',chapter:'Butterfly armbar',segment:'',technique_type:'submission'}),
  row({lesson_id:'triangle',chapter:'Butterfly triangle',segment:'',technique_type:'submission'}),
  row({lesson_id:'sweep'})
 ];
 assert.deepEqual(matchCourseIndex(rows,'armbar from butterfly').matches.map(m=>m.id),['real']);
 assert.deepEqual(new Set(matchCourseIndex(rows,'armbar or triangle from butterfly').matches.map(m=>m.id)),new Set(['real','triangle']));
});
test('distinguishes full X from SLX, exact times, and unproven transitions in caveats',()=>{
 const rows=[
  row({lesson_id:'full',chapter:'Butterfly Guard. To X-Guard',segment:'',position:'butterfly; X-Guard',start_time:'35:37'}),
  row({lesson_id:'single',chapter:'Butterfly Guard to Single Leg X',segment:'',position:'butterfly; SLX'}),
  row({lesson_id:'catalog',chapter:'Publisher segment',segment:'',position:'other',start_time:'35:37',evidence_level:'Publisher outline locator'}),
  row({lesson_id:'caveat',chapter:'Full X Guard',segment:'',position:'x-guard',teaching_summary:'Not necessarily a butterfly entry.'})
 ];
 assert.deepEqual(matchCourseIndex(rows,'butterfly to X-guard').matches.map(m=>m.id),['full']);
 assert.deepEqual(matchCourseIndex(rows,'35:37').matches.map(m=>m.id),['full','catalog']);
 assert.deepEqual(matchCourseIndex(rows,'35:37').top.map(m=>m.id),['full']);
 assert.deepEqual(matchCourseIndex(rows,'SLX').matches.map(m=>m.id),['single']);
});

test('awaiting or unverified access is visible but never a recommendation',()=>{
 const labels=['Awaiting access','Playback not verified','Pending confirmation','Unavailable','Unknown',''];
 const rows=labels.map((access_status,i)=>row({lesson_id:'blocked-'+i,access_status}));
 rows.push(row({lesson_id:'public',access_status:'Public'}));
 const r=matchCourseIndex(rows,'butterfly');
 assert.equal(r.matches.length,rows.length);
 assert.deepEqual(r.top.map(m=>m.id),['public']);
});

const contrastingRows=[
 row({lesson_id:'low-sweep'}),
 row({lesson_id:'low-entry',segment:'Butterfly guard pummel',technique_type:'entry'}),
 row({lesson_id:'standing-entry',segment:'Butterfly to X-Guard',technique_type:'entry',opponent_posture:'standing (study branch)',start_time:'35:37'}),
 row({lesson_id:'standing-sweep',segment:'Butterfly sweep with elevated partner',technique_type:'sweep',opponent_posture:'standing'})
];
test('an explicit posture and technique constrain the shortlist, not the browseable matches',()=>{
 const r=matchCourseIndex(contrastingRows,'butterfly sweep when they stay low');
 assert.deepEqual(r.top.map(m=>m.id),['low-sweep']);
 assert.equal(r.matches.length,4);
 assert.ok(r.groups.some(g=>g.posture==='Standing opponent'&&g.type==='Entry / transition'));
 assert.deepEqual(matchCourseIndex(contrastingRows,'butterfly entry against standing opponents').top.map(m=>m.id),['standing-entry']);
 assert.deepEqual(new Set(matchCourseIndex(contrastingRows,'butterfly sweep').top.map(m=>m.id)),new Set(['low-sweep','standing-sweep']));
 assert.deepEqual(new Set(matchCourseIndex(contrastingRows,'butterfly when they stay low').top.map(m=>m.id)),new Set(['low-sweep','low-entry']));
 assert.deepEqual(matchCourseIndex(contrastingRows.filter(m=>m.lesson_id!=='low-sweep'),'butterfly sweep when they stay low').top,[]);
});
test('an explicit exclusion does not promote or list the excluded topic and keeps SLX distinct',()=>{
 const rows=[...contrastingRows,row({lesson_id:'single',segment:'Butterfly to single-leg X',technique_type:'entry'})];
 for(const query of ['butterfly but not X-guard','butterfly excluding X-guard']){
  const r=matchCourseIndex(rows,query);
  assert.ok(r.matches.some(m=>m.id==='single'));
  assert.ok(r.matches.some(m=>m.id==='low-sweep'));
  assert.ok(r.matches.every(m=>m.id!=='standing-entry'));
 }
});
test('Class Prep submit renders focused picks, reviewed notes and failure fallback',async()=>{
 const node=tag=>({tag,className:'',textContent:'',children:[],append(...children){this.children.push(...children);},replaceChildren(){this.children=[];}});
 const ids=Object.fromEntries(['form','query','status','results'].map(id=>['course-finder-'+id,node(id)]));
 const form=ids['course-finder-form'],input=ids['course-finder-query'],output=ids['course-finder-results'];
 const button=node('button'),order=[];let failure=false;
 form.querySelector=()=>button;
 form.addEventListener=(event,handler)=>{assert.equal(event,'submit');form.submit=handler;};
 const oldDocument=globalThis.document;
 globalThis.document={createElement:node,getElementById:id=>ids[id]};
 try{
  initCourseFinder({authorize:async()=>{order.push('authorize');},readIndex:async()=>{order.push('read');return {headerKeys:COURSE_HEADERS,rows:contrastingRows};},readReviewed:async()=>{
   order.push('reviewed');if(failure)throw Error('Temporary failure');
   return {headerKeys:REVIEWED_HEADERS,rows:[reviewed({chapter:'Additional sample',position:'side control'})]};
  }});
  input.value='butterfly sweep when they stay low';
  await form.submit({preventDefault:()=>{order.push('prevent default');}});
  assert.deepEqual(order,['prevent default','authorize','read','reviewed']);
  assert.equal(output.children[0].textContent,'Start here');
  assert.equal(output.children[1].children[0].textContent,'Butterfly hook sweep');
  assert.equal(output.children[2].tag,'details');
  assert.equal(output.children[2].children[0].textContent,'All matches (4)');
  assert.equal(button.disabled,false);
  assert.equal(input.readOnly,false);
  assert.match(ids['course-finder-status'].textContent,/across 5 indexed rows/);
  failure=true;
  await form.submit({preventDefault:()=>{}});
  assert.match(ids['course-finder-status'].textContent,/Reviewed lesson notes could not be loaded/);
  assert.equal(output.children[1].children[0].textContent,'Butterfly hook sweep');
 }finally{globalThis.document=oldDocument;}
});

const reviewedEvidence='AI reviewed machine-transcript samples; audio/video not verified';
const reviewed=(over={})=>({source_id:'101',course_id:'01',instructor:'Synthetic coach',course:'Synthetic course',volume:'Volume 2',player_chapter:'8',chapter:'Butterfly hook sweep',opponent_posture:'low',technique_type:'sweep',teaching_summary:'Move weight onto the hook',evidence_level:reviewedEvidence,verified_start:'',source_url,access_status:'Cataloged purchase',...over});
test('reviewed notes replace only an exact publisher locator and do not inherit unverified times',()=>{
 const base=row({instructor:'Synthetic coach',course:'Synthetic course',volume:'2',start_time:'35:37'});
 const dupe=row({lesson_id:'other-course',instructor:'Synthetic coach',course:'A different course',volume:'2'});
 const merged=mergeReviewedLessons([base,dupe],{headers:REVIEWED_HEADERS,rows:[reviewed(),reviewed()]});
 assert.deepEqual(merged.map(r=>r.lesson_id),['other-course','reviewed:101']);
 const match=matchCourseIndex(merged,'butterfly sweep').top[0];
 assert.equal(match.id,'reviewed:101');
 assert.equal(match.row.start_time,'');
 assert.equal(match.row.player_chapter,'8');
 assert.equal(match.row.evidence_level,reviewedEvidence);
 assert.match(match.row.teaching_summary,/weight/);
});
test('chapter identity never guesses with an ambiguous publisher locator; validated time is optional',()=>{
 const duplicated=['a','b'].map(lesson_id=>row({instructor:'Synthetic coach',course:'Synthetic course',volume:'2',lesson_id}));
 const merged=mergeReviewedLessons(duplicated,{headers:REVIEWED_HEADERS,rows:[reviewed({verified_start:'1:05:37'}),reviewed({source_id:'102',chapter:'B',verified_start:'not verified'})]});
 assert.deepEqual(merged.map(r=>r.lesson_id),['a','b','reviewed:101','reviewed:102']);
 assert.equal(merged[2].start_time,'1:05:37');
 assert.equal(merged[3].start_time,'');
 assert.throws(()=>mergeReviewedLessons(duplicated,{headers:['source_id'],rows:[]}),/missing expected columns/);
});
