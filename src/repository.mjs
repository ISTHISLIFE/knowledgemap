import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {migrateWorkspace,validateHierarchy} from '../public/model.js';
import {validateProposal} from '../public/proposals.js';

// Repository contract: load() -> workspace; save(workspace, expectedRevision) -> workspace.
// Replace this adapter with a database adapter; HTTP and UI contracts remain unchanged.
export function validateWorkspace(w){
 w=migrateWorkspace(w);
 if(!w || w.schemaVersion!==2 || !Array.isArray(w.topics)||!Array.isArray(w.roadmaps)||!w.roadmaps.length||!Array.isArray(w.attempts)) throw new Error('Invalid workspace format');
 if(w.habits!==undefined){
  if(!Array.isArray(w.habits))throw new Error('Invalid habits');
  const habitIds=new Set();
  for(const habit of w.habits){
   if(typeof habit.id!=='string'||habitIds.has(habit.id)||typeof habit.title!=='string'||!habit.title.trim()||!Array.isArray(habit.completions)||habit.completions.some(date=>typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)))throw new Error('Invalid habit');
   habitIds.add(habit.id);
  }
 }
 const ids=new Set();
 for(const t of w.topics){if(!t.id||ids.has(t.id)||typeof t.title!=='string'||!['new','learning','confident'].includes(t.status)||!Array.isArray(t.sources)||typeof t.notes!=='string'||typeof t.objective!=='string')throw new Error('Invalid topic');ids.add(t.id);}
 for(const topic of w.topics){
  if(topic.treePositions||topic.upwardPositions){
   for(const position of Object.values({...topic.treePositions,...topic.upwardPositions})){
    if(!position||!Number.isFinite(position.x)||!Number.isFinite(position.y)||position.x<0||position.y<0||position.x>20000||position.y>20000)throw new Error('Invalid tree position');
   }
  }
  if(topic.icon!==undefined&&(typeof topic.icon!=='string'||topic.icon.length>16))throw new Error('Invalid node icon');
  if(topic.questPosition){
   const {x,y}=topic.questPosition;
   if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>20000||y>20000)throw new Error('Invalid quest position');
  }
 }
 for(const t of w.topics){for(const s of t.sources){if(typeof s.title!=='string'||typeof s.url!=='string')throw new Error('Invalid source');let url;try{url=new URL(s.url);}catch{throw new Error('Invalid source URL');}if(!['https:','http:'].includes(url.protocol))throw new Error('Invalid source URL');}}
 for(const a of w.attempts)if(!ids.has(a.topicId)||typeof a.answer!=='string'||typeof a.at!=='string'||!['learning','confident'].includes(a.rating))throw new Error('Invalid reflection');
 const maps=new Set();
 for(const r of w.roadmaps){if(!r.id||maps.has(r.id)||typeof r.title!=='string'||!Array.isArray(r.sections)||!Array.isArray(r.edges))throw new Error('Invalid roadmap');maps.add(r.id); const members=new Set();
 if(!r.sections.length)throw new Error('A roadmap needs a chapter');const sectionIds=new Set();for(const s of r.sections){if(typeof s.title!=='string'||!Array.isArray(s.topicIds)||!s.id||sectionIds.has(s.id))throw new Error('Invalid section');sectionIds.add(s.id);for(const id of s.topicIds){if(!ids.has(id)||members.has(id))throw new Error('Invalid topic reference');members.add(id);}}
 for(const e of r.edges)if(!members.has(e.from)||!members.has(e.to)||e.from===e.to)throw new Error('Invalid connection');
 const visiting=new Set(),done=new Set();function visit(id){if(visiting.has(id))throw new Error('Prerequisite cycle');if(done.has(id))return;visiting.add(id);for(const e of r.edges.filter(e=>e.from===id))visit(e.to);visiting.delete(id);done.add(id);}for(const id of members)visit(id);
 }
 if(w.proposals!==undefined){
  if(!Array.isArray(w.proposals)||w.proposals.length>w.roadmaps.length)throw new Error('Invalid proposals');
  const proposalBoards=new Set(),proposalIds=new Set();
  for(const proposal of w.proposals){
   if(proposalBoards.has(proposal.boardId)||proposalIds.has(proposal.id))throw new Error('Duplicate proposal');
   validateProposal(w,proposal);proposalBoards.add(proposal.boardId);proposalIds.add(proposal.id);
  }
 }
 return validateHierarchy(w);
}
export class JsonRepository{
 constructor(file,seed){this.file=file;this.seed=seed;this.queue=Promise.resolve();}
 async load(){try{return validateWorkspace(JSON.parse(await readFile(this.file,'utf8')));}catch(e){if(e.code!=='ENOENT')throw e;return validateWorkspace(this.seed);}}
 save(value,expected){const operation=this.queue.then(async()=>{value=validateWorkspace(value);const current=await this.load();if(current.revision!==expected){const e=new Error('Workspace changed in another window. Reload before saving.');e.status=409;throw e;}const next={...value,revision:current.revision+1,updatedAt:new Date().toISOString()};await mkdir(path.dirname(this.file),{recursive:true});await writeFile(this.file+'.tmp',JSON.stringify(next,null,2));await rename(this.file+'.tmp',this.file);return next;});this.queue=operation.catch(()=>{});return operation;}
}
