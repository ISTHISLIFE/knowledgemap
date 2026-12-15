import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {migrateWorkspace,validateHierarchy} from '../public/model.js';
import {validateProposal} from '../public/proposals.js';
import {calendarDate, list, MAX_REVISION, object, OBJECTIVE_LIMIT, position, revision, safeId, text, timestamp, TRASH_LIMIT, validateAcyclic, validateEdges, WORKSPACE_BYTES} from '../public/validation.js';
import {HttpError} from './http.mjs';
import {learningLevels,validTutorProgress} from '../public/learning-progress.js';

const optional = (value, check) => value === undefined || check(value);
const dueDate = value => value === null || timestamp(value);
const status = value => learningLevels.includes(value);
const type = value => ['task','subject'].includes(value);
const title = value => text(value,200,true);
const storedText = value => typeof value === 'string';

function unique(items, name) {
  const ids = new Set();
  for (const item of items) {
    if (!object(item) || !safeId(item.id) || ids.has(item.id)) throw new Error(`Invalid or duplicate ${name} ID`);
    ids.add(item.id);
  }
  return ids;
}

function validateNodes(nodes, legacy) {
  if (!list(nodes,2000)) throw new Error('Invalid topic list');
  const ids = unique(nodes,'topic');
  for (const node of nodes) {
    if (!title(node.title) || !status(node.status) || !list(node.sources,100) ||
        !text(node.notes,100_000) || !storedText(node.objective) || !optional(node.lesson, value => text(value,30_000)) ||
        !optional(node.reviewAt,dueDate) || !optional(node.completed, value => typeof value === 'boolean') ||
        !optional(node.icon, value => text(value,16)) || node.pending !== undefined ||
        !optional(node.topicId,safeId) || !optional(node.childRoadmapId,safeId) ||
        !optional(node.convertedFromTask,value => typeof value==='boolean' && (value===false||node.type==='subject')) ||
        !(legacy ? optional(node.position,position) : position(node.position)) || !optional(node.questPosition,position)) {
      throw new Error('Invalid topic fields');
    }
    for (const positions of [node.treePositions,node.upwardPositions]) {
      if (positions !== undefined && (!object(positions) || Object.keys(positions).length > 8 ||
          !Object.values(positions).every(position))) throw new Error('Invalid tree position');
    }
    for (const source of node.sources) {
      if (!object(source) || !text(source.title,500,true) || !text(source.url,2048,true) ||
          !optional(source.id,safeId) || !optional(source.text, value => text(value,30_000))) throw new Error('Invalid source');
      let url;
      try { url = new URL(source.url); } catch { throw new Error('Invalid source URL'); }
      if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid source URL');
    }
  }
  return ids;
}

function validateBoards(boards, ids) {
  if (!list(boards,250)) throw new Error('Invalid roadmap list');
  unique(boards,'roadmap');
  for (const board of boards) {
    if (!title(board.title) || !optional(board.goal,storedText) || !list(board.sections,100) || !board.sections.length ||
        !list(board.edges,2500)) throw new Error('Invalid roadmap');
    unique(board.sections,'section');
    const members = new Set();
    for (const section of board.sections) {
      if (!title(section.title) || !list(section.topicIds,2000)) throw new Error('Invalid section');
      for (const id of section.topicIds) {
        if (!ids.has(id) || members.has(id)) throw new Error('Invalid topic reference');
        members.add(id);
      }
    }
    validateEdges(board.edges,members);
    validateAcyclic(board.edges,members);
  }
}

function validateAttempts(attempts, nodes) {
  if (!list(attempts,10_000)) throw new Error('Invalid reflections');
  const taskIds = new Set(nodes.filter(node => node.type !== 'subject'||node.convertedFromTask===true).map(node => node.id));
  const ids = new Set();
  for (const attempt of attempts) {
    if (!object(attempt) || !taskIds.has(attempt.topicId) || !text(attempt.answer,30_000,true) ||
        !timestamp(attempt.at) || !status(attempt.rating) ||
        (attempt.id !== undefined && (!safeId(attempt.id) || ids.has(attempt.id)))) throw new Error('Invalid reflection');
    if (attempt.id !== undefined) ids.add(attempt.id);
  }
}

function validateProposals(workspace, proposals = [], allIds, legacy = false) {
  if (!list(proposals,workspace.roadmaps.length)) throw new Error('Invalid proposals');
  const boards = new Set();
  for (const proposal of proposals) {
    validateProposal(workspace,proposal,{legacy,stored:true});
    if (proposal.reviewRevision > workspace.revision) throw new Error('Invalid proposal revision.');
    if (boards.has(proposal.boardId) || [proposal,...proposal.tasks].some(item => allIds.has(item.id))) throw new Error('Duplicate proposal');
    boards.add(proposal.boardId);
    for (const item of [proposal,...proposal.tasks]) allIds.add(item.id);
  }
}

function validateTrash(entries = [], ids, boardSet, workspace, legacy = false) {
  if (!list(entries,TRASH_LIMIT)) throw new Error('Invalid trash');
  for (const entry of entries) {
    if (!object(entry) || !title(entry.title) || !safeId(entry.nodeId) || !safeId(entry.parentId) ||
        !safeId(entry.sectionId) || !Number.isInteger(entry.index) || entry.index < 0 || entry.index > 2000 ||
        !list(entry.edges,2500) || !optional(entry.proposalLinks,value => list(value,100))) throw new Error('Invalid trash entry');
    const archived = validateNodes(entry.nodes,false);
    if (!archived.has(entry.nodeId) || [...archived].some(id => ids.has(id))) throw new Error('Invalid trash topic reference');
    validateBoards(entry.boards,archived);
    for (const board of entry.boards) {
      if (boardSet.has(board.id) || board.id === entry.parentId) throw new Error('Invalid trash roadmap reference');
      boardSet.add(board.id);
    }
    validateAttempts(entry.attempts,entry.nodes);
    validateEdges(entry.edges);
    if (entry.edges.some(edge => edge.from !== entry.nodeId && edge.to !== entry.nodeId)) throw new Error('Invalid trash connection');
    const links = new Set();
    for (const link of entry.proposalLinks ?? []) {
      if (!object(link) || !safeId(link.proposalId) || links.has(link.proposalId) ||
          !list(link.edges,100) || !link.edges.length) throw new Error('Invalid trash proposal links');
      links.add(link.proposalId);
      validateEdges(link.edges);
      if (link.edges.some(edge => edge.from !== entry.nodeId && edge.to !== entry.nodeId)) throw new Error('Invalid trash proposal connection');
    }
    let root = 'trash-root';
    while (boardSet.has(root)) root += '_';
    const archive = {revision:workspace.revision, rootRoadmapId:root, topics:entry.nodes,
      roadmaps:[...entry.boards,{id:root,sections:[{topicIds:[entry.nodeId]}],edges:[]}]};
    validateHierarchy(archive);
    archived.forEach(id => ids.add(id));
    if (Array.isArray(entry.proposals) && entry.proposals.some(proposal => proposal?.boardId === root)) throw new Error('Invalid trash proposal board');
    validateProposals(archive,entry.proposals,ids,legacy);
  }
  const boards = new Map([...workspace.roadmaps,...entries.flatMap(entry => entry.boards)].map(board => [board.id,board]));
  const nodeIds = new Set([...workspace.topics,...entries.flatMap(entry => entry.nodes)].map(node => node.id));
  for (const entry of entries) {
    if (!boards.get(entry.parentId)?.sections.some(section => section.id === entry.sectionId) ||
        entry.edges.some(edge => !nodeIds.has(edge.from) || !nodeIds.has(edge.to))) throw new Error('Invalid trash parent or connection reference');
  }
}

function checkWorkspaceSize({revision, updatedAt, ...data}) {
  if (Buffer.byteLength(JSON.stringify(data)) > WORKSPACE_BYTES) throw new Error('Workspace is too large.');
}

export function validateWorkspace(input) {
  if (!object(input) || ![1,2].includes(input.schemaVersion) || !revision(input.revision) ||
      !optional(input.workspaceId,safeId) || !optional(input.updatedAt,dueDate) ||
      !Array.isArray(input.roadmaps) || !input.roadmaps.length) throw new Error('Invalid workspace format');
  checkWorkspaceSize(input);
  const ids = validateNodes(input.topics,input.schemaVersion === 1);
  validateBoards(input.roadmaps,ids);
  validateAttempts(input.attempts,input.topics);
  if (input.schemaVersion === 2 && (!safeId(input.rootRoadmapId) ||
      input.topics.some(node => !type(node.type)))) throw new Error('Invalid workspace hierarchy');
  if (input.knowledgeTopics !== undefined) {
    if (!list(input.knowledgeTopics,5000)) throw new Error('Invalid knowledge topics');
    unique(input.knowledgeTopics,'knowledge topic');
    for (const record of input.knowledgeTopics) {
      if (!title(record.title) || !type(record.type) || !status(record.status) || typeof record.completed !== 'boolean' ||
          !optional(record.reviewAt,dueDate) || !optional(record.sourceNodeId,safeId) ||
          !optional(record.tutorProgress,validTutorProgress)) throw new Error('Invalid knowledge topic');
    }
  }
  if (input.habits !== undefined) {
    if (!list(input.habits,250)) throw new Error('Invalid habits');
    unique(input.habits,'habit');
    for (const habit of input.habits) {
      if (!text(habit.title,160,true) || !list(habit.completions,10_000) || !habit.completions.every(calendarDate) ||
          new Set(habit.completions).size !== habit.completions.length) throw new Error('Invalid habit');
    }
  }
  // Check archived shape before migration inspects placements and legacy proposals.
  validateTrash(input.trash,new Set(ids),new Set(input.roadmaps.map(board => board.id)),input,true);
  const workspace = migrateWorkspace(input);
  const migratedIds = validateNodes(workspace.topics,false);
  validateBoards(workspace.roadmaps,migratedIds);
  if (!list(workspace.knowledgeTopics,5000)) throw new Error('Invalid knowledge topics');
  validateHierarchy(workspace);
  validateProposals(workspace,workspace.proposals,migratedIds);
  validateTrash(workspace.trash,migratedIds,new Set(workspace.roadmaps.map(board => board.id)),workspace);
  checkWorkspaceSize(workspace);
  return workspace;
}

export const revisionConflict = () => new HttpError(409,'Workspace changed in another window. Reload before saving.');

function boundedFields(workspace) {
  const trash = workspace.trash ?? [];
  const proposals = [...(workspace.proposals ?? []),...trash.flatMap(entry => entry.proposals ?? [])];
  return [
    {field:'objective',items:[...workspace.topics,...trash.flatMap(entry => entry.nodes),...proposals.flatMap(proposal => proposal.tasks)]},
    {field:'goal',items:[...workspace.roadmaps,...trash.flatMap(entry => entry.boards)]},
    {field:'goal',items:proposals},
  ];
}

export async function validateWorkspaceEdits(next, expected, loadCurrent) {
  const oversized = boundedFields(next).map(({field,items}) =>
    items.filter(item => item[field]?.length > OBJECTIVE_LIMIT));
  if (!oversized.some(items => items.length)) return;
  const current = await loadCurrent();
  if (current.revision !== expected) throw revisionConflict();
  for (const [index,{field,items}] of boundedFields(current).entries()) {
    const previous = new Map(items.map(item => [item.id,item[field]]));
    if (oversized[index].some(item => previous.get(item.id) !== item[field])) {
      throw new HttpError(400,'Objectives and goals must be 4,000 characters or fewer when edited.');
    }
  }
}

export function prepareSave(value, expected, {replace = false} = {}) {
  if (!revision(expected) || expected === MAX_REVISION) throw new HttpError(400,'Invalid expected revision.');
  if (!object(value) || !revision(value.revision) || !optional(value.updatedAt,dueDate)) throw new HttpError(400,'Invalid workspace format');
  if (!replace && value.revision !== expected) throw revisionConflict();
  let next;
  try {
    if (replace) {
      value = validateWorkspace(value);
      for (const proposal of [...(value.proposals ?? []),...(value.trash ?? []).flatMap(entry => entry.proposals ?? [])]) {
        proposal.reviewRevision = null;
      }
    }
    next = validateWorkspace({...value, revision:expected + 1, updatedAt:new Date().toISOString()});
  } catch (error) {
    throw new HttpError(400,error.message);
  }
  return next;
}

export class JsonRepository{
  constructor(file,seed) {
    this.file = file;
    this.seed = seed;
    this.queue = Promise.resolve();
  }

  async load() {
    let raw;
    try { raw = await readFile(this.file,'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return validateWorkspace(raw === undefined ? this.seed : JSON.parse(raw));
  }

  save(value, expected, options) {
    const operation = this.queue.then(async () => {
      const next = prepareSave(value,expected,options);
      const current = await this.load();
      if (current.revision !== expected) throw revisionConflict();
      if (!options?.replace) await validateWorkspaceEdits(next,expected,() => current);
      await mkdir(path.dirname(this.file),{recursive:true});
      await writeFile(this.file + '.tmp',JSON.stringify(next,null,2));
      await rename(this.file + '.tmp',this.file);
      return next;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
}
