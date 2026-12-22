import {createHash} from 'node:crypto';
import {HttpError} from './http.mjs';
import {fromTutorLevel,toTutorLevel} from '../public/learning-progress.js';
import {safeId} from '../public/validation.js';

function origin(value) {
  let url;
  try { url = new URL(value); } catch { /* Report a configuration error below. */ }
  if (!url || url.origin !== value || url.username || url.password ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) {
    throw new Error('Tutor URLs must be exact HTTPS origins (or loopback HTTP for local development).');
  }
  return value;
}

export function tutorConfig(env) {
  if (!env.ATLAS_TUTOR_API_URL && !env.ATLAS_TUTOR_URL && !env.TUTOR_INTEGRATION_TOKEN) return undefined;
  if (!env.ATLAS_TUTOR_API_URL || !env.TUTOR_INTEGRATION_TOKEN) throw new Error('Set ATLAS_TUTOR_API_URL and TUTOR_INTEGRATION_TOKEN together.');
  return {apiOrigin:origin(env.ATLAS_TUTOR_API_URL),publicOrigin:origin(env.ATLAS_TUTOR_URL || env.ATLAS_TUTOR_API_URL),token:env.TUTOR_INTEGRATION_TOKEN};
}

export function connectionId(workspace, node, scope) {
  return createHash('sha256').update(JSON.stringify(['atlas-tutor-v1',scope,workspace.workspaceId ?? 'personal',node.topicId])).digest('hex');
}

export function createTutorIntegration(config, fetcher = fetch) {
  if (!config) return null;
  async function request(path, method = 'GET', body, userToken) {
    let response;
    try {
      response = await fetcher(config.apiOrigin + path, {method,redirect:'error',
        signal:AbortSignal.timeout(120_000),headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json',...(userToken?{'X-Tutor-User-Token':userToken}:{})},
        ...(body === undefined ? {} : {body:JSON.stringify(body)})});
    } catch { throw new HttpError(502,'Cannot reach the tutor. Check that it is running, then retry.'); }
    if (response.status === 404) throw new HttpError(404,'Open this task in the tutor to connect its progress.');
    if (response.status === 409) throw new HttpError(409,'Progress changed in the tutor. Sync again before choosing a rating.');
    if ([401,403].includes(response.status)) throw new HttpError(503,'The tutor integration token is missing or does not match.');
    if (response.status === 503) throw new HttpError(503,'The tutor cannot create this lesson yet. Connect an AI provider in Tutor Settings, then retry.');
    if (!response.ok) throw new HttpError(502,'The tutor could not complete this request. Check its configuration and retry.');
    let data;
    try { data = await response.json(); } catch { /* Invalid contract below. */ }
    if (data?.contract_version !== 1 || !fromTutorLevel(data.progress?.value) ||
        !Number.isSafeInteger(data.progress?.revision) || data.progress.revision < 0) {
      throw new HttpError(502,'The tutor returned an incompatible integration response. Update both adapters.');
    }
    return data;
  }
  return async (workspace, body, scope, userToken) => {
    const node = safeId(body.topicId) && workspace.topics.find(node => node.id === body.topicId && node.type === 'task');
    if (!node || !['launch','sync'].includes(body.action) ||
        body.resolution !== undefined && !['local','remote'].includes(body.resolution)) throw new HttpError(400,'Select a saved task and a valid tutor action.');
    const identity = connectionId(workspace,node,scope);
    const record = workspace.knowledgeTopics.find(record => record.id === node.topicId);
    const baseline = record.tutorProgress?.connectionId === identity ? record.tutorProgress : null;
    const local = toTutorLevel(node.status);
    let data;
    if (body.action === 'launch') {
      if (node.objective.length > 4000) throw new HttpError(400,'Shorten the task description to 4,000 characters before opening it in the tutor.');
      data = await request('/api/integration/sessions','POST',{contract_version:1,connection_id:identity,
        task_id:node.id,knowledge_node_id:node.topicId,topic:node.title,description:node.objective,progress:local},userToken);
      if (!safeId(data.session_id)) throw new HttpError(502,'The tutor returned an invalid session.');
    } else data = await request('/api/integration/progress/' + identity,'GET',undefined,userToken);
    let remote = data.progress;
    const dirty = baseline && local !== baseline.value;
    const conflict = dirty && remote.revision !== baseline.revision && local !== remote.value;
    if ((dirty && !conflict || body.resolution === 'local') && local !== remote.value && body.resolution !== 'remote') {
      remote = (await request('/api/integration/progress/' + identity,'PUT',{
        value:local,expected_revision:remote.revision},userToken)).progress;
    }
    const url = body.action === 'launch' ? new URL('/?session=' + encodeURIComponent(data.session_id),config.publicOrigin).href : undefined;
    return {progress:{connectionId:identity,value:remote.value,revision:remote.revision},status:fromTutorLevel(remote.value),conflict:!!conflict && !body.resolution,...(url ? {url} : {})};
  };
}
