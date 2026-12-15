import {boardIds,questLayoutPositions,ensureTopicIdentities} from './model.js';
import {list, object, OBJECTIVE_LIMIT, position, revision, safeId, text, validateAcyclic, validateEdges} from './validation.js';

export function validateProposal(workspace, proposal, {legacy = false, stored = false} = {}) {
  const objectiveLimit = stored ? Infinity : OBJECTIVE_LIMIT;
  const board = workspace.roadmaps.find(item => item.id === proposal?.boardId);
  if (!board || !safeId(proposal.id) || !safeId(proposal.boardId) || !text(proposal.goal,objectiveLimit,true) ||
      !list(proposal.tasks,20) || !proposal.tasks.length || !list(proposal.edges,100)) {
    throw new Error('Invalid task proposal.');
  }
  const {baseRevision,reviewRevision} = proposal;
  const missing = legacy && baseRevision === undefined && reviewRevision === undefined;
  if (!missing && (baseRevision !== null && !revision(baseRevision) ||
      reviewRevision !== null && (!revision(reviewRevision) || baseRevision === null || reviewRevision < baseRevision))) {
    throw new Error('Invalid proposal revision.');
  }
  const members = new Set(boardIds(board));
  const draftIds = new Set();
  const nodeIds = new Set(workspace.topics.map(node => node.id));
  for (const task of proposal.tasks) {
    if (!object(task) || !safeId(task.id) || task.pending !== true || task.type !== 'task' || nodeIds.has(task.id) ||
        draftIds.has(task.id) || task.id === proposal.id || !text(task.title,200,true) || !text(task.objective,objectiveLimit) ||
        !text(task.lesson,30_000) || !text(task.icon,16) || task.topicId !== undefined || task.childRoadmapId !== undefined ||
        task.status !== 'new' || task.completed !== false || task.notes !== '' || !list(task.sources,0) ||
        task.reviewAt != null) {
      throw new Error('Invalid proposed task.');
    }
    if (![task.position,task.questPosition].every(position) || task.upwardPositions !== undefined &&
        (!object(task.upwardPositions) || Object.keys(task.upwardPositions).some(key => !['quest','cards'].includes(key)) ||
          !Object.values(task.upwardPositions).every(position))) {
      throw new Error('Invalid draft position.');
    }
    draftIds.add(task.id);
    members.add(task.id);
  }
  const edges = [...board.edges, ...proposal.edges];
  validateEdges(edges,members,'Invalid proposed connection.');
  for (const edge of proposal.edges) {
    if (!draftIds.has(edge.from) && !draftIds.has(edge.to)) throw new Error('Invalid proposed connection.');
  }
  validateAcyclic(edges,members,'Proposal creates a circular prerequisite.');
  return proposal;
}

export function createProposal(workspace, boardId, goal, result, makeId) {
  const board = workspace.roadmaps.find(item => item.id === boardId);
  if (!board || !list(result.tasks,20) || !list(result.edges,100)) throw new Error('AI returned an invalid task draft. Retry generation.');
  const idMap = new Map();
  const existing = boardIds(board).map(id => workspace.topics.find(node => node.id === id));
  const cardY = Math.max(0, ...existing.map(node => node.position.y)) + 270;
  const automaticPositions=questLayoutPositions(board);
  const questY = Math.max(0, ...existing.map(node => (node.questPosition || automaticPositions.get(node.id)).y)) + 220;
  const tasks = result.tasks.map((task, index) => {
    if (!object(task) || !safeId(task.key) || idMap.has(task.key) || workspace.topics.some(node => node.id === task.key)) throw new Error('AI returned invalid draft identifiers.');
    const id = makeId();
    idMap.set(task.key, id);
    return {id,type:'task',pending:true,status:'new',completed:false,notes:'',sources:[],title:task.title,objective:task.objective,lesson:task.lesson ?? '',icon:task.icon ?? '',
      position:{x:100+(index%3)*340,y:Math.min(19000,cardY+Math.floor(index/3)*260)},
      questPosition:{x:140+(index%4)*200,y:Math.min(19000,questY+Math.floor(index/4)*170)}};
  });
  const proposal = {id:makeId(),boardId,goal,tasks,baseRevision:workspace.revision,reviewRevision:workspace.revision,
    edges:result.edges.map(edge => ({from:idMap.get(edge?.from) ?? edge?.from,to:idMap.get(edge?.to) ?? edge?.to}))};
  return validateProposal(workspace, proposal);
}

export function installProposal(workspace,proposal) {
  if (proposal.baseRevision !== workspace.revision || proposal.reviewRevision !== workspace.revision) {
    throw new Error('The workspace changed while this draft was generated. Generate a new draft to review.');
  }
  validateProposal(workspace,proposal);
  workspace.proposals = [...(workspace.proposals ?? []).filter(item => item.boardId !== proposal.boardId),
    {...proposal,reviewRevision:workspace.revision + 1}];
  return workspace;
}

export function approveProposal(workspace, proposalId) {
  const next = structuredClone(workspace);
  const proposal = next.proposals?.find(item => item.id === proposalId);
  if (!proposal) throw new Error('This draft has changed. Review the latest proposal.');
  if (proposal.reviewRevision !== next.revision) throw new Error('This draft is stale. Generate a fresh draft before approving.');
  validateProposal(next, proposal,{stored:true});
  const board = next.roadmaps.find(item => item.id === proposal.boardId);
  for (const task of proposal.tasks) {
    const {pending, ...approved} = task;
    next.topics.push({...approved,type:'task',notes:'',sources:[],status:'new',completed:false,reviewAt:null});
    board.sections[0].topicIds.push(task.id);
  }
  board.edges.push(...proposal.edges);
  next.proposals = next.proposals.filter(item => item.id !== proposalId);
  return ensureTopicIdentities(next);
}

export function proposalBoard(workspace, boardId) {
  const board = workspace.roadmaps.find(item => item.id === boardId);
  const proposal = workspace.proposals?.find(item => item.boardId === boardId);
  if (!proposal) return board;
  return {...board,sections:[...board.sections,{topicIds:proposal.tasks.map(task=>task.id)}],edges:[...board.edges,...proposal.edges]};
}
