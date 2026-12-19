'use strict';
const { runStdio } = require('../../src/server');
const fake = { call: async (method, params) => { console.log('ruído no console.log'); return { method, params }; } };
runStdio({ client: fake });
