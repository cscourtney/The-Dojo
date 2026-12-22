import test from 'node:test';
import assert from 'node:assert/strict';
import {courseURL, matchCourseIndex} from '../next/js/course-finder.js';
const source_url='https://example.org/catalog/course';
const row=(over={})=>({lesson_id:'seated',segment:'Butterfly hook sweep',position:'butterfly guard',opponent_posture:'low (study branch)',technique_type:'control; sweep; back take',evidence_level:'Publisher outline',source_url,...over});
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
