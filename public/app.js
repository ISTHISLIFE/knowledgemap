import {connectionNeighborhood,popupPosition,WorkspaceHistory,clampZoom,wheelZoom,zoomOrigin,fittedCamera} from './ergonomics.js';
import {routeConnections} from './routing.js';
import {approveProposal,installProposal,proposalBoard} from './proposals.js';
import {convertTaskToSubject,completionResolver,fixedLevelPositions,snapLevelPosition,nodeReadiness,setTopicProgress,boardIds,pathToBoard,descendantTasks,moveTask,removeNode,restoreLastNode,emptyTrash,questLayoutPositions,treeLayoutPositions} from './model.js';
import {claimTab,recoveryState,recoveryStore,WorkspaceWriter} from './persistence.js';
import {addStarter,validateStarter} from './onboarding.js';
import {todayRecommendations} from './today.js';
import {createSessionClient} from './session.js';
import {learningLevels,levelLabels} from './learning-progress.js';
import {openTutorLoadingScreen} from './tutor-launch.js';
import {mountProviderSettings} from './provider-settings.js';
import {BACKUP_BYTES,OBJECTIVE_LIMIT} from './validation.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>crypto.randomUUID();
let editing=localStorage.getItem('atlas-interaction-mode')==='edit';
let layoutStyle = localStorage.getItem('atlas-layout') === 'cards' ? 'cards' : 'quest';
let questPositions = new Map();
let cardPositions = new Map();
let assistantOpen=false,assistantBusy=false,assistantInput='';
let conversation=[];
const savedDepth=localStorage.getItem('atlas-assistant-depth');
const savedWidth=Number(localStorage.getItem('atlas-assistant-width'));
let assistantDepth=['overview','balanced','detailed'].includes(savedDepth)?savedDepth:'balanced';
let assistantWidth=Number.isInteger(savedWidth)&&savedWidth>=1&&savedWidth<=20?savedWidth:6;
const depthHints={overview:'Broad concepts and how they connect.',balanced:'Focused concepts and practical skills.',detailed:'Small learning steps, mechanisms and applications.'};
const inputDrafts=new Map();
let drawer = null;
let activeArrow = -1;
let arrowSaving = false;
let workspace,config,account,writer,recovery,tabId,current,selected=null,tab='overview',mode='map',zoom=1,query='';
let notesTimer,nodeDrag,starterRequested=false;
let tutorBusy=false;
const tutorConflicts=new Map();
const cameras=new Map();
const history=new WorkspaceHistory();
let historyBusy=false,revealSelected=false,renderFrame,hoveredNode=null,previewNode=null;
const board=()=>workspace.roadmaps.find(b=>b.id===current);
const node=id=>workspace.topics.find(n=>n.id===id)||(workspace.proposals||[]).flatMap(p=>p.tasks).find(n=>n.id===id);
const pendingProposal=()=>workspace.proposals?.find(p=>p.boardId===current);
const displayBoard=()=>proposalBoard(workspace,current);
const owner=id=>workspace.roadmaps.find(b=>boardIds(b).includes(id));
const tasks=()=>descendantTasks(workspace,current);
const status=s=>levelLabels[s];
function nodeProgress(item) {
 if(item.pending)return {state:'pending',label:'Pending approval'};
 if (item.type === 'task') {
  return item.completed
   ? {state:'complete', label:'Complete'}
   : {state:item.status, label:status(item.status)};
 }
 const complete=completionResolver(workspace)(item);
 return complete?{state:'complete',label:'Complete'}:item.status!=='new'?{state:'learning',label:'In progress'}:{state:'new',label:'Not learnt'};
}
const sessionClient=createSessionClient(fetch,navigator.locks);
const api=(url,options={})=>sessionClient.request(url,options,account?.id);
const changeAccount=body=>sessionClient.change(body,account?.id);
const post=(url,body)=>api(url,{method:'POST',body:JSON.stringify(body)});
function notify(message){$('#toast').textContent=message;$('#toast').classList.add('visible');setTimeout(()=>$('#toast').classList.remove('visible'),4500);}
function savedLabel(text,structural){
 if($('#save-state'))$('#save-state').textContent=text;
 if($('#settings-save-state'))$('#settings-save-state').textContent=text;
 if($('#notes'))$('#notes').readOnly=structural;
}
const save=(change,options)=>writer.commit(change,options);
async function flushEdits(){
  clearTimeout(notesTimer);
  if(writer)await writer.flush();
}
function rememberCamera(){const viewport=$('#canvas-viewport');if(viewport)cameras.set(current,{zoom,left:viewport.scrollLeft,top:viewport.scrollTop,offsetX:Number($('#canvas-world')?.dataset.offsetX||0),offsetY:Number($('#canvas-world')?.dataset.offsetY||0)});}
function breadcrumbs(id=current){return pathToBoard(workspace,id).map(b=>`<button data-board="${esc(b.id)}" ${b.id===id?'aria-current="page"':''}>${esc(b.id===workspace.rootRoadmapId?'Knowledge base':b.title)}</button>`).join('<span>/</span>');}
function tree(id=workspace.rootRoadmapId,depth=0){const b=workspace.roadmaps.find(b=>b.id===id);return boardIds(b).map(node).filter(n=>n.type==='subject').map(n=>`<button class="tree-item ${n.childRoadmapId===current?'chosen':''}" style="--depth:${depth}" data-board="${esc(n.childRoadmapId)}"><span>▱</span>${esc(n.title)}</button>${tree(n.childRoadmapId,depth+1)}`).join('');}
async function navigate(id){await flushEdits();drawer=null;activeArrow=-1;rememberCamera();current=id;selected=null;mode='map';query='';zoom=cameras.get(id)?.zoom||1;tab='overview';render();}
function questLayout(){return fixedLevelPositions(displayBoard(),node,'quest');}
function nodePosition(item){
 const automatic = layoutStyle === 'quest' ? questPositions : cardPositions;
 if(nodeDrag?.id===item.id&&nodeDrag.point)return nodeDrag.point;
 return automatic.get(item.id) || item.position;
}
function nodeIcon(item){
 if(item.icon)return item.icon;
 const title=item.title.toLowerCase();
 const symbols=[[/vector|direction|magnitude/,'↗'],[/matrix|matrices|transform/,'▦'],[/dot|product/,'⊙'],[/project|build|application/,'⚒'],[/read|note|explain/,'▤'],[/math|algebra|calculus/,'∑'],[/photo|camera/,'◉'],[/code|program/,'⌘']];
 return symbols.find(([pattern])=>pattern.test(title))?.[1]||(item.type==='subject'?'▱':'✦');
}
function render(){
 if(!workspace)return;
 cancelNodeDrag();
 if(!workspace.roadmaps.some(item=>item.id===current))current=workspace.rootRoadmapId;
 if(selected&&!node(selected))selected=null;
 hoveredNode=null;previewNode=null;
 questPositions=questLayout();
 cardPositions=fixedLevelPositions(displayBoard(),node,'cards');
 $('#app').innerHTML=`<main class="canvas-app ${editing?'edit-mode':'learning-mode'}" style="--map-zoom:${zoom}">
  <nav class="floating-menu" aria-label="Workspace controls">
   <button data-action="settings" aria-label="Settings" title="Settings">⚙</button>
   <button data-action="knowledge" aria-expanded="${drawer==='knowledge'}" aria-controls="workspace-drawer"><span>Knowledge</span></button>
   <div class="interaction-switch" role="group" aria-label="Roadmap interaction mode"><button data-interaction="learning" aria-pressed="${!editing}" title="Learn with the layout locked">Learning</button><button data-interaction="edit" aria-pressed="${editing}" title="Rearrange nodes and edit prerequisites">Edit</button></div>
  </nav>
  <nav class="breadcrumbs floating-breadcrumbs" aria-label="Breadcrumb">${breadcrumbs()}</nav>
  <span id="save-state" class="sr-only" role="status" aria-live="polite">${esc(writer.label)}</span>
  <div class="learning-area nested-area full-canvas">${mode==='today'?today():mode==='outline'?outline():canvas()}</div>
  <nav class="canvas-actions" aria-label="Roadmap actions">
   <button class="secondary" data-action="add-task">+ Add task</button>
   <button class="secondary" data-action="add-subject">+ Add subject</button>
   <button class="secondary" data-action="assistant" aria-expanded="${assistantOpen}">✧ Use chatbot</button>
  </nav>
  ${drawer?workspaceDrawer():''}
  ${mode!=='today'&&pendingProposal()?`<div class="proposal-bar"><span>${pendingProposal().reviewRevision===workspace.revision?`${pendingProposal().tasks.length} tasks awaiting approval`:'Draft needs regeneration'}</span><button class="secondary" data-action="review-proposal">Review draft</button><button class="primary" data-action="approve-proposal" ${assistantBusy||pendingProposal().reviewRevision!==workspace.revision?'disabled':''}>Approve tasks</button></div>`:''}
  ${assistantOpen?assistantPanel():selected?panel(node(selected)):''}
  <div id="node-preview" class="node-preview" role="tooltip" hidden></div>
 </main>`;
 bind();
 savedLabel(writer.label,writer.structural);
 const camera=cameras.get(current);
 if($('#canvas-viewport')&&camera){const world=$('#canvas-world');world.dataset.offsetX=camera.offsetX||0;world.dataset.offsetY=camera.offsetY||0;world.style.translate=`${camera.offsetX||0}px ${camera.offsetY||0}px`;$('#canvas-viewport').scrollLeft=camera.left;$('#canvas-viewport').scrollTop=camera.top;}
 applyHighlights();
 cancelAnimationFrame(renderFrame);renderFrame=requestAnimationFrame(()=>{if(revealSelected&&selected){frameSelection();revealSelected=false;}});
}
function workspaceDrawer(){
 const heading=drawer==='knowledge'?'Knowledge & subjects':'Habits';
 return `<aside id="workspace-drawer" class="workspace-drawer" aria-label="${heading}">
  <div class="drawer-heading"><h2>${heading}</h2><button data-action="close-drawer" aria-label="Close panel">×</button></div>
  ${drawer==='knowledge'?`<label class="search drawer-search">⌕ <input id="search" aria-label="Search knowledge base" placeholder="Search all knowledge…" value="${esc(query)}"></label>
   ${query?searchResults():`<button class="nav" data-board="${esc(workspace.rootRoadmapId)}">▦ Knowledge base</button>
    <nav class="subject-tree" aria-label="Subject hierarchy">${tree()}</nav>
    <div class="drawer-section"><h3>${esc(board().title)}</h3><p class="muted">${esc(board().goal)}</p>
    <div class="segmented"><button data-mode="map" class="${mode==='map'?'selected':''}">Map</button><button data-mode="outline" class="${mode==='outline'?'selected':''}">Outline</button></div>
    <h3>Tasks on this board</h3>${boardIds(board()).map(node).filter(n=>n.type==='task').map(n=>`<button class="drawer-task" data-jump="${esc(n.id)}">${n.completed?'✓':'□'} ${esc(n.title)}</button>`).join('')||'<p class="muted">No tasks on this board.</p>'}</div>`}`:habitContent()}
 </aside>`;
}
function localDay(){
 const parts=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const get=type=>parts.find(part=>part.type===type).value;
 return `${get('year')}-${get('month')}-${get('day')}`;
}
function habitContent(){
 const habits=workspace.habits||[];
 const day=localDay();
 const completed=habits.filter(habit=>habit.completions.includes(day)).length;
 return `<p class="muted">${new Intl.DateTimeFormat(undefined,{weekday:'long',month:'short',day:'numeric'}).format(new Date())} · ${completed} / ${habits.length} completed</p>
  <div class="habit-list">${habits.map(habit=>`<label class="habit-row"><input type="checkbox" data-habit="${esc(habit.id)}" ${habit.completions.includes(day)?'checked':''}><span>${esc(habit.title)}</span></label>`).join('')||'<p class="muted">Add a daily habit to support your learning.</p>'}</div>
  <form id="habit-form"><label class="field">Daily habit<input name="title" required maxlength="160" placeholder="Read for 20 minutes" autocomplete="off"></label><button class="primary wide">Add habit</button></form>`;
}
function subjectCompletionMarkup(item){
 const children=descendantTasks(workspace,item.childRoadmapId),done=children.filter(t=>t.completed).length;
 return `<p class="muted subject-completion">${done} / ${children.length} tasks complete. Completion is automatic.${!children.length?' Add tasks inside this subject to begin.':done===children.length&&!completionResolver(workspace)(item)?' An empty nested subject still needs tasks.':''}</p>`;
}
function subjectHistoryMarkup(item){
 const attempts=workspace.attempts.filter(a=>a.topicId===item.id);
 return attempts.length?`<details class="subject-history"><summary>Previous task reflections (${attempts.length})</summary>${attempts.slice().reverse().map(a=>`<p><small>${esc(new Date(a.at).toLocaleDateString())} · ${esc(status(a.rating))}</small><br>${esc(a.answer)}</p>`).join('')}</details>`:'';
}
function readiness(item){return nodeReadiness(displayBoard(),item,node,workspace);}
function completionDisabled(item){
 if(item.pending)return true;
 if(item.completed)return false;
 const state=readiness(item);
 return state.state==='blocked'&&(!editing||state.blockers.some(n=>n?.type==='subject'));
}
function completionHint(item){
 const state=readiness(item);
 if(state.blockers.some(n=>n?.type==='subject'))return 'Complete every task inside the prerequisite subject first.';
 return completionDisabled(item)?'Complete prerequisites first, or switch to Edit mode to override':'Mark task complete';
}
function readinessSymbol(item){return {ready:'●',blocked:'⊘','in-progress':'▶',complete:'✓',draft:'◇'}[readiness(item).state];}
function readinessMarkup(item){
 const state=readiness(item);
 return `<div class="readiness-info" data-state="${state.state}"><strong>${state.label}</strong>${state.blockers.length?`<span>Complete first: ${state.blockers.map(n=>esc(n?.title||'Missing prerequisite')).join(', ')}.</span>`:state.state==='ready'?'<span>All prerequisites complete. Ready to begin.</span>':''}</div>`;
}
async function setInteractionMode(value){
 await flushEdits();rememberCamera();editing=value;activeArrow=-1;
 localStorage.setItem('atlas-interaction-mode',editing?'edit':'learning');render();
}
function canvas(){const b=displayBoard(),nodes=boardIds(b).map(node);const width=Math.max(1400,...nodes.map(n=>nodePosition(n).x+400)),height=Math.max(900,...nodes.map(n=>nodePosition(n).y+300));return `<section class="canvas-shell ${layoutStyle==='quest'?'quest-view':'cards-view'}"><div id="canvas-viewport" tabindex="0" aria-label="Roadmap canvas" aria-description="Scroll to zoom at the cursor. Drag empty space to pan."><div class="canvas-sizer" style="width:${width*zoom}px;height:${height*zoom}px"><div id="canvas-world" style="width:${width}px;height:${height}px;transform:scale(${zoom})"><svg class="connections" width="${width}" height="${height}" role="group" aria-label="Prerequisite connections"><defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L8 4L0 8" fill="context-stroke"/></marker></defs>${edgesMarkup()}</svg>${nodes.map(n=>{const children=n.type==='subject'?descendantTasks(workspace,n.childRoadmapId):[];return `<article data-progress="${nodeProgress(n).state}" data-readiness="${readiness(n).state}" class="canvas-node ${n.type} ${n.pending?'pending-proposal':''} ${selected===n.id?'focused':''}" style="left:${nodePosition(n).x}px;top:${nodePosition(n).y}px" data-node="${esc(n.id)}">${["left","right"].map(side=>`<button class="connection-port port-${side}" data-connect="${esc(n.id)}" data-side="${side}" aria-label="Connect from ${esc(n.title)} (${side})" title="Drag to connect"></button>`).join('')}${layoutStyle==='quest'?`<div class="drag-handle quest-drag" title="${editing?'Drag horizontally to a free grid position':'Layout locked in Learning mode'}"></div><button class="quest-icon" data-select="${esc(n.id)}" aria-label="${n.type==='subject'?'Select subject':'Open task'}: ${esc(n.title)}" aria-describedby="node-preview">${esc(nodeIcon(n))}</button><span class="readiness-dot" role="img" aria-label="${readiness(n).label}" title="${readiness(n).label}">${readinessSymbol(n)}</span><span class="quest-state" title="${status(n.status)}" aria-label="${status(n.status)}">${n.type==='subject'?'▱':n.completed?'✓':n.status==='learning'?'◐':n.status==='mastered'?'★':n.status==='confident'?'◆':'○'}</span>`:`<div class="drag-handle" title="${editing?'Drag horizontally to a free grid position':'Layout locked in Learning mode'}"><span>${n.type==='subject'?'▱ Subject':'Task'} · ${readiness(n).label}</span><span aria-hidden="true">⠿</span></div><button class="node-title" data-select="${esc(n.id)}">${esc(n.title)}</button><p>${esc(n.objective|| (n.type==='subject'?'A roadmap inside this subject.':'Add notes, resources, and learning evidence.'))}</p><div class="canvas-node-footer">${n.type==='subject'?`<span>${children.filter(t=>t.completed).length} / ${children.length} tasks</span><button class="open-board" data-board="${esc(n.childRoadmapId)}">Open board</button>`:`<label class="complete-toggle"><input type="checkbox" ${completionDisabled(n)?'disabled':''} data-complete="${esc(n.id)}" title="${completionHint(n)}" ${n.completed?'checked':''}>Complete</label><button data-select="${esc(n.id)}">Open task</button>`}</div>`}</article>`;}).join('')}${nodes.length?'':`<div class="empty-board"><button class="primary" data-action="autofill">✦ Auto fill out</button><h2>A place for this subject to grow.</h2><p>Add tasks to work on, or subjects to create smaller roadmaps.</p><button class="primary" data-action="add-task">+ Task</button> <button class="secondary" data-action="add-subject">+ Subject</button></div>`}</div></div></div><footer class="canvas-controls"><span>Drag a node’s dot to connect · Select an arrow to move its ends</span><div><button data-action="zoom-out" aria-label="Zoom out">−</button><span id="map-zoom-label">${zoomLabel()}</span><button data-action="zoom-in" aria-label="Zoom in">+</button><button data-action="fit">Fit board</button><button data-action="layout">Tree layout</button></div></footer></section>`;}
function flowMembership(){
 const visible=displayBoard(),ids=boardIds(visible);
 const automatic=questLayoutPositions(visible);
 const roots=ids.filter(id=>!visible.edges.some(edge=>edge.to===id));
 const membership=new Map(roots.map((id,index)=>[id,index]));
 for(const id of [...ids].sort((a,b)=>automatic.get(b).y-automatic.get(a).y)){
  const parents=visible.edges.filter(edge=>edge.to===id).map(edge=>edge.from);
  if(!parents.length)continue;
  const primary=parents.reduce((best,parent)=>automatic.get(parent).y<automatic.get(best).y?parent:best);
  membership.set(id,membership.get(primary));
 }
 return membership;
}
function flowColour(index){return ['#82a49c','#8e9fbd','#baa17b','#a68cb7','#a7ad80'][index%5]||'#9297a8';}
function edgesMarkup(){
  const heights=new Map(Array.from(document.querySelectorAll('.canvas-node'),card=>[card.dataset.node,card.offsetHeight]));
 const visible=displayBoard(),flow=flowMembership();
 const rectangles=boardIds(visible).map(id=>{
  const item=node(id),position=nodePosition(item),width=layoutStyle==='quest'?84:270;
  const height=heights.get(id)||(layoutStyle==='quest'?84:210);
  return {id,...position,width,height,circular:layoutStyle==='quest'&&item.type==='task'};
 });
 const routes=routeConnections(visible,rectangles);
 return visible.edges.map(({from,to},index)=>{
  const source=node(from),target=node(to);
  const route=routes[index];
  const {x:x1,y:y1}=route.start,{x:x2,y:y2}=route.end;
  const curve=route.path;
  const colour=flowColour(flow.get(from));
  const crossFlow=flow.get(from)!==flow.get(to);
  const label=`${source.title} → ${target.title}`;
  const handles=editing&&index===activeArrow?`<circle class="endpoint" data-endpoint="from" data-edge-index="${index}" cx="${x1}" cy="${y1}" r="8"><title>Drag to change source</title></circle><circle class="endpoint" data-endpoint="to" data-edge-index="${index}" cx="${x2}" cy="${y2}" r="8"><title>Drag to change destination</title></circle>`:'';
  return `<path class="arrow-clearance" data-route-index="${index}" d="${curve}"/><path class="arrow-hit ${index>=board().edges.length?'draft-arrow-hit':''}" data-edge-index="${index}" d="${curve}" role="${editing?'button':'img'}" tabindex="${editing?0:-1}" aria-label="${editing?'Edit arrow':'Prerequisite'}: ${esc(label)}"><title>${esc(label)}</title></path><path style="--flow-colour:${colour}" data-route-index="${index}" class="arrow-line ${crossFlow?'cross-flow-arrow':''} ${index>=board().edges.length?'draft-arrow':''} ${index===activeArrow?'selected-arrow':''}" d="${curve}" fill="none" marker-end="url(#arrow)" aria-hidden="true"/>${handles}`;
 }).join('');
}

function refreshArrows(){
 const svg=$('.connections');
 if(!svg)return;
 svg.querySelectorAll(':scope > path, :scope > circle').forEach(element=>element.remove());
 svg.insertAdjacentHTML('beforeend',edgesMarkup());applyHighlights();
 document.querySelector('.arrow-delete')?.remove();
 if(editing&&activeArrow>=0&&board().edges[activeArrow]){
  const button=document.createElement('button');
  button.className='secondary arrow-delete';
  button.textContent='Delete arrow';
  button.onclick=safely(()=>saveArrowChange(activeArrow,null));
  $('.canvas-shell').append(button);
 }
}
async function saveArrowChange(index,edge){
 if(!editing)return;
 if(arrowSaving)return;
 arrowSaving=true;
 const boardId=current;
 try{
  const original=board().edges[index];
  await save(next=>{
   const target=next.roadmaps.find(b=>b.id===boardId);
   if(!target||index>=0&&(target.edges[index]?.from!==original?.from||target.edges[index]?.to!==original?.to))throw new Error('This connection changed. Try again.');
   if(edge){
    if(edge.from===edge.to)throw new Error('Choose two different nodes.');
    if(target.edges.some((item,i)=>i!==index&&item.from===edge.from&&item.to===edge.to))throw new Error('This arrow already exists.');
    if(index<0)target.edges.push(edge);else target.edges[index]=edge;
   }else target.edges.splice(index,1);
  });
  if(current===boardId){rememberCamera();activeArrow=edge?(index<0?board().edges.length-1:index):-1;render();}
 }catch(error){
  notify(error.message==='Prerequisite cycle'?'This connection would create a circular prerequisite.':error.message);
 }finally{arrowSaving=false;}
}
function startArrowDrag(event){
 if(!editing)return;
 const handle=event.target.closest('[data-connect], [data-endpoint]');
 if(!handle||handle.closest('.pending-proposal')||event.button!==0||arrowSaving)return;
 event.preventDefault();event.stopPropagation();
 const edgeIndex=handle.hasAttribute('data-endpoint')?Number(handle.dataset.edgeIndex):-1;
 const edge=edgeIndex>=0?{...board().edges[edgeIndex]}:{from:handle.dataset.connect};
 const movingEnd=handle.dataset.endpoint||'to';
 const fixedId=movingEnd==='to'?edge.from:edge.to;
 const fixedCard=document.querySelector(`.canvas-node[data-node="${CSS.escape(fixedId)}"]`);
 const rect=fixedCard.getBoundingClientRect();
 const world=$('#canvas-world'),svg=$('.connections');
 const worldPoint=(x,y)=>{const bounds=world.getBoundingClientRect();return {x:(x-bounds.left)/zoom,y:(y-bounds.top)/zoom};};
 const fixed=worldPoint(rect.left+rect.width/2,rect.top+rect.height/2);
 const preview=document.createElementNS('http://www.w3.org/2000/svg','path');
 preview.setAttribute('class','arrow-preview');preview.setAttribute('marker-end','url(#arrow)');svg.append(preview);
 const viewport=$('#canvas-viewport');
 viewport.classList.add('connecting');
 let hovered=null;
 const move=ev=>{
  const point=worldPoint(ev.clientX,ev.clientY);
  const start=movingEnd==='to'?fixed:point,end=movingEnd==='to'?point:fixed;
  preview.setAttribute('d',`M${start.x},${start.y} L${end.x},${end.y}`);
  hovered?.classList.remove('connection-target');
  hovered=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('.canvas-node');
  if(hovered?.dataset.node===fixedId)hovered=null;
  hovered?.classList.add('connection-target');
 };
 const cleanup=()=>{
  window.removeEventListener('pointermove',move);
  window.removeEventListener('pointerup',finish);
  window.removeEventListener('pointercancel',cancel);
  window.removeEventListener('keydown',escape);
  preview.remove();hovered?.classList.remove('connection-target');viewport.classList.remove('connecting');
 };
 const finish=ev=>{
  move(ev);
  const destination=hovered?.classList.contains('pending-proposal')?null:hovered?.dataset.node;
  cleanup();
  if(destination){edge[movingEnd]=destination;saveArrowChange(edgeIndex,edge);}
 };
 const cancel=()=>cleanup();
 const escape=ev=>{if(ev.key==='Escape')cleanup();};
 window.addEventListener('pointermove',move);
 window.addEventListener('pointerup',finish);
 window.addEventListener('pointercancel',cancel);
 window.addEventListener('keydown',escape);
 move(event);
}
function outline(){return `<section class="outline nested-outline">${boardIds(displayBoard()).map(node).map(n=>`<div class="outline-topic ${n.pending?'pending-proposal':''}" data-progress="${nodeProgress(n).state}"><span class="node-symbol">${n.type==='subject'?'▱':n.completed?'✓':'□'}</span><button data-select="${esc(n.id)}"><strong>${esc(n.title)}</strong><small>${readiness(n).label} · ${nodeProgress(n).label} · ${esc(n.objective)}</small></button>${n.type==='subject'?`<button class="secondary" data-board="${esc(n.childRoadmapId)}">Open board</button>`:`<label class="complete-toggle"><input type="checkbox" ${completionDisabled(n)?'disabled':''} data-complete="${esc(n.id)}" title="${completionHint(n)}" ${n.completed?'checked':''}>Complete</label>`}</div>`).join('')||'<p class="muted">This board is empty. Add a task or subject to get started.</p>'}</section>`;}
function searchResults(){const matches=searchMatches();return `<section class="global-results"><h2>${matches.length} results across your knowledge base</h2>${matches.map(n=>`<button class="search-result" data-jump="${esc(n.id)}"><span>${n.type==='subject'?'▱ Subject':'□ Task'}</span><strong>${esc(n.title)}</strong><small>${esc(pathToBoard(workspace,owner(n.id).id).map(b=>b.title).join(' / '))}</small><p>${esc((n.notes||n.objective||n.lesson||'').slice(0,150))}</p></button>`).join('')||'<p class="muted">No matching titles, notes, or resources.</p>'}</section>`;}
function today(){
 return `<section class="today-screen"><h1>Today</h1><div class="today-grid">
  ${todayRecommendations(workspace).map(({title,items})=>`<section class="today-card"><h2>${title}</h2>
   ${items.map(({id,boardId,reason})=>`<button class="today-topic" data-jump="${esc(id)}"><div><strong>${esc(node(id).title)}</strong>
    <small>${esc(pathToBoard(workspace,boardId).map(b=>b.title).join(' / '))}</small><small>${reason}</small></div></button>`).join('')||
    '<p class="muted">No activities here today.</p>'}</section>`).join('')}
 </div></section>`;
}
function panel(n){if(n.pending)return proposalTaskPanel(n);const isSubject=n.type==='subject',tabs=isSubject?['overview','notes']:['overview','notes','practice','tutor'];if(!tabs.includes(tab))tab='overview';const parents=board().edges.filter(e=>e.to===n.id).map(e=>node(e.from));return `<aside class="topic-panel"><div class="panel-top"><span class="eyebrow">${isSubject?'SUBJECT':'TASK'}</span><button data-action="close" aria-label="Close details">×</button></div><h2>${esc(n.title)}</h2><p class="objective">${esc(n.objective)}</p>${readinessMarkup(n)}${sharedProgressMarkup(n)}${isSubject?`<button class="primary wide" data-board="${esc(n.childRoadmapId)}">Open board</button>${subjectCompletionMarkup(n)}`:`<label class="complete-toggle"><input type="checkbox" ${completionDisabled(n)?'disabled':''} data-complete="${esc(n.id)}" title="${completionHint(n)}" ${n.completed?'checked':''}>Task complete</label><label class="field">Learning progress<select id="understanding">${learningLevels.map(s=>`<option value="${s}" ${n.status===s?'selected':''}>${status(s)}</option>`).join('')}</select></label>${tutorMarkup(n)}`}<div class="detail-actions"><button class="secondary" data-action="edit">Edit ${n.type}</button><button class="secondary" data-action="assistant">Ask assistant</button></div><div class="tabs">${tabs.map(t=>`<button data-tab="${t}" class="${tab===t?'active':''}">${t[0].toUpperCase()+t.slice(1)}</button>`).join('')}</div><div class="panel-content">${tab==='overview'?`<h3>${isSubject?'About this subject':'The idea'}</h3><p class="lesson">${esc(n.lesson||'Add an introduction, collect resources, and build your own understanding.')}</p>${isSubject?subjectHistoryMarkup(n):''}${parents.length?`<h3>Prerequisites</h3>${parents.map(p=>`<button class="prerequisite" data-select="${esc(p.id)}">${esc(p.title)}</button>`).join('')}`:''}<h3>Resources <button class="text-button" data-action="source">+ Add</button></h3>${n.sources.map(s=>`<a class="resource" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join('')||'<p class="muted">Save useful links here. Linked pages are not imported.</p>'}<button class="secondary wide delete-node" data-action="delete-node">Delete ${n.type}</button>${isSubject?'':`<button class="secondary wide" data-action="convert-subject">Convert task to subject</button><button class="secondary wide" data-action="move">Move task into a subject</button>`}`:tab==='notes'?`<h3>${isSubject?'Subject notes':'Your understanding'}</h3><p class="muted">Notes save automatically and stay with this ${n.type}.</p><textarea id="notes" rows="12" maxlength="100000" placeholder="Capture ideas, explanations, and open questions…">${esc(n.notes)}</textarea><button class="primary wide" data-action="save-notes">Save notes</button>`:tab==='practice'?`<span class="pill">Self-assessed reflection</span><h3>Explain it in your own words</h3><p>Explain ${esc(n.title.toLowerCase())}. Include an example and a question you still have.</p><textarea id="answer" rows="6" maxlength="30000" placeholder="Write your explanation…"></textarea><label class="field">How did it feel?<select id="rating">${learningLevels.map(s=>`<option value="${s}" ${s===n.status?'selected':''}>${status(s)}</option>`).join('')}</select></label><button class="primary wide" data-action="practice">Save & review tomorrow</button><h3>Previous reflections</h3>${workspace.attempts.filter(a=>a.topicId===n.id).slice().reverse().map(a=>`<details><summary>${new Date(a.at).toLocaleDateString()} · ${status(a.rating)}</summary><p>${esc(a.answer)}</p></details>`).join('')||'<p class="muted">No reflections yet.</p>'}`:`<div class="pill">${config.aiEnabled?'AI connected':'AI key needed'}</div><p class="muted">${config.aiEnabled?'OpenAI receives your question, this task’s title and objective, up to 8,000 characters of its introduction, up to 12,000 characters of its notes, and up to 20 saved resources (titles, URLs and up to 1,000 characters per saved excerpt). Linked pages are not fetched.':'Enable the server’s OpenAI settings to use tutoring.'}</p><textarea id="question" rows="4" maxlength="3000" placeholder="Explain this with an example…"></textarea><button class="primary wide" data-action="ask" ${config.aiEnabled?'':'disabled'}>Ask tutor</button><div id="tutor-answer" class="lesson"></div><button id="save-tutor" class="secondary wide" hidden>Save explanation to notes</button>`}</div></aside>`;}
function modal(content){$('#modal').innerHTML=`<button class="modal-close" aria-label="Close dialog">×</button>${content}`;$('#modal').showModal();$('.modal-close').onclick=()=>$('#modal').close();}
const safely=fn=>(...args)=>{
 try{return Promise.resolve(fn(...args)).catch(error=>notify(error.message));}
 catch(error){notify(error.message);}
};
function assistantPanel(){
 const proposal=pendingProposal();
 const disabled=assistantBusy?'disabled':'';
 return `<aside class="assistant-panel" aria-label="Roadmap chatbot">
  <div class="drawer-heading"><h2>Roadmap assistant</h2><button data-action="assistant" aria-label="Close chatbot">×</button></div>
  <p class="assistant-context">Working in ${esc(board().title)}${selected?` · Selected: ${esc(node(selected)?.title)}`:''}</p>
  <div class="assistant-navigation"><label class="field">Navigate to subject<select id="assistant-subject">${workspace.roadmaps.map(item=>`<option value="${esc(item.id)}" ${item.id===current?'selected':''}>${esc(pathToBoard(workspace,item.id).map(parent=>parent.title).join(' / '))}</option>`).join('')}</select></label></div>
  <div class="assistant-planning" aria-label="Topic planning settings">
   <label class="field">Depth<select id="assistant-depth" ${disabled}><option value="overview" ${assistantDepth==='overview'?'selected':''}>Overview</option><option value="balanced" ${assistantDepth==='balanced'?'selected':''}>Balanced</option><option value="detailed" ${assistantDepth==='detailed'?'selected':''}>Detailed</option></select></label>
   <div class="assistant-width"><label for="assistant-width">Width (topics)</label><div><button type="button" id="assistant-narrower" aria-label="Fewer topics" ${assistantBusy||assistantWidth<=1?'disabled':''}>-</button><input id="assistant-width" type="number" min="1" max="20" step="1" value="${assistantWidth}" ${disabled}><button type="button" id="assistant-wider" aria-label="More topics" ${assistantBusy||assistantWidth>=20?'disabled':''}>+</button></div></div>
  </div>
  <p class="assistant-planning-hint" id="assistant-depth-hint">${depthHints[assistantDepth]}</p>
  <div class="assistant-body">${config.aiEnabled?'':`<div class="notice">Configure a provider in Settings to use AI. Subject navigation is available.</div>`}
  <div class="assistant-messages" role="log" aria-label="Conversation">${conversation.length?conversation.map(item=>`<div class="assistant-message ${item.role}"><span>${item.role==='user'?'You':'Atlas'}</span><p>${esc(item.text)}</p></div>`).join(''):'<p class="muted">Ask me to open a subject, draft connected tasks, or refine a pink proposal. For example, “Create a practical path through vector operations.”</p>'}${assistantBusy?'<p class="muted" role="status">Working on your request…</p>':''}</div>
  ${proposal?`<section class="draft-review"><h3>${proposal.tasks.length} proposed tasks</h3><p>Pink nodes remain drafts until you approve them. Click a node to edit its text.</p><ol>${proposal.tasks.map(task=>`<li><button data-select="${esc(task.id)}">${esc(task.title)}</button></li>`).join('')}</ol><div class="arrow-actions"><button class="primary" data-action="approve-proposal" ${disabled}>Approve tasks</button><button class="secondary" data-action="retry-proposal" ${disabled}>Retry</button><button class="secondary" data-action="discard-proposal" ${disabled}>Discard</button></div></section>`:''}
  </div><p class="assistant-error" role="alert" id="assistant-error"></p>
  <form id="assistant-form"><label class="field">${proposal?'Refine this draft or ask a question':'Message'}<textarea id="assistant-message" rows="3" maxlength="4000" placeholder="${proposal?'Make it more practical, add a project, or shorten the path…':'Describe what you want to learn…'}" ${disabled}>${esc(assistantInput)}</textarea></label><div class="arrow-actions"><button class="secondary" name="intent" value="chat" ${disabled}>Send</button><button class="primary" name="intent" value="generate" ${disabled}>${proposal?'Refine draft':'Draft tasks'}</button></div></form>
 </aside>`;
}
function proposalTaskPanel(task){
 return `<aside class="topic-panel"><div class="panel-top"><span class="eyebrow">AI DRAFT · PENDING APPROVAL</span><button data-action="close" aria-label="Close details">×</button></div><form id="proposal-task-form"><label class="field">Task title<input name="title" maxlength="200" required value="${esc(task.title)}"></label><label class="field">Learning objective<textarea name="objective" rows="3" maxlength="${OBJECTIVE_LIMIT}">${esc(task.objective)}</textarea></label><label class="field">Introduction<textarea name="lesson" rows="5">${esc(task.lesson)}</textarea></label><label class="field">Icon<input name="icon" maxlength="16" value="${esc(task.icon)}"></label><button class="primary wide" ${assistantBusy?'disabled':''}>Save draft edits</button></form><button class="secondary wide" data-action="review-proposal">Refine or approve in chatbot</button></aside>`;
}
async function sendAssistant(message,intent='chat'){
 if(assistantBusy)return;
 if(!message.trim())throw new Error('Enter a message or learning goal.');
 const targetId=current;
 const planning={depth:assistantDepth,width:assistantWidth};
 assistantBusy=true;
 try{
  await flushEdits();
  assistantOpen=true;selected=null;assistantInput='';
  conversation.push({role:'user',text:message});
  conversation=conversation.slice(-40);rememberCamera();render();
  const response=await post('/api/assistant',{boardId:targetId,message,intent,baseRevision:writer.committed.revision,planning,history:conversation.slice(-17,-1)});
  if(response.action==='navigate'){
   if(current===targetId)await navigate(response.boardId);
  }else if(response.action==='propose'){
   await save(next=>installProposal(next,response.proposal));
  }
  conversation.push({role:'assistant',text:response.message});
 }catch(error){
  assistantInput=message;
  conversation.push({role:'assistant',text:error.message});
  notify(error.message);
 }finally{
  assistantBusy=false;assistantOpen=true;rememberCamera();render();
  const body=$('.assistant-body');if(body)body.scrollTop=body.scrollHeight;
 }
}
async function approveCurrentProposal(){
 if(assistantBusy)return;
 const proposal=pendingProposal();
 if(!proposal)throw new Error('No draft is awaiting approval on this board.');
 await save(next=>approveProposal(next,proposal.id));
 conversation.push({role:'assistant',text:'Approved. These tasks and connections are now part of your roadmap.'});
 selected=null;rememberCamera();render();
}
async function discardCurrentProposal(){
 if(assistantBusy)return;
 const id=pendingProposal()?.id;
 await save(next=>{next.proposals=(next.proposals||[]).filter(item=>item.id!==id);});
 selected=null;rememberCamera();render();
 notify('Draft discarded.');
}
function bindAssistant(){
 if($('#assistant-depth'))$('#assistant-depth').onchange=event=>{
  assistantDepth=event.target.value;localStorage.setItem('atlas-assistant-depth',assistantDepth);
  $('#assistant-depth-hint').textContent=depthHints[assistantDepth];
 };
 const setWidth=value=>{
  if(!Number.isInteger(value)||value<1||value>20){$('#assistant-width').value=assistantWidth;return;}
  assistantWidth=value;localStorage.setItem('atlas-assistant-width',String(value));
  $('#assistant-width').value=value;
  $('#assistant-narrower').disabled=value<=1;$('#assistant-wider').disabled=value>=20;
 };
 if($('#assistant-width'))$('#assistant-width').onchange=event=>setWidth(Number(event.target.value));
 if($('#assistant-narrower'))$('#assistant-narrower').onclick=()=>setWidth(assistantWidth-1);
 if($('#assistant-wider'))$('#assistant-wider').onclick=()=>setWidth(assistantWidth+1);
 if($('#assistant-message')){
  $('#assistant-message').oninput=event=>assistantInput=event.target.value;
  $('#assistant-message').onkeydown=event=>{
   if(event.key!=='Enter'||event.shiftKey||event.isComposing||event.keyCode===229)return;
   event.preventDefault();
   const send=$('#assistant-form button[value="chat"]');
   if(!event.repeat&&!assistantBusy&&send&&!send.disabled)$('#assistant-form').requestSubmit(send);
  };
 }
 if($('#assistant-form'))$('#assistant-form').onsubmit=safely(async event=>{
  event.preventDefault();
  await sendAssistant(assistantInput,event.submitter?.value||'chat');
 });
 if($('#assistant-subject'))$('#assistant-subject').onchange=safely(async()=>{
  const id=$('#assistant-subject').value;
  await navigate(id);assistantOpen=true;selected=null;render();
 });
 if($('#proposal-task-form'))$('#proposal-task-form').onsubmit=safely(async event=>{
  event.preventDefault();if(assistantBusy)return;
  const data=new FormData(event.currentTarget);
  if(!data.get('title').trim())throw new Error('Enter a task title.');
  const objective=editedObjective(event.currentTarget.elements.objective);
  const id=selected;
  await save(next=>{
   const proposal=next.proposals?.find(item=>item.tasks.some(task=>task.id===id));
   if(!proposal)throw new Error('This draft has changed. Review the latest draft.');
   const item=proposal.tasks.find(item=>item.id===id);
   Object.assign(item,{title:data.get('title').trim(),objective:objective??item.objective,
    lesson:data.get('lesson'),icon:data.get('icon').trim()});
   if(proposal.reviewRevision===next.revision)proposal.reviewRevision++;
  });
  rememberCamera();render();notify('Draft updated.');
 });
}
function sharedProgressMarkup(item){
 const linked=workspace.topics.filter(n=>n.topicId===item.topicId);
 return `<details class="shared-progress"><summary>${item.type==='subject'?'Subject locations':linked.length>1?`Progress shared across ${linked.length} nodes`:'Topic progress & locations'}</summary>${linked.map(n=>`<button class="linked-location" data-jump="${esc(n.id)}"><strong>${esc(n.title)}</strong><small>${esc(pathToBoard(workspace,owner(n.id).id).map(b=>b.title).join(' / '))}</small></button>`).join('')}${item.type==='subject'?'<p class="muted">Complete every task in this subject to unlock its dependents. Subject completion follows this roadmap, including nested subjects.</p>':''}<small class="topic-identity">Topic ID: <code>${esc(item.topicId)}</code></small></details>`;
}
function notifySharedProgress(id){
 const count=workspace.topics.filter(n=>n.topicId===node(id)?.topicId).length;
 if(count>1)notify(`Progress synced across ${count} linked nodes.`);
}
function tutorMarkup(item){
 const linked=workspace.knowledgeTopics.find(record=>record.id===item.topicId)?.tutorProgress;
 const conflict=tutorConflicts.get(item.topicId);
 return `<button class="primary wide" data-action="open-tutor" ${tutorBusy?'disabled':''}>${tutorBusy?'Connecting…':'Learn in tutor'}</button>
 ${!config.tutorEnabled?'<p class="muted">Connect the tutor in the roadmap server settings to launch this task.</p>':''}
 ${linked?'<button class="secondary wide" data-action="sync-tutor">Sync tutor progress</button><p class="muted">Ratings sync while this roadmap is open. Task completion is tracked separately.</p>':''}
 ${conflict?`<div class="notice" role="alert">Both apps have a new rating. Tutor: ${esc(status(conflict.status))}. Choose which to keep.<div class="arrow-actions"><button class="secondary" data-action="tutor-use-local">Use roadmap rating</button><button class="secondary" data-action="tutor-use-remote">Use tutor rating</button></div></div>`:''}`;
}
async function syncTutorTask(id,{action='sync',resolution,onStage=()=>{}}={}){
 const item=node(id);
 if(tutorBusy||!item||item.type!=='task')return;
 const record=workspace.knowledgeTopics.find(record=>record.id===item.topicId);
 if(action==='sync'&&(!config.tutorEnabled||!record?.tutorProgress))return;
 tutorBusy=true;
 const activeWriter=writer;
 let changed=false;
 const button=action==='launch'?document.querySelector('[data-action="open-tutor"]'):null;
 if(button){button.disabled=true;button.textContent='Preparing lesson…';}
 try{
  onStage('Saving your task…');
  await flushEdits();
  const before=node(id),identity=before.topicId,localStatus=before.status;
  const baseline=JSON.stringify(workspace.knowledgeTopics.find(record=>record.id===identity)?.tutorProgress);
  onStage('Preparing your lesson…');
  const result=await post('/api/tutor-session',{action,topicId:id,resolution,baseRevision:writer.committed.revision});
  if(writer!==activeWriter)return result;
  if(result.conflict){tutorConflicts.set(identity,result);changed=true;notify('Progress changed in both apps. Open the task and choose which rating to keep.');return result;}
  const currentRecord=workspace.knowledgeTopics.find(record=>record.id===identity);
  // A rating edited during the request remains pending for the next sync.
  if(node(id)?.topicId!==identity||JSON.stringify(currentRecord?.tutorProgress)!==baseline)return result;
  if(node(id)?.status!==localStatus){
   // First launch may finish after a newer rating was saved. Retain the link so
   // that newer rating is still discoverable as a pending edit on the next sync.
   if(action==='launch'&&baseline===undefined){
    await save(next=>{
     const progress=next.knowledgeTopics.find(record=>record.id===identity);
     if(progress&&!progress.tutorProgress)progress.tutorProgress=result.progress;
    },{record:false});
    changed=true;
   }
   return result;
  }
  if(localStatus!==result.status||JSON.stringify(currentRecord.tutorProgress)!==JSON.stringify(result.progress)){
   await save(next=>{
    const current=next.topics.find(item=>item.id===id),progress=next.knowledgeTopics.find(record=>record.id===identity);
    if(current?.type!=='task'||current.topicId!==identity||current.status!==localStatus||JSON.stringify(progress?.tutorProgress)!==baseline)throw new Error('The task changed during sync. Its saved rating will sync on the next attempt.');
    setTopicProgress(next,id,{status:result.status});
    progress.tutorProgress=result.progress;
   },{record:false});
   changed=true;
  }
  if(tutorConflicts.delete(identity))changed=true;
  return result;
 }finally{
  tutorBusy=false;
  if(changed){rememberCamera();render();}
  else if(button?.isConnected){button.disabled=false;button.textContent='Learn in tutor';}
 }
}
async function openTutorTask(){
 if(tutorBusy)return;
 const id=selected;
 const loading=openTutorLoadingScreen(node(id)?.title||'Your roadmap task',{onClose:()=>syncLinkedTutorTasks()});
 try{
  const result=await syncTutorTask(id,{action:'launch',onStage:message=>loading.update(message)});
  if(!result?.url)throw new Error('Return to the roadmap and try opening this task again.');
  loading.update('Opening your tutor…');
  loading.open(result.url);
 }catch(error){loading.fail(error.message);throw error;}
}
async function syncLinkedTutorTasks(){
 if(!writer||!config.tutorEnabled||tutorBusy||document.visibilityState!=='visible'||document.activeElement?.matches('input,textarea,select')||$('#modal')?.open)return;
 const ids=workspace.knowledgeTopics.filter(record=>record.type==='task'&&record.tutorProgress&&!tutorConflicts.has(record.id))
  .map(record=>workspace.topics.find(item=>item.type==='task'&&item.topicId===record.id)?.id).filter(Boolean);
 for(const id of ids){
  try{await syncTutorTask(id);}catch(error){notify(`Tutor progress is pending: ${error.message}`);break;}
 }
}
async function selectNode(id){
 await flushEdits();rememberCamera();selected=id;assistantOpen=false;drawer=null;query='';tab='overview';revealSelected=true;render();
 if(node(id)?.type==='task'&&workspace.knowledgeTopics.find(record=>record.id===node(id).topicId)?.tutorProgress)syncTutorTask(id).catch(error=>notify(error.message));
}
async function jumpToNode(id){
 const target=owner(id);if(!target)return;
 if(current!==target.id)await navigate(target.id);
 mode='map';await selectNode(id);
 const card=document.querySelector(`[data-node="${CSS.escape(id)}"]`);card?.classList.add('search-found');
 setTimeout(()=>card?.classList.remove('search-found'),2000);
}
async function openSearch(){
 await flushEdits();rememberCamera();drawer='knowledge';revealSelected=true;render();$('#search')?.focus();$('#search')?.select();
}
function searchMatches(){
 const q=query.trim().toLowerCase();return !q?[]:workspace.topics.filter(n=>[n.title,n.objective,n.notes,n.lesson,...n.sources.map(s=>s.title)].join(' ').toLowerCase().includes(q));
}
function applyHighlights(){
 const id=hoveredNode||selected,context=id?connectionNeighborhood(displayBoard(),id):null;
 const matching=new Set(drawer==='knowledge'?searchMatches().map(n=>n.id):[]);
 document.querySelectorAll('.canvas-node').forEach(card=>{
  card.classList.toggle('context-dimmed',!!context&&!context.nodes.has(card.dataset.node));
  card.classList.toggle('context-related',!!context&&context.nodes.has(card.dataset.node));
  card.classList.toggle('search-match',matching.has(card.dataset.node));
 });
 document.querySelectorAll('[data-route-index]').forEach(path=>{
  path.classList.toggle('context-dimmed',!!context&&!context.edges.has(Number(path.dataset.routeIndex)));
  path.classList.toggle('context-related',!!context&&context.edges.has(Number(path.dataset.routeIndex)));
 });
}
function visibleCanvasBounds(){
 const view=$('#canvas-viewport').getBoundingClientRect();
 const bounds={left:view.left+24,right:view.right-24,top:view.top+110,bottom:view.bottom-100};
 const left=$('.workspace-drawer')?.getBoundingClientRect(),right=$('.assistant-panel,.canvas-app>.topic-panel')?.getBoundingClientRect();
 if(left)bounds.left=Math.max(bounds.left,left.right+24);
 if(right)bounds.right=Math.min(bounds.right,right.left-24);
 // Narrow screens use a sheet; the selected node is shown again when it closes.
 if(bounds.right-bounds.left<100){bounds.left=view.left+24;bounds.right=view.right-24;}
 return bounds;
}
function frameSelection(){
 const viewport=$('#canvas-viewport'),card=document.querySelector(`[data-node="${CSS.escape(selected||'')}"]`);
 if(!viewport||!card)return;
 const bounds=visibleCanvasBounds(),rect=card.getBoundingClientRect();
 viewport.scrollLeft+=rect.left+rect.width/2-(bounds.left+bounds.right)/2;
 viewport.scrollTop+=rect.top+rect.height/2-(bounds.top+bounds.bottom)/2;
 // At overview zoom the world can be smaller than the viewport, so scrolling
 // alone cannot frame a node. Translate the camera for the remaining distance.
 const actual=card.getBoundingClientRect(),world=$('#canvas-world');
 const x=Number(world.dataset.offsetX||0)+(bounds.left+bounds.right)/2-actual.left-actual.width/2;
 const y=Number(world.dataset.offsetY||0)+(bounds.top+bounds.bottom)/2-actual.top-actual.height/2;
 world.dataset.offsetX=x;world.dataset.offsetY=y;world.style.translate=`${x}px ${y}px`;
 rememberCamera();
}
function hidePreview(){const popup=$('#node-preview');if(popup)popup.hidden=true;previewNode=null;}
function showPreview(id,card){
 const item=node(id),popup=$('#node-preview');if(!item||!popup||layoutStyle!=='quest'||(selected===id&&!assistantOpen))return;
 previewNode=id;
 const children=item.type==='subject'?descendantTasks(workspace,item.childRoadmapId):[];
 popup.innerHTML=`<span class="node-summary-type">${item.type==='subject'?'Subject':'Task'} · ${esc(readiness(item).label)} · ${esc(nodeProgress(item).label)}</span><strong>${esc(item.title)}</strong>${readinessMarkup(item)}<p>${esc(item.objective||(item.type==='subject'?'Select to view this subject, then open its roadmap.':'Select to open notes, resources and practice.'))}</p>${item.type==='subject'?`<span class="node-summary-progress">${children.filter(t=>t.completed).length} / ${children.length} tasks complete · Select to view details</span>`:''}`;
 popup.hidden=false;
 const rect=card.getBoundingClientRect(),size=popup.getBoundingClientRect();
 const position=popupPosition(rect,size,{left:12,right:innerWidth-12,top:80,bottom:innerHeight-85});
 popup.style.left=position.x+'px';popup.style.top=position.y+'px';
}
function bindNodeInteractions(){
 let timer;
 document.querySelectorAll('.canvas-node').forEach(card=>{
  const id=card.dataset.node;
  card.onpointerenter=()=>{clearTimeout(timer);hoveredNode=id;applyHighlights();showPreview(id,card);};
  card.onpointerleave=()=>{hoveredNode=null;applyHighlights();timer=setTimeout(hidePreview,180);};
  card.addEventListener('focusin',()=>{hoveredNode=id;applyHighlights();showPreview(id,card);});
  card.addEventListener('focusout',event=>{if(!card.contains(event.relatedTarget)){hoveredNode=null;applyHighlights();hidePreview();}});
 });
 const popup=$('#node-preview');
 if(popup){popup.onpointerenter=()=>clearTimeout(timer);popup.onpointerleave=hidePreview;}
}
async function restoreHistory(direction){
 if(historyBusy)return;
 historyBusy=true;
 try{
  clearTimeout(notesTimer);
  let stack,other,previous;
  await save(currentWorkspace=>{
   stack=direction==='undo'?history.undo:history.redo;
   other=direction==='undo'?history.redo:history.undo;
   if(!stack.length)throw new Error(`Nothing to ${direction}.`);
   previous=currentWorkspace;
   return stack.at(-1);
  },{record:false,replace:true});
  stack.pop();other.push(previous);
  if(!workspace.roadmaps.some(b=>b.id===current))current=workspace.rootRoadmapId;
  if(selected&&!node(selected))selected=null;
  activeArrow=-1;rememberCamera();render();notify(direction==='undo'?'Change undone.':'Change redone.');
 }finally{historyBusy=false;}
}
window.addEventListener('keydown',event=>{
 if(!workspace)return;
 const modifier=event.ctrlKey||event.metaKey,typing=event.target.closest('input,textarea,select,[contenteditable="true"]');
 if(modifier&&event.key.toLowerCase()==='k'){
  if($('#modal').open)return;event.preventDefault();safely(openSearch)();return;
 }
 if($('#modal').open)return;
 if(modifier&&!typing&&['z','y'].includes(event.key.toLowerCase())){
  event.preventDefault();safely(()=>restoreHistory(event.key.toLowerCase()==='y'||event.shiftKey?'redo':'undo'))();return;
 }
 if(event.key==='Escape'){
  hidePreview();hoveredNode=null;
  if(assistantOpen)safely(()=>action('assistant'))();
  else if(drawer)safely(()=>action('close-drawer'))();
  else if(selected)safely(()=>action('close'))();
  else applyHighlights();
 }
});
window.addEventListener('resize',()=>{hidePreview();if(selected)frameSelection();});
async function setLayout(layout){
 await flushEdits();rememberCamera();layoutStyle=layout;
 localStorage.setItem('atlas-layout',layoutStyle);cameras.clear();zoom=1;activeArrow=-1;mode='map';render();
}
function bind(){
 document.querySelectorAll('[data-interaction]').forEach(button=>button.onclick=safely(()=>setInteractionMode(button.dataset.interaction==='edit')));
 document.querySelectorAll('[data-board]').forEach(b=>b.onclick=safely(()=>navigate(b.dataset.board)));
 document.querySelectorAll('[data-select]').forEach(b=>b.onclick=safely(async()=>{await selectNode(b.dataset.select);}));
 document.querySelectorAll('[data-action]').forEach(b=>b.onclick=safely(()=>action(b.dataset.action)));
 document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=safely(async()=>{await flushEdits();rememberCamera();mode=b.dataset.mode;query='';render();}));
 document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=safely(async()=>{await flushEdits();rememberCamera();tab=b.dataset.tab;render();}));
 document.querySelectorAll('[data-jump]').forEach(b=>b.onclick=safely(async()=>{await jumpToNode(b.dataset.jump);}));
 document.querySelectorAll('[data-complete]').forEach(b=>b.onchange=safely(async()=>{
  const {complete:id}=b.dataset,completed=b.checked;
  try{await save(next=>{
   const item=next.topics.find(n=>n.id===id),parent=next.roadmaps.find(b=>boardIds(b).includes(id));
   const state=nodeReadiness(parent,item,key=>next.topics.find(n=>n.id===key),next);
   if(completed&&state.state==='blocked'&&(!editing||state.blockers.some(n=>n?.type==='subject')))throw new Error('Complete the prerequisite tasks and subject roadmaps first.');
   return setTopicProgress(next,id,{completed});
  });notifySharedProgress(id);}
  finally{rememberCamera();render();}
 }));
 if($('#search'))$('#search').oninput=e=>{rememberCamera();query=e.target.value;const cursor=e.target.selectionStart;render();$('#search').focus();$('#search').setSelectionRange(cursor,cursor);};
 if($('#understanding'))$('#understanding').onchange=safely(async e=>{
  const id=selected,status=e.target.value;
  try{await save(next=>setTopicProgress(next,id,{status}));notifySharedProgress(id);await syncTutorTask(id);}
  finally{rememberCamera();render();}
 });
 if($('#notes'))$('#notes').oninput=e=>{
  try{
   writer.note(selected,e.target.value);workspace=writer.view();clearTimeout(notesTimer);
   notesTimer=setTimeout(()=>writer.flush().catch(error=>notify(error.message)),550);
  }catch(error){e.target.value=node(selected)?.notes??'';notify(error.message);}
 };
 document.querySelectorAll('[data-habit]').forEach(control=>control.onchange=safely(async()=>{
  const day=localDay(),checked=control.checked,id=control.dataset.habit;
  try{await save(next=>{
   const habit=next.habits.find(habit=>habit.id===id);
   habit.completions=habit.completions.filter(date=>date!==day);
   if(checked)habit.completions.push(day);
  });}
  finally{rememberCamera();render();}
 }));
 if($('#habit-form'))$('#habit-form').onsubmit=safely(async event=>{
  event.preventDefault();
  const title=new FormData(event.currentTarget).get('title').trim();
  if(!title)throw new Error('Enter a habit name.');
  await save(next=>{(next.habits??=[]).push({id:uid(),title,completions:[]});});
  rememberCamera();render();
 });
 for(const key of ['answer','question']){
  const input=$('#'+key);if(input){input.value=inputDrafts.get(`${selected}:${key}`)||input.value;input.oninput=()=>inputDrafts.set(`${selected}:${key}`,input.value);}
 }
 bindAssistant();
 bindCanvas();
}
function cancelNodeDrag(){
 if(!nodeDrag)return;
 const {handle,pointerId}=nodeDrag;
 nodeDrag=null;
 handle.onpointermove=handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=null;
 if(handle.hasPointerCapture(pointerId))handle.releasePointerCapture(pointerId);
}
function zoomLabel(){return `${(zoom*100).toLocaleString(undefined,{maximumFractionDigits:zoom<.1?2:0})}%`;}
function positionWorld(left,top){
 const world=$('#canvas-world'),viewport=$('#canvas-viewport');
 world.style.translate='0px 0px';viewport.scrollLeft=0;viewport.scrollTop=0;
 const base=world.getBoundingClientRect(),x=left-base.left,y=top-base.top;
 world.dataset.offsetX=x;world.dataset.offsetY=y;world.style.translate=`${x}px ${y}px`;
}
function zoomAt(value,x,y){
 const world=$('#canvas-world');if(!world)return;
 const next=clampZoom(value);if(next===zoom)return;
 hidePreview();
 const old=world.getBoundingClientRect(),origin=zoomOrigin(zoom,next,{x,y},{x:old.left,y:old.top});
 zoom=next;
 $('.canvas-app').style.setProperty('--map-zoom',zoom);
 world.style.transform=`scale(${zoom})`;
 $('.canvas-sizer').style.width=parseFloat(world.style.width)*zoom+'px';
 $('.canvas-sizer').style.height=parseFloat(world.style.height)*zoom+'px';
 positionWorld(origin.x,origin.y);
 $('#map-zoom-label').textContent=zoomLabel();
 rememberCamera();
}
function bindCanvas(){const viewport=$('#canvas-viewport');if(!viewport)return;
 let panning=false;
 viewport.addEventListener('wheel',event=>{
  if(event.target.closest('input,textarea,select,[contenteditable="true"]')||!event.deltaY)return;
  event.preventDefault();
  if(nodeDrag||viewport.classList.contains('connecting')||panning)return;
  zoomAt(wheelZoom(zoom,event.deltaY,event.deltaMode,viewport.clientHeight),event.clientX,event.clientY);
 },{passive:false});
 bindNodeInteractions();viewport.addEventListener('scroll',()=>{
  const focused=document.activeElement?.closest('.canvas-node');
  if(focused)requestAnimationFrame(()=>showPreview(focused.dataset.node,focused));else hidePreview();
 },{passive:true});
 const arrows=$('.connections');
 refreshArrows();
 viewport.addEventListener('pointerdown',startArrowDrag);
 arrows.onclick=event=>{
  const hit=event.target.closest('.arrow-hit');
  if(!editing||!hit||hit.classList.contains('draft-arrow-hit'))return;
  activeArrow=Number(hit.dataset.edgeIndex);refreshArrows();
 };
 arrows.onkeydown=event=>{
  if(editing&&['Enter',' '].includes(event.key)&&event.target.matches('.arrow-hit:not(.draft-arrow-hit)')){
   event.preventDefault();activeArrow=Number(event.target.dataset.edgeIndex);refreshArrows();
  }
 };
 viewport.onpointerdown=e=>{
  if(e.button!==0||e.target.closest('button,input,.canvas-node,[data-edge-index]'))return;
  e.preventDefault();
  hidePreview();activeArrow=-1;refreshArrows();
  const start=$('#canvas-world').getBoundingClientRect(),x=e.clientX,y=e.clientY;
  panning=true;viewport.setPointerCapture(e.pointerId);
  viewport.onpointermove=ev=>positionWorld(start.left+ev.clientX-x,start.top+ev.clientY-y);
  const end=()=>{panning=false;viewport.onpointermove=null;viewport.onpointerup=null;viewport.onpointercancel=null;rememberCamera();};
  viewport.onpointerup=viewport.onpointercancel=end;
 };
 document.querySelectorAll('.drag-handle').forEach(handle=>{
  handle.onpointerdown=event=>{
   if(!editing||event.button!==0||nodeDrag)return;
   hidePreview();event.preventDefault();event.stopPropagation();
   const card=handle.closest('.canvas-node'),id=card.dataset.node,layout=layoutStyle;
   const start={...nodePosition(node(id))},x=event.clientX,y=event.clientY;
   const {pointerId}=event;
   handle.setPointerCapture(pointerId);
   nodeDrag={id,handle,pointerId};
   handle.onpointermove=move=>{
    if(move.pointerId!==pointerId)return;
    const dx=(move.clientX-x)/zoom,dy=(move.clientY-y)/zoom;
    if(Math.abs(dx)+Math.abs(dy)<3&&!nodeDrag.point)return;
    const occupied=boardIds(displayBoard()).filter(other=>other!==id).map(other=>nodePosition(node(other)));
    const point=snapLevelPosition({x:start.x+dx,y:start.y+dy},start.y,occupied,{gap:layout==='cards'?320:160});
    if(point.x===start.x&&!nodeDrag.point)return;
    nodeDrag.point=point;
    card.style.left=point.x+'px';card.style.top=point.y+'px';refreshArrows();
   };
   handle.onpointerup=safely(async end=>{
    if(end.pointerId!==pointerId)return;
    const {point}=nodeDrag;
    cancelNodeDrag();
    if(!point)return;
    try{
     await save(next=>{
      const proposal=next.proposals?.find(item=>item.tasks.some(task=>task.id===id));
      const item=proposal?.tasks.find(task=>task.id===id)??next.topics.find(task=>task.id===id);
      if(!item)throw new Error('This node changed. Try again.');
      (item.upwardPositions??={})[layout]=point;
      if(proposal?.reviewRevision===next.revision)proposal.reviewRevision++;
     });
    }finally{rememberCamera();render();}
   });
   handle.onpointercancel=handle.onlostpointercapture=end=>{
    if(end.pointerId===pointerId)render();
   };
  };
 });
 viewport.onkeydown=e=>{
  if(e.target!==viewport)return;
  const direction={ArrowRight:[-100,0],ArrowLeft:[100,0],ArrowDown:[0,-100],ArrowUp:[0,100]}[e.key];
  if(!direction)return;e.preventDefault();const world=$('#canvas-world').getBoundingClientRect();
  positionWorld(world.left+direction[0],world.top+direction[1]);rememberCamera();
 };
}
function createNode(workspace,target,type,title){
 const count=boardIds(target).length;
 const item={id:uid(),type,title,objective:'',lesson:'',notes:'',sources:[],status:'new',completed:false,reviewAt:null,
  position:{x:100+(count%3)*340,y:Math.min(19000,100+Math.floor(count/3)*250)}};
 if(type==='subject'){
  item.childRoadmapId=uid();
  workspace.roadmaps.push({id:item.childRoadmapId,title,goal:'',sections:[{id:uid(),title:'Nodes',topicIds:[]}],edges:[]});
 }
 workspace.topics.push(item);target.sections[0].topicIds.push(item.id);return item;
}
function editedObjective(field){
 if(field.value===field.defaultValue.replace(/\r\n?/g,'\n'))return;
 if(field.value.length>OBJECTIVE_LIMIT)throw new Error('Enter an objective of 4,000 characters or fewer.');
 return field.value;
}
function editNode(type,id){const n=id?node(id):null;const boardId=current;modal(`<h2>${n?'Edit':'Add'} ${type}</h2><form id="node-form"><label class="field">Name<input name="title" value="${esc(n?.title||'')}" maxlength="200" required autofocus></label><label class="field">${type==='subject'?'Scope of this subject':'Task or learning objective'}<textarea name="objective" rows="2" maxlength="${OBJECTIVE_LIMIT}">${esc(n?.objective||'')}</textarea></label><label class="field">Icon (symbol or emoji)<input name="icon" maxlength="16" value="${esc(n?.icon||'')}" placeholder="${esc(nodeIcon(n||{title:'',type}))}"></label><label class="field">Introduction<textarea name="lesson" rows="3" maxlength="30000">${esc(n?.lesson||'')}</textarea></label>${type==='subject'?'<p class="muted">This subject contains its own roadmap. Open it to add tasks and more subjects.</p>':''}<button class="primary wide">Save ${type}</button></form>`);
 $('#node-form').onsubmit=safely(async event=>{
  event.preventDefault();const data=new FormData(event.currentTarget),title=data.get('title').trim();
  const objective=editedObjective(event.currentTarget.elements.objective);
  if(!title)throw new Error('Enter a name.');
  let selectedId;
  await save(next=>{
   const target=next.roadmaps.find(item=>item.id===boardId);
   const item=id?next.topics.find(node=>node.id===id):target&&createNode(next,target,type,title);
   if(!item)throw new Error('This roadmap or node changed. Try again.');
   const objectiveChanged=objective!==undefined&&objective!==item.objective;
   Object.assign(item,{title,objective:objective??item.objective,lesson:data.get('lesson'),icon:data.get('icon').trim()});
   if(type==='subject'){
    const child=next.roadmaps.find(roadmap=>roadmap.id===item.childRoadmapId);
    child.title=title;
    if(objectiveChanged)child.goal=item.objective;
   }
   selectedId=item.id;
  });
  selected=selectedId;tab='overview';mode='map';query='';$('#modal').close();render();
 });
}
async function action(name){
 if(name==='open-tutor'){await openTutorTask();return;}
 if(name==='sync-tutor'){await syncTutorTask(selected);return;}
 if(name==='tutor-use-local'||name==='tutor-use-remote'){await syncTutorTask(selected,{resolution:name==='tutor-use-local'?'local':'remote'});return;}
 if(!editing&&['add-task','add-subject','edit','move','generate','delete-node','convert-subject','layout','approve-proposal'].includes(name))await setInteractionMode(true);
 if(name==='assistant'){await flushEdits();rememberCamera();assistantOpen=!assistantOpen;drawer=null;revealSelected=true;render();return;}
 if(name==='review-proposal'){await flushEdits();rememberCamera();assistantOpen=true;selected=null;render();return;}
 if(name==='autofill'){assistantOpen=true;selected=null;await sendAssistant(`Fill out this empty roadmap for ${board().title}. ${board().goal||''}`.slice(0,OBJECTIVE_LIMIT),'generate');return;}
 if(name==='approve-proposal'){await approveCurrentProposal();return;}
 if(name==='discard-proposal'){await discardCurrentProposal();return;}
 if(name==='retry-proposal'){await sendAssistant(pendingProposal().goal.slice(0,OBJECTIVE_LIMIT),'generate');return;}

 if(name==='search'){await openSearch();return;}
 if(name==='undo'||name==='redo'){await restoreHistory(name);return;}
 if(['knowledge','habits','close-drawer'].includes(name)){
  await flushEdits();rememberCamera();drawer=name==='close-drawer'||drawer===name?null:name;query='';revealSelected=true;render();return;
 }

 if(name==='convert-subject'){await flushEdits();confirmSubjectConversion();return;}
 if(name==='delete-node'){await flushEdits();confirmNodeDeletion();return;}
 if(name==='undo-node'){await save(restoreLastNode);$('#modal').close();rememberCamera();activeArrow=-1;render();notify('Node restored');return;}
 if(['add-task','add-subject','edit','move','generate','today'].includes(name))await flushEdits();
 if(name==='add-task'||name==='add-subject')editNode(name==='add-task'?'task':'subject');
 if(name==='edit')editNode(node(selected).type,selected);
 if(name==='close'){await flushEdits();rememberCamera();selected=null;render();}
 if(name==='today'){rememberCamera();mode=mode==='today'?'map':'today';drawer=null;assistantOpen=false;query='';selected=null;render();}
 if(name==='save-notes'){await flushEdits();notify('Notes saved');}
 if(name==='zoom-in'||name==='zoom-out'){
  const bounds=visibleCanvasBounds();
  zoomAt(zoom*(name==='zoom-in'?1.25:.8),(bounds.left+bounds.right)/2,(bounds.top+bounds.bottom)/2);
 }
 if(name==='fit'){
  const viewport=$('#canvas-viewport');if(!viewport)return;
  const nodes=boardIds(displayBoard()).map(node);
  const rectangles=nodes.map(item=>({ ...nodePosition(item),width:layoutStyle==='quest'?84:270,height:document.querySelector(`[data-node="${CSS.escape(item.id)}"]`)?.offsetHeight||(layoutStyle==='quest'?84:210)}));
  const x=rectangles.length?Math.min(...rectangles.map(r=>r.x)):100,y=rectangles.length?Math.min(...rectangles.map(r=>r.y)):110;
  const width=rectangles.length?Math.max(...rectangles.map(r=>r.x+r.width))-x:460;
  const height=rectangles.length?Math.max(...rectangles.map(r=>r.y+r.height))-y:300;
  const camera=fittedCamera({x,y,width,height},visibleCanvasBounds()),view=viewport.getBoundingClientRect();
  zoom=camera.zoom;revealSelected=false;
  cameras.set(current,{zoom,left:0,top:0,offsetX:camera.x-view.left,offsetY:camera.y-view.top});render();
 }
 if(name==='layout'){
  const id=current,layout=layoutStyle;
  await save(next=>{
   const target=next.roadmaps.find(item=>item.id===id);
   const members=new Set(boardIds(target));
   const proposal=next.proposals?.find(item=>item.boardId===id);
   for(const item of [...next.topics.filter(item=>members.has(item.id)),...(proposal?.tasks??[])]){
    if(item.upwardPositions)delete item.upwardPositions[layout];
   }
  });
  await action('fit');notify('Tree layout applied. Ctrl+Z to undo.');
 }
 if(name==='source')addResource(selected);
 if(name==='practice')await saveReflection();
 if(name==='ask')await askTutor();
 if(name==='export')downloadWorkspace(workspace);
 if(name==='settings')settings();
 if(name==='generate')starterForm();
 if(name==='move')moveTaskDialog();
}
function addResource(id){
 modal(`<h2>Add resource</h2><form id="source-form"><label class="field">Title<input name="title" required maxlength="500"></label>
 <label class="field">URL<input name="url" type="url" required maxlength="2048" placeholder="https://…"></label>
 <button class="primary">Save link</button></form>`);
 $('#source-form').onsubmit=safely(async event=>{
  event.preventDefault();const data=new FormData(event.currentTarget),url=new URL(data.get('url'));
  if(!['http:','https:'].includes(url.protocol))throw new Error('Use an HTTP or HTTPS URL.');
  await save(next=>{next.topics.find(item=>item.id===id).sources.push({title:data.get('title').trim(),url:url.href});});
  $('#modal').close();render();
 });
}
async function saveReflection(){
 const answer=$('#answer').value.trim(),id=selected,rating=$('#rating').value;
 if(!answer)throw new Error('Write a reflection first.');
 const tomorrow=new Date();
 tomorrow.setDate(tomorrow.getDate()+1);
 await save(next=>{
  setTopicProgress(next,id,{status:rating,reviewAt:tomorrow.toISOString()});
  next.attempts.push({id:uid(),topicId:id,answer,rating,at:new Date().toISOString()});
 });
 await syncTutorTask(id);
 inputDrafts.delete(`${id}:answer`);
 render();notify('Reflection saved. Review scheduled for tomorrow.');
}
async function askTutor(){
 const button=document.querySelector('[data-action="ask"]'),id=selected,question=$('#question').value;
 if(!question.trim())throw new Error('Enter a question for the tutor.');
 button.disabled=true;button.textContent='Thinking…';
 try{
  await flushEdits();
  const {answer}=await post('/api/tutor',{topicId:id,question,baseRevision:writer.committed.revision});
  if(button.isConnected&&selected===id){
   $('#tutor-answer').textContent=answer;$('#save-tutor').hidden=false;
   $('#save-tutor').onclick=safely(async event=>{
    const control=event.currentTarget;
    control.disabled=true;
    try{
     await save(next=>{next.topics.find(item=>item.id===id).notes+='\n\nAI explanation\n'+answer;});
     control.hidden=true;notify('Explanation saved to notes');
    }finally{control.disabled=false;}
   });
  }
 }finally{if(button.isConnected){button.disabled=false;button.textContent='Ask tutor';}}
}
function downloadWorkspace(value,name='atlas-knowledge-base.json'){
 const anchor=document.createElement('a');
 anchor.href=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));
 anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(anchor.href),1000);
}
function confirmSubjectConversion(){
 const item=node(selected),id=item?.id;
 if(!item||item.type!=='task')throw new Error('Select a task to convert.');
 modal(`<h2>Convert ${esc(item.title)} to a subject?</h2><p>This keeps its notes, resources and prerequisite arrows, and creates an empty roadmap inside it.</p><p>Tasks depending on this subject stay blocked until all tasks inside it are complete. An empty subject stays incomplete.</p><div class="arrow-actions"><button class="secondary" id="cancel-convert">Cancel</button><button class="primary" id="confirm-convert">Convert to subject</button></div>`);
 $('#cancel-convert').onclick=()=>$('#modal').close();
 $('#confirm-convert').onclick=safely(async event=>{
  const button=event.currentTarget;button.disabled=true;
  try{
   await save(next=>convertTaskToSubject(next,id));
   $('#modal').close();selected=id;tab='overview';rememberCamera();render();
   notify('Converted to subject. Complete its roadmap to unlock dependent tasks.');
  }finally{button.disabled=false;}
 });
}
function confirmNodeDeletion(){
 const target=node(selected);
 const preview=removeNode(workspace,target.id);
 const entry=preview.trash.at(-1);
 const description=target.type==='subject'
  ? `This removes this subject, ${entry.boards.length} nested roadmap(s), and ${entry.nodes.length-1} contained node(s). Restore it from Settings → Recently deleted, or use Ctrl+Z.`
  : 'This removes the task and its connected arrows. Restore it from Settings → Recently deleted, or use Ctrl+Z.';
 const draftImpact=entry.proposalLinks.length||entry.proposals.length
  ? '<p>Connected draft arrows and nested drafts also move to Recently deleted. If you replace an affected draft, restoring may require workspace Undo.</p>' : '';
 modal(`<h2>Delete ${esc(target.title)}?</h2><p>${description}</p>${draftImpact}<div class="arrow-actions"><button class="secondary" id="cancel-delete">Cancel</button><button class="primary delete-node" id="confirm-delete">Delete ${target.type}</button></div>`);
 $('#cancel-delete').onclick=()=>$('#modal').close();
 $('#confirm-delete').onclick=safely(async()=>{
  const dialog=$('#modal');
  const preventClose=event=>event.preventDefault();
  dialog.addEventListener('cancel',preventClose);
  dialog.querySelectorAll('button').forEach(button=>button.disabled=true);
  try{
   await save(next=>removeNode(next,target.id));
   rememberCamera();selected=null;activeArrow=-1;cameras.clear();
   dialog.close();render();notify('Node deleted. Ctrl+Z to undo, or restore in Settings.');
  }finally{
   dialog.removeEventListener('cancel',preventClose);
   dialog.querySelectorAll('button').forEach(button=>button.disabled=false);
  }
 });
}
function moveTaskDialog(){
 const id=selected,targets=workspace.roadmaps.filter(item=>item.id!==current);
 modal(`<h2>Move task</h2><p>Notes, resources and reflections move with the task. Existing board arrows are removed.
 If a pending draft connects to this task, review the draft before moving.</p><form id="move-form">
 <label class="field">Destination roadmap<select name="target">${targets.map(item=>`<option value="${esc(item.id)}">${esc(pathToBoard(workspace,item.id).map(b=>b.title).join(' / '))}</option>`).join('')}</select></label>
 <button class="primary" ${targets.length?'':'disabled'}>Move task</button></form>`);
 $('#move-form').onsubmit=safely(async event=>{
  event.preventDefault();const target=new FormData(event.currentTarget).get('target');
  await save(next=>moveTask(next,id,target));
  $('#modal').close();await navigate(target);await selectNode(id);
 });
}

function settings(){
 const trashCount=workspace.trash?.length??0;
 modal(`<h2>Your knowledge base</h2><p>${account?.provider==='development'?'Your workspace is saved locally for your development account.':account?'Your workspace is stored in your Atlas account.':'This workspace uses local file storage.'}</p>
 ${account?`<div class="settings-row"><strong>Account</strong><span>${esc(account.name||account.email)}</span></div><button class="secondary" id="sign-out">Sign out</button>`:''}
 <div class="settings-row"><strong>AI</strong><span>${config.aiEnabled?'Connected':'Unavailable'}</span></div>
 ${config.mode==='local'?'<details><summary>AI API settings</summary><div id="ai-provider-settings"></div></details>':'<p class="muted">AI API settings are managed by this deployment.</p>'}
 <h3>Workspace</h3>
 <div id="settings-layout" class="settings-layout" role="group" aria-label="Node layout">
 <button class="secondary" data-settings-layout="quest" aria-pressed="${layoutStyle==='quest'}">Quest</button>
 <button class="secondary" data-settings-layout="cards" aria-pressed="${layoutStyle==='cards'}">Cards</button></div>
 <div class="settings-tools">
 <button class="secondary" id="settings-today" aria-pressed="${mode==='today'}">${mode==='today'?'Return to roadmap':'Today'}</button>
 <button class="secondary" id="settings-habits">Habits</button>
</div>
 <p class="muted" id="settings-save-state">${esc(writer.label)}</p>
 <h3>History & recovery</h3><div class="arrow-actions">
 <button class="secondary" id="history-undo" ${history.undo.length?'':'disabled'}>Undo change</button>
 <button class="secondary" id="history-redo" ${history.redo.length?'':'disabled'}>Redo change</button></div>
 <p class="muted">Ctrl+Z to undo · Ctrl+Shift+Z to redo. Change history lasts for this session.</p>
 <details><summary>Recently deleted (${trashCount})</summary><p class="muted">${esc(workspace.trash?.at(-1)?.title||'Nothing to restore.')}</p>
 <div class="arrow-actions"><button class="secondary" id="restore-deleted" ${trashCount?'':'disabled'}>Restore last deleted node</button>
 <button class="secondary delete-node" id="empty-trash" ${trashCount?'':'disabled'}>Empty trash</button></div></details>
 <h3>Backups</h3><button class="secondary" id="export">Export backup</button>
 ${config.mode==='local'&&localStorage.getItem('atlas-recovery')?'<button class="secondary" id="legacy-export">Export old browser draft</button>':''}
 <label class="field">Import backup<input id="import" type="file" accept=".json"></label>
 <p class="muted">Import replaces the current workspace. Older backup formats are upgraded during validation.</p>`);
 document.querySelectorAll('[data-settings-layout]').forEach(button=>button.onclick=safely(async()=>{
  await setLayout(button.dataset.settingsLayout);
  document.querySelectorAll('[data-settings-layout]').forEach(item=>item.setAttribute('aria-pressed',String(item.dataset.settingsLayout===layoutStyle)));
 }));
 mountProviderSettings($('#ai-provider-settings'),{api,onSaved:async()=>{config=await api('/api/config');notify('AI settings updated.');}});
 for(const [id,name] of [['settings-today','today'],['settings-habits','habits']]){
  $('#'+id).onclick=safely(async()=>{$('#modal').close();await action(name);});
 }
 if($('#sign-out'))$('#sign-out').onclick=safely(async event=>{
  const button=event.currentTarget;button.disabled=true;
  try{
   await flushEdits().catch(error=>{if(!recovery.read())throw error;});
   await changeAccount({action:'sign-out'});location.reload();
  }
  finally{button.disabled=false;}
 });
 $('#history-undo').onclick=safely(async()=>{await restoreHistory('undo');$('#modal').close();});
 $('#history-redo').onclick=safely(async()=>{await restoreHistory('redo');$('#modal').close();});
 $('#restore-deleted').onclick=safely(()=>action('undo-node'));
 $('#empty-trash').onclick=safely(async event=>{
  if(historyBusy||!confirm(`Permanently delete all ${trashCount} trash entries? This also clears this window’s undo and redo history.`))return;
  const button=event.currentTarget;
  button.disabled=true;
  historyBusy=true;
  try{
   await save(emptyTrash,{record:false});
   history.undo.length=history.redo.length=0;
   settings();notify('Trash emptied.');
  }finally{historyBusy=false;button.disabled=false;}
 });
 $('#export').onclick=()=>downloadWorkspace(workspace);
 if($('#legacy-export'))$('#legacy-export').onclick=safely(()=>downloadWorkspace(JSON.parse(localStorage.getItem('atlas-recovery')),'atlas-old-browser-draft.json'));
 $('#import').onchange=safely(async event=>{
  const input=event.target,file=input.files[0];
  if(!file)return;
  try{
   if(file.size>BACKUP_BYTES)throw new Error('This backup exceeds the 2 MB workspace limit.');
   let incoming;
   try{incoming=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));}
   catch{throw new Error('Choose a valid UTF-8 JSON backup.');}
   if(!confirm('Replace this workspace with the selected backup?'))return;
   await save(()=>incoming,{replace:true});
   current=workspace.rootRoadmapId;selected=null;mode='map';activeArrow=-1;cameras.clear();$('#modal').close();render();
  }finally{input.value='';}
 });
}

function starterForm(details={}){
 modal(`<h2>New learning roadmap</h2><form id="starter-form">
 <label class="field">What do you want to learn or be able to do?<textarea name="goal" rows="3" required maxlength="1600">${esc(details.goal)}</textarea></label>
 <label class="field">Starting level (optional)<input name="level" maxlength="200" value="${esc(details.level)}"></label>
 <label class="field">Time available (optional)<input name="time" maxlength="200" value="${esc(details.time)}" placeholder="30 minutes twice a week"></label>
 ${details.goal?`<label class="field">What should change?<textarea name="refinement" maxlength="600" rows="2">${esc(details.refinement)}</textarea></label>`:''}
 <div class="arrow-actions"><button class="primary">${details.goal?'Update draft':'Draft my roadmap'}</button><button class="secondary" type="button" id="manual-roadmap">Create a subject manually</button></div>
 <p class="muted">${config.aiEnabled?'Atlas sends these details to OpenAI to draft the roadmap.':'Atlas will use a deterministic planning template.'}</p></form>`);
 $('#manual-roadmap').onclick=()=>editNode('subject');
 $('#starter-form').onsubmit=safely(async event=>{
  event.preventDefault();
  if(starterRequested)return;
  const form=event.currentTarget,submit=event.submitter,request=Object.fromEntries(new FormData(form));
  starterRequested=true;submit.disabled=true;submit.textContent='Drafting…';
  try{
   const result=await post('/api/generate',request);
   if(form.isConnected&&$('#modal').open)starterReview(result,request);
  }finally{starterRequested=false;submit.disabled=false;submit.textContent=details.goal?'Update draft':'Draft my roadmap';}
 });
}

function starterReview({source,draft:input},details){
 const draft=validateStarter(input);
 const titleKey=value=>value.normalize('NFKC').trim().toLowerCase();
 const existing=workspace.knowledgeTopics.filter(item=>item.type==='task');
 modal(`<h2>${esc(draft.title)}</h2><p class="pill">${source==='ai'?'OpenAI draft':'Deterministic starter template'}</p>
 <h3>Outcome</h3><p>${esc(draft.outcome)}</p><h3>Assumptions</h3>
 <ul>${draft.assumptions.map(value=>`<li>${esc(value)}</li>`).join('')}</ul>
 <h3>First activity</h3><p>${esc(draft.sections[0].topics[0].lesson)}</p>
 <form id="accept-starter">${draft.sections.map((section,i)=>`<h3>${esc(section.title)}</h3><ol>${section.topics.map((topic,j)=>{
  const matches=existing.filter(item=>titleKey(item.title)===titleKey(topic.title));
  return `<li><strong>${esc(topic.title)}</strong> · ${esc(topic.objective)}
   ${matches.length?`<label class="field">Topic progress<select name="${i}:${j}"><option value="">Create a separate topic</option>
    ${matches.map(item=>`<option value="${esc(item.id)}">Reuse ${esc(item.title)} (${esc(item.id)})</option>`).join('')}</select></label>`:''}</li>`;
 }).join('')}</ol>`).join('')}
 <div class="arrow-actions"><button class="primary">Start learning</button><button class="secondary" id="refine-starter" type="button">Refine roadmap</button></div></form>`);
 $('#refine-starter').onclick=()=>starterForm(details);
 $('#accept-starter').onsubmit=safely(async event=>{
  event.preventDefault();
  const submit=event.submitter,reuse=Object.fromEntries(new FormData(event.currentTarget));
  submit.disabled=true;
  try{
   let applied;
   await save(next=>{applied=addStarter(next,draft,uid,reuse);return applied.workspace;});
   $('#modal').close();await navigate(applied.boardId);await selectNode(applied.firstTaskId);
  }finally{submit.disabled=false;}
 });
}

function showRecovery(record,stale=false){
 const currentCopy=!stale&&recoveryState(record,workspace)==='current';
 modal(`<h2>${currentCopy?'Recover unsaved notes?':'A newer workspace is saved'}</h2>
 <p>${currentCopy?'An interrupted edit left a recovery copy in this tab.':'This tab’s recovery copy belongs to an older revision. Export the copy to review it separately.'}</p>
 <div class="arrow-actions">${currentCopy?'<button class="primary" id="recover">Recover draft</button>':''}
 <button class="secondary" id="export-recovery">Export recovery copy</button>
 <button class="secondary" id="discard">Discard recovery copy</button></div>`);
 const dialog=$('#modal'),preventDismiss=event=>event.preventDefault();
 $('.modal-close').hidden=true;
 dialog.addEventListener('cancel',preventDismiss);
 dialog.addEventListener('close',()=>dialog.removeEventListener('cancel',preventDismiss),{once:true});
 $('#export-recovery').onclick=()=>downloadWorkspace(record.workspace,'atlas-recovery.json');
 $('#discard').onclick=()=>{recovery.clear();dialog.close();};
 if($('#recover'))$('#recover').onclick=safely(async event=>{
  event.currentTarget.disabled=true;
  try{await writer.recover(record);current=workspace.rootRoadmapId;dialog.close();render();}
  catch(error){
   if(error.status===409){dialog.close();showRecovery(record,true);}
   else $('#recover').disabled=false;
   throw error;
  }
 });
}

function renderAuth(token=''){
 if(config.devAccount){
  $('#app').innerHTML=`<main class="account-screen"><section class="account-card"><h1>Atlas</h1><h2>Sign in to your workspace</h2><p>Your roadmaps, notes and progress stay with your account.</p><button class="primary wide" id="dev-sign-in">Continue as Developer</button><p class="muted">Development account · for local testing</p><div class="arrow-actions"><button class="secondary" disabled>Google · coming later</button><button class="secondary" disabled>Email · coming later</button></div><p id="auth-message" role="status"></p></section></main>`;
  $('#dev-sign-in').onclick=async event=>{
   const button=event.currentTarget;button.disabled=true;$('#auth-message').textContent='Signing in…';
   try{const result=await changeAccount({action:'dev-sign-in'});account=result.account;await loadWorkspace();}
   catch(error){if($('#auth-message'))$('#auth-message').textContent=error.message;else notify(error.message);}
   finally{button.disabled=false;}
  };
  return;
 }

 $('#app').innerHTML=`<main class="account-screen"><section class="account-card">
 <h1>Atlas</h1><h2>${token?'Confirm your email':'Open your workspace'}</h2>
 <p id="auth-message" role="status"></p>
 ${token?'<p>Confirm this link to sign in, or use your email and password below.</p><button class="primary" id="confirm-email">Confirm email</button>':''}
 <form id="account-form"><label class="field">Email<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
 <label class="field">Password<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label>
 <div class="arrow-actions"><button class="primary" name="action" value="sign-in">Sign in</button>
 <button class="secondary" name="action" value="sign-up">Create account</button></div></form></section></main>`;
 const authenticate=async body=>{
  const buttons=[...document.querySelectorAll('.account-card button')];
  buttons.forEach(button=>button.disabled=true);$('#auth-message').textContent='';
  try{
   const result=await changeAccount(body);
   if(result.confirmationRequired){$('#auth-message').textContent='Check your email for a confirmation link.';return;}
   account=result.account;await loadWorkspace();
  }catch(error){
   if($('#auth-message'))$('#auth-message').textContent=error.message;
   else notify(error.message);
  }finally{buttons.forEach(button=>button.disabled=false);}
 };
 $('#account-form').onsubmit=event=>{
  event.preventDefault();
  const form=event.currentTarget,data=new FormData(form),action=event.submitter.value,password=data.get('password');
  if(action==='sign-up'&&password.length<8){$('#auth-message').textContent='Use at least eight characters for a new password.';return;}
  form.elements.password.value='';
  authenticate({action,email:data.get('email').trim(),password});
 };
 if(token)$('#confirm-email').onclick=()=>authenticate({action:'confirm',tokenHash:token});
}

async function loadWorkspace(){
 const initial=await api('/api/workspace');
 current=initial.rootRoadmapId;
 recovery=recoveryStore(sessionStorage,tabId,account?`account:${account.id}`:'local');
 writer=new WorkspaceWriter({workspace:initial,recovery,
  save:(value,expectedRevision,{replace=false})=>api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:value,expectedRevision,replace})}),
  accept:(view,committed,record)=>{workspace=view;history.accept(committed,record);},
  status:savedLabel,
 });
 workspace=initial;history.accept(initial,false);render();
 const record=recovery.read();
 if(record)showRecovery(record);
 else if(!workspace.topics.length)starterForm();
 else syncLinkedTutorTasks();
}

window.addEventListener('unhandledrejection',event=>{event.preventDefault();notify(event.reason?.message||'Unable to complete this action.');});
window.addEventListener('focus',()=>syncLinkedTutorTasks());
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')syncLinkedTutorTasks();});
setInterval(()=>syncLinkedTutorTasks(),15_000);
try{
 config=await api('/api/config');
 tabId=await claimTab(sessionStorage,navigator.locks,uid,performance.getEntriesByType('navigation')[0]?.type);
 const confirmation=new URLSearchParams(location.hash.slice(1)).get('confirm');
 if(confirmation)window.history.replaceState(null,'',location.pathname);
 if(config.mode==='supabase'&&confirmation)renderAuth(confirmation);
 else{
  if(config.mode==='supabase'||config.devAccount)({account}=await sessionClient.open());
  await loadWorkspace();
 }
}catch(error){
 if((config?.mode==='supabase'||config?.devAccount)&&error.status===401)renderAuth();
 else $('#app').innerHTML=`<p class="loading">Unable to open the knowledge base: ${esc(error.message)}. Reload to retry.</p>`;
}
