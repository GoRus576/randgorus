(function(){
  // Shared text-only notifications, available before the application scripts run.
  let noticeTimer;
  window.showNotice = function(message){
    const box=document.getElementById('notice');
    if(!box)return;
    clearTimeout(noticeTimer);
    box.setAttribute('role','status');
    box.setAttribute('aria-live','polite');
    box.textContent=String(message??'');
    box.style.display='block';
    noticeTimer=setTimeout(()=>{box.style.display='none';},3000);
  };
  const nativeFetch = window.fetch.bind(window);
  window.rgNativeFetch = nativeFetch;
  window.RG_AUTH_TOKEN = sessionStorage.getItem('rg_auth_token') || '';
  window.RG_IS_ADMIN = false;
  window.RG_USER_ID = '';
  localStorage.removeItem('rg_user_id');

  function applyAuth(data){
    if(!data || !data.token) return false;
    window.RG_AUTH_TOKEN = String(data.token);
    sessionStorage.setItem('rg_auth_token', window.RG_AUTH_TOKEN);
    const id = String(data.user?.id || data.user?.max_user_id || '');
    if(id) window.RG_USER_ID = id;
    window.RG_IS_ADMIN = !!data.is_admin;
    return true;
  }

  async function validateStoredSession(){
    if(!window.RG_AUTH_TOKEN) return false;
    try{
      const r=await nativeFetch('/api/auth/session',{headers:{Authorization:'Bearer '+window.RG_AUTH_TOKEN},cache:'no-store'});
      const d=await r.json();
      if(!r.ok) throw new Error(d.error||'Сессия недействительна');
      window.RG_USER_ID=String(d.user?.max_user_id||d.user?.id||'');
      window.RG_IS_ADMIN=!!d.is_admin;
      return true;
    }catch(e){
      sessionStorage.removeItem('rg_auth_token');
      window.RG_AUTH_TOKEN=''; window.RG_USER_ID=''; window.RG_IS_ADMIN=false;
      return false;
    }
  }

  window.rgAuthReady=(async()=>{
    try{
      window.WebApp?.ready?.();
      window.WebApp?.expand?.();
      const initData=String(window.WebApp?.initData||'');
      if(initData){
        const r=await nativeFetch('/api/auth/max',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData}),cache:'no-store'});
        const d=await r.json();
        if(!r.ok) throw new Error(d.error||'Не удалось подтвердить вход через MAX');
        applyAuth(d);
        document.documentElement.classList.add('max-app');
        return true;
      }
      return await validateStoredSession();
    }catch(e){
      console.warn('RandGoRus auth:',e.message||e);
      return await validateStoredSession();
    }
  })();

  function clearLocalAuth(){
    sessionStorage.removeItem('rg_auth_token');
    window.RG_AUTH_TOKEN=''; window.RG_USER_ID=''; window.RG_IS_ADMIN=false;
  }

  window.fetch=async function(input,init={}){
    const url=typeof input==='string'?input:(input?.url||'');
    const localApi=typeof url==='string' && (url.startsWith('/api/') || url.startsWith(location.origin+'/api/'));
    const authPath=localApi?new URL(url,location.origin).pathname:'';
    const authApi=['/api/auth/max','/api/auth/admin-code'].includes(authPath);
    if(localApi && !authApi){
      await window.rgAuthReady;
      const headers=new Headers(init.headers || (typeof input!=='string' ? input.headers : undefined) || {});
      if(window.RG_AUTH_TOKEN) headers.set('Authorization','Bearer '+window.RG_AUTH_TOKEN);
      init={...init,headers};
    }
    const response=await nativeFetch(input,init);
    if(localApi && !authApi && response.status===401) clearLocalAuth();
    return response;
  };

  window.rgRequireAuth=async function(){
    await window.rgAuthReady;
    if(window.RG_AUTH_TOKEN && window.RG_USER_ID) return true;
    if(typeof showNotice==='function') showNotice('Откройте RandGoRus через бота MAX');
    return false;
  };

  window.rgAdminLogin=async function(){
    const code=prompt('Введите 6-значный код из админ-панели бота RandGoRus:');
    if(code===null) return false;
    try{
      const r=await nativeFetch('/api/auth/admin-code',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:String(code).trim()}),cache:'no-store'});
      const d=await r.json();
      if(!r.ok) throw new Error(d.error||'Неверный код');
      applyAuth(d);
      location.reload();
      return true;
    }catch(e){alert(e.message||'Не удалось войти в админ-панель');return false;}
  };

  document.addEventListener('DOMContentLoaded',()=>{
    window.rgAuthReady.then(()=>{
      const nav=document.getElementById('adminNav');
      const adminRequested=new URLSearchParams(location.search).get('admin')==='1';
      if(nav && (window.RG_IS_ADMIN || adminRequested)) nav.style.display='block';
      if(window.RG_IS_ADMIN && typeof loadAdmin==='function') loadAdmin();
    });
    const nav=document.getElementById('adminNav');
    if(nav){
      nav.addEventListener('click',async e=>{
        await window.rgAuthReady;
        if(!window.RG_IS_ADMIN){e.preventDefault();e.stopImmediatePropagation();await window.rgAdminLogin();}
      },true);
    }
  });
})();
