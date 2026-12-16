import http from 'node:http';
import {DevAuth} from './src/dev-auth.mjs';
import {SharedProviderSettings} from './src/shared-provider.mjs';
import {ProviderSettings} from './src/provider.mjs';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {appConfig, createApi} from './src/api.mjs';
import {openAI} from './src/ai.mjs';
import {requestUrl, securityHeaders, sendJson} from './src/http.mjs';
import {JsonRepository} from './src/repository.mjs';
import {seed} from './src/seed.mjs';
import {staticFiles} from './src/static.mjs';
import {supabaseClients} from './src/supabase.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 3002);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
const config = appConfig(process.env,port);
const repository = config.mode === 'local'
  ? new JsonRepository(process.env.ATLAS_WORKSPACE_FILE ?? path.join(root,'data/workspace.json'),seed)
  : undefined;
const clients = config.supabase && supabaseClients(config.supabase);
const devAuth=config.mode==='local'&&process.env.ATLAS_AUTH!=='none'?new DevAuth(path.join(root,'data/dev-sessions.json')):undefined;
const api = createApi({...config,devAuth,repository,clients,generate:openAI(process.env),provider:config.mode==='local'?(config.tutorIntegration&&process.env.ATLAS_SHARED_AI!=='false'?new SharedProviderSettings(config.tutorIntegration):new ProviderSettings(path.join(root,'data/ai-provider.json'),process.env)):undefined});
const pageHeaders={...securityHeaders,'Content-Security-Policy':securityHeaders['Content-Security-Policy'].replace("frame-src 'self'","frame-src 'self'"+(config.tutorIntegration?' '+config.tutorIntegration.publicOrigin:''))};
const contentTypes = {'.html':'text/html','.js':'text/javascript','.css':'text/css'};

http.createServer(async (req,res) => {
  try {
    const url = requestUrl(req,config.origins);
    if (url.pathname.startsWith('/api/')) return await api(url.pathname.slice(5),req,res);
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!staticFiles.includes(file)) return sendJson(res,404,{error:'Not found.'});
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow','GET, HEAD');
      return sendJson(res,405,{error:'Method not allowed.'});
    }
    const content = await readFile(path.join(root,'public',file));
    const headers=file==='tutor-loading.html'?{...pageHeaders,'X-Frame-Options':'SAMEORIGIN','Content-Security-Policy':pageHeaders['Content-Security-Policy'].replace("frame-ancestors 'none'","frame-ancestors 'self'")}:pageHeaders;
    res.writeHead(200,{...headers,'Content-Type':contentTypes[path.extname(file)] + '; charset=utf-8'});
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (error) {
    req.resume();
    sendJson(res,error.status ?? 500,{error:error.status ? error.message : 'Unable to complete the request.'});
  }
}).listen(port,'127.0.0.1',()=>console.log(`Atlas is running at http://localhost:${port}`));
