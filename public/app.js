import {connectionNeighborhood,popupPosition,WorkspaceHistory} from './ergonomics.js';
import {routeConnections} from './routing.js';
import {approveProposal,proposalBoard} from './proposals.js';
import {ensureTopicIdentities,setTopicProgress,linkNodeTopic,boardIds,migrateWorkspace,pathToBoard,descendantTasks,removeNode,restoreLastNode,questLayoutPositions,treeLayoutPositions} from './model.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>crypto.randomUUID();
let layoutStyle = localStorage.getItem('atlas-layout') || 'quest';
let questPositions = new Map();
let cardPositions = new Map();
let assistantOpen=false,assistantBusy=false,assistantInput='';
let conversation=[];
const inputDrafts=new Map();
let drawer = null;
let activeArrow = -1;
let arrowSaving = false;
let workspace,config,current,selected=null,tab='overview',mode='map',zoom=1,query='';
let saveQueue=Promise.resolve(),changeNumber=0,saveError=false,notesTimer;
const cameras=new Map();
const history=new WorkspaceHistory();
let restoringHistory=false,historyBusy=false,revealSelected=false,renderFrame,hoveredNode=null,previewNode=null;
const board=()=>workspace.roadmaps.find(b=>b.id===current);
const node=id=>workspace.topics.find(n=>n.id===id)||(workspace.proposals||[]).flatMap(p=>p.tasks).find(n=>n.id===id);
const pendingProposal=()=>workspace.proposals?.find(p=>p.boardId===current);
const displayBoard=()=>proposalBoard(workspace,current);
const owner=id=>workspace.roadmaps.find(b=>boardIds(b).includes(id));
const tasks=()=>descendantTasks(workspace,current);
const status=s=>({new:'Not started',learning:'Learning',confident:'Confident'}[s]);
function nodeProgress(item) {
 if(item.pending)return {state:'pending',label:'Pending approval'};
 if (item.type === 'task') {
  return item.completed
   ? {state:'complete', label:'Complete'}
   : {state:item.status, label:status(item.status)};
 }
 const shared=workspace.knowledgeTopics?.find(record=>record.id===item.topicId);
 if(shared)return shared.completed?{state:'complete',label:'Complete'}:shared.status==='new'?{state:'new',label:'Not started'}:{state:shared.status,label:shared.status==='learning'?'In progress':'Confident'};
 return {state:'new',label:'Not started'};
}
async function api(url,options={}){const r=await fetch(url,{...options,headers:{'Content-Type':'application/json'}});const data=await r.json();if(!r.ok)throw new Error(data.error);if(url==='/api/workspace')history.accept(data,options.method==='PUT'&&!restoringHistory);return data;}
function notify(message){$('#toast').textContent=message;$('#toast').classList.add('visible');setTimeout(()=>$('#toast').classList.remove('visible'),4500);}
function savedLabel(text){if($('#save-state'))$('#save-state').textContent=text;}
async function persist(){
  ensureTopicIdentities(workspace);
  const snapshot=structuredClone(workspace),version=++changeNumber;
  localStorage.setItem('atlas-recovery',JSON.stringify(snapshot));savedLabel('Saving…');
  const operation=saveQueue.then(async()=>{
    if(saveError)throw new Error('Saving is paused after an error. Export a backup and reload to recover your draft.');
    const result=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:snapshot,expectedRevision:workspace.revision})});
    workspace.revision=result.revision;
    if(version===changeNumber){localStorage.removeItem('atlas-recovery');savedLabel('Saved locally');}
  });
  saveQueue=operation.catch(e=>{saveError=true;savedLabel('Save failed · draft kept');notify(e.message);});
  return operation;
}
async function flushEdits(){
  clearTimeout(notesTimer);
  await saveQueue;
  if(saveError)throw new Error('Resolve the save error before changing the roadmap. Export a backup, then reload to recover your draft.');
  if(localStorage.getItem('atlas-recovery'))await persist();
}
function rememberCamera(){const viewport=$('#canvas-viewport');if(viewport)cameras.set(current,{zoom,left:viewport.scrollLeft,top:viewport.scrollTop,offsetX:Number($('#canvas-world')?.dataset.offsetX||0),offsetY:Number($('#canvas-world')?.dataset.offsetY||0)});}
function breadcrumbs(id=current){return pathToBoard(workspace,id).map(b=>`<button data-board="${b.id}" ${b.id===id?'aria-current="page"':''}>${esc(b.id===workspace.rootRoadmapId?'Knowledge base':b.title)}</button>`).join('<span>/</span>');}
function tree(id=workspace.rootRoadmapId,depth=0){const b=workspace.roadmaps.find(b=>b.id===id);return boardIds(b).map(node).filter(n=>n.type==='subject').map(n=>`<button class="tree-item ${n.childRoadmapId===current?'chosen':''}" style="--depth:${depth}" data-board="${n.childRoadmapId}"><span>▱</span>${esc(n.title)}</button>${tree(n.childRoadmapId,depth+1)}`).join('');}
async function navigate(id){drawer=null;activeArrow=-1;clearTimeout(notesTimer);if(localStorage.getItem('atlas-recovery')&&!saveError)await persist();rememberCamera();current=id;selected=null;mode='map';query='';zoom=cameras.get(id)?.zoom||1;tab='overview';render();}
function questLayout(){return questLayoutPositions(displayBoard());}
function nodePosition(item){
 const automatic = layoutStyle === 'quest' ? questPositions : cardPositions;
 return item.upwardPositions?.[layoutStyle] || automatic.get(item.id) || item.position;
}
function setNodePosition(item, position){
 item.upwardPositions ??= {};
 item.upwardPositions[layoutStyle] = position;
}
function nodeIcon(item){
 if(item.icon)return item.icon;
 const title=item.title.toLowerCase();
 const symbols=[[/vector|direction|magnitude/,'↗'],[/matrix|matrices|transform/,'▦'],[/dot|product/,'⊙'],[/project|build|application/,'⚒'],[/read|note|explain/,'▤'],[/math|algebra|calculus/,'∑'],[/photo|camera/,'◉'],[/code|program/,'⌘']];
 return symbols.find(([pattern])=>pattern.test(title))?.[1]||(item.type==='subject'?'▱':'✦');
}
function render(){
 hoveredNode=null;previewNode=null;
 questPositions=questLayout();
 cardPositions=treeLayoutPositions(displayBoard(),{xGap:370,yGap:300});
 $('#app').innerHTML=`<main class="canvas-app" style="--map-zoom:${zoom}">
  <nav class="floating-menu" aria-label="Workspace controls">
   <button data-action="settings" aria-label="Settings" title="Settings">⚙</button>
   <button data-action="knowledge" aria-expanded="${drawer==='knowledge'}" aria-controls="workspace-drawer">▱ <span>Knowledge</span></button>
   <button data-action="search" aria-label="Search knowledge base" title="Search (Ctrl+K)">⌕</button>
   <button data-action="habits" aria-expanded="${drawer==='habits'}" aria-controls="workspace-drawer">◷ <span>Habits</span></button>
  </nav>
  <nav class="breadcrumbs floating-breadcrumbs" aria-label="Breadcrumb">${breadcrumbs()}</nav>
  <div class="layout-switch" role="group" aria-label="Node layout"><button data-layout="quest" aria-pressed="${layoutStyle==='quest'}">Quest</button><button data-layout="cards" aria-pressed="${layoutStyle==='cards'}">Cards</button></div><span id="save-state" class="floating-save">${saveError?'Save failed · draft kept':'Saved locally'}</span>
  <div class="learning-area nested-area full-canvas">${mode==='outline'?outline():canvas()}</div>
  <div class="floating-create" aria-label="Create nodes">
   <button class="secondary" data-action="add-task">+ Task</button>
   <button class="primary" data-action="add-subject">+ Subject</button>
  </div>
  ${drawer?workspaceDrawer():''}
  <button class="chat-toggle secondary" data-action="assistant" aria-expanded="${assistantOpen}">✧ Chatbot</button>
  ${pendingProposal()?`<div class="proposal-bar"><span>${pendingProposal().tasks.length} tasks awaiting approval</span><button class="secondary" data-action="review-proposal">Review draft</button><button class="primary" data-action="approve-proposal" ${assistantBusy?'disabled':''}>Approve tasks</button></div>`:''}
  ${assistantOpen?assistantPanel():selected?panel(node(selected)):''}
  <div id="node-preview" class="node-preview" role="tooltip" hidden></div>
 </main>`;
 bind();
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
   ${query?searchResults():`<button class="nav" data-board="${workspace.rootRoadmapId}">▦ Knowledge base</button>
    <nav class="subject-tree" aria-label="Subject hierarchy">${tree()}</nav>
    <div class="drawer-section"><h3>${esc(board().title)}</h3><p class="muted">${esc(board().goal)}</p>
    <div class="segmented"><button data-mode="map" class="${mode==='map'?'selected':''}">Map</button><button data-mode="outline" class="${mode==='outline'?'selected':''}">Outline</button></div>
    <h3>Tasks on this board</h3>${boardIds(board()).map(node).filter(n=>n.type==='task').map(n=>`<button class="drawer-task" data-jump="${n.id}">${n.completed?'✓':'□'} ${esc(n.title)}</button>`).join('')||'<p class="muted">No tasks on this board.</p>'}</div>`}`:habitContent()}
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
function canvas(){const b=displayBoard(),nodes=boardIds(b).map(node);const width=Math.max(1400,...nodes.map(n=>nodePosition(n).x+400)),height=Math.max(900,...nodes.map(n=>nodePosition(n).y+300));return `<section class="canvas-shell ${layoutStyle==='quest'?'quest-view':'cards-view'}"><div id="canvas-viewport" tabindex="0" aria-label="Roadmap canvas"><div class="canvas-sizer" style="width:${width*zoom}px;height:${height*zoom}px"><div id="canvas-world" style="width:${width}px;height:${height}px;transform:scale(${zoom})"><svg class="connections" width="${width}" height="${height}" role="group" aria-label="Prerequisite connections"><defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L8 4L0 8" fill="context-stroke"/></marker></defs>${edgesMarkup()}</svg>${nodes.map(n=>{const children=n.type==='subject'?descendantTasks(workspace,n.childRoadmapId):[];return `<article data-progress="${nodeProgress(n).state}" class="canvas-node ${n.type} ${n.pending?'pending-proposal':''} ${selected===n.id?'focused':''}" style="left:${nodePosition(n).x}px;top:${nodePosition(n).y}px" data-node="${n.id}">${["left","right"].map(side=>`<button class="connection-port port-${side}" data-connect="${n.id}" data-side="${side}" aria-label="Connect from ${esc(n.title)} (${side})" title="Drag to connect"></button>`).join('')}${layoutStyle==='quest'?`<div class="drag-handle quest-drag" title="Drag to reposition"></div><button class="quest-icon" data-select="${n.id}" aria-label="${n.type==='subject'?'Select subject':'Open task'}: ${esc(n.title)}" aria-describedby="node-preview">${esc(nodeIcon(n))}</button><span class="quest-state" title="${nodeProgress(n).label}" aria-label="${nodeProgress(n).label}">${n.type==='subject'?'▱':n.completed?'✓':n.status==='learning'?'◐':n.status==='confident'?'◆':'○'}</span>`:`<div class="drag-handle" title="Drag to reposition"><span>${n.type==='subject'?'▱ Subject':'□ Task'} · ${nodeProgress(n).label}</span><span aria-hidden="true">⠿</span></div><button class="node-title" data-select="${n.id}">${esc(n.title)}</button><p>${esc(n.objective|| (n.type==='subject'?'A roadmap inside this subject.':'Add notes, resources, and learning evidence.'))}</p><div class="canvas-node-footer">${n.type==='subject'?`<span>${children.filter(t=>t.completed).length} / ${children.length} tasks</span><button class="open-board" data-board="${n.childRoadmapId}">Open board</button>`:`<label class="complete-toggle"><input type="checkbox" ${n.pending?'disabled':''} data-complete="${n.id}" ${n.completed?'checked':''}>Complete</label><button data-select="${n.id}">Open task</button>`}</div>`}</article>`;}).join('')}${nodes.length?'':`<div class="empty-board"><button class="primary" data-action="autofill">✦ Auto fill out</button><h2>A place for this subject to grow.</h2><p>Add tasks to work on, or subjects to create smaller roadmaps.</p><button class="primary" data-action="add-task">+ Task</button> <button class="secondary" data-action="add-subject">+ Subject</button></div>`}</div></div></div><footer class="canvas-controls"><span>Drag a node’s dot to connect · Select an arrow to move its ends</span><div><button data-action="zoom-out" aria-label="Zoom out">−</button><span>${Math.round(zoom*100)}%</span><button data-action="zoom-in" aria-label="Zoom in">+</button><button data-action="fit">Fit board</button><button data-action="layout">Tree layout</button></div></footer></section>`;}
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
  const handles=index===activeArrow?`<circle class="endpoint" data-endpoint="from" data-edge-index="${index}" cx="${x1}" cy="${y1}" r="8"><title>Drag to change source</title></circle><circle class="endpoint" data-endpoint="to" data-edge-index="${index}" cx="${x2}" cy="${y2}" r="8"><title>Drag to change destination</title></circle>`:'';
  return `<path class="arrow-clearance" data-route-index="${index}" d="${curve}"/><path class="arrow-hit ${index>=board().edges.length?'draft-arrow-hit':''}" data-edge-index="${index}" d="${curve}" role="button" tabindex="0" aria-label="Edit arrow: ${esc(label)}"><title>${esc(label)}</title></path><path style="--flow-colour:${colour}" data-route-index="${index}" class="arrow-line ${crossFlow?'cross-flow-arrow':''} ${index>=board().edges.length?'draft-arrow':''} ${index===activeArrow?'selected-arrow':''}" d="${curve}" fill="none" marker-end="url(#arrow)" aria-hidden="true"/>${handles}`;
 }).join('');
}

function refreshArrows(){
 const svg=$('.connections');
 if(!svg)return;
 svg.querySelectorAll(':scope > path, :scope > circle').forEach(element=>element.remove());
 svg.insertAdjacentHTML('beforeend',edgesMarkup());applyHighlights();
 document.querySelector('.arrow-delete')?.remove();
 if(activeArrow>=0&&board().edges[activeArrow]){
  const button=document.createElement('button');
  button.className='secondary arrow-delete';
  button.textContent='Delete arrow';
  button.onclick=safely(()=>saveArrowChange(activeArrow,null));
  $('.canvas-shell').append(button);
 }
}
async function saveArrowChange(index,edge){
 if(arrowSaving)return;
 arrowSaving=true;
 const boardId=current;
 try{
  await flushEdits();
  const next=structuredClone(workspace);
  const target=next.roadmaps.find(b=>b.id===boardId);
  if(edge){
   if(edge.from===edge.to)throw new Error('Choose two different nodes.');
   if(target.edges.some((item,i)=>i!==index&&item.from===edge.from&&item.to===edge.to))throw new Error('This arrow already exists.');
   if(index<0)target.edges.push(edge);else target.edges[index]=edge;
  }else target.edges.splice(index,1);
  const saved=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:next,expectedRevision:workspace.revision})});
  workspace=saved;
  if(current===boardId){rememberCamera();activeArrow=edge?(index<0?target.edges.length-1:index):-1;render();}
 }catch(error){
  notify(error.message==='Prerequisite cycle'?'This connection would create a circular prerequisite.':error.message);
 }finally{arrowSaving=false;}
}
function startArrowDrag(event){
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
function outline(){return `<section class="outline nested-outline">${boardIds(displayBoard()).map(node).map(n=>`<div class="outline-topic ${n.pending?'pending-proposal':''}" data-progress="${nodeProgress(n).state}"><span class="node-symbol">${n.type==='subject'?'▱':n.completed?'✓':'□'}</span><button data-select="${n.id}"><strong>${esc(n.title)}</strong><small>${nodeProgress(n).label} · ${esc(n.objective)}</small></button>${n.type==='subject'?`<button class="secondary" data-board="${n.childRoadmapId}">Open board</button>`:`<label class="complete-toggle"><input type="checkbox" ${n.pending?'disabled':''} data-complete="${n.id}" ${n.completed?'checked':''}>Complete</label>`}</div>`).join('')||'<p class="muted">This board is empty. Add a task or subject to get started.</p>'}</section>`;}
function searchResults(){const matches=searchMatches();return `<section class="global-results"><h2>${matches.length} results across your knowledge base</h2>${matches.map(n=>`<button class="search-result" data-jump="${n.id}"><span>${n.type==='subject'?'▱ Subject':'□ Task'}</span><strong>${esc(n.title)}</strong><small>${esc(pathToBoard(workspace,owner(n.id).id).map(b=>b.title).join(' / '))}</small><p>${esc((n.notes||n.objective||n.lesson||'').slice(0,150))}</p></button>`).join('')||'<p class="muted">No matching titles, notes, or resources.</p>'}</section>`;}
function today(){const all=workspace.topics.filter(n=>n.type==='task');const active=all.filter(n=>!n.completed&&(n.status==='learning'||n.notes));const due=all.filter(n=>n.reviewAt&&n.reviewAt<=new Date().toISOString());return `<div class="today-grid">${[['Continue',active.length?active:all.filter(n=>!n.completed).slice(0,5)],['Ready to revisit',due]].map(([title,list])=>`<section class="today-card"><h2>${title}</h2>${list.map(n=>`<button class="today-topic" data-jump="${n.id}"><div><strong>${esc(n.title)}</strong><small>${esc(pathToBoard(workspace,owner(n.id).id).map(b=>b.title).join(' / '))}</small></div></button>`).join('')||'<p class="muted">Nothing due here.</p>'}</section>`).join('')}</div>`;}
function panel(n){if(n.pending)return proposalTaskPanel(n);const isSubject=n.type==='subject',tabs=isSubject?['overview','notes']:['overview','notes','practice','tutor'];if(!tabs.includes(tab))tab='overview';const parents=board().edges.filter(e=>e.to===n.id).map(e=>node(e.from));return `<aside class="topic-panel"><div class="panel-top"><span class="eyebrow">${isSubject?'SUBJECT':'TASK'}</span><button data-action="close" aria-label="Close details">×</button></div><h2>${esc(n.title)}</h2><p class="objective">${esc(n.objective)}</p>${sharedProgressMarkup(n)}${isSubject?`<button class="primary wide" data-board="${n.childRoadmapId}">Open board</button>`:`<label class="complete-toggle"><input type="checkbox" data-complete="${n.id}" ${n.completed?'checked':''}>Task complete</label><label class="field">Understanding<select id="understanding">${['new','learning','confident'].map(s=>`<option value="${s}" ${n.status===s?'selected':''}>${status(s)}</option>`).join('')}</select></label>`}<div class="detail-actions"><button class="secondary" data-action="edit">Edit ${n.type}</button><button class="secondary" data-action="assistant">Ask assistant</button></div><div class="tabs">${tabs.map(t=>`<button data-tab="${t}" class="${tab===t?'active':''}">${t[0].toUpperCase()+t.slice(1)}</button>`).join('')}</div><div class="panel-content">${tab==='overview'?`<h3>${isSubject?'About this subject':'The idea'}</h3><p class="lesson">${esc(n.lesson||'Add an introduction, collect resources, and build your own understanding.')}</p>${parents.length?`<h3>Prerequisites</h3>${parents.map(p=>`<button class="prerequisite" data-select="${p.id}">${esc(p.title)}</button>`).join('')}`:''}<h3>Resources <button class="text-button" data-action="source">+ Add</button></h3>${n.sources.map(s=>`<a class="resource" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join('')||'<p class="muted">Save useful links here. Linked pages are not imported.</p>'}<button class="secondary wide delete-node" data-action="delete-node">Delete ${n.type}</button>${isSubject?'':`<button class="secondary wide" data-action="move">Move task into a subject</button>`}`:tab==='notes'?`<h3>${isSubject?'Subject notes':'Your understanding'}</h3><p class="muted">Notes save automatically and stay with this ${n.type}.</p><textarea id="notes" rows="12" placeholder="Capture ideas, explanations, and open questions…">${esc(n.notes)}</textarea><button class="primary wide" data-action="save-notes">Save notes</button>`:tab==='practice'?`<span class="pill">Self-assessed reflection</span><h3>Explain it in your own words</h3><p>Explain ${esc(n.title.toLowerCase())}. Include an example and a question you still have.</p><textarea id="answer" rows="6" placeholder="Write your explanation…"></textarea><label class="field">How did it feel?<select id="rating"><option value="learning">Still learning</option><option value="confident">I can explain it</option></select></label><button class="primary wide" data-action="practice">Save & review tomorrow</button><h3>Previous reflections</h3>${workspace.attempts.filter(a=>a.topicId===n.id).slice().reverse().map(a=>`<details><summary>${new Date(a.at).toLocaleDateString()} · ${status(a.rating)}</summary><p>${esc(a.answer)}</p></details>`).join('')||'<p class="muted">No reflections yet.</p>'}`:`<div class="pill">${config.aiEnabled?'AI connected':'AI key needed'}</div><p class="muted">${config.aiEnabled?'Ask about this task using its notes and parent subject context.':'Configure OPENAI_API_KEY and OPENAI_MODEL in .env to enable tutoring.'}</p><textarea id="question" rows="4" placeholder="Explain this with an example…"></textarea><button class="primary wide" data-action="ask" ${config.aiEnabled?'':'disabled'}>Ask tutor</button><div id="tutor-answer" class="lesson"></div><button id="save-tutor" class="secondary wide" hidden>Save explanation to notes</button>`}</div></aside>`;}
function modal(content){$('#modal').innerHTML=`<button class="modal-close" aria-label="Close dialog">×</button>${content}`;$('#modal').showModal();$('.modal-close').onclick=()=>$('#modal').close();}
const safely=fn=>(...args)=>Promise.resolve().then(()=>fn(...args)).catch(e=>notify(e.message));
function assistantPanel(){
 const proposal=pendingProposal();
 const disabled=assistantBusy?'disabled':'';
 return `<aside class="assistant-panel" aria-label="Roadmap chatbot">
  <div class="drawer-heading"><h2>Roadmap assistant</h2><button data-action="assistant" aria-label="Close chatbot">×</button></div>
  <p class="assistant-context">Working in ${esc(board().title)}${selected?` · Selected: ${esc(node(selected)?.title)}`:''}</p>
  <div class="assistant-navigation"><label class="field">Navigate to subject<select id="assistant-subject">${workspace.roadmaps.map(item=>`<option value="${esc(item.id)}" ${item.id===current?'selected':''}>${esc(pathToBoard(workspace,item.id).map(parent=>parent.title).join(' / '))}</option>`).join('')}</select></label><button class="secondary" id="assistant-go">Open</button></div>
  <div class="assistant-body">${config.aiEnabled?'':`<div class="notice">AI needs OPENAI_API_KEY and OPENAI_MODEL in the server’s .env file, then a restart. Subject navigation is available.</div>`}
  <div class="assistant-messages" role="log" aria-label="Conversation">${conversation.length?conversation.map(item=>`<div class="assistant-message ${item.role}"><span>${item.role==='user'?'You':'Atlas'}</span><p>${esc(item.text)}</p></div>`).join(''):'<p class="muted">Ask me to open a subject, draft connected tasks, or refine a pink proposal. For example, “Create a practical path through vector operations.”</p>'}${assistantBusy?'<p class="muted" role="status">Working on your request…</p>':''}</div>
  ${proposal?`<section class="draft-review"><h3>${proposal.tasks.length} proposed tasks</h3><p>Pink nodes remain drafts until you approve them. Click a node to edit its text.</p><ol>${proposal.tasks.map(task=>`<li><button data-select="${task.id}">${esc(task.title)}</button></li>`).join('')}</ol><div class="arrow-actions"><button class="primary" data-action="approve-proposal" ${disabled}>Approve tasks</button><button class="secondary" data-action="retry-proposal" ${disabled}>Retry</button><button class="secondary" data-action="discard-proposal" ${disabled}>Discard</button></div></section>`:''}
  </div><p class="assistant-error" role="alert" id="assistant-error"></p>
  <form id="assistant-form"><label class="field">${proposal?'Refine this draft or ask a question':'Message'}<textarea id="assistant-message" rows="3" maxlength="4000" placeholder="${proposal?'Make it more practical, add a project, or shorten the path…':'Describe what you want to learn…'}" ${disabled}>${esc(assistantInput)}</textarea></label><div class="arrow-actions"><button class="secondary" name="intent" value="chat" ${disabled}>Send</button><button class="primary" name="intent" value="generate" ${disabled}>${proposal?'Refine draft':'Draft tasks'}</button></div></form>
 </aside>`;
}
function proposalTaskPanel(task){
 return `<aside class="topic-panel"><div class="panel-top"><span class="eyebrow">AI DRAFT · PENDING APPROVAL</span><button data-action="close" aria-label="Close details">×</button></div><form id="proposal-task-form"><label class="field">Task title<input name="title" maxlength="200" required value="${esc(task.title)}"></label><label class="field">Learning objective<textarea name="objective" rows="3">${esc(task.objective)}</textarea></label><label class="field">Introduction<textarea name="lesson" rows="5">${esc(task.lesson)}</textarea></label><label class="field">Icon<input name="icon" maxlength="16" value="${esc(task.icon)}"></label><button class="primary wide" ${assistantBusy?'disabled':''}>Save draft edits</button></form><button class="secondary wide" data-action="review-proposal">Refine or approve in chatbot</button></aside>`;
}
async function saveAssistantWorkspace(next){
 workspace=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:next,expectedRevision:workspace.revision})});
 rememberCamera();render();
}
async function sendAssistant(message,intent='chat'){
 if(assistantBusy)return;
 if(!message.trim())throw new Error('Enter a message or learning goal.');
 await flushEdits();
 const targetId=current;
 assistantBusy=true;assistantOpen=true;selected=null;assistantInput='';
 conversation.push({role:'user',text:message});
 conversation=conversation.slice(-40);rememberCamera();render();
 try{
  const response=await api('/api/assistant',{method:'POST',body:JSON.stringify({boardId:targetId,message,intent,history:conversation.slice(0,-1)})});
  if(response.action==='navigate'){
   await navigate(response.boardId);
  }else if(response.action==='propose'){
   await flushEdits();
   const next=structuredClone(workspace);
   next.proposals=(next.proposals||[]).filter(item=>item.boardId!==response.proposal.boardId);
   next.proposals.push(response.proposal);
   await saveAssistantWorkspace(next);
   await navigate(response.proposal.boardId);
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
 await flushEdits();
 const proposal=pendingProposal();
 if(!proposal)throw new Error('No draft is awaiting approval on this board.');
 await saveAssistantWorkspace(approveProposal(workspace,proposal.id));
 conversation.push({role:'assistant',text:'Approved. These tasks and connections are now part of your roadmap.'});
 selected=null;rememberCamera();render();
}
async function discardCurrentProposal(){
 if(assistantBusy)return;
 await flushEdits();
 const next=structuredClone(workspace);
 next.proposals=(next.proposals||[]).filter(item=>item.boardId!==current);
 selected=null;await saveAssistantWorkspace(next);
 notify('Draft discarded.');
}
function bindAssistant(){
 if($('#assistant-message'))$('#assistant-message').oninput=event=>assistantInput=event.target.value;
 if($('#assistant-form'))$('#assistant-form').onsubmit=safely(async event=>{
  event.preventDefault();
  await sendAssistant(assistantInput,event.submitter?.value||'chat');
 });
 if($('#assistant-go'))$('#assistant-go').onclick=safely(async()=>{
  const id=$('#assistant-subject').value;
  await navigate(id);assistantOpen=true;selected=null;render();
 });
 if($('#proposal-task-form'))$('#proposal-task-form').onsubmit=safely(async event=>{
  event.preventDefault();if(assistantBusy)return;
  const data=new FormData(event.currentTarget);
  if(!data.get('title').trim())throw new Error('Enter a task title.');
  await flushEdits();
  const next=structuredClone(workspace);
  const task=next.proposals.flatMap(item=>item.tasks).find(item=>item.id===selected);
  if(!task)throw new Error('This draft has changed. Review the latest draft.');
  Object.assign(task,{title:data.get('title').trim(),objective:data.get('objective'),lesson:data.get('lesson'),icon:data.get('icon').trim()});
  await saveAssistantWorkspace(next);notify('Draft updated.');
 });
}
function sharedProgressMarkup(item){
 const linked=workspace.topics.filter(n=>n.topicId===item.topicId);
 return `<details class="shared-progress"><summary>${linked.length>1?`Progress shared across ${linked.length} nodes`:'Topic progress & locations'}</summary>${linked.map(n=>`<button class="linked-location" data-jump="${n.id}"><strong>${esc(n.title)}</strong><small>${esc(pathToBoard(workspace,owner(n.id).id).map(b=>b.title).join(' / '))}</small></button>`).join('')}<small class="topic-identity">Topic ID: <code>${esc(item.topicId)}</code></small></details>`;
}
function notifySharedProgress(id){
 const count=workspace.topics.filter(n=>n.topicId===node(id)?.topicId).length;
 if(count>1)notify(`Progress synced across ${count} linked nodes.`);
}
async function selectNode(id){
 await flushEdits();rememberCamera();selected=id;assistantOpen=false;drawer=null;query='';tab='overview';revealSelected=true;render();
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
 popup.innerHTML=`<span class="node-summary-type">${item.type==='subject'?'Subject':'Task'} · ${esc(nodeProgress(item).label)}</span><strong>${esc(item.title)}</strong><p>${esc(item.objective||(item.type==='subject'?'Select to view this subject, then open its roadmap.':'Select to open notes, resources and practice.'))}</p>${item.type==='subject'?`<span class="node-summary-progress">${children.filter(t=>t.completed).length} / ${children.length} tasks complete · Select to view details</span>`:''}`;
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
  await flushEdits();
  const stack=direction==='undo'?history.undo:history.redo,other=direction==='undo'?history.redo:history.undo;
  if(!stack.length){notify(`Nothing to ${direction}.`);return;}
  const target=structuredClone(stack.at(-1)),previous=structuredClone(history.committed);
  restoringHistory=true;
  workspace=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:target,expectedRevision:workspace.revision})});
  stack.pop();other.push(previous);
  if(!workspace.roadmaps.some(b=>b.id===current))current=workspace.rootRoadmapId;
  if(selected&&!node(selected))selected=null;
  activeArrow=-1;rememberCamera();render();notify(direction==='undo'?'Change undone.':'Change redone.');
 }finally{restoringHistory=false;historyBusy=false;}
}
window.addEventListener('keydown',event=>{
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
function bind(){
 document.querySelectorAll('[data-layout]').forEach(button=>button.onclick=safely(async()=>{
  await flushEdits();rememberCamera();layoutStyle=button.dataset.layout;
  localStorage.setItem('atlas-layout',layoutStyle);cameras.clear();zoom=1;activeArrow=-1;render();
 }));
 document.querySelectorAll('[data-board]').forEach(b=>b.onclick=safely(()=>navigate(b.dataset.board)));
 document.querySelectorAll('[data-select]').forEach(b=>b.onclick=safely(async()=>{await selectNode(b.dataset.select);}));
 document.querySelectorAll('[data-action]').forEach(b=>b.onclick=safely(()=>action(b.dataset.action)));
 document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{rememberCamera();mode=b.dataset.mode;query='';render();});
 document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{rememberCamera();tab=b.dataset.tab;render();});
 document.querySelectorAll('[data-jump]').forEach(b=>b.onclick=safely(async()=>{await jumpToNode(b.dataset.jump);}));
 document.querySelectorAll('[data-complete]').forEach(b=>b.onchange=safely(async()=>{setTopicProgress(workspace,b.dataset.complete,{completed:b.checked});await persist();rememberCamera();render();notifySharedProgress(b.dataset.complete);}));
 if($('#search'))$('#search').oninput=e=>{rememberCamera();query=e.target.value;const cursor=e.target.selectionStart;render();$('#search').focus();$('#search').setSelectionRange(cursor,cursor);};
 if($('#understanding'))$('#understanding').onchange=safely(async e=>{setTopicProgress(workspace,selected,{status:e.target.value});await persist();rememberCamera();render();notifySharedProgress(selected);});
 if($('#notes'))$('#notes').oninput=e=>{changeNumber++;node(selected).notes=e.target.value;localStorage.setItem('atlas-recovery',JSON.stringify(workspace));savedLabel('Unsaved notes…');clearTimeout(notesTimer);notesTimer=setTimeout(()=>persist().catch(()=>{}),550);};
 document.querySelectorAll('[data-habit]').forEach(control=>control.onchange=safely(async()=>{
  const habit=workspace.habits.find(habit=>habit.id===control.dataset.habit);
  const day=localDay();
  habit.completions=habit.completions.filter(date=>date!==day);
  if(control.checked)habit.completions.push(day);
  await persist();rememberCamera();render();
 }));
 if($('#habit-form'))$('#habit-form').onsubmit=safely(async event=>{
  event.preventDefault();
  const title=new FormData(event.currentTarget).get('title').trim();
  if(!title)throw new Error('Enter a habit name.');
  workspace.habits??=[];
  workspace.habits.push({id:uid(),title,completions:[]});
  await persist();rememberCamera();render();
 });
 for(const key of ['answer','question']){
  const input=$('#'+key);if(input){input.value=inputDrafts.get(`${selected}:${key}`)||input.value;input.oninput=()=>inputDrafts.set(`${selected}:${key}`,input.value);}
 }
 bindAssistant();
 bindCanvas();
}
function bindCanvas(){const viewport=$('#canvas-viewport');if(!viewport)return;
 bindNodeInteractions();viewport.addEventListener('scroll',()=>{
  const focused=document.activeElement?.closest('.canvas-node');
  if(focused)requestAnimationFrame(()=>showPreview(focused.dataset.node,focused));else hidePreview();
 },{passive:true});
 const arrows=$('.connections');
 refreshArrows();
 viewport.addEventListener('pointerdown',startArrowDrag);
 arrows.onclick=event=>{
  const hit=event.target.closest('.arrow-hit');
  if(!hit||hit.classList.contains('draft-arrow-hit'))return;
  activeArrow=Number(hit.dataset.edgeIndex);refreshArrows();
 };
 arrows.onkeydown=event=>{
  if(['Enter',' '].includes(event.key)&&event.target.matches('.arrow-hit:not(.draft-arrow-hit)')){
   event.preventDefault();activeArrow=Number(event.target.dataset.edgeIndex);refreshArrows();
  }
 };
 viewport.onpointerdown=e=>{if(e.target.closest('button,input,.canvas-node,[data-edge-index]'))return;activeArrow=-1;refreshArrows();const x=e.clientX,y=e.clientY,left=viewport.scrollLeft,top=viewport.scrollTop;viewport.setPointerCapture(e.pointerId);viewport.onpointermove=ev=>{viewport.scrollLeft=left-(ev.clientX-x);viewport.scrollTop=top-(ev.clientY-y);};viewport.onpointerup=()=>{viewport.onpointermove=null;rememberCamera();};};
 document.querySelectorAll('.drag-handle').forEach(handle=>{handle.onpointerdown=e=>{if(e.button!==0)return;hidePreview();e.preventDefault();e.stopPropagation();const card=handle.closest('.canvas-node'),n=node(card.dataset.node),start={...nodePosition(n)},x=e.clientX,y=e.clientY;let moved=false;handle.setPointerCapture(e.pointerId);handle.onpointermove=ev=>{const dx=(ev.clientX-x)/zoom,dy=(ev.clientY-y)/zoom;if(Math.abs(dx)+Math.abs(dy)<3&&!moved)return;moved=true;setNodePosition(n,{x:Math.max(0,Math.min(19000,start.x+dx)),y:Math.max(0,Math.min(19000,start.y+dy))});card.style.left=nodePosition(n).x+'px';card.style.top=nodePosition(n).y+'px';refreshArrows();};handle.onpointerup=safely(async()=>{handle.onpointermove=null;if(moved){await persist();rememberCamera();render();}});handle.onpointercancel=()=>{handle.onpointermove=null;setNodePosition(n,start);render();};};});
 viewport.onkeydown=e=>{if(e.target!==viewport)return;const step=100;if(e.key==='ArrowRight')viewport.scrollLeft+=step;else if(e.key==='ArrowLeft')viewport.scrollLeft-=step;else if(e.key==='ArrowDown')viewport.scrollTop+=step;else if(e.key==='ArrowUp')viewport.scrollTop-=step;else return;e.preventDefault();};
}
function createNode(type,title,objective='',target=board()){const count=boardIds(target).length;const n={id:uid(),type,title,objective,lesson:'',notes:'',sources:[],status:'new',completed:false,reviewAt:null,position:{x:100+(count%3)*340,y:100+Math.floor(count/3)*250}};if(type==='subject'){n.childRoadmapId=uid();workspace.roadmaps.push({id:n.childRoadmapId,title,goal:objective,sections:[{id:uid(),title:'Nodes',topicIds:[]}],edges:[]});}workspace.topics.push(n);target.sections[0].topicIds.push(n.id);ensureTopicIdentities(workspace);return n;}
function editNode(type,id){const n=id?node(id):null;const b=board();modal(`<h2>${n?'Edit':'Add'} ${type}</h2><form id="node-form"><label class="field">Name<input name="title" value="${esc(n?.title||'')}" maxlength="200" required autofocus></label><label class="field">${type==='subject'?'Scope of this subject':'Task or learning objective'}<textarea name="objective" rows="2">${esc(n?.objective||'')}</textarea></label><label class="field">Shared topic<select name="sharedTopic"><option value="">${n?'Keep current topic':'Match by name automatically'}</option>${workspace.knowledgeTopics.filter(record=>record.type===type).map(record=>`<option value="${esc(record.id)}">${esc(record.title)} · ${record.completed?'Complete':status(record.status)}</option>`).join('')}</select></label><p class="muted">Matching names share progress. Choose an existing topic to link a different name. Notes and arrows stay separate.</p><label class="field">Icon (symbol or emoji)<input name="icon" maxlength="16" value="${esc(n?.icon||'')}" placeholder="${esc(nodeIcon(n||{title:'',type}))}"></label><label class="field">Introduction<textarea name="lesson" rows="3">${esc(n?.lesson||'')}</textarea></label>${type==='subject'?'<p class="muted">This subject contains its own roadmap. Open it to add tasks and more subjects.</p>':''}<button class="primary wide">Save ${type}</button></form>`);$('#node-form').onsubmit=safely(async e=>{e.preventDefault();const d=new FormData(e.target);if(!d.get('title').trim())throw new Error('Enter a name.');const before=structuredClone(workspace);const item=n||createNode(type,d.get('title').trim());item.title=d.get('title').trim();item.objective=d.get('objective');item.lesson=d.get('lesson');item.icon=(d.get('icon')||'').trim();if(d.get('sharedTopic'))linkNodeTopic(workspace,item.id,d.get('sharedTopic'));ensureTopicIdentities(workspace);if(type==='subject'){const child=workspace.roadmaps.find(r=>r.id===item.childRoadmapId);child.title=item.title;child.goal=item.objective;}try{const saved=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace,expectedRevision:workspace.revision})});workspace=saved;selected=item.id;tab='overview';mode='map';query='';$('#modal').close();render();}catch(e){workspace=before;throw e;}});}
async function action(name){
 if(name==='assistant'){await flushEdits();rememberCamera();assistantOpen=!assistantOpen;drawer=null;revealSelected=true;render();return;}
 if(name==='review-proposal'){rememberCamera();assistantOpen=true;selected=null;render();return;}
 if(name==='autofill'){assistantOpen=true;selected=null;await sendAssistant(`Fill out this empty roadmap for ${board().title}. ${board().goal||''}`,'generate');return;}
 if(name==='approve-proposal'){await approveCurrentProposal();return;}
 if(name==='discard-proposal'){await discardCurrentProposal();return;}
 if(name==='retry-proposal'){await sendAssistant(pendingProposal().goal,'generate');return;}

 if(name==='search'){await openSearch();return;}
 if(name==='undo'||name==='redo'){await restoreHistory(name);return;}
 if(['knowledge','habits','close-drawer'].includes(name)){
  rememberCamera();drawer=name==='close-drawer'||drawer===name?null:name;query='';revealSelected=true;render();return;
 }

 if(name==='delete-node'){await flushEdits();confirmNodeDeletion();return;}
 if(name==='undo-node'){$('#modal').close();await flushEdits();const restored=restoreLastNode(workspace);workspace=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:restored,expectedRevision:workspace.revision})});rememberCamera();activeArrow=-1;render();notify('Node restored');return;}
 if(['add-task','add-subject','edit','move','settings','generate'].includes(name))await flushEdits();
 if(name==='add-task'||name==='add-subject'){await saveQueue;editNode(name==='add-task'?'task':'subject');}
 if(name==='edit'){await saveQueue;editNode(node(selected).type,selected);}
 if(name==='close'){await flushEdits();rememberCamera();selected=null;render();}
 if(name==='today'){rememberCamera();mode='today';query='';selected=null;render();}
 if(name==='save-notes'){clearTimeout(notesTimer);await persist();notify('Notes saved');}
 if(name==='zoom-in'||name==='zoom-out'){rememberCamera();zoom=Math.max(.35,Math.min(1.6,zoom+(name==='zoom-in'?.1:-.1)));const c=cameras.get(current)||{left:0,top:0};c.zoom=zoom;cameras.set(current,c);render();}
 if(name==='fit'){
  const nodes=boardIds(displayBoard()).map(node),viewport=$('#canvas-viewport');
  const availableWidth=Math.max(260,viewport.clientWidth-(assistantOpen||selected?390:0)-(drawer?360:0));
  const availableHeight=Math.max(240,viewport.clientHeight-(pendingProposal()?160:90));
  const width=Math.max(600,...nodes.map(item=>nodePosition(item).x+(layoutStyle==='quest'?140:320)));
  const height=Math.max(400,...nodes.map(item=>nodePosition(item).y+(layoutStyle==='quest'?160:260)));
  zoom=Math.min(1,Math.max(.35,Math.min(availableWidth/width,availableHeight/height)));
  cameras.set(current,{zoom,left:0,top:0});render();
 }
 if(name==='layout'){boardIds(displayBoard()).map(node).forEach(item=>{if(item.upwardPositions)delete item.upwardPositions[layoutStyle];});await persist();await action('fit');notify('Tree layout applied. Ctrl+Z to undo.');}
 if(name==='source'){modal(`<h2>Add resource</h2><form id="source-form"><label class="field">Title<input name="title" required></label><label class="field">URL<input name="url" type="url" required placeholder="https://…"></label><button class="primary">Save link</button></form>`);$('#source-form').onsubmit=safely(async e=>{e.preventDefault();const d=new FormData(e.target),url=new URL(d.get('url'));if(!['http:','https:'].includes(url.protocol))throw new Error('Use an HTTP or HTTPS URL.');node(selected).sources.push({title:d.get('title'),url:url.href});await persist();$('#modal').close();render();});}
 if(name==='practice'){const answer=$('#answer').value.trim();if(!answer)throw new Error('Write a reflection first.');const n=node(selected);setTopicProgress(workspace,n.id,{status:$('#rating').value,reviewAt:new Date(Date.now()+86400000).toISOString()});workspace.attempts.push({id:uid(),topicId:n.id,answer,rating:n.status,at:new Date().toISOString()});await persist();render();notify('Reflection saved. Review scheduled for tomorrow.');}
 if(name==='ask'){const button=document.querySelector('[data-action="ask"]'),id=selected;button.disabled=true;button.textContent='Thinking…';try{await saveQueue;const r=await api('/api/tutor',{method:'POST',body:JSON.stringify({topicId:id,question:$('#question').value})});if(selected===id&&$('#tutor-answer')){$('#tutor-answer').textContent=r.answer;$('#save-tutor').hidden=false;$('#save-tutor').onclick=safely(async()=>{node(id).notes+='\n\nAI explanation\n'+r.answer;await persist();notify('Explanation saved to notes');});}}finally{if(button.isConnected){button.disabled=false;button.textContent='Ask tutor';}}}
 if(name==='export'){const blob=new Blob([JSON.stringify(workspace,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='atlas-knowledge-base.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
 if(name==='settings')settings();
 if(name==='generate'){assistantOpen=true;selected=null;render();$('#assistant-message')?.focus();}
 if(name==='move')moveTask();
}
function confirmNodeDeletion(){
 const target=node(selected);
 const preview=removeNode(workspace,target.id);
 const entry=preview.trash.at(-1);
 const description=target.type==='subject'
  ? `This removes this subject, ${entry.boards.length} nested roadmap(s), and ${entry.nodes.length-1} contained node(s). Restore it from Settings → Recently deleted, or use Ctrl+Z.`
  : 'This removes the task and its connected arrows. Restore it from Settings → Recently deleted, or use Ctrl+Z.';
 modal(`<h2>Delete ${esc(target.title)}?</h2><p>${description}</p><div class="arrow-actions"><button class="secondary" id="cancel-delete">Cancel</button><button class="primary delete-node" id="confirm-delete">Delete ${target.type}</button></div>`);
 $('#cancel-delete').onclick=()=>$('#modal').close();
 $('#confirm-delete').onclick=safely(async()=>{
  const dialog=$('#modal');
  const preventClose=event=>event.preventDefault();
  dialog.addEventListener('cancel',preventClose);
  dialog.querySelectorAll('button').forEach(button=>button.disabled=true);
  try{
   await flushEdits();
   const next=removeNode(workspace,target.id);
   workspace=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:next,expectedRevision:workspace.revision})});
   rememberCamera();selected=null;activeArrow=-1;cameras.clear();
   dialog.close();render();notify('Node deleted. Ctrl+Z to undo, or restore in Settings.');
  }finally{
   dialog.removeEventListener('cancel',preventClose);
   dialog.querySelectorAll('button').forEach(button=>button.disabled=false);
  }
 });
}
function moveTask(){const n=node(selected);const targets=workspace.roadmaps.filter(b=>b.id!==current);modal(`<h2>Move task</h2><p>Keep this task’s notes, resources, and reflections. Connections on the current board will be removed.</p><form id="move-form"><label class="field">Destination roadmap<select name="target">${targets.map(b=>`<option value="${b.id}">${esc(pathToBoard(workspace,b.id).map(b=>b.title).join(' / '))}</option>`).join('')}</select></label><button class="primary" ${targets.length?'':'disabled'}>Move task</button></form>`);$('#move-form').onsubmit=safely(async e=>{e.preventDefault();await saveQueue;const target=workspace.roadmaps.find(b=>b.id===new FormData(e.target).get('target'));board().sections.forEach(s=>s.topicIds=s.topicIds.filter(id=>id!==n.id));board().edges=board().edges.filter(edge=>edge.from!==n.id&&edge.to!==n.id);n.position={x:100+(boardIds(target).length%3)*340,y:100+Math.floor(boardIds(target).length/3)*250};delete n.questPosition;delete n.upwardPositions;target.sections[0].topicIds.push(n.id);await persist();$('#modal').close();await navigate(target.id);selected=n.id;render();});}
function settings(){modal(`<h2>Your knowledge base</h2><p>Stored locally in <code>data/workspace.json</code>. Each subject owns a roadmap; task notes and learning history remain attached to the task.</p><div class="settings-row"><strong>AI</strong><span>${config.aiEnabled?'Connected':'Not configured'}</span></div><p class="muted">Optional AI requires OPENAI_API_KEY and OPENAI_MODEL in .env, followed by a restart.</p><h3>History & recovery</h3><div class="arrow-actions"><button class="secondary" id="history-undo" ${history.undo.length?'':'disabled'}>Undo change</button><button class="secondary" id="history-redo" ${history.redo.length?'':'disabled'}>Redo change</button></div><p class="muted">Ctrl+Z to undo · Ctrl+Shift+Z to redo. Change history lasts for this session.</p><details><summary>Recently deleted (${workspace.trash?.length||0})</summary><p class="muted">${esc(workspace.trash?.at(-1)?.title||'Nothing to restore.')}</p><button class="secondary" id="restore-deleted" ${workspace.trash?.length?'':'disabled'}>Restore last deleted node</button></details><h3>Backups</h3><button class="secondary" id="export">Export backup</button><label class="field">Import backup<input id="import" type="file" accept=".json"></label><p class="muted">Import replaces the current workspace. Older backups are upgraded automatically.</p>`);$('#history-undo').onclick=safely(async()=>{await restoreHistory('undo');$('#modal').close();});$('#history-redo').onclick=safely(async()=>{await restoreHistory('redo');$('#modal').close();});$('#restore-deleted').onclick=safely(()=>action('undo-node'));$('#export').onclick=()=>action('export');$('#import').onchange=safely(async e=>{const incoming=JSON.parse(await e.target.files[0].text());if(!confirm('Replace this workspace with the selected backup?'))return;await saveQueue;workspace=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:incoming,expectedRevision:workspace.revision})});localStorage.removeItem('atlas-recovery');saveError=false;current=workspace.rootRoadmapId;selected=null;cameras.clear();$('#modal').close();render();});}
window.addEventListener('unhandledrejection',e=>{e.preventDefault();notify(e.reason?.message||'Unable to complete this action.');});
try{[workspace,config]=await Promise.all([api('/api/workspace'),api('/api/config')]);workspace=migrateWorkspace(workspace);history.accept(workspace,false);current=workspace.rootRoadmapId;render();const recovery=localStorage.getItem('atlas-recovery');if(recovery){modal(`<h2>Recover unsaved work?</h2><p>An interrupted session left a local recovery copy.</p><button class="primary" id="recover">Recover draft</button> <button class="secondary" id="discard">Use saved version</button>`);$('#recover').onclick=safely(async()=>{workspace=await api('/api/workspace',{method:'PUT',body:JSON.stringify({workspace:JSON.parse(recovery),expectedRevision:workspace.revision})});localStorage.removeItem('atlas-recovery');current=workspace.rootRoadmapId;$('#modal').close();render();});$('#discard').onclick=()=>{localStorage.removeItem('atlas-recovery');$('#modal').close();};}}catch(e){$('#app').innerHTML=`<p class="loading">Unable to open the knowledge base: ${esc(e.message)}. Reload to retry.</p>`;}
