// The loading page paints independently while the roadmap prepares the lesson.
export function openTutorLoadingScreen(title, {
  origin = location.origin,
  makeId = () => crypto.randomUUID(),
  open = url => window.open(url,'_blank'),
  createChannel = name => new BroadcastChannel(name),
  watch = callback => setInterval(callback,1000),
  unwatch = timer => clearInterval(timer),
} = {}) {
  const id=makeId(),channel=createChannel('atlas-tutor-launch:'+id);
  const target=open(new URL('/tutor-loading.html#launch='+encodeURIComponent(id),origin).href);
  if(!target){channel.close();throw new Error('Allow popups for this roadmap, then click Learn in tutor again.');}
  target.opener=null;
  let state={title,phase:'loading',message:'Saving your task…'},disposed=false;
  const publish=()=>{if(!disposed)channel.postMessage(state);};
  const dispose=()=>{
    if(disposed)return;
    disposed=true;channel.close();unwatch(timer);
  };
  const timer=watch(()=>{if(target.closed)dispose();});
  channel.onmessage=({data})=>{
    if(data?.type==='ready')publish();
    if(data?.type==='rendered'&&data.phase==='error'&&state.phase==='error')dispose();
  };
  return {
    update(message){if(!disposed){state={title,phase:'loading',message};publish();}},
    fail(message){if(!disposed){state={title,phase:'error',message};publish();}},
    open(url){
      if(target.closed||disposed){dispose();return false;}
      target.location.replace(url);dispose();return true;
    },
    dispose,
  };
}
