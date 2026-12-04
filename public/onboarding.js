import {ensureTopicIdentities} from './model.js';
import {list, object, text} from './validation.js';

export function validateStarter(draft) {
  if (!object(draft) || !text(draft.title,200,true) || !text(draft.outcome,2000,true) ||
      !list(draft.assumptions,5) || !draft.assumptions.length || !draft.assumptions.every(value => text(value,400,true)) ||
      !list(draft.sections,4) || !draft.sections.length) throw new Error('Invalid starter roadmap.');
  const sections = draft.sections.map(section => {
    if (!object(section) || !text(section.title,200,true) || !list(section.topics,3) || !section.topics.length) {
      throw new Error('Invalid starter roadmap section.');
    }
    const topics = section.topics.map(topic => {
      if (!object(topic) || !text(topic.title,200,true) || !text(topic.objective,1000,true) || !text(topic.lesson,3000,true)) {
        throw new Error('Invalid starter roadmap activity.');
      }
      const {title,objective,lesson} = topic;
      return {title,objective,lesson};
    });
    return {title:section.title,topics};
  });
  const {title,outcome,assumptions} = draft;
  return {title,outcome,assumptions:[...assumptions],sections};
}

export function addStarter(workspace, input, makeId = () => crypto.randomUUID(), reuse = {}) {
  const draft = validateStarter(input);
  const next = structuredClone(workspace);
  const root = next.roadmaps.find(board => board.id === next.rootRoadmapId);
  const board = {id:makeId(),title:draft.title,goal:draft.outcome,sections:[],edges:[]};
  const makeNode = (type,fields,position) => ({
    id:makeId(),type,notes:'',sources:[],status:'new',completed:false,reviewAt:null,...fields,position,
  });
  const subject = makeNode('subject',{
    title:draft.title,objective:draft.outcome,lesson:draft.assumptions.join('\n'),childRoadmapId:board.id,
  },{x:100,y:100});
  root.sections[0].topicIds.push(subject.id);
  next.topics.push(subject);
  next.roadmaps.push(board);
  let previous;
  for (const [sectionIndex,section] of draft.sections.entries()) {
    const target = {id:makeId(),title:section.title,topicIds:[]};
    board.sections.push(target);
    for (const [topicIndex,topic] of section.topics.entries()) {
      const task = makeNode('task',topic,{x:100 + topicIndex * 340,y:100 + sectionIndex * 250});
      const shared = reuse[`${sectionIndex}:${topicIndex}`];
      if (shared) {
        if (!next.knowledgeTopics?.some(record => record.id === shared && record.type === 'task')) throw new Error('Choose an existing task topic to reuse.');
        task.topicId = shared;
      }
      next.topics.push(task);
      target.topicIds.push(task.id);
      if (previous) board.edges.push({from:previous,to:task.id});
      previous = task.id;
    }
  }
  return {workspace:ensureTopicIdentities(next),boardId:board.id,firstTaskId:board.sections[0].topicIds[0]};
}
