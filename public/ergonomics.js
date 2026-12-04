// Traverse upstream and downstream independently; do not include sibling branches.
export function connectionNeighborhood(board,id){
 const nodes=new Set([id]),edges=new Set();
 for(const upstream of [true,false]){
  const visited=new Set([id]),queue=[id];
  for(let i=0;i<queue.length;i++)board.edges.forEach((edge,index)=>{
   if((upstream?edge.to:edge.from)!==queue[i])return;
   edges.add(index);const next=upstream?edge.from:edge.to;nodes.add(next);
   if(!visited.has(next)){visited.add(next);queue.push(next);}
  });
 }
 return {nodes,edges};
}
export function popupPosition(anchor,size,bounds){
 const gap=12;
 const x=Math.max(bounds.left,Math.min(bounds.right-size.width,anchor.left+anchor.width/2-size.width/2));
 const above=anchor.top-size.height-gap;
 const y=Math.max(bounds.top,Math.min(bounds.bottom-size.height,above>=bounds.top?above:anchor.bottom+gap));
 return {x,y};
}
export class WorkspaceHistory {
 constructor(limit=15){this.limit=limit;this.undo=[];this.redo=[];this.committed=null;}
 accept(value,record=true){
  const meaningful=w=>JSON.stringify({...w,revision:0,updatedAt:null});
  if(record&&this.committed&&meaningful(value)!==meaningful(this.committed)){
   this.undo.push(structuredClone(this.committed));if(this.undo.length>this.limit)this.undo.shift();this.redo=[];
  }
  this.committed=structuredClone(value);
 }
}
