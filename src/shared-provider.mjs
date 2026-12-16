import {HttpError} from './http.mjs';

// Contract v1: share provider operations over the authenticated integration API.
// Credentials are stored only by the tutor; no browser or roadmap key copies.
export class SharedProviderSettings{
  constructor(config,fetcher=fetch){this.config=config;this.fetcher=fetcher;}
  async request(route,method='GET',body){
    let response;
    try{response=await this.fetcher(this.config.apiOrigin+'/api/integration/'+route,{
      method,redirect:'error',headers:{Authorization:'Bearer '+this.config.token,'Content-Type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(route==='completion'?125_000:45_000),
    });}catch{throw new HttpError(503,'Shared AI settings are unavailable. Check that the tutor server is running.');}
    const data=await response.json().catch(()=>null);
    if(!response.ok){
      if([401,403].includes(response.status))throw new HttpError(503,'The shared AI connection token does not match.');
      throw new HttpError([400,422].includes(response.status)?400:502,typeof data?.detail==='string'?data.detail:'The shared AI provider could not complete this request.');
    }
    return data;
  }
  view(value){return {baseUrl:value.api_base,model:value.model,protocol:value.protocol??'chat',hasKey:value.has_api_key,
    enabled:value.enabled,noKey:value.local_provider,configured:value.configured,source:'shared',available:true};}
  async public(){
    try{return this.view(await this.request('provider'));}
    catch(error){return {baseUrl:'',model:'',protocol:'chat',hasKey:false,enabled:false,noKey:false,configured:false,source:'shared',available:false,message:error.message};}
  }
  body(value){
    if(typeof value.baseUrl!=='string'||typeof value.model!=='string'||typeof value.apiKey!=='string'||
      !['chat','responses'].includes(value.protocol)||['enabled','noKey','clearKey'].some(key=>typeof value[key]!=='boolean'))throw new HttpError(400,'Invalid AI settings.');
    return {provider:value.baseUrl.includes('openrouter.ai')?'openrouter':value.baseUrl==='https://api.openai.com/v1'?'openai':'custom',
      api_base:value.baseUrl,model:value.model,protocol:value.protocol,api_key:value.clearKey?'':value.apiKey,
      clear_api_key:value.clearKey,local_provider:value.noKey,enabled:value.enabled};
  }
  async save(value){return this.view(await this.request('provider','PUT',this.body(value)));}
  test(value){return this.request('provider/test','POST',this.body(value));}
  async generator(){
    if(!(await this.public()).configured)return null;
    return async(input,instructions)=>{
      const result=await this.request('completion','POST',{input,instructions});
      if(typeof result?.answer!=='string'||!result.answer.trim())throw new HttpError(502,'The shared AI provider returned an empty reply.');
      return result.answer;
    };
  }
}
