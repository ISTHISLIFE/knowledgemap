import {object, revision, safeId, timestamp} from './validation.js';

const tabKey = 'atlas-tab-id';
const prefix = 'atlas-recovery:';

export async function claimTab(storage, locks, makeId, navigationType) {
  const saved = storage.getItem(tabKey);
  let id = safeId(saved) ? saved : makeId();
  if (locks) {
    const claim = name => new Promise((resolve,reject) => {
      locks.request(`atlas-tab:${name}`,{ifAvailable:true},lock => {
        resolve(!!lock);
        if (lock) return new Promise(() => {});
      }).catch(reject);
    });
    if (!await claim(id)) {
      id = makeId();
      if (!await claim(id)) throw new Error('Unable to open a separate Atlas tab.');
    }
  } else if (navigationType !== 'reload') {
    id = makeId();
  }
  if (id !== saved && saved) {
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(prefix + saved + ':')) storage.removeItem(key);
    }
  }
  storage.setItem(tabKey,id);
  return id;
}

export function recoveryStore(storage,tabId,scope) {
  const key = `${prefix}${tabId}:${scope}`;
  return {
    read() {
      try {
        const record = JSON.parse(storage.getItem(key));
        if (object(record) && record.tabId === tabId && revision(record.baseRevision) &&
            timestamp(record.savedAt) && object(record.workspace) && record.workspace.revision === record.baseRevision) return record;
      } catch { /* An invalid browser storage entry cannot be recovered. */ }
      return null;
    },
    write(workspace) {
      storage.setItem(key,JSON.stringify({tabId,baseRevision:workspace.revision,savedAt:new Date().toISOString(),workspace}));
    },
    clear() { storage.removeItem(key); },
  };
}

export function recoveryState(record, workspace) {
  if (!record) return 'none';
  return record.baseRevision === workspace.revision ? 'current' : 'stale';
}

export class WorkspaceWriter {
  #pending = new Map();
  #queue = Promise.resolve();
  #structural = false;

  constructor({workspace,save,recovery,accept = () => {},status = () => {}}) {
    this.committed = workspace;
    this.save = save;
    this.recovery = recovery;
    this.accept = accept;
    this.status = status;
    this.label = 'Saved';
  }

  view() {
    if (!this.#pending.size) return this.committed;
    return {...this.committed,topics:this.committed.topics.map(node =>
      this.#pending.has(node.id) ? {...node,notes:this.#pending.get(node.id).text} : node)};
  }

  get structural() { return this.#structural; }

  note(id,text) {
    if (this.#structural) throw new Error('Wait for the workspace change to save before editing notes.');
    if (!this.committed.topics.some(node => node.id === id)) throw new Error('This task is no longer available.');
    this.#pending.set(id,{text});
    this.#journal();
  }

  #setStatus(label) {
    this.label = label;
    this.status(label,this.#structural);
  }

  #journal() {
    try {
      if (this.#pending.size) this.recovery.write(this.view());
      else this.recovery.clear();
      this.#setStatus(this.#pending.size ? 'Unsaved notes…' : 'Saved');
    } catch {
      this.#setStatus(this.#pending.size ? 'Unsaved notes · browser recovery unavailable' : 'Saved');
    }
  }

  #enqueue(operation) {
    const result = this.#queue.then(operation);
    this.#queue = result.catch(() => {});
    return result;
  }

  async #write(workspace,options) {
    this.#setStatus('Saving…');
    try {
      this.committed = await this.save(workspace,this.committed.revision,options);
      return this.committed;
    } catch (error) {
      this.#setStatus(this.#pending.size ? 'Save failed · unsaved notes kept' : 'Save failed');
      throw error;
    }
  }

  async #flushNotes() {
    while (this.#pending.size) {
      const sent = new Map(this.#pending);
      await this.#write(this.view(),{});
      for (const [id,note] of sent) if (this.#pending.get(id) === note) this.#pending.delete(id);
      this.#journal();
      this.accept(this.view(),this.committed,true);
    }
  }

  flush() { return this.#enqueue(() => this.#flushNotes()); }

  commit(change,{record = true,replace = false} = {}) {
    return this.#enqueue(async () => {
      await this.#flushNotes();
      const candidate = structuredClone(this.committed);
      const value = change(candidate) ?? candidate;
      this.#structural = true;
      try {
        await this.#write(value,{replace});
        this.#journal();
        this.accept(this.view(),this.committed,record);
        return this.committed;
      } finally {
        this.#structural = false;
        this.#setStatus(this.label);
      }
    });
  }

  recover(record) {
    return this.commit(current => {
      if (recoveryState(record,current) !== 'current') {
        throw new Error('This recovery copy has an older workspace revision. Export or discard it.');
      }
      return record.workspace;
    },{replace:true});
  }
}
