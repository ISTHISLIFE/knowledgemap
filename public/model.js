import {safeId,TRASH_LIMIT} from './validation.js';
import {learningLevels} from './learning-progress.js';

// Shared domain helpers. UI coordinates belong to a node, never to its learning history.
export const boardIds = board => board.sections.flatMap(section => section.topicIds);

export function treeLayoutPositions(board, {xGap = 250, yGap = 210} = {}) {
  const ids = boardIds(board);
  const children = new Map(ids.map(id => [id, []]));
  const prerequisites = new Map(ids.map(id => [id, []]));
  for (const edge of board.edges) {
    if (!children.has(edge.from) || !prerequisites.has(edge.to)) continue;
    children.get(edge.from).push(edge.to);
    prerequisites.get(edge.to).push(edge.from);
  }
  const remaining = new Map(ids.map(id => [id, prerequisites.get(id).length]));
  const depth = new Map(ids.map(id => [id, 0]));
  const queue = ids.filter(id => remaining.get(id) === 0);
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    for (const child of children.get(id)) {
      depth.set(child, Math.max(depth.get(child), depth.get(id) + 1));
      remaining.set(child, remaining.get(child) - 1);
      if (remaining.get(child) === 0) queue.push(child);
    }
  }
  if (queue.length !== ids.length) throw new Error('Cannot lay out circular prerequisites.');

  // Use the deepest prerequisite for tree placement. Every prerequisite still gets a line.
  const branches = new Map(ids.map(id => [id, []]));
  const roots = [];
  for (const id of ids) {
    const parents = prerequisites.get(id);
    if (!parents.length) { roots.push(id); continue; }
    const parent = parents.reduce((best, candidate) => depth.get(candidate) > depth.get(best) ? candidate : best);
    branches.get(parent).push(id);
  }
  const positions = new Map();
  const maximumDepth = Math.max(0, ...depth.values());
  let nextRow = 0;
  function place(id) {
    const branch = branches.get(id);
    let row;
    if (branch.length) {
      const childRows = branch.map(place);
      row = (childRows[0] + childRows.at(-1)) / 2;
    } else {
      row = nextRow++;
    }
    positions.set(id, {x:140 + row * xGap, y:160 + (maximumDepth - depth.get(id)) * yGap});
    return row;
  }
  for (const root of roots) { place(root); nextRow += 1.25; }
  return positions;
}

export function questLayoutPositions(board) {
  return treeLayoutPositions(board);
}

const touches = (edge,id) => edge.from === id || edge.to === id;

export function moveTask(workspace, nodeId, targetId) {
  const next = structuredClone(workspace);
  const node = next.topics.find(item => item.id === nodeId && item.type === 'task');
  const from = next.roadmaps.find(item => boardIds(item).includes(nodeId));
  const target = next.roadmaps.find(item => item.id === targetId);
  if (!node || !from || !target || from === target) throw new Error('Choose a different destination roadmap.');
  if (next.proposals?.some(proposal => proposal.boardId === from.id && proposal.edges.some(edge => touches(edge,nodeId)))) {
    throw new Error('This task has draft connections. Approve or discard the draft before moving it.');
  }
  for (const section of from.sections) section.topicIds = section.topicIds.filter(id => id !== nodeId);
  from.edges = from.edges.filter(edge => !touches(edge,nodeId));
  const count = boardIds(target).length;
  node.position = {x:100 + (count % 3) * 340,y:Math.min(19000,100 + Math.floor(count / 3) * 250)};
  delete node.questPosition;
  delete node.treePositions;
  delete node.upwardPositions;
  target.sections[0].topicIds.push(nodeId);
  return ensureTopicIdentities(next);
}

export function removeNode(workspace, nodeId) {
  if (workspace.trash?.length >= TRASH_LIMIT) throw new Error('Recently deleted is full. Empty trash in Settings before deleting more nodes.');
  const next = structuredClone(workspace);
  const nodes = new Map(next.topics.map(node => [node.id, node]));
  if (!nodes.has(nodeId)) throw new Error('Node no longer exists.');
  const parent = next.roadmaps.find(board => boardIds(board).includes(nodeId));
  const removedNodes = new Set();
  const removedBoards = new Set();
  function collect(id) {
    const node = nodes.get(id);
    removedNodes.add(id);
    if (node.type !== 'subject') return;
    const child = next.roadmaps.find(board => board.id === node.childRoadmapId);
    removedBoards.add(child.id);
    boardIds(child).forEach(collect);
  }
  collect(nodeId);
  const section = parent.sections.find(section => section.topicIds.includes(nodeId));
  const entry = {
    title: nodes.get(nodeId).title,
    nodeId,
    parentId: parent.id,
    sectionId: section.id,
    index: section.topicIds.indexOf(nodeId),
    nodes: next.topics.filter(node => removedNodes.has(node.id)),
    boards: next.roadmaps.filter(board => removedBoards.has(board.id)),
    attempts: next.attempts.filter(attempt => removedNodes.has(attempt.topicId)),
    proposals: (next.proposals || []).filter(proposal => removedBoards.has(proposal.boardId)),
    edges: parent.edges.filter(edge => touches(edge,nodeId)),
    proposalLinks: (next.proposals || []).filter(proposal => proposal.boardId === parent.id)
      .map(proposal => ({proposalId:proposal.id, edges:proposal.edges.filter(edge => touches(edge,nodeId))}))
      .filter(link => link.edges.length),
  };
  next.topics = next.topics.filter(node => !removedNodes.has(node.id));
  next.roadmaps = next.roadmaps.filter(board => !removedBoards.has(board.id));
  next.attempts = next.attempts.filter(attempt => !removedNodes.has(attempt.topicId));
  next.proposals = (next.proposals || []).filter(proposal => !removedBoards.has(proposal.boardId)).map(proposal => ({...proposal,edges:proposal.edges.filter(edge=>!removedNodes.has(edge.from)&&!removedNodes.has(edge.to))}));
  section.topicIds = section.topicIds.filter(id => id !== nodeId);
  parent.edges = parent.edges.filter(edge => edge.from !== nodeId && edge.to !== nodeId);
  next.trash = [...(next.trash || []), entry];
  return ensureTopicIdentities(next);
}

export function emptyTrash(workspace) {
  return {...workspace,trash:[]};
}

export function restoreLastNode(workspace) {
  const next = structuredClone(workspace);
  const entry = next.trash?.pop();
  if (!entry) throw new Error('No deleted node to restore.');
  const parent = next.roadmaps.find(board => board.id === entry.parentId);
  const section = parent?.sections.find(section => section.id === entry.sectionId);
  if (!section) throw new Error('Restore the parent subject first.');
  const existingNodes = new Set(next.topics.map(node => node.id));
  const existingBoards = new Set(next.roadmaps.map(board => board.id));
  if (entry.nodes.some(node => existingNodes.has(node.id)) || entry.boards.some(board => existingBoards.has(board.id))) {
    throw new Error('Restored content would conflict with existing records.');
  }
  next.topics.push(...entry.nodes);
  next.roadmaps.push(...entry.boards);
  next.attempts.push(...entry.attempts);
  if(entry.proposals?.length){
    next.proposals=[...(next.proposals||[]),...entry.proposals];
  }
  section.topicIds.splice(entry.index, 0, entry.nodeId);
  const members = new Set(boardIds(parent));
  if (entry.edges.some(edge => !members.has(edge.from) || !members.has(edge.to))) {
    throw new Error('An original connection points to a node that is no longer on this board. Move it back before restoring.');
  }
  parent.edges.push(...entry.edges);
  for (const link of entry.proposalLinks ?? []) {
    const proposal = next.proposals?.find(item => item.id === link.proposalId && item.boardId === parent.id);
    const draftIds = new Set(proposal?.tasks.map(task => task.id));
    if (!proposal || link.edges.some(edge => ![edge.from,edge.to].every(id => members.has(id) || draftIds.has(id)))) {
      throw new Error('The original proposal changed. Use workspace Undo to restore the earlier roadmap and its draft together.');
    }
    proposal.edges.push(...link.edges);
  }
  return ensureTopicIdentities(next);
}
export function migrateWorkspace(input) {
  const w = structuredClone(input);
  if (w.schemaVersion === 2) {
    for (const proposals of [w.proposals,...(w.trash ?? []).map(entry => entry.proposals)]) {
      if (!Array.isArray(proposals)) continue;
      for (const proposal of proposals) {
        if (proposal && proposal.baseRevision === undefined && proposal.reviewRevision === undefined) {
          proposal.baseRevision = null;
          proposal.reviewRevision = null;
        }
      }
    }
    return ensureTopicIdentities(w);
  }
  if (w.schemaVersion !== 1 || !Array.isArray(w.roadmaps) || !w.roadmaps.length || !Array.isArray(w.topics)) throw new Error('Invalid workspace format');
  const used = new Set([...w.topics, ...w.roadmaps].map(item => item.id));
  const unique = base => { let id = base; while (used.has(id)) id += '_'; used.add(id); return id; };
  const rootId = unique('atlas-root');
  const subjects = [];
  for (const [index, board] of w.roadmaps.entries()) {
    for (const [i, id] of boardIds(board).entries()) {
      const node = w.topics.find(t => t.id === id);
      if (node) {
        node.type = 'task';
        node.completed ??= false;
        node.position ??= {x:100 + (i % 3) * 330, y:Math.min(19000,100 + Math.floor(i / 3) * 240)};
      }
    }
    const id = unique(`subject-${board.id.slice(0,100)}`);
    subjects.push(id);
    w.topics.push({id, type:'subject', title:board.title, objective:board.goal || '', lesson:'', notes:'', sources:[], status:'new', reviewAt:null, childRoadmapId:board.id, position:{x:110 + (index % 3)*340, y:110 + Math.floor(index/3)*250}});
  }
  w.rootRoadmapId = rootId;
  w.schemaVersion = 2;
  w.roadmaps.push({id:rootId, title:'My knowledge base', goal:'Subjects, tasks, and everything you learn along the way.', sections:[{id:unique('root-nodes'),title:'Nodes',topicIds:subjects}],edges:[]});
  return migrateWorkspace(w);
}
export function validateHierarchy(w) {
  const boards = new Map(w.roadmaps.map(b => [b.id,b]));
  const nodes = new Map(w.topics.map(n => [n.id,n]));
  if (!boards.has(w.rootRoadmapId)) throw new Error('Missing root roadmap');
  const owner = new Map(), parent = new Map();
  for (const b of w.roadmaps) for (const id of boardIds(b)) {
    if (owner.has(id)) throw new Error('A node can belong to only one roadmap');
    owner.set(id,b.id);
  }
  for (const n of w.topics) {
    if (!owner.has(n.id)) throw new Error('Node has no roadmap');
    if (!['task','subject'].includes(n.type)) throw new Error('Invalid node type');
    if (!n.position || !Number.isFinite(n.position.x) || !Number.isFinite(n.position.y) || n.position.x < 0 || n.position.y < 0 || n.position.x>20000 || n.position.y>20000) throw new Error('Invalid node position');
    if (n.type==='subject') {
      if (!boards.has(n.childRoadmapId) || n.childRoadmapId===w.rootRoadmapId) throw new Error('Invalid subject roadmap');
      if (parent.has(n.childRoadmapId)) throw new Error('A roadmap can belong to only one subject');
      parent.set(n.childRoadmapId,owner.get(n.id));
    } else if (n.childRoadmapId) throw new Error('Tasks cannot contain roadmaps');
  }
  const seen = new Set(), visiting = new Set();
  function walk(id) {
    if(visiting.has(id)) throw new Error('Subject hierarchy cycle');
    if(seen.has(id)) return;
    visiting.add(id);
    for(const nodeId of boardIds(boards.get(id))) { const n=nodes.get(nodeId); if(n?.type==='subject') walk(n.childRoadmapId); }
    visiting.delete(id); seen.add(id);
  }
  for (const id of boards.keys()) walk(id);
  for(const id of boards.keys()) if(id!==w.rootRoadmapId && !parent.has(id)) throw new Error('Roadmap has no parent subject');
  return w;
}
export function pathToBoard(w,id) {
  const trail=[],seen=new Set();
  while(id&&!seen.has(id)) {
    seen.add(id);const b=w.roadmaps.find(b=>b.id===id);if(!b)break;trail.unshift(b);
    const subject=w.topics.find(n=>n.type==='subject'&&n.childRoadmapId===id);
    id=subject?w.roadmaps.find(b=>boardIds(b).includes(subject.id))?.id:null;
  }
  return trail;
}
export function descendantTasks(w,boardId) {
  const result=[],seen=new Set();
  function walk(id){if(seen.has(id))return;seen.add(id);const board=w.roadmaps.find(b=>b.id===id);if(!board)return;for(const nodeId of boardIds(board)){const n=w.topics.find(n=>n.id===nodeId);if(n?.type==='subject')walk(n.childRoadmapId);else if(n)result.push(n);}}
  walk(boardId);return result;
}

// Placement IDs remain unique. A topicId identifies the shared learning record.
export function ensureTopicIdentities(workspace){
 workspace.knowledgeTopics ??= [];
 if(!Array.isArray(workspace.knowledgeTopics))throw new Error('Invalid knowledge topics');
 const records=new Map();
 for(const record of workspace.knowledgeTopics){
  if(!record||typeof record.id!=='string'||!record.id||records.has(record.id)||typeof record.title!=='string'||!['task','subject'].includes(record.type)||!learningLevels.includes(record.status)||typeof record.completed!=='boolean')throw new Error('Invalid knowledge topic');
  records.set(record.id,record);
 }
 const placements=new Map();
 const archived=(workspace.trash ?? []).flatMap(entry => entry.nodes);
 for(const node of [...workspace.topics,...archived]){
  if(typeof node.title!=='string')throw new Error('Invalid topic title');
  let record;
  if(node.topicId!==undefined){
   if(typeof node.topicId!=='string'||!records.has(node.topicId))throw new Error('Invalid shared topic reference');
   record=records.get(node.topicId);
   if(record.type!==node.type)throw new Error('Shared topics must use the same node type');
  }else{
   if(!safeId(node.id))throw new Error('Invalid node ID');
   const base=`topic-${node.id.slice(0,110)}`;
   let id=base, suffix=0;while(records.has(id))id=base+'-'+ ++suffix;
   record={id,title:node.title,type:node.type,sourceNodeId:node.id,status:node.status||'new',completed:!!node.completed,reviewAt:node.reviewAt||null};
   workspace.knowledgeTopics.push(record);records.set(id,record);
   node.topicId=record.id;
  }
  if(!placements.has(record.id))placements.set(record.id,[]);
  placements.get(record.id).push(node);
 }
 const activeIds=new Set(workspace.topics.map(node => node.id));
 for(const record of workspace.knowledgeTopics){
  const linked=placements.get(record.id) ?? [];
  const active=linked.filter(node => activeIds.has(node.id));
  const source=active.find(node => node.id===record.sourceNodeId) ?? active[0] ??
    linked.find(node => node.id===record.sourceNodeId) ?? linked[0];
  if(source){record.sourceNodeId=source.id;record.title=source.title;}
  else delete record.sourceNodeId;
  if(record.type==='task')for(const node of active){
   node.status=record.status;node.completed=record.completed;node.reviewAt=record.reviewAt ?? null;
  }
 }
 const complete=completionResolver(workspace);
 for(const record of workspace.knowledgeTopics.filter(item => item.type==='subject')){
  const active=(placements.get(record.id) ?? []).filter(node => activeIds.has(node.id));
  for(const node of active){
   const tasks=descendantTasks(workspace,node.childRoadmapId);
   node.completed=complete(node);
   node.status=node.completed?'confident':tasks.some(task=>task.completed||task.status!=='new')?'learning':'new';
   if(node.id===record.sourceNodeId){record.status=node.status;record.completed=node.completed;}
  }
 }
 return workspace;
}
export function setTopicProgress(workspace,nodeId,changes){
 ensureTopicIdentities(workspace);
 const node=workspace.topics.find(n=>n.id===nodeId);
 if(!node||node.type!=='task')throw new Error('Only task progress can be edited directly');
 const record=workspace.knowledgeTopics.find(r=>r.id===node.topicId);
 if(changes.status!==undefined&&!learningLevels.includes(changes.status))throw new Error('Invalid understanding level');
 if(changes.completed!==undefined&&typeof changes.completed!=='boolean')throw new Error('Invalid completion');
 for(const key of ['status','completed','reviewAt'])if(changes[key]!==undefined)record[key]=changes[key];
 if(changes.status!==undefined)record.completed=['confident','mastered'].includes(changes.status);
 return ensureTopicIdentities(workspace);
}
export function linkNodeTopic(workspace,nodeId,topicId){
 ensureTopicIdentities(workspace);
 const node=workspace.topics.find(n=>n.id===nodeId),record=workspace.knowledgeTopics.find(r=>r.id===topicId);
 if(!node||!record||record.type!==node.type)throw new Error('Choose a topic of the same node type');
 node.topicId=topicId;return ensureTopicIdentities(workspace);
}

// Prerequisite depth determines the vertical level. Editing only changes columns.
export function fixedLevelPositions(board,resolve,layout='quest'){
 const cards=layout==='cards',automatic=treeLayoutPositions(board,{xGap:cards?380:260,yGap:cards?320:220});
 const rows=new Map(),positions=new Map(),gap=cards?320:160;
 for(const [id,point] of automatic){
  const saved=resolve(id)?.upwardPositions?.[layout];
  const desired=Math.max(0,Math.round((saved?.x??point.x)/20)*20);
  if(!rows.has(point.y))rows.set(point.y,[]);
  rows.get(point.y).push({id,x:desired,y:point.y});
 }
 for(const row of rows.values()){
  row.sort((a,b)=>a.x-b.x||a.id.localeCompare(b.id));let previous=-gap;
  for(const point of row){const x=Math.max(point.x,previous+gap);positions.set(point.id,{x,y:point.y});previous=x;}
 }
 return positions;
}
export function snapLevelPosition(point,levelY,occupied,{gap=160,grid=20,maxX=19000}={}){
 const desired=Math.max(0,Math.min(maxX,Math.round(point.x/grid)*grid));
 for(let step=0;step<=Math.ceil(maxX/grid);step++){
  for(const x of step?[desired+step*grid,desired-step*grid]:[desired]){
   if(x<0||x>maxX||occupied.some(other=>Math.abs(other.y-levelY)<1&&Math.abs(other.x-x)<gap))continue;
   return {x,y:levelY};
  }
 }
 throw new Error('This level has no free grid positions.');
}
export function nodeReadiness(board,item,resolve,workspace){
 const complete=workspace?completionResolver(workspace):node=>!!node?.completed;
 if(item.pending)return {state:'draft',label:'Draft',blockers:[]};
 if(complete(item))return {state:'complete',label:'Complete',blockers:[]};
 const blockers=board.edges.filter(edge=>edge.to===item.id).map(edge=>resolve(edge.from)).filter(node=>!complete(node));
 // Keep unfinished subject gates active throughout their downstream branch,
 // even if an intermediate task had previously been marked complete.
 if(workspace){
  const seen=new Set([item.id]),queue=[item.id];
  for(let i=0;i<queue.length;i++)for(const edge of board.edges.filter(e=>e.to===queue[i])){
   if(seen.has(edge.from))continue;seen.add(edge.from);queue.push(edge.from);
   const parent=resolve(edge.from);
   if(parent?.type==='subject'&&!complete(parent)&&!blockers.some(n=>n?.id===parent.id))blockers.push(parent);
  }
 }
 if(blockers.length)return {state:'blocked',label:'Blocked',blockers};
 if(item.status==='learning'||item.status==='confident'||item.status==='mastered'||item.notes?.trim())return {state:'in-progress',label:'In progress',blockers:[]};
 return {state:'ready',label:'Ready',blockers:[]};
}

// Subject completion belongs to its own roadmap, including nested empty subjects.
// It never trusts a manually set or shared subject completion flag.
export function completionResolver(workspace){
 const nodes=new Map(workspace.topics.map(n=>[n.id,n])),boards=new Map(workspace.roadmaps.map(b=>[b.id,b]));
 const memo=new Map(),visiting=new Set();
 function complete(item){
  if(!item||item.pending)return false;
  if(item.type!=='subject')return !!item.completed;
  if(memo.has(item.id))return memo.get(item.id);
  if(visiting.has(item.id))return false;
  visiting.add(item.id);
  const board=boards.get(item.childRoadmapId),ids=board?boardIds(board):[];
  const done=ids.length>0&&ids.every(id=>complete(nodes.get(id)));
  visiting.delete(item.id);memo.set(item.id,done);return done;
 }
 return complete;
}
export function convertTaskToSubject(workspace,nodeId,makeId=()=>crypto.randomUUID()){
 const next=structuredClone(workspace),item=next.topics.find(n=>n.id===nodeId);
 if(!item||item.type!=='task')throw new Error('Select an existing task to convert.');
 const used=new Set([...next.topics,...next.roadmaps,...next.roadmaps.flatMap(b=>b.sections)].map(n=>n.id));
 const unique=()=>{const id=makeId();if(!safeId(id)||used.has(id))throw new Error('Unable to create a unique subject ID. Try again.');used.add(id);return id;};
 const boardId=unique(),sectionId=unique();
 next.roadmaps.push({id:boardId,title:item.title,goal:item.objective,sections:[{id:sectionId,title:'Nodes',topicIds:[]}],edges:[]});
 item.type='subject';item.convertedFromTask=true;item.childRoadmapId=boardId;item.completed=false;item.status='new';item.reviewAt=null;
 // Other placements of the former task retain their shared task progress.
 delete item.topicId;
 return ensureTopicIdentities(next);
}
