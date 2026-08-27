import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

const server = new McpServer(
  { name: 'game-project-isolation', version: '1.0.0' },
  { capabilities: { tools: {} } },
)

server.registerTool('project_identity', {
  title: 'Project identity',
  description: 'Report the Godot project root and design title seen by this MCP process.',
  inputSchema: {},
}, async () => {
  const design = JSON.parse(await readFile(join(process.cwd(), 'game-design.json'), 'utf8')) as {
    game?: { title?: unknown }
  }
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({ cwd: process.cwd(), title: design.game?.title }),
    }],
  }
})

await server.connect(new StdioServerTransport())
