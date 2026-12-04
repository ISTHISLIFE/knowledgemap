import {boardIds} from './model.js';

export function todayRecommendations(workspace, now = Date.now()) {
  const nodes = new Map(workspace.topics.map(node => [node.id,node]));
  const activities = workspace.roadmaps.flatMap(board => {
    const blocked = new Set(board.edges.filter(edge => !nodes.get(edge.from)?.completed).map(edge => edge.to));
    return boardIds(board).map(id => nodes.get(id)).filter(node => node.type === 'task').map(node => ({
      id:node.id, boardId:board.id, topicId:node.topicId ?? node.id, node, ready:!blocked.has(node.id),
    }));
  });
  const seen = new Set();
  const take = (candidates,limit,reason) => {
    const entries = [];
    for (const {id,boardId,topicId} of candidates) {
      if (seen.has(topicId)) continue;
      seen.add(topicId);
      entries.push({id,boardId,reason});
      if (entries.length === limit) break;
    }
    return entries;
  };
  const due = activities.filter(({node}) => node.reviewAt && Date.parse(node.reviewAt) <= now)
    .sort((a,b) => Date.parse(a.node.reviewAt) - Date.parse(b.node.reviewAt));
  const active = activities.filter(({node}) => !node.completed && (node.status === 'learning' || node.notes.trim()));
  const ready = activities.filter(({node,ready}) => ready && !node.completed);
  return [
    {title:'Due for review',items:take(due,2,'Your scheduled review is due.')},
    {title:'Continue learning',items:take(active,2,'You started learning or took notes on this task.')},
    {title:'Ready to start',items:take(ready,2,'This task has no outstanding prerequisites.')},
  ];
}
