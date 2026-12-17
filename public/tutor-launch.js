function embeddedTutor(title,url,onClose){
  const previous=document.activeElement;
  const dialog=document.createElement('dialog');
  dialog.className='embedded-tutor';
  dialog.setAttribute('aria-label','Tutor: '+title);
  const header=document.createElement('header');
  const heading=document.createElement('h2');heading.textContent=title||'Tutor';
  const back=document.createElement('button');back.textContent='← Back to roadmap';back.type='button';
  const standalone=document.createElement('a');standalone.textContent='Open tutor in new tab';standalone.target='_blank';standalone.rel='noopener noreferrer';standalone.hidden=true;
  const frame=document.createElement('iframe');frame.title='Tutor lesson';frame.src=url;
  frame.referrerPolicy='no-referrer';
  header.append(back,heading,standalone);dialog.append(header,frame);document.body.append(dialog);
  const close=()=>dialog.close();
  const message=event=>{
    if(event.source===frame.contentWindow&&event.origin===location.origin&&event.data?.type==='atlas-tutor-close')close();
  };
  window.addEventListener('message',message);
  back.onclick=close;
  dialog.addEventListener('close',()=>{
    window.removeEventListener('message',message);dialog.remove();
    if(previous?.isConnected)previous.focus();
    onClose();
  },{once:true});
  dialog.showModal();back.focus();
  return {opener:null,get closed(){return !dialog.isConnected;},location:{replace:next=>{standalone.href=next;standalone.hidden=false;frame.src=next;}}};
}

// The loading page paints inside the roadmap while the lesson is prepared.
export function openTutorLoadingScreen(title, {
  origin = location.origin,
  makeId = () => crypto.randomUUID(),
  onClose = () => {},
  open = url => embeddedTutor(title,url,onClose),
  createChannel = name => new BroadcastChannel(name),
  watch = callback => setInterval(callback,1000),
  unwatch = timer => clearInterval(timer),
} = {}) {
  const id=makeId(),channel=createChannel('atlas-tutor-launch:'+id);
  const target=open(new URL('/tutor-loading.html#launch='+encodeURIComponent(id),origin).href);
  if(!target){channel.close();throw new Error('Unable to open the tutor panel. Try again.');}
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
