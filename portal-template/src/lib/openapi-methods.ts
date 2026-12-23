// Every path-item field holding an operation.
export const OPERATION_METHODS: readonly string[] = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
  'query'
];

// A gateway's export has an `options` on each path for CORS, often without an operationId.
export const UNDOCUMENTED_METHODS: readonly string[] = ['options', 'trace', 'query'];
