import {HttpError} from './http.mjs';

export function openAI(env, fetcher = fetch) {
  if (!env.OPENAI_API_KEY || !env.OPENAI_MODEL) return null;
  return async (input,instructions) => {
    let response;
    try {
      response = await fetcher('https://api.openai.com/v1/responses',{
        method:'POST',
        headers:{Authorization:`Bearer ${env.OPENAI_API_KEY}`,'Content-Type':'application/json'},
        body:JSON.stringify({model:env.OPENAI_MODEL,input,instructions,store:false,max_output_tokens:4500}),
        signal:AbortSignal.timeout(45_000),
      });
    } catch (error) {
      throw new HttpError(error.name === 'TimeoutError' ? 504 : 502,'AI is temporarily unavailable. Try again.');
    }
    if (!response.ok) throw new HttpError(502,'AI could not complete the request. Check provider configuration and limits.');
    const result = await response.json().catch(() => null);
    const text = result?.output?.flatMap(item => item.content ?? [])
      .filter(item => item.type === 'output_text').map(item => item.text).join('\n').trim();
    if (!text || result.status !== 'completed') throw new HttpError(502,'AI returned an incomplete reply. Try again.');
    return text;
  };
}

export const requireAI = generate => generate ?? (() => { throw new HttpError(503,'AI is unavailable. Configure the server AI settings.'); });

export function parseAIJson(value) {
  try { return JSON.parse(value.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g,'')); }
  catch { throw new HttpError(502,'AI returned an unreadable draft. Try again.'); }
}
