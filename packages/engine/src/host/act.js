'use strict';
function createAct(engine) {
  const call = (action, payload) => engine.handle({ requestId: 'host', action, payload: payload || {}, stateRevision: engine.revision });
  return async function act(action, payload) {
    let r = await call(action, payload);
    if (!r.ok && r.error && r.error.code === 'STALE_STATE') r = await call(action, payload);
    return r;
  };
}
module.exports = { createAct };
