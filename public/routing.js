// Short prerequisite routes with obstacle clearance and gentle corners.
class MinHeap {
  items = [];
  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.items[parent].priority <= item.priority) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }
  pop() {
    const first = this.items[0], last = this.items.pop();
    if (this.items.length) {
      let index = 0;
      while (index * 2 + 1 < this.items.length) {
        let child = index * 2 + 1;
        if (child + 1 < this.items.length && this.items[child + 1].priority < this.items[child].priority) child++;
        if (last.priority <= this.items[child].priority) break;
        this.items[index] = this.items[child];
        index = child;
      }
      this.items[index] = last;
    }
    return first;
  }
}

const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);

// Test the open interior, so visibility edges may touch obstacle corners.
export function segmentEntersRectangle(a,b,rect) {
 let low=0,high=1;
 for(const [start,delta,min,max] of [[a.x,b.x-a.x,rect.left,rect.right],[a.y,b.y-a.y,rect.top,rect.bottom]]){
  if(Math.abs(delta)<1e-9){if(start<=min+1e-7||start>=max-1e-7)return false;continue;}
  const t1=(min-start)/delta,t2=(max-start)/delta;
  low=Math.max(low,Math.min(t1,t2));high=Math.min(high,Math.max(t1,t2));
 }
 return high-low>1e-7&&high>0&&low<1;
}
function conflictCost(a,b,c,d){
 if(Math.abs(cross(a,b,c))<1e-6&&Math.abs(cross(a,b,d))<1e-6){
  const length=distance(a,b),ux=(b.x-a.x)/length,uy=(b.y-a.y)/length;
  const t=p=>(p.x-a.x)*ux+(p.y-a.y)*uy;
  const overlap=Math.min(length,Math.max(t(c),t(d)))-Math.max(0,Math.min(t(c),t(d)));
  return overlap>1?40+overlap*.3:0;
 }
 return cross(a,b,c)*cross(a,b,d)<-1e-6&&cross(c,d,a)*cross(c,d,b)<-1e-6?18:0;
}
export function roundedRoute(points,radius=8){
 points=points.filter((point,index)=>!index||distance(point,points[index-1])>1e-7);
 if(!points.length)return '';
 let path=`M${points[0].x},${points[0].y}`;
 for(let i=1;i<points.length-1;i++){
  const before=points[i-1],corner=points[i],after=points[i+1];
  const incoming=distance(before,corner),outgoing=distance(corner,after);
  const r=Math.min(radius,incoming/3,outgoing/3);
  const a={x:corner.x+(before.x-corner.x)*r/incoming,y:corner.y+(before.y-corner.y)*r/incoming};
  const b={x:corner.x+(after.x-corner.x)*r/outgoing,y:corner.y+(after.y-corner.y)*r/outgoing};
  path+=` L${a.x},${a.y} Q${corner.x},${corner.y} ${b.x},${b.y}`;
 }
 const end=points.at(-1);return path+` L${end.x},${end.y}`;
}
const centre=rect=>({x:rect.x+rect.width/2,y:rect.y+rect.height/2});
function boundary(rect,towards){
 const c=centre(rect),dx=towards.x-c.x,dy=towards.y-c.y;
 if(!dx&&!dy)return {x:c.x+rect.width/2,y:c.y};
 const scale=rect.circular?1/Math.hypot(dx/(rect.width/2),dy/(rect.height/2)):1/Math.max(Math.abs(dx)/(rect.width/2),Math.abs(dy)/(rect.height/2));
 return {x:c.x+dx*scale,y:c.y+dy*scale};
}

// Euclidean visibility routing: clear connections are straight; blocked ones use
// the shortest available corner path. Small crossing costs never justify huge detours.
export function routeConnections(board,rectangles){
 const rects=new Map(rectangles.map(rect=>[rect.id,rect]));
 const reserved=[],routes=new Array(board.edges.length);
 const ordered=board.edges.map((edge,index)=>({edge,index})).sort((a,b)=>distance(centre(rects.get(a.edge.from)),centre(rects.get(a.edge.to)))-distance(centre(rects.get(b.edge.from)),centre(rects.get(b.edge.to))));
 for(const {edge,index} of ordered){
  const source=rects.get(edge.from),target=rects.get(edge.to);
  const start=centre(source),end=centre(target);
  if(distance(start,end)<1e-7){
   const right=Math.max(source.x+source.width,target.x+target.width)+18;
   const top=Math.min(source.y,target.y)-18;
   const path=[{x:source.x+source.width,y:start.y},{x:right,y:start.y},{x:right,y:top},{x:end.x,y:top},{x:end.x,y:target.y}];
   for(let i=1;i<path.length;i++)reserved.push([path[i-1],path[i]]);
   routes[index]={index,edge,start:path[0],end:path.at(-1),exit:path[0],entry:path.at(-1),points:path,path:roundedRoute(path)};
   continue;
  }
  const obstacles=rectangles.flatMap(rect=>[
   ...(rect.id===edge.from||rect.id===edge.to?[]:[{left:rect.x-14,right:rect.x+rect.width+14,top:rect.y-14,bottom:rect.y+rect.height+14}]),
   ...(rect.label?[rect.label]:[])
  ]);
  const points=[centre(source),centre(target),...obstacles.flatMap(r=>[
   {x:r.left,y:r.top},{x:r.right,y:r.top},{x:r.right,y:r.bottom},{x:r.left,y:r.bottom}
  ])];
  const clear=(a,b)=>!obstacles.some(r=>segmentEntersRectangle(a,b,r));
  const heap=new MinHeap(),costs=new Map([[0,0]]),previous=new Map();
  heap.push({id:0,cost:0,priority:distance(points[0],points[1])});
  while(heap.items.length){
   const current=heap.pop();if(current.cost!==costs.get(current.id))continue;
   if(current.id===1)break;
   const a=points[current.id];
   for(let next=1;next<points.length;next++){
    if(next===current.id)continue;
    const b=points[next],length=distance(a,b);if(length<1e-7||!clear(a,b))continue;
    const penalty=reserved.reduce((sum,[c,d])=>sum+conflictCost(a,b,c,d),0);
    const cost=current.cost+length+penalty;
    if(cost>=(costs.get(next)??Infinity))continue;
    costs.set(next,cost);previous.set(next,current.id);
    heap.push({id:next,cost,priority:cost+distance(b,points[1])});
   }
  }
  let path=[];
  if(costs.has(1)){for(let id=1;id!==undefined;id=previous.get(id))path.push(points[id]);path.reverse();}
  else path=[points[0],points[1]]; // Overlapping manually placed nodes remain editable.
  path[0]=boundary(source,path[1]);path[path.length-1]=boundary(target,path.at(-2));
  for(let i=1;i<path.length;i++)reserved.push([path[i-1],path[i]]);
  routes[index]={index,edge,start:path[0],end:path.at(-1),exit:path[0],entry:path.at(-1),points:path,path:roundedRoute(path)};
 }
 return routes;
}
