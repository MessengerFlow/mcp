# MessengerFlow MCP Server

[![npm](https://img.shields.io/npm/v/@messengerflow/mcp-server)](https://www.npmjs.com/package/@messengerflow/mcp-server)

MCP server for [MessengerFlow](https://messengerflow.com) — manage campaigns, accounts, leads, inbox, and analytics from AI assistants like Claude Desktop.

Requires an active subscription on the Momentum plan or above.

## Setup

### Claude Desktop

Add to your Claude Desktop config (`~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "messengerflow": {
      "command": "npx",
      "args": ["@messengerflow/mcp-server"],
      "env": {
        "MESSENGERFLOW_API_KEY": "mf_your_key_here"
      }
    }
  }
}
```

### Remote Server (OAuth)

No API key needed, authenticates with your MessengerFlow account. In Claude, add it as a custom connector using `https://mcp.messengerflow.com/mcp`, or in other clients:

```json
{
  "mcpServers": {
    "messengerflow": {
      "url": "https://mcp.messengerflow.com/mcp"
    }
  }
}
```

### Local Development

```bash
cd mcp
npm install
MESSENGERFLOW_API_KEY=mf_your_key npm run dev
```

## Configuration

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `MESSENGERFLOW_API_KEY` | Yes | — | API key (starts with `mf_`) |
| `MESSENGERFLOW_BASE_URL` | No | `https://app.messengerflow.com/api/v1` | API base URL |

To get your API key:
1. Log in to [app.messengerflow.com](https://app.messengerflow.com)
2. Go to **Settings > Developers**
3. On the **API Keys** tab, click **Create Key** and copy the key (starts with `mf_`)

An API key cannot change the login email or password, cancel or change the plan, create or revoke API keys, open the billing portal, or delete Facebook accounts. Those are done in the app.

## Tools

| Tool | Description |
|------|-------------|
| `manage_campaigns` | Create, update, start/stop, delete campaigns. View leads and activity. |
| `manage_accounts` | Add and update Facebook accounts. See which accounts work, why one does not and what to do next. View stats, usage, logs and friends. Profile setup, warming, Live Session links and shared links for a teammate. |
| `manage_posts` | List an account's posts and move posts to Facebook's trash, with a preview to confirm first. |
| `manage_leads` | Import CSV, scrape groups/pages, find and join groups, merge, export lead collections. |
| `manage_inbox` | View conversations, search, send messages, manage read status. |
| `get_analytics` | Dashboard stats, activity charts, performance metrics. |
| `manage_proxies` | Add, update, verify and delete your own proxies. Switch between managed and own proxies. |
| `upload_media` | Upload an image, video or voice file from a link for use in messages, campaigns and profile setup. |
| `manage_settings` | Plan and limits, invoices, notifications, saved replies, campaign drafts, webhooks and feedback. |

## Resources

| URI | Description |
|-----|-------------|
| `messengerflow://dashboard` | Dashboard stats |

## Examples

- "List my campaigns"
- "Which of my accounts are working, and what is wrong with the others?"
- "Show dashboard stats"
- "How many unread messages do I have?"
- "Create a new campaign called 'Spring Launch'"
- "Export leads from collection X"

## Build

```bash
npm run build   # Outputs to dist/
npm start       # Run built version
```

## Source and contributions

This repository is a read-only mirror of the `mcp/` directory of the MessengerFlow monorepo, updated automatically on every change. Issues and pull requests are welcome here; accepted changes are applied in the monorepo and mirrored back. Licensed under MIT.
