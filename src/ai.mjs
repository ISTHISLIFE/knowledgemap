import {providerGenerator} from './provider.mjs';
import {HttpError} from './http.mjs';

export function openAI(env, fetcher = fetch) {
  if (!env.OPENAI_API_KEY || !env.OPENAI_MODEL) return null;
  const protocol=env.OPENAI_API_PROTOCOL||'responses';
  const baseUrl=(env.OPENAI_API_BASE||'https://api.openai.com/v1').replace(/\/+$/,'');
  const url=new URL(baseUrl);
  if(!['responses','chat'].includes(protocol)||url.username||url.password||url.search||url.hash||
    !(url.protocol==='https:'||!env.VERCEL&&url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname))){
    throw new Error('Invalid deployment AI endpoint or API format.');
  }
  return providerGenerator({baseUrl,protocol,model:env.OPENAI_MODEL,apiKey:env.OPENAI_API_KEY,enabled:true,noKey:false},fetcher);
}

export const requireAI = generate => generate ?? (() => { throw new HttpError(503,'AI is unavailable. Configure the server AI settings.'); });

export function parseAIJson(value) {
  try { return JSON.parse(value.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g,'')); }
  catch { throw new HttpError(502,'AI returned an unreadable draft. Try again.'); }
}
