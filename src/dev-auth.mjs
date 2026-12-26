import {randomBytes,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {HttpError} from './http.mjs';

const account=Object.freeze({id:'dev-account',name:'Developer',email:'dev@atlas.local',provider:'development'});
const lifetime=30*24*60*60;
const hash=token=>createHash('sha256').update(token).digest('hex');
const anonymous=()=>Object.assign(new HttpError(401,'Sign in to open your workspace.'),{code:'session_required'});
function token(req){
  const value=(req.headers.cookie??'').split(';').map(item=>item.trim()).find(item=>item.startsWith('atlas-dev-session='))?.slice(18);
  return /^[A-Za-z0-9_-]{43}$/.test(value??'')?value:null;
}
function cookie(res,value,secure){
  res.setHeader('Set-Cookie',`atlas-dev-session=${value??''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value?lifetime:0}${secure?'; Secure':''}`);
}

// Development adapter. Future identity providers can implement the same
// identify / refresh / change interface without changing workspace screens.
export class DevAuth{
  constructor(file,now=()=>Date.now()){this.file=file;this.now=now;this.queue=Promise.resolve();}
  async sessions(){
    try{return JSON.parse(await readFile(this.file,'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;return [];}
  }
  mutate(change){
    const operation=this.queue.then(async()=>{
      const sessions=(await this.sessions()).filter(item=>item.expiresAt>this.now());
      const next=change(sessions);
      await mkdir(path.dirname(this.file),{recursive:true,mode:0o700});
      await writeFile(this.file+'.tmp',JSON.stringify(next),{mode:0o600});
      await rename(this.file+'.tmp',this.file);
    });this.queue=operation.catch(()=>{});return operation;
  }
  async identify(req){
    const value=token(req);
    if(!value||!(await this.sessions()).some(item=>item.hash===hash(value)&&item.expiresAt>this.now()))throw anonymous();
    if(req.headers['x-atlas-account']!==undefined&&req.headers['x-atlas-account']!==account.id)throw new HttpError(409,'The signed-in account changed. Reload before continuing.');
    return {user:account};
  }
  async refresh(req){return (await this.identify(req)).user;}
  async change(req,res,url,body){
    if(body.action==='sign-out'){
      const value=token(req);
      if(value)await this.mutate(sessions=>sessions.filter(item=>item.hash!==hash(value)));
      cookie(res,null,url.protocol==='https:');return {account:null};
    }
    if(body.action==='sign-in'&&(body.email!=='dev'||body.password!=='a'))throw new HttpError(401,'Check your sign-in details.');
    if(body.action!=='dev-sign-in'&&body.action!=='sign-in')throw new HttpError(400,'Use the development account to sign in.');
    const value=randomBytes(32).toString('base64url'),previous=token(req);
    await this.mutate(sessions=>[...sessions.filter(item=>!previous||item.hash!==hash(previous)),{hash:hash(value),expiresAt:this.now()+lifetime*1000}]);
    cookie(res,value,url.protocol==='https:');return {account};
  }
}
