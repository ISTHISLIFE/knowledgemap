export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const safeId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
export const text = (value, max, required = false) =>
  typeof value === 'string' && value.length <= max && (!required || !!value.trim());
export const list = (value, max) => Array.isArray(value) && value.length <= max;
export const revision = value => Number.isInteger(value) && value >= 0 && value <= MAX_REVISION;
export const position = value => object(value) &&
  [value.x,value.y].every(coord => Number.isFinite(coord) && coord >= 0 && coord <= 20000);

export function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === value;
}

export function timestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) &&
    calendarDate(value.slice(0,10)) && Number.isFinite(Date.parse(value));
}

export function validateEdges(edges, members, error = 'Invalid connection') {
  const seen = new Set();
  for (const edge of edges) {
    if (!object(edge) || !safeId(edge.from) || !safeId(edge.to) || edge.from === edge.to ||
        members && (!members.has(edge.from) || !members.has(edge.to))) throw new Error(error);
    const key = edge.from + ':' + edge.to;
    if (seen.has(key)) throw new Error(error + ' (duplicate)');
    seen.add(key);
  }
}

export function validateAcyclic(edges, members, error = 'Prerequisite cycle') {
  const children = new Map([...members].map(id => [id, []]));
  const incoming = new Map([...members].map(id => [id, 0]));
  for (const {from,to} of edges) {
    children.get(from).push(to);
    incoming.set(to, incoming.get(to) + 1);
  }
  const ready = [...members].filter(id => incoming.get(id) === 0);
  for (const id of ready) {
    for (const child of children.get(id)) {
      incoming.set(child, incoming.get(child) - 1);
      if (incoming.get(child) === 0) ready.push(child);
    }
  }
  if (ready.length !== members.size) throw new Error(error);
}
export const OBJECTIVE_LIMIT = 4_000;
export const TRASH_LIMIT = 200;
export const MAX_REVISION = 2_147_483_647;
export const WORKSPACE_BYTES = 2_000_000;
// The stored-data budget excludes revision metadata, which can grow during import.
export const BACKUP_BYTES = WORKSPACE_BYTES + JSON.stringify({
  revision:MAX_REVISION, updatedAt:'2000-01-01T00:00:00.000+00:00',
}).length - 1;
export const WORKSPACE_REQUEST_BYTES = BACKUP_BYTES + JSON.stringify({
  workspace:null, expectedRevision:MAX_REVISION, replace:false,
}).length - 'null'.length;
