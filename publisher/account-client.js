if(location.pathname==='/'||location.pathname==='/account'){
  let lastInput=Date.now(),sent=0;
  for(const event of ['pointerdown','keydown','wheel','touchstart']){
    window.addEventListener(event,e=>{if(e.isTrusted)lastInput=Date.now();},{passive:true});
  }
  async function check(){
    try{
      if(lastInput>sent&&Date.now()-lastInput<60000){
        const response=await fetch('/account/activity',{method:'POST',body:new URLSearchParams()});
        if(response.ok)sent=lastInput;
        if(response.status===401)location.replace('/account/login');
      }else if((await fetch('/account/status')).status===401)location.replace('/account/login');
    }catch{/* Retry when connectivity returns. */}
  }
  setInterval(check,15000);
  window.addEventListener('pageshow',check);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void check();});
}
