import {boardIds,questLayoutPositions,ensureTopicIdentities} from './model.js';

export function validateProposal(workspace, proposal) {
  const board = workspace.roadmaps.find(item => item.id === proposal?.boardId);
  if (!board || typeof proposal.id !== 'string' || typeof proposal.goal !== 'string' || !Array.isArray(proposal.tasks) || !proposal.tasks.length || proposal.tasks.length > 20 || !Array.isArray(proposal.edges) || proposal.edges.length > 100) {
    throw new Error('Invalid task proposal.');
  }
  const members = new Set(boardIds(board));
  const draftIds = new Set();
  for (const task of proposal.tasks) {
    if (!task.id || task.pending !== true || task.type !== 'task' || workspace.topics.some(node => node.id === task.id) || draftIds.has(task.id) || typeof task.title !== 'string' || !task.title.trim() || task.title.length > 200 || typeof task.objective !== 'string' || typeof task.lesson !== 'string' || typeof task.icon !== 'string' || task.icon.length > 16) {
      throw new Error('Invalid proposed task.');
    }
    for (const position of [task.position, task.questPosition]) {
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0 || position.x > 19000 || position.y > 19000) throw new Error('Invalid draft position.');
    }
    draftIds.add(task.id);
    members.add(task.id);
  }
  const edgeIds = new Set(board.edges.map(edge => JSON.stringify([edge.from, edge.to])));
  for (const edge of proposal.edges) {
    const key = JSON.stringify([edge.from, edge.to]);
    if (!members.has(edge.from) || !members.has(edge.to) || edge.from === edge.to || edgeIds.has(key) || (!draftIds.has(edge.from) && !draftIds.has(edge.to))) throw new Error('Invalid proposed connection.');
    edgeIds.add(key);
  }
  const edges = [...board.edges, ...proposal.edges];
  const visiting = new Set(), done = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error('Proposal creates a circular prerequisite.');
    if (done.has(id)) return;
    visiting.add(id);
    edges.filter(edge => edge.from === id).forEach(edge => visit(edge.to));
    visiting.delete(id);
    done.add(id);
  }
  members.forEach(visit);
  return proposal;
}

export function createProposal(workspace, boardId, goal, result, makeId) {
  const board = workspace.roadmaps.find(item => item.id === boardId);
  if (!board || !Array.isArray(result.tasks) || !Array.isArray(result.edges)) throw new Error('AI returned an invalid task draft. Retry generation.');
  const idMap = new Map();
  const existing = boardIds(board).map(id => workspace.topics.find(node => node.id === id));
  const cardY = Math.max(0, ...existing.map(node => node.position.y)) + 270;
  const automaticPositions=questLayoutPositions(board);
  const questY = Math.max(0, ...existing.map(node => (node.questPosition || automaticPositions.get(node.id)).y)) + 220;
  const tasks = result.tasks.map((task, index) => {
    if (typeof task.key !== 'string' || !task.key || idMap.has(task.key) || workspace.topics.some(node => node.id === task.key)) throw new Error('AI returned invalid draft identifiers.');
    const id = makeId();
    idMap.set(task.key, id);
    return {id, type:'task',pending:true,status:'new',completed:false,notes:'',sources:[], title:task.title, objective:task.objective, lesson:task.lesson || '', icon:task.icon || '', position:{x:100+(index%3)*340,y:cardY+Math.floor(index/3)*260}, questPosition:{x:140+(index%4)*200,y:questY+Math.floor(index/4)*170}};
  });
  const proposal = {id:makeId(),boardId,goal,tasks,edges:result.edges.map(edge => ({from:idMap.get(edge.from)||edge.from,to:idMap.get(edge.to)||edge.to}))};
  return validateProposal(workspace, proposal);
}

export function approveProposal(workspace, proposalId) {
  const next = structuredClone(workspace);
  const proposal = next.proposals?.find(item => item.id === proposalId);
  if (!proposal) throw new Error('This draft has changed. Review the latest proposal.');
  validateProposal(next, proposal);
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
