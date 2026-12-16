const $=id=>document.getElementById(id);
const id=new URLSearchParams(location.hash.slice(1)).get('launch');
const started=Date.now();
let elapsedTimer,channel;

function fail(message){
  clearInterval(elapsedTimer);
  document.title='Unable to open tutor';
  $('loading-heading').textContent='Couldn’t open the tutor';
  $('loading-spinner').hidden=true;
  $('loading-status').hidden=true;
  $('loading-elapsed').hidden=true;
  $('loading-detail').textContent='Return to your roadmap and try again.';
  $('loading-error').textContent=message;
  $('loading-error').hidden=false;
  $('loading-close').hidden=false;
}
$('loading-close').textContent=window.parent===window?'Close this tab':'Back to roadmap';
$('loading-close').onclick=()=>{
  if(window.parent===window)window.close();
  else window.parent.postMessage({type:'atlas-tutor-close'},location.origin);
};

if(!id||!/^[a-zA-Z0-9_-]{1,128}$/.test(id)){
  fail('Open a task in your roadmap and click Learn in tutor to prepare a lesson.');
}else{
  try{
    channel=new BroadcastChannel('atlas-tutor-launch:'+id);
    channel.onmessage=({data})=>{
      if(!data||!['loading','error'].includes(data.phase))return;
      if(typeof data.title==='string'){
        $('loading-task').textContent=data.title;
        $('loading-task').hidden=!data.title;
      }
      if(data.phase==='error')fail(typeof data.message==='string'?data.message:'Please try again from the roadmap.');
      else if(typeof data.message==='string')$('loading-status').textContent=data.message;
      channel.postMessage({type:'rendered',phase:data.phase});
      if(data.phase==='error')channel.close();
    };
    channel.postMessage({type:'ready'});
    elapsedTimer=setInterval(()=>{
      const seconds=Math.floor((Date.now()-started)/1000);
      $('loading-elapsed').textContent=`${seconds}s elapsed · Your lesson will open automatically.`;
      if(seconds>=30)$('loading-detail').textContent='Still preparing your lesson. New topics can take a little longer. You can return to the roadmap while you wait.';
    },1000);
    window.addEventListener('pagehide',()=>{channel.close();clearInterval(elapsedTimer);},{once:true});
  }catch{
    fail('This browser could not connect to the roadmap. Close this tab and try again.');
  }
}
