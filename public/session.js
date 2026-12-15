export function createSessionClient(fetch, locks) {
  const withSessionLock = operation => locks ? locks.request('atlas-session',operation) : operation();

  async function send(url, options, accountId) {
    const headers = {'Content-Type':'application/json'};
    if (accountId) headers['X-Atlas-Account'] = accountId;
    const response = await fetch(url,{...options,headers});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Unable to complete the request.'),
      {status:response.status,code:data.code});
    return data;
  }

  const needsSession = error => error.status === 401 && error.code === 'session_required';
  const refresh = accountId => withSessionLock(async () => {
    const data = await send('/api/session',{method:'POST'},accountId);
    if (accountId && data.account?.id !== accountId) {
      throw Object.assign(new Error('The signed-in account changed. Reload before continuing.'),{status:409});
    }
    return data;
  });

  return {
    async open() {
      try { return await send('/api/session'); }
      catch (error) {
        if (!locks || !needsSession(error)) throw error;
        return refresh();
      }
    },
    change(body, accountId) {
      return withSessionLock(() => send('/api/auth',{method:'POST',body:JSON.stringify(body)},accountId));
    },
    async request(url, options, accountId) {
      try { return await send(url,options,accountId); }
      catch (error) {
        // The server signals this only before executing the protected operation.
        if (!locks || !accountId || !needsSession(error)) throw error;
        await refresh(accountId);
        return send(url,options,accountId);
      }
    },
  };
}
