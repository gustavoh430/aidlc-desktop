'use strict';
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { TOOLS } = require('./tools');

function textOf(result) {
  if (typeof result === 'string') return result;
  if (result && typeof result.texto === 'string') return result.texto;
  return JSON.stringify(result ?? {}, null, 2);
}

function createMcpServer({ client, version = '0.0.0' }) {
  const mcp = new McpServer({ name: 'aidlc', version });
  for (const tool of TOOLS) {
    mcp.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.input },
      async (args) => {
        const params = { ...args };
        if (tool.method === 'deliver') params.cliente = mcp.server.getClientVersion()?.name || 'agente externo';
        try {
          const result = await client.call(tool.method, params);
          const out = { content: [{ type: 'text', text: textOf(result) }] };
          if (result && typeof result === 'object' && !Array.isArray(result)) out.structuredContent = result;
          return out;
        } catch (e) {
          return { isError: true, content: [{ type: 'text', text: (e && e.message) || 'Erro no AI-DLC Workbench.' }] };
        }
      },
    );
  }
  return mcp;
}

async function runStdio({ client, version }) {
  // stdout é só do protocolo: qualquer console.log vai para stderr.
  console.log = (...a) => console.error(...a);
  console.info = console.log;
  const server = createMcpServer({ client, version });
  await server.connect(new StdioServerTransport());
  return server;
}

module.exports = { createMcpServer, runStdio };
