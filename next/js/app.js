import {initCourseFinder} from './course-finder.js?v=5';
import {parseCourseGuides,mergeCourseGuides,guideBundle} from './course-guides.js?v=23';
import {Sensei} from './sensei.js?v=22';
import {validateReferenceNotes} from './course-references.js?v=22';
import {JournalEditor} from './journal-edit.js?v=18';
import {PrivateLessons} from './privates.js?v=14';
import {OrganizationEditor} from './organization-editor.js?v=12';
import {ORG_TABS} from './organization.js?v=12';
import {LibraryEditor} from './library-editor.js?v=12';
import {makeBookModel,notebookHTML} from './book-model.js?v=23';
import {StrategyMap} from './strategy-map.js?v=12';
import {renderPrep,renderSearch,renderResources,PrepPlayback,sourceLink} from './workspace-tools.js?v=22';
import {read,write,remove,writeBatch} from './store.js';
import {SHEET_ID,connect,disconnect,accessToken,ensureAccess,readTab,readWorkbook,syncEntry,syncLibraryEntry,readOrganization,setupOrganization,saveOrganizationRecord,inspectPendingEntry,readPrivates,syncPrivateLesson,repairTechniqueHeaders,TECHNIQUE_HEADERS,updateJournalEntry} from './sheets.js?v=18';
import {FIELDS,POSITIONS,MAP_NODES,newDraft,localToday,techniqueName,positionKey,canonicalMapKey} from './journal.js?v=12';
import {renderJournal,renderKnowledge,techniqueKey} from './views.js?v=18';
const $=id=>document.getElementById(id);
let draft=newDraft(),queue=[],busy=false,storageFailed=false,limit=12,view='journal',selected='',category='',needsTechniqueRepair=false;
let aiBriefing=null,courseGuides=[];
let workbook=null;let snapshots={},cached=true,logs=[],draftWrites=Promise.resolve(),legacyAudioUrl;
function status(message,error=false){
 for(const id of ['status','review-status','workspace-status']){ $(id).hidden=false;$(id).textContent=message;$(id).classList.toggle('error',error); }
 if(queue.length){$('pending-feedback').hidden=false;$('pending-feedback').textContent=message;$('pending-feedback').classList.toggle('error',error);}
 if(error){const missing=message.match(/techniques: missing headers ([^.]+)/)?.[1].split(',').map(key=>key.trim())||[];if(missing.some(key=>TECHNIQUE_HEADERS.includes(key)))needsTechniqueRepair=true;}
 if(error){logs.push({at:new Date().toISOString(),message});if(logs.length>30)logs.shift();}
}
window.addEventListener('error',()=>status('An unexpected error occurred. Your saved draft is retained. Use Settings → Copy diagnostics.',true));
window.addEventListener('unhandledrejection',()=>status('An operation could not finish. Your saved draft is retained. Use Settings → Copy diagnostics.',true));
const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
function addOptions(input,options,empty='Select…'){
 input.replaceChildren();if(empty!==null){const option=node('option',empty);option.value='';input.append(option);}
 for(const [value,label]of options){const option=node('option',label);option.value=value;input.append(option);}
}
function inputField(key,label,type,parent){
 const wrapper=node('div');wrapper.id='field-'+key;
 if(type==='area')wrapper.className='wide';
 const caption=node('label',label);caption.htmlFor=key;
 const input=node(Array.isArray(type)?'select':type==='area'?'textarea':'input');input.id=key;input.name=key;
 if(Array.isArray(type))addOptions(input,type,null);else if(type==='area')input.rows=3;else input.type=type;
 if(key==='date')input.required=true;
 wrapper.append(caption,input);parent.append(wrapper);return wrapper;
}
for(const [key,label,type]of FIELDS)inputField(key,label,type,$('fields'));
function toggle(key,label,parent){const wrapper=node('label');wrapper.className='toggle';const input=node('input');input.type='checkbox';input.id=key;wrapper.append(input,document.createTextNode(label));parent.append(wrapper);}
const techniqueLinks=node('div');techniqueLinks.className='link-controls';
inputField('existing-technique','Link an existing technique',[] ,techniqueLinks);
toggle('new-technique','New Technique · add to my library',techniqueLinks);
const techniqueMeta=node('div');techniqueMeta.id='technique-meta';techniqueMeta.className='fields link-panel';
inputField('technique_label','Technique name','text',techniqueMeta);inputField('position','Position',POSITIONS,techniqueMeta);techniqueLinks.append(techniqueMeta);$('field-technique').append(techniqueLinks);
const takedownLinks=node('div');takedownLinks.className='link-controls';
inputField('existing-takedown','Link an existing takedown',[],takedownLinks);toggle('new-takedown','New Takedown · add to my library',takedownLinks);
const takedownMeta=node('div');takedownMeta.id='takedown-meta';takedownMeta.className='link-panel';inputField('takedown_label','Takedown name','text',takedownMeta);takedownLinks.append(takedownMeta);$('field-standup').append(takedownLinks);
const mapLinks=node('div');mapLinks.className='wide link-controls';toggle('link-map','Link to Strategy Map',mapLinks);
const mapMeta=node('div');mapMeta.id='map-meta';inputField('map_node','Strategy map reference',MAP_NODES,mapMeta);const note=node('p','Saves a link to the description under Strategy links. Open Strategy links to view the connected description.');note.className='hint';mapMeta.append(note);mapLinks.append(mapMeta);$('fields').append(mapLinks);
// Placeholder values must not implicitly select a position or map node.
addOptions($('position'),POSITIONS);addOptions($('map_node'),MAP_NODES);
function persistDraft(){const snapshot=structuredClone(draft);draftWrites=draftWrites.catch(()=>{}).then(()=>write('draft',snapshot));return draftWrites.catch(()=>{storageFailed=true;status('Local draft storage is unavailable. Keep the page open and copy your words before leaving.',true);throw new Error('Local draft storage unavailable.');});}
function currentLinks(){return {createTechnique:$('new-technique').checked,createTakedown:$('new-takedown').checked,linkMap:$('link-map').checked,existingTechnique:$('existing-technique').value,existingTakedown:$('existing-takedown').value};}
function collect(){return Object.fromEntries([...FIELDS.map(([key])=>key),'position','technique_label','takedown_label','map_node'].map(key=>[key,$(key).value.trim()]));}
function changed(){draft.fields=collect();draft.links=currentLinks();draft.transcript=$('transcript').value;$('original').value=draft.transcript;persistDraft().catch(()=>{});}
function setValue(key,value){const el=$(key);if(el.tagName==='SELECT'&&value&&![...el.options].some(option=>option.value===value)){const option=node('option',value);option.value=value;el.append(option);}el.value=value||'';}
function formVisibility(){
 const type=$('entry_type').value;
 for(const key of ['lesson','standup','rolls'])$('field-'+key).hidden=type!=='class';
 $('field-drillwork').hidden=type!=='drill';$('field-technique').hidden=type==='drill';$('field-gi').hidden=type!=='class';
 $('technique-meta').hidden=!$('new-technique').checked&&!$('existing-technique').value;
 $('takedown-meta').hidden=!$('new-takedown').checked&&!$('existing-takedown').value;
 mapLinks.hidden=type==='drill'; $('map-meta').hidden=!$('link-map').checked;
 $('technique_label').readOnly=!!$('existing-technique').value;
 $('position').disabled=busy||!!$('existing-technique').value;
 $('takedown_label').readOnly=!!$('existing-takedown').value;
}
function fillFields(){
 for(const [key]of FIELDS)setValue(key,draft.fields[key]??draft[key]??'');
 for(const key of ['position','technique_label','takedown_label','map_node'])setValue(key,draft.fields[key]||'');
 $('new-technique').checked=!!draft.links?.createTechnique;$('new-takedown').checked=!!draft.links?.createTakedown;$('link-map').checked=!!draft.links?.linkMap;
 setValue('existing-technique',draft.links?.existingTechnique||'');setValue('existing-takedown',draft.links?.existingTakedown||'');
 $('original').value=draft.transcript;formVisibility();
}
function updateExistingOptions(){
 for(const [id,isTakedown]of [['existing-technique',false],['existing-takedown',true]]){
  const previous=$(id).value;const groups=new Map();for(const row of snapshots.techniques?.rows||[]){if(!techniqueName(row))continue;if((positionKey(row.position)==='takedowns')!==isTakedown)continue;groups.set(techniqueKey(row),row);}
  addOptions($(id),[...groups].map(([key,row])=>[key,techniqueName(row)+(row.position?' · '+(POSITIONS.find(([value])=>value===positionKey(row.position))?.[1]||row.position):'')]),'No library link');
  setValue(id,previous||draft.links?.[isTakedown?'existingTakedown':'existingTechnique']||'');
 }
}
function controls(){renderPendingSaves();journalEditor.setBusy(busy);privateLessons.setBusy(busy);libraryEditor.setBusy(busy);organizationEditor.setBusy(busy);const pending=queue.some(entry=>entry.id===draft.id);for(const id of ['organize','manual','save','connect','refresh','refresh-knowledge','new-draft','disconnect','prep-refresh','search-refresh','resources-refresh','book-build','book-html'])$(id).disabled=busy;for(const id of ['organize','manual','save'])$(id).disabled=busy||pending;for(const input of $('entry-form').querySelectorAll('input,textarea,select'))input.disabled=busy||pending;$('transcript').readOnly=busy||pending;$('organize').textContent=busy?'Please wait…':'Organize my recap';formVisibility();if(pending)$('position').disabled=true;}
$('entry-form').addEventListener('input',()=>{formVisibility();changed();});
$('transcript').addEventListener('input',changed);
for(const [checkbox,existing]of [['new-technique','existing-technique'],['new-takedown','existing-takedown']])$(checkbox).addEventListener('change',()=>{if($(checkbox).checked)$(existing).value='';formVisibility();changed();});
for(const [id,checkbox,name]of [['existing-technique','new-technique','technique_label'],['existing-takedown','new-takedown','takedown_label']])$(id).addEventListener('change',()=>{const row=(snapshots.techniques?.rows||[]).find(row=>techniqueKey(row)===$(id).value);$(checkbox).checked=false;$(name).value=row?techniqueName(row):'';if(id==='existing-technique')setValue('position',row?.position||'');formVisibility();changed();});
function review(){draft.reviewOpen=true;persistDraft().catch(()=>{});fillFields();$('review').hidden=false;$('review').scrollIntoView({behavior:'smooth',block:'start'});}
$('manual').onclick=()=>{changed();review();status('Enter your session details below. Nothing is saved to Sheets until you tap Save.');};
$('organize').onclick=async()=>{
 const transcript=$('transcript').value.trim(),url=$('worker-url').value.trim();
 if(!transcript)return status('Dictate or type your recap in Your words first.',true);
 if(!url)return status('Set the AI Worker URL in Settings, or enter the details yourself.',true);
 if(draft.reviewOpen&&Object.entries(collect()).some(([key,value])=>!['date','entry_type','gi','position','technique_label','takedown_label','map_node'].includes(key)&&value)&&!confirm('Organize again? This replaces the journal fields with a new interpretation. Your library and map choices are kept.'))return;
 changed();busy=true;controls();status('Organizing your recap…');
 try{
  await ensureAccess();await persistDraft();const endpoint=new URL('/parse-workout',url);
  if(endpoint.protocol!=='https:'&&!(['localhost','127.0.0.1'].includes(endpoint.hostname)&&endpoint.protocol==='http:'))throw new Error('Use an HTTPS Worker URL.');
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${accessToken()}`},body:JSON.stringify({transcript,today:localToday()}),signal:AbortSignal.timeout(60000)});
  const result=await response.json().catch(()=>({}));if(!response.ok){if(response.status===401)disconnect();throw new Error(`AI HTTP ${response.status}: ${result.error||'Request failed. Your words are retained.'}`);}
  if(!result.entry||Array.isArray(result.entry)||!['lesson','technique','rolls','standup','drillwork','pearls','notes','fundamentals'].some(key=>typeof result.entry[key]==='string'&&result.entry[key].trim()))throw new Error('AI returned no session details. Your recap is safe.');
  // AI may organize prose, never opt into library creation or map linking.
  for(const [key]of FIELDS)if(typeof result.entry[key]==='string')draft.fields[key]=result.entry[key];
  if(!['class','drill','technique'].includes(draft.fields.entry_type))draft.fields.entry_type='class';
  if(!['gi','nogi'].includes(draft.fields.gi))draft.fields.gi='gi';
  draft.transcript=transcript;await persistDraft();review();status('Ready to review. Use New Technique or New Takedown only when adding a library entry.');
 }catch(error){status(`Organize recap: ${error.message}`,true);}finally{busy=false;controls();}
};
const libraryEditor=new LibraryEditor({host:$('library-editor'),getSnapshots:()=>snapshots,onNotice:status,authorize:ensureAccess,onBusy:value=>{busy=value;controls();},onSave:async entry=>{
 const updated=await syncLibraryEntry(entry);
 for(const [tab,snapshot]of Object.entries(updated)){snapshots[tab]=snapshot;await write('mirror-'+tab,snapshot);}
 cached=false;render();
}});
async function retainOrganization(updated){for(const [tab,snapshot]of Object.entries(updated)){snapshots[tab]=snapshot;await write('mirror-'+tab,snapshot);}render();}
async function initializeOrganization(){
 const latest=await readWorkbook();const response=await fetch('./assets/strategy-layout.json');if(!response.ok)throw new Error('The original map could not load. No layout was replaced.');
 const updated=await setupOrganization(latest,await response.json());await retainOrganization(updated);await loadWorkspace();
}
const organizationEditor=new OrganizationEditor({host:$('organization-editor'),getSnapshots:()=>snapshots,authorize:ensureAccess,onBusy:value=>{busy=value;controls();},onSetup:initializeOrganization,onRefresh:async()=>retainOrganization(await readOrganization()),onSave:async change=>{const updated=await saveOrganizationRecord(change.tab,change.object,{expected:change.expected});await retainOrganization({[change.tab]:updated,...await readOrganization()});}});
$('technique-categories').onclick=event=>{const button=event.target.closest('[data-category]');if(!button)return;category=button.dataset.category;selected='';render();};
const privateLessons=new PrivateLessons({getSnapshot:()=>snapshots.privates,authorize:ensureAccess,onBusy:value=>{busy=value;controls();},onSave:async entry=>{const snapshot=await syncPrivateLesson(entry);snapshots.privates=snapshot;await write('mirror-privates',snapshot);},onRefresh:async()=>{const snapshot=await readPrivates();snapshots.privates=snapshot;await write('mirror-privates',snapshot);}});
const journalEditor=new JournalEditor({host:$('journal-edit-host'),authorize:ensureAccess,isPending:id=>queue.some(entry=>entry.id===id),onBusy:value=>{busy=value;controls();},onNotice:status,onSave:async change=>{const updated=await updateJournalEntry(change);for(const [tab,snapshot]of Object.entries(updated)){snapshots[tab]=snapshot;await write('mirror-'+tab,snapshot);}cached=false;render();}});
$('recent-list').onclick=event=>{const button=event.target.closest('[data-edit-entry]');if(!button||busy)return;const row=snapshots.data?.rows.find(row=>row.id===button.dataset.editEntry);if(row)journalEditor.open(row).catch(error=>status(error.message,true));};
const strategyMap=new StrategyMap({viewport:$('map-viewport'),holder:$('map-holder'),select:$('map-position'),zoomIn:$('map-in'),zoomOut:$('map-out'),fit:$('map-fit'),onSelect:key=>{location.hash='strategy/'+encodeURIComponent(key);}});
const focusURL=new URL('https://docs.google.com/spreadsheets/d/'+encodeURIComponent(SHEET_ID)+'/edit');
focusURL.hash='gid=1820476137';
$('course-finder-class-focus').href=focusURL.href;
initCourseFinder({authorize:ensureAccess,readIndex:()=>readTab('course_index'),readReviewed:()=>readTab('reviewed_lessons')});
const playback=new PrepPlayback({state:$('prep-playback'),play:$('prep-play'),pause:$('prep-pause'),stop:$('prep-stop')});
function render(){
 libraryEditor.update(view,selected);organizationEditor.update();
 const journal=view==='journal',knowledge=['techniques','pearls','fundamentals','strategy'].includes(view);
 $('journal-view').hidden=!journal;$('knowledge-view').hidden=!knowledge;$('strategy-map').hidden=view!=='strategy';if(view==='strategy'){strategyMap.update(snapshots,selected);strategyMap.load().catch(error=>status(error.message,true));}
 for(const type of ['prep','sensei','search','resources','notebook','privates'])$(type+'-view').hidden=view!==type;
 for(const button of document.querySelectorAll('[data-view]')){if(button.dataset.view===view)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');}
 if(journal){const count=renderJournal(snapshots.data,{filter:$('journal-filter').value,type:$('journal-type').value,limit,selected,organization:snapshots});$('recent-state').textContent=`${cached?'Cached on this device':'From Google Sheets'} · ${count} sessions`;}
 else if(knowledge)renderKnowledge(view,snapshots,{filter:$('knowledge-filter').value,selected,category,cached:cached||!!(view==='pearls'?snapshots.pearls?.stale:view==='techniques'?snapshots.techniques?.stale:view==='fundamentals'?snapshots.data?.stale:snapshots.techniques?.stale||snapshots.data?.stale)});
 else if(view==='privates')privateLessons.render(selected);
 else if(view==='prep'){const prep=renderPrep($('prep-content'),snapshots);$('prep-content').hidden=!!aiBriefing;$('prep-ai-content').hidden=!aiBriefing;$('prep-use-notes').hidden=!aiBriefing;if(aiBriefing){$('prep-ai-content').replaceChildren(node('p','AI briefing · '+new Date(aiBriefing.generated_at).toLocaleString()+'. Based on the sources selected when created. Refreshing notes does not rebuild it.'),node('p',aiBriefing.answer.prep.text));const evidence=node('details');evidence.append(node('summary','Briefing sources'));for(const id of aiBriefing.answer.prep.source_ids||[]){const source=aiBriefing.sources.find(item=>item.id===id);if(!source)continue;const p=node('p',source.title+' · ');p.append(sourceLink({tab:source.tab,row:source.source_row},snapshots));evidence.append(p);if(source.evidence)evidence.append(node('p',source.evidence));}$('prep-ai-content').append(evidence);playback.update(aiBriefing.answer.prep.text);}else playback.update(prep.text);}
 else if(view==='search')renderSearch($('history-results'),snapshots,$('history-query').value);
 else if(view==='resources')renderResources($('resource-list'),snapshots,$('resource-query').value);
 const savedNodes=snapshots[ORG_TABS.nodes];if(savedNodes&&!savedNodes.missing&&!savedNodes.loadError){const value=$('map_node').value;addOptions($('map_node'),savedNodes.rows.map(row=>[row.id,row.title]));setValue('map_node',value);}
 updateExistingOptions();
}
for(const button of document.querySelectorAll('[data-view]')){const option=node('option',button.textContent);option.value=button.dataset.view;$('section-menu').append(option);}
$('section-menu').onchange=()=>{location.hash=$('section-menu').value;};
function updateNavigation(){$('section-menu').value=view;$('nav-hint').hidden=true;}
window.addEventListener('resize',updateNavigation);
function route(){const previous=view;const [target,...parts]=location.hash.slice(1).split('/');view=['journal','techniques','pearls','fundamentals','strategy','prep','sensei','search','resources','notebook','privates'].includes(target)?target:'journal';try{selected=decodeURIComponent(parts.join('/'));if(view==='strategy')selected=canonicalMapKey(selected);}catch{selected='';}if(selected){category='';$('private-filter').value='';$('journal-filter').value='';$('journal-type').value='';$('knowledge-filter').value='';}if(previous!==view){category='';$('knowledge-filter').value='';}if(previous==='prep'&&view!=='prep')playback.cancel();render();updateNavigation();if(selected)$(view==='journal'?'recent-list':view==='privates'?'private-list':'knowledge-list').scrollIntoView({block:'start'});}
window.addEventListener('hashchange',route);
for(const button of document.querySelectorAll('[data-view]'))button.onclick=()=>{selected='';category='';$('knowledge-filter').value='';if(location.hash==='#'+button.dataset.view)route();else location.hash=button.dataset.view;};
$('journal-filter').oninput=()=>{selected='';limit=12;render();};$('journal-type').onchange=()=>{selected='';limit=12;render();};$('knowledge-filter').oninput=()=>{selected='';render();};$('more-sessions').onclick=()=>{limit+=12;render();};
$('history-query').oninput=()=>renderSearch($('history-results'),snapshots,$('history-query').value);
const sensei=new Sensei({getSnapshots:()=>snapshots,refreshTraining:loadCompleteWorkbook,authorize:ensureAccess,getToken:accessToken,getURL:()=>$('worker-url').value.trim(),saveBriefing:record=>write('sensei-briefing',record),onBriefing:record=>{aiBriefing=record;render();}});
$('prep-use-notes').onclick=async()=>{await remove('sensei-briefing');aiBriefing=null;render();};
$('reference-import').onchange=async event=>{
 const file=event.target.files[0];if(!file)return;
 try{if(file.size>10000000)throw new Error('Choose a reference JSON file smaller than 10 MB.');const rows=validateReferenceNotes(JSON.parse(await file.text()));await write('course-reference-notes',rows);snapshots.__course_references={rows};$('reference-import-state').textContent=`${rows.length} reference notes saved on this device. Keep your external backup for other devices.`;render();}catch(error){$('reference-import-state').textContent=error.message;}finally{event.target.value='';}
};
$('resource-query').oninput=()=>renderResources($('resource-list'),snapshots,$('resource-query').value);
async function loadCompleteWorkbook(){
 const latest=await readWorkbook();
 for(const [tab,snapshot]of Object.entries(latest.sheets)){
  if(snapshot.readProblem){snapshots[tab]={...(snapshots[tab]||{rows:[]}),stale:true,loadError:true};continue;}
  await write('mirror-'+tab,snapshot);snapshots[tab]=snapshot;
 }
 await write('workbook',latest);workbook=latest;cached=false;render();return latest;
}
async function refreshAllSources(){
 if(busy)return;busy=true;controls();status('Reading every tab from Google Sheets…');
 try{
  await ensureAccess();let syncWarning='';try{await flushQueue();}catch(error){syncWarning=error.message;}const latest=await loadCompleteWorkbook();
  status(`Read ${Object.keys(latest.sheets).length} Sheet tabs.${latest.problems.length?' Some tabs could not be interpreted for app views; their original cells are retained for notebook export: '+latest.problems.map(p=>p.tab).join(', '):''}${syncWarning?' A journal save is still pending; use Journal recovery controls.':''}`);
 }catch(error){status(`Refresh sources: ${error.message}`,true);}finally{busy=false;controls();}
}
for(const id of ['prep-refresh','search-refresh','resources-refresh','book-build','book-html'])$(id).onclick=refreshAllSources;
const bookURLs=[];
function bookMessage(message,error=false){$('book-state').hidden=false;$('book-state').textContent=message;$('book-state').classList.toggle('error',error);}
function bookDownload(bytes,type,name,label){const url=URL.createObjectURL(new Blob([bytes],{type}));bookURLs.push(url);const link=node('a',label);link.href=url;link.download=name;link.className='download-link';$('book-downloads').append(link);}
async function buildNotebook(format){
 if(busy)return;busy=true;controls();bookMessage('Connecting to Google and reading every Sheet tab…');
 try{
  await ensureAccess();let syncWarning='';try{await flushQueue();}catch(error){syncWarning=error.message;}let latest=await loadCompleteWorkbook();
  if(Object.values(ORG_TABS).some(tab=>!latest.sheets[tab])){bookMessage('Saving organization to Sheets for the notebook…');await initializeOrganization();latest=await loadCompleteWorkbook();}
  const stamp=localToday();const pendingNotice=syncWarning?' Pending journal entries remain on this device; this export contains only the current Sheet data.':'';
  if(format==='pdf'){
   const {createNotebookPDF}=await import('./book-pdf.js?v=23');
   const result=await createNotebookPDF(latest,message=>bookMessage(message),{paper:!$('book-white-paper').checked,guides:$('book-guides').checked?courseGuides:[]});
   bookDownload(result.bytes,'application/pdf',`The-Dojo-Notebook-${stamp}.pdf`,'Download PDF notebook');
   bookMessage(`Ready: ${result.pages} pages, ${result.model.tabCount} Sheet tabs, ${result.model.rowCount} original data rows and ${result.model.guideCount} course guides. Snapshot ${latest.fetchedAt}. Use your PDF reader to search or print.${pendingNotice}`);
  }else{
   const model=makeBookModel(latest,{guides:$('book-guides').checked?courseGuides:[]});const {notebookFonts}=await import('./book-fonts.js?v=7');const fontCSS=await notebookFonts();bookDownload(notebookHTML(model,{fontCSS,paper:!$('book-white-paper').checked}),'text/html;charset=utf-8',`The-Dojo-Notebook-${stamp}.html`,'Download searchable HTML notebook');const open=node('a','Open HTML notebook');open.href=bookURLs.at(-1);open.target='_blank';open.rel='noopener';open.className='download-link';$('book-downloads').append(open);
   bookMessage(`Ready: ${model.tabCount} Sheet tabs and ${model.rowCount} original data rows and ${model.guideCount} course guides, with an index and search. Use Open HTML notebook to turn pages, search, or print.${pendingNotice}`);
  }
 }catch(error){bookMessage(`Notebook export: ${error.message}`,true);}finally{busy=false;controls();}
}
function guideStatus(){
 $('guide-count').textContent=courseGuides.length?courseGuides.length+' course guide(s) on this device. Include them below when building your notebook.':'No course guides added on this device yet.';
 $('book-guides').disabled=!courseGuides.length;$('guide-backup').disabled=!courseGuides.length;
}
$('guide-import').onchange=async event=>{
 const file=event.target.files?.[0];if(!file)return;
 try{if(file.size>10000000)throw Error('Choose a guide smaller than 10 MB.');const incoming=parseCourseGuides(await file.text());if(!incoming.length)throw Error('No course guides were found in this file.');const next=mergeCourseGuides(courseGuides,incoming);await writeBatch([['course-guides-previous',courseGuides],['course-guides',next]]);courseGuides=next;guideStatus();$('guide-import-state').textContent=incoming.length+' guide(s) added or updated. Other guides are kept.';}catch(error){$('guide-import-state').textContent=error.message;}finally{event.target.value='';}
};
$('guide-backup').onclick=()=>bookDownload(JSON.stringify(guideBundle(courseGuides),null,2),'application/json','The-Dojo-Course-Guides.json','Download course guides backup');
$('book-build').onclick=()=>buildNotebook('pdf');$('book-html').onclick=()=>buildNotebook('html');
window.addEventListener('pagehide',()=>{for(const url of bookURLs)URL.revokeObjectURL(url);playback.cancel(false);});
async function loadWorkspace(){
 const warnings=[];
 for(const tab of ['data','techniques','pearls']){
  try{const snapshot=await readTab(tab);snapshots[tab]=snapshot;await write('mirror-'+tab,snapshot);}
  catch(error){snapshots[tab]={...(snapshots[tab]||{rows:[],headers:[]}),stale:true,loadError:error.message};warnings.push(`${tab}: ${error.message}`);}
  render();
 }
 try{const snapshot=await readPrivates();snapshots.privates=snapshot;await write('mirror-privates',snapshot);}catch(error){snapshots.privates={...(snapshots.privates||{rows:[],headers:[]}),loadError:error.message,stale:true};warnings.push('Privates: '+error.message);}
 try{await retainOrganization(await readOrganization());}catch(error){warnings.push('Organization: '+error.message);}
 cached=false;render();
 if(warnings.length)throw new Error('Some sections could not refresh: '+warnings.join(' ')+' Other loaded sections remain available.');
}
function renderPendingSaves(){
 $('pending-recovery').hidden=!queue.length;$('pending-recovery').setAttribute('aria-busy',String(busy));const panel=$('pending-saves');panel.hidden=!queue.length;panel.replaceChildren();if(!queue.length)return;
 panel.append(node('h2','Pending journal saves'),node('p','A pending entry is protected from editing because some of its data may already be saved. You can retry it, safely unlock it if nothing was written, or keep it pending and start another entry.'));
 for(const entry of queue){const card=node('article');card.className='session';card.append(node('strong',(entry.date||'Undated')+' · '+(entry.lesson||entry.technique_label||'Training entry')));const actions=node('div');actions.className='actions';
  for(const [label,action]of [['Retry this save',()=>retryPending(entry.id)],['Check & unlock draft',()=>unlockPending(entry.id)],['Download backup',()=>downloadPending(entry)]]){const button=node('button',label);button.type='button';button.className='quiet';button.disabled=busy;button.onclick=action;actions.append(button);}
  if(needsTechniqueRepair||(snapshots.techniques&&TECHNIQUE_HEADERS.some(key=>!(snapshots.techniques.headerKeys||snapshots.techniques.headers||[]).includes(key)))){const repair=node('button','Repair technique headers & retry');repair.type='button';repair.className='primary';repair.disabled=busy;repair.onclick=()=>repairPendingEntry(entry.id);actions.append(repair);}
  if(entry.id===draft.id){const button=node('button','Keep pending & start another entry');button.type='button';button.className='primary';button.disabled=busy;button.onclick=async()=>{await resetDraft();status('Your previous entry is still pending above. You can enter another session now.');};actions.append(button);}card.append(actions);panel.append(card);
 }
}
function downloadPending(entry){const url=URL.createObjectURL(new Blob([JSON.stringify(entry,null,2)],{type:'application/json'}));const link=node('a');link.href=url;link.download='Dojo-pending-entry-'+(entry.date||'backup')+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function retryPending(id){if(busy)return;const entry=queue.find(row=>row.id===id);if(!entry)return;busy=true;controls();try{status('Opening Google sign-in if needed. Your pending entry remains protected…');await ensureAccess();status('Retrying this entry: checking the Sheet and confirming any completed writes…');const updated=await syncEntry(entry);for(const [tab,snapshot]of Object.entries(updated)){snapshots[tab]=snapshot;await write('mirror-'+tab,snapshot);}const remaining=queue.filter(row=>row.id!==id);await write('queue',remaining);queue=remaining;if(draft.id===id)await resetDraft();cached=false;render();status('Saved and confirmed in Google Sheets.');}catch(error){status('Pending save: '+error.message+' Your entry is retained. You can check and unlock it if no rows were written.',true);}finally{busy=false;controls();}}
async function repairPendingEntry(id){
 if(busy)return;const entry=queue.find(row=>row.id===id);if(!entry)return;busy=true;controls();let checked=false;
 try{status('Connecting to Google to check and repair missing technique headers. Your entry is retained…');await ensureAccess();await draftWrites;const backups=await read('journal-recovery-backups')||[];await write('journal-recovery-backups',[...backups,{entry,draft:structuredClone(draft),at:new Date().toISOString(),reason:'before-technique-id-repair'}]);
  snapshots.techniques=await repairTechniqueHeaders();await write('mirror-techniques',snapshots.techniques);checked=true;needsTechniqueRepair=false;status('All required technique headers confirmed. Retrying and checking this journal entry…');
  const updated=await syncEntry(entry);for(const [tab,snapshot]of Object.entries(updated)){snapshots[tab]=snapshot;await write('mirror-'+tab,snapshot);}const remaining=queue.filter(row=>row.id!==id);await write('queue',remaining);queue=remaining;if(draft.id===id)await resetDraft();cached=false;render();status('All required technique headers confirmed. Your journal entry is saved and confirmed in Google Sheets.');
 }catch(error){status((checked?'The technique headers are repaired, but the entry is still pending: ':'Technique header repair could not finish: ')+error.message+' Your pending entry and draft are retained.',true);}finally{busy=false;controls();}
}
async function unlockPending(id){
 if(busy)return;const entry=queue.find(row=>row.id===id);if(!entry)return;busy=true;controls();
 try{status('Opening Google sign-in if needed. Your pending entry remains protected…');await ensureAccess();status('Checking Google Sheets before unlocking. Your entry remains protected during this check…');const result=await inspectPendingEntry(entry);
  if(!result.canEdit){status('Some of this entry is already saved in Google Sheets. Its pending save is retained to prevent duplicates. Use Retry this save to finish, or keep it pending and start another entry.',true);return;}
  await draftWrites;
  const backups=await read('journal-recovery-backups')||[];if(draft.id!==id&&(draft.transcript||Object.entries(draft.fields||{}).some(([key,value])=>!['date','entry_type','gi'].includes(key)&&value))){status('There is another draft open. Finish that draft first, or download this pending entry as a backup. Nothing has been cleared.',true);return;}
  const fields=Object.fromEntries([...FIELDS.map(([key])=>key),'position','technique_label','takedown_label','map_node'].map(key=>[key,entry[key]||'']));const recovered={...newDraft(),id:entry.id,fields,transcript:draft.id===id?draft.transcript:'',reviewOpen:true,links:{createTechnique:!!entry._createTechnique,createTakedown:!!entry._createTakedown,linkMap:!!entry.map_node,existingTechnique:entry.technique_label&&!entry._createTechnique?techniqueKey({label:entry.technique_label,position:entry.position}):'',existingTakedown:entry.takedown_label&&!entry._createTakedown?techniqueKey({label:entry.takedown_label,position:'takedowns'}):''}};
  if(draft.id===id&&draft.transcript&&Object.hasOwn(draft.fields||{},'notes'))recovered.fields.notes=draft.fields.notes;
  const remaining=queue.filter(row=>row.id!==id);await writeBatch([['journal-recovery-backups',[...backups,{entry,draft:structuredClone(draft),at:new Date().toISOString()}]],['queue',remaining],['draft',recovered]]);queue=remaining;draft=recovered;for(const [tab,snapshot]of Object.entries(result.snapshots))snapshots[tab]=snapshot;$('transcript').value=draft.transcript;updateExistingOptions();fillFields();$('review').hidden=false;render();$('review').scrollIntoView({block:'start'});status('No rows from this entry were found in Sheets. Your draft is unlocked for correction; a local recovery backup was kept.');
 }catch(error){status('Could not safely unlock: '+error.message+' The pending entry and draft are retained.',true);}finally{busy=false;controls();}
}
async function resetDraft(){draft=newDraft();await persistDraft();$('transcript').value='';fillFields();$('review').hidden=true;controls();}
async function flushQueue(){
 while(queue.length){const entry=queue[0];const tabs=await syncEntry(entry);for(const [tab,snapshot]of Object.entries(tabs)){await write('mirror-'+tab,snapshot);snapshots[tab]=snapshot;}cached=false;render();const pending=queue.slice(1);await write('queue',pending);queue=pending;if(draft.id===entry.id)await resetDraft();}
}
async function refresh(){if(busy)return;busy=true;controls();try{await ensureAccess();let syncError;try{await flushQueue();}catch(error){syncError=error;}await loadWorkspace();status(syncError?'Saved Sheet entries refreshed. Pending save: '+syncError.message+' Use the recovery buttons above to retry or unlock an unsaved draft.':'Your journal and linked sections are up to date.',!!syncError);}catch(error){status(error.message,true);}finally{busy=false;controls();}}
$('refresh').onclick=refresh;$('refresh-knowledge').onclick=refresh;
$('connect').onclick=async()=>{busy=true;controls();try{await connect();$('connection').textContent='Connected to Google Sheets.';$('connect').textContent='Switch Google account';let syncError;try{await flushQueue();}catch(error){syncError=error;}await loadWorkspace();status(syncError?'Connected and saved entries loaded. Pending save: '+syncError.message+' Use the recovery buttons above.':'Connected. Your journal and linked sections are up to date.',!!syncError);}catch(error){status(error.message,true);}finally{busy=false;controls();}};
$('disconnect').onclick=()=>{disconnect();$('connection').textContent='Disconnected. Drafts and cached entries remain on this device.';$('connect').textContent='Connect Google Sheet';status('Google session disconnected.');};
function entryFromForm(){
 const fields=collect(),links=currentLinks(),type=fields.entry_type;
 if(!fields.date||!/^\d{4}-\d{2}-\d{2}$/.test(fields.date))throw new Error('Choose a training date.');
 if(type!=='class'){fields.lesson='';fields.standup='';fields.rolls='';fields.gi='';}
 if(type!=='drill')fields.drillwork='';else fields.technique='';
 const hasTechnique=type!=='drill'&&(links.createTechnique||!!links.existingTechnique);
 const hasTakedown=type==='class'&&(links.createTakedown||!!links.existingTakedown);
 if(!hasTechnique){fields.technique_label='';fields.position='';}
 if(!hasTakedown)fields.takedown_label='';
 const useMap=type!=='drill'&&links.linkMap; if(!useMap)fields.map_node='';
 if(links.createTechnique&&type!=='drill'&&(!fields.technique_label||!fields.position||!fields.technique))throw new Error('New Technique needs a name, position, and detailed description.');
 if(links.createTakedown&&type==='class'&&(!fields.takedown_label||!fields.standup))throw new Error('New Takedown needs a name and a Standup description.');
 if(useMap&&(!fields.map_node||(!hasTechnique&&!hasTakedown)))throw new Error('A Strategy Map link needs a reference and a new or existing technique/takedown.');
 if(!['lesson','standup','technique','drillwork','rolls','pearls','fundamentals','notes'].some(key=>fields[key]))throw new Error('Add at least one journal detail.');
 return {...fields,id:draft.id,created_at:new Date().toISOString(),notes:[fields.notes,draft.transcript?'Original recap:\n'+draft.transcript:''].filter(Boolean).join('\n\n'),_createTechnique:hasTechnique&&links.createTechnique,_createTakedown:hasTakedown&&links.createTakedown};
}
$('entry-form').onsubmit=async event=>{
 event.preventDefault();if(busy)return;
 let entry;try{entry=entryFromForm();}catch(error){return status(error.message,true);}
 const existing=queue.find(item=>item.id===draft.id);
 if(existing&&JSON.stringify({fields:collect(),links:currentLinks(),transcript:$('transcript').value})!==JSON.stringify(draft.queuedForm))return status('This entry has a pending save. Finish it with Refresh & sync before changing it; your edits are retained in the draft.',true);
 busy=true;controls();
 // Start renewal from the click gesture, but retain the pending entry even if sign-in fails.
 const auth=ensureAccess().then(()=>null,error=>error);
 try{
  changed();await draftWrites;if(!existing){const pending=[...queue,entry];await write('queue',pending);queue=pending;draft.queuedForm={fields:collect(),links:currentLinks(),transcript:$('transcript').value};await persistDraft();}
  status('Saved on this device. Syncing to Google Sheets…');const authError=await auth;if(authError)throw authError;
  await flushQueue();status('Saved and confirmed in Google Sheets. Your linked sections are updated.');
 }catch(error){status(`Save incomplete: ${error.message}\n${queue.length?'Your pending entry is retained. Use Refresh & sync to finish.':'Keep this page open and copy your entry if local storage is unavailable.'}`,true);}finally{busy=false;controls();}
};
$('new-draft').onclick=async()=>{if(!confirm('Start a new draft? Pending saves are kept; this draft will be cleared.'))return;try{await resetDraft();status('Ready for a new session.');}catch(error){status(error.message,true);}};
$('save-settings').onclick=async()=>{try{const value=$('worker-url').value.trim();if(value){const url=new URL(value);if(url.protocol!=='https:'&&!(['localhost','127.0.0.1'].includes(url.hostname)&&url.protocol==='http:'))throw new Error('Use an HTTPS Worker URL.');if(url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('Enter the Worker origin only, without a path or credentials.');}await write('worker-url',value);status('Connection setting saved on this device.');}catch(error){status(error.message,true);}};
$('diagnostics').onclick=async()=>{const report=JSON.stringify({version:'next-0.9',time:new Date().toISOString(),userAgent:navigator.userAgent,input:'native-dictation-or-text',pendingSaves:queue.length,pendingLibrarySave:!!libraryEditor.pending,pendingOrganizationSave:!!organizationEditor.pending,pendingJournalEdit:!!journalEditor.pending,storageFailed,errors:logs},null,2);try{await navigator.clipboard.writeText(report);status('Diagnostics copied. No tokens or training content are included.');}catch{status(report);}};
window.addEventListener('online',async()=>{if(busy||!queue.length)return;busy=true;controls();try{await flushQueue();status('Pending entries synced to Google Sheets.');}catch(error){status(`Pending sync: ${error.message}`,true);}finally{busy=false;controls();}});
async function restoreEarlierRecording(){
 const metadata=await read('recording');if(!metadata)return;const chunks=[];for(let i=0;i<metadata.count;i++){const chunk=await read(`audio-${metadata.id}-${i}`);if(chunk)chunks.push(chunk);}if(!chunks.length)return;
 const blob=new Blob(chunks,{type:metadata.type});legacyAudioUrl=URL.createObjectURL(blob);$('earlier-recording').hidden=false;$('earlier-audio').src=legacyAudioUrl;$('earlier-download').href=legacyAudioUrl;$('earlier-download').download=blob.type.includes('mp4')?'earlier-dojo-recap.m4a':'earlier-dojo-recap.webm';
}
$('discard-audio').onclick=async()=>{if(!confirm('Delete the earlier recording from this device? Download it first if you want to keep it.'))return;try{const metadata=await read('recording');if(metadata){for(let i=0;i<metadata.count;i++)await remove(`audio-${metadata.id}-${i}`);await remove('recording');}$('earlier-recording').hidden=true;if(legacyAudioUrl)URL.revokeObjectURL(legacyAudioUrl);status('Earlier recording removed from this device.');}catch(error){status(error.message,true);}};
try{
 const saved=await read('draft');if(saved)draft={...newDraft(),...saved,links:{...newDraft().links,...saved.links}};
 queue=await read('queue')||[];
 // Preserve unfinished saves made before explicit creation toggles existed.
 for(const entry of queue){if(!Object.hasOwn(entry,'_createTechnique'))entry._createTechnique=!!entry.technique_label;if(!Object.hasOwn(entry,'_createTakedown'))entry._createTakedown=!!entry.takedown_label;}
 workbook=await read('workbook')||null;for(const tab of new Set(['data','techniques','pearls','privates',...Object.values(ORG_TABS),...Object.keys(workbook?.sheets||{})])){const snapshot=await read('mirror-'+tab);if(snapshot)snapshots[tab]={...snapshot,stale:true};}
 const savedGuides=await read('course-guides');if(savedGuides){try{courseGuides=guideBundle(savedGuides).guides;}catch{$('guide-import-state').textContent='Saved guides could not be read. Add your guide backup again.';}}guideStatus();
 const previousBriefing=await read('sensei-briefing');if(previousBriefing?.answer?.prep?.text&&previousBriefing.generated_at)aiBriefing=previousBriefing;
 const referenceNotes=await read('course-reference-notes');if(referenceNotes){try{snapshots.__course_references={rows:validateReferenceNotes(referenceNotes)};}catch{$('reference-import-state').textContent='The saved reference import could not be read. Import your backup again.';}}
 $('worker-url').value=await read('worker-url')||'https://yhe-dojo-next.livingthesearch1.workers.dev';$('transcript').value=draft.transcript;
 updateExistingOptions();fillFields();if(draft.reviewOpen)$('review').hidden=false;
 await restoreEarlierRecording();await libraryEditor.restore();await organizationEditor.restore();await privateLessons.restore();await journalEditor.restore();route();controls();if(queue.length)status(`${queue.length} pending save(s) retained. Use Refresh & sync to finish.`);else if(libraryEditor.pending)status('A library addition has a pending save. Open Techniques, Pearls, Fundamentals, or Strategy links and choose Resume pending save.');
}catch(error){storageFailed=true;status('Local storage could not be loaded. Keep this page open and copy your words before leaving.',true);}

