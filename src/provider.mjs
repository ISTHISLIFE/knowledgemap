import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {HttpError} from './http.mjs';

function validate(value){
  let url;
  try{url=new URL(value.baseUrl);}catch{}
  if(!url||url.username||url.password||url.search||url.hash||
    !(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw new HttpError(400,'Use an HTTPS API base URL, or HTTP on localhost.');
  if(!['responses','chat'].includes(value.protocol)||typeof value.model!=='string'||!value.model.trim()||value.model.length>200||typeof value.enabled!=='boolean'||typeof value.apiKey!=='string'||value.apiKey.length>8192)throw new HttpError(400,'Enter a model, API format and valid settings.');
  return {...value,baseUrl:url.href.replace(/\/+$/,''),model:value.model.trim()};
}

export function providerGenerator(config,fetcher=fetch){
  if(!config.enabled||!config.model||(!config.apiKey&&!config.noKey))return null;
  return async(input,instructions)=>{
    let response;
    const chat=config.protocol==='chat';
    try{
      response=await fetcher(config.baseUrl+(chat?'/chat/completions':'/responses'),{
        method:'POST',redirect:'error',headers:{'Content-Type':'application/json',...(config.apiKey?{Authorization:'Bearer '+config.apiKey}:{})},
        body:JSON.stringify(chat?{model:config.model,messages:[{role:'system',content:instructions},{role:'user',content:input}]}:
          {model:config.model,input,instructions,store:false,max_output_tokens:4500}),signal:AbortSignal.timeout(45_000),
      });
    }catch{throw new HttpError(502,'Cannot reach the AI provider. Check the API URL and try again.');}
    if(!response.ok)throw new HttpError(502,response.status===401||response.status===403?'The provider rejected the API key.':response.status===429?'The provider rate or credit limit was reached.':'The provider rejected the request. Check the model, API format and base URL.');
    const data=await response.json().catch(()=>null);
    const result=chat?data?.choices?.[0]?.message?.content:data?.status==='completed'?data.output?.flatMap(item=>item.content??[]).filter(item=>item.type==='output_text').map(item=>item.text).join('\n'):null;
    if(typeof result!=='string'||!result.trim())throw new HttpError(502,'The provider returned an empty or incomplete reply.');
    return result.trim();
  };
}

export class ProviderSettings{
  constructor(file,env={},fetcher=fetch){this.file=file;this.env=env;this.fetcher=fetcher;this.queue=Promise.resolve();}
  async load(){
    try{return {...JSON.parse(await readFile(this.file,'utf8')),source:'saved'};}
    catch(error){if(error.code!=='ENOENT')throw error;}
    return {baseUrl:'https://api.openai.com/v1',protocol:'responses',model:this.env.OPENAI_MODEL||'',apiKey:this.env.OPENAI_API_KEY||'',enabled:true,noKey:false,source:'environment'};
  }
  async public(){const {apiKey,...value}=await this.load();return {...value,hasKey:!!apiKey,configured:!!(value.enabled&&value.model&&(apiKey||value.noKey))};}
  async resolve(body){
    const current=await this.load();
    if(typeof body.clearKey!=='boolean'||typeof body.noKey!=='boolean'||body.apiKey!==undefined&&typeof body.apiKey!=='string')throw new HttpError(400,'Invalid provider settings.');
    const next=validate({...body,apiKey:body.clearKey?'':body.apiKey?.trim()||''});
    if(!next.apiKey&&!body.clearKey&&next.baseUrl===current.baseUrl)next.apiKey=current.apiKey;
    if(next.enabled&&!next.apiKey&&!next.noKey)throw new HttpError(400,'Enter an API key, or select No API key for your provider.');
    return {baseUrl:next.baseUrl,protocol:next.protocol,model:next.model,apiKey:next.apiKey,enabled:next.enabled,noKey:next.noKey};
  }
  save(body){
    const operation=this.queue.then(async()=>{
      const value=await this.resolve(body);
      await mkdir(path.dirname(this.file),{recursive:true,mode:0o700});
      await writeFile(this.file+'.tmp',JSON.stringify(value),{mode:0o600});
      await rename(this.file+'.tmp',this.file);
      return this.public();
    });this.queue=operation.catch(()=>{});return operation;
  }
  async test(body){
    const value=await this.resolve(body),generate=providerGenerator({...value,enabled:true},this.fetcher);
    if(!generate)throw new HttpError(400,'Enter the API settings before testing.');
    const reply=await generate('Return only the JSON object {"ready":true}.','You are testing a learning assistant connection. Return valid JSON.');
    let result;try{result=JSON.parse(reply.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g,''));}catch{}
    if(result?.ready!==true)throw new HttpError(502,'The model responded but did not return the required JSON. Choose a model that supports JSON output.');
    return {ok:true};
  }
  async generator(){return providerGenerator(await this.load(),this.fetcher);}
}
