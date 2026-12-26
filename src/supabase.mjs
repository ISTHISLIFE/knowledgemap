import {createClient} from '@supabase/supabase-js';
import {HttpError} from './http.mjs';

export function supabaseConfig(env) {
  let url;
  try { url = new URL(env.SUPABASE_URL); } catch { /* Report configuration errors below. */ }
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      url.href !== url.origin + '/' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '')) {
    throw new Error('Set SUPABASE_URL and a SUPABASE_PUBLISHABLE_KEY for cloud storage.');
  }
  return {url:url.origin, key};
}

export function supabaseClients({url, key}, factory = createClient) {
  const options = {auth:{autoRefreshToken:false, persistSession:false, detectSessionInUrl:false}};
  return {
    auth: () => factory(url, key, options).auth,
    caller: accessToken => factory(url, key, {...options, accessToken:async () => accessToken}),
    oauth: storage => factory(url,key,{auth:{...options.auth,persistSession:true,flowType:'pkce',storage,storageKey:'atlas-oauth'}}).auth,
    providers: async () => {
      const response=await fetch(url+'/auth/v1/settings',{headers:{apikey:key},signal:AbortSignal.timeout(10000)});
      if(!response.ok)return [];
      const settings=await response.json();
      return ['google','github'].filter(name=>settings.external?.[name]===true);
    },
  };
}

const cookieNames = secure => secure ? ['__Host-atlas-access', '__Host-atlas-refresh'] : ['atlas-access','atlas-refresh'];
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const tokenPattern = /^[A-Za-z0-9._~-]{1,3800}$/;

function sessionCookies(res, secure, session) {
  const values = [session?.access_token, session?.refresh_token];
  const age = [Math.min(SESSION_SECONDS, Math.max(1, Number(session?.expires_in) || 300)), SESSION_SECONDS];
  if (session && values.some(value => typeof value !== 'string' || !tokenPattern.test(value))) {
    throw new HttpError(502, 'Authentication returned an unsupported session.');
  }
  res.setHeader('Set-Cookie', cookieNames(secure).map((name, index) =>
    `${name}=${values[index] ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${session ? age[index] : 0}${secure ? '; Secure' : ''}`));
}

function readTokens(req, secure) {
  const cookies = new Map((req.headers.cookie ?? '').split(';').map(cookie => {
    const i = cookie.indexOf('=');
    return [cookie.slice(0,i).trim(), cookie.slice(i+1)];
  }));
  return cookieNames(secure).map(name => {
    const value = cookies.get(name);
    return tokenPattern.test(value ?? '') ? value : undefined;
  });
}

const anonymous = () => Object.assign(new HttpError(401, 'Sign in to open your workspace.'),{code:'session_required'});
const rejected = error => [400,401,403].includes(error?.status);
function authUnavailable(error) {
  if (error?.status === 429) return new HttpError(429, 'Too many authentication attempts. Try again later.');
  return new HttpError(502, 'Authentication is temporarily unavailable.');
}

export function cloudAuth(clients, allowedEmails=[], devLogin) {
  function allow(user) {
    if(allowedEmails.length&&!allowedEmails.includes(String(user?.email||'').toLowerCase()))throw new HttpError(403,'This private pilot is limited to invited accounts.');
  }
  const verifierName=secure=>secure?'__Host-atlas-pkce':'atlas-pkce';
  function verifierCookie(res,secure,value='') {
    res.setHeader('Set-Cookie',`${verifierName(secure)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value?600:0}${secure?'; Secure':''}`);
  }
  function oauthClient(req,res,secure) {
    const value=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(verifierName(secure)+'='))?.split('=')[1];
    const memory=new Map();
    if(value&&/^[A-Za-z0-9_-]{20,512}$/.test(value))memory.set('atlas-oauth-code-verifier',Buffer.from(value,'base64url').toString());
    return clients.oauth({getItem:key=>memory.get(key)??null,setItem:(key,value)=>{memory.set(key,value);if(key==='atlas-oauth-code-verifier')verifierCookie(res,secure,Buffer.from(value).toString('base64url'));},removeItem:key=>memory.delete(key)});
  }
  function checkAccount(req, user) {
    if (req.headers['x-atlas-account'] !== undefined && req.headers['x-atlas-account'] !== user.id) {
      throw new HttpError(409,'The signed-in account changed. Reload before continuing.');
    }
  }

  async function identify(req, secure, allowRefresh = false) {
    const [access, refresh] = readTokens(req, secure);
    if (!access && (!allowRefresh || !refresh)) throw anonymous();
    const auth = clients.auth();
    if (access) {
      const {data, error} = await auth.getUser(access);
      if (data?.user && !error) {
        checkAccount(req,data.user);
        return {user:data.user, accessToken:access};
      }
      if (error && !rejected(error)) throw authUnavailable(error);
    }
    if (!allowRefresh || !refresh) throw anonymous();
    const {data, error} = await auth.refreshSession({refresh_token:refresh});
    if (error && !rejected(error)) throw authUnavailable(error);
    if (error || !data?.session || !data.user) throw anonymous();
    checkAccount(req,data.user);
    return {user:data.user, accessToken:data.session.access_token, rotated:data.session};
  }

  return {
    identify,
    async providers(){try{return await clients.providers?.()??[];}catch{return [];}},
    async callback(req,res,url) {
      const secure=url.protocol==='https:';
      const code=url.searchParams.get('code');
      if(!code||code.length>2048||!req.headers.cookie?.includes(verifierName(secure)+'='))throw new HttpError(400,'This sign-in link expired. Start sign-in again.');
      const result=await oauthClient(req,res,secure).exchangeCodeForSession(code);
      if(result.error||!result.data?.session||!result.data.user)throw new HttpError(400,'Social sign-in failed. Please try again.');
      allow(result.data.user);
      sessionCookies(res,secure,result.data.session);
      res.setHeader('Set-Cookie',[...res.getHeader('Set-Cookie'),`${verifierName(secure)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure?'; Secure':''}`]);
    },
    async refresh(req, res, secure) {
      const {user,rotated} = await identify(req,secure,true);
      if (rotated) sessionCookies(res,secure,rotated);
      return user;
    },
    async change(req, res, url, body) {
      const secure = url.protocol === 'https:';
      const auth = clients.auth();
      if(body.action==='oauth') {
        if(!['google','github'].includes(body.provider)||!(await this.providers()).includes(body.provider))throw new HttpError(400,'This sign-in provider is not configured yet. Use email for now.');
        const result=await oauthClient(req,res,secure).signInWithOAuth({provider:body.provider,options:{redirectTo:url.origin+'/api/auth',skipBrowserRedirect:true}});
        if(result.error||!result.data?.url)throw new HttpError(502,'Unable to start social sign-in.');
        return {url:result.data.url};
      }
      if (body.action === 'sign-out') {
        try {
          const [access, refresh] = readTokens(req, secure);
          if (access || refresh) {
            const session = await identify(req,secure,true);
            const {error} = await auth.admin.signOut(session.accessToken, 'local');
            if (error && !rejected(error)) throw authUnavailable(error);
          }
        } catch (error) {
          if (error.status !== 401) throw error;
        }
        sessionCookies(res, secure);
        return {account:null};
      }

      let result;
      if (body.action === 'confirm') {
        if (typeof body.tokenHash !== 'string' || !/^[A-Za-z0-9_-]{20,256}$/.test(body.tokenHash)) {
          throw new HttpError(400, 'Invalid email confirmation.');
        }
        result = await auth.verifyOtp({type:'email', token_hash:body.tokenHash});
      } else {
        if (!['sign-in','sign-up'].includes(body.action)) throw new HttpError(400, 'Invalid authentication action.');
        let {email, password} = body;
        if(body.action==='sign-in'&&email==='dev'&&devLogin){
          if(password!=='a')throw new HttpError(401,'Check your sign-in details.');
          email=devLogin.email;password=devLogin.password;
        }
        if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            typeof password !== 'string' || password.length > 256 || password.length < (body.action === 'sign-up' ? 8 : 1)) {
          throw new HttpError(400, 'Enter an email address and a valid password.');
        }
        result = body.action === 'sign-up'
          ? await (clients.oauth?oauthClient(req,res,secure):auth).signUp({email, password, options:{emailRedirectTo:url.origin + '/api/auth'}})
          : await auth.signInWithPassword({email,password});
      }
      if (result.error) {
        if (!rejected(result.error) && result.error.status !== 422) throw authUnavailable(result.error);
        throw new HttpError(body.action === 'sign-in' ? 401 : 400,
          body.action === 'confirm' ? 'This confirmation link is invalid or expired.' :
          body.action === 'sign-up' ? 'Unable to register with these details.' : 'Check your sign-in details and email confirmation.');
      }
      if (!result.data?.session) {
        if (body.action === 'sign-up') return {account:null, confirmationRequired:true};
        throw new HttpError(502, 'Authentication returned no session.');
      }
      allow(result.data.user);
      sessionCookies(res, secure, result.data.session);
      return {account:publicAccount(result.data.user)};
    },
  };
}

export const publicAccount = user => ({id:user.id, email:user.email ?? ''});
