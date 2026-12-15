import {HttpError} from './http.mjs';
import {prepareSave, revisionConflict, validateWorkspace, validateWorkspaceEdits} from './repository.mjs';

const columns = 'data,revision,updated_at';
const empty = {schemaVersion:2,revision:0,workspaceId:'personal',rootRoadmapId:'atlas-root',topics:[],attempts:[],
  roadmaps:[{id:'atlas-root',title:'My knowledge base',goal:'',sections:[{id:'root-nodes',title:'Nodes',topicIds:[]}],edges:[]}]};

const workspaceFrom = row => validateWorkspace({...row.data, revision:row.revision, updatedAt:new Date(row.updated_at).toISOString()});
const unavailable = () => new HttpError(502, 'Workspace storage is temporarily unavailable.');

export class SupabaseRepository {
  constructor(client, ownerId) {
    this.client = client;
    this.ownerId = ownerId;
  }

  async load() {
    const {data, error} = await this.client.from('workspaces').select(columns).eq('owner_id', this.ownerId).maybeSingle();
    if (error) throw unavailable();
    return data ? workspaceFrom(data) : validateWorkspace(empty);
  }

  async save(value, expected, options) {
    const next = prepareSave(value, expected, options);
    if (!options?.replace) await validateWorkspaceEdits(next, expected, () => this.load());
    const row = {data:next, revision:next.revision, updated_at:next.updatedAt};
    const table = this.client.from('workspaces');
    const result = expected === 0
      ? await table.insert({...row, owner_id:this.ownerId}).select(columns).single()
      : await table.update(row).eq('owner_id', this.ownerId).eq('revision', expected).select(columns).maybeSingle();
    if (expected === 0 && result.error?.code === '23505') throw revisionConflict();
    if (result.error) throw unavailable();
    if (!result.data) throw revisionConflict();
    return workspaceFrom(result.data);
  }
}
