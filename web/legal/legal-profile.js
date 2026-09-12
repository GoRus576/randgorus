(function(){
  function text(v){return String(v||'').trim();}
  async function load(){
    try{
      const r=await fetch('/api/legal/public-profile',{cache:'no-store'});
      if(!r.ok)return;
      const d=await r.json();
      document.querySelectorAll('[data-legal]').forEach(el=>{
        const key=String(el.dataset.legal||'');
        const value=text(d[key]);
        el.textContent=value||'не указано';
      });
      document.querySelectorAll('[data-legal-optional]').forEach(el=>{
        const key=String(el.dataset.legalOptional||'');
        const value=text(d[key]);
        if(!value){el.style.display='none';return;}
        const target=el.querySelector('[data-legal-value]');
        if(target)target.textContent=value;
        el.style.display='';
      });
    }catch(e){}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',load,{once:true});else load();
})();
