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
2. Go to **Integrations**
3. Under **API keys**, click **Create a key** and copy the key (starts with `mf_`)

An API key cannot change the login email or password, cancel or change the plan, create or revoke API keys, open the billing portal, or delete Facebook accounts. Those are done in the app.

## Tools

| Tool | Description |
|------|-------------|
| `view_campaigns` | Read only. List campaigns, their leads and activity. |
| `manage_campaigns` | Create, update, start/stop, delete campaigns. |
| `view_accounts` | Read only. See which accounts work, why one does not and what to do next. Stats, usage, logs, friends, profile setup, warming and the Live Session page. |
| `manage_accounts` | Add, update and delete Facebook accounts. Profile setup, warming and shared links for a teammate. |
| `view_posts` | Read only. List the posts already read from an account and check on a read or deletion. |
| `manage_posts` | Read an account's posts and move posts to Facebook's trash, with a preview to confirm first. |
| `view_leads` | Read only. List, search and export lead collections. |
| `manage_leads` | Import CSV, scrape groups/pages, find and join groups, merge, rename and delete lead collections. |
| `view_inbox` | Read only. List and search conversations, read messages, count unread. |
| `manage_inbox` | Send messages, update and delete conversations. |
| `get_analytics` | Read only. Dashboard stats, activity charts, performance metrics. |
| `view_proxies` | Read only. List your own proxies. |
| `manage_proxies` | Add, update, verify and delete your own proxies. Switch between managed and own proxies. |
| `upload_media` | Upload an image, video or voice file from a link for use in messages, campaigns and profile setup. |
| `view_settings` | Read only. Plan and limits, invoices, the cost of a plan change, notifications, saved replies, campaign drafts and webhooks. |
| `manage_settings` | Change saved replies, campaign drafts and webhooks, rewrite a message and send feedback. |
| `manage_browser` | Look at Facebook pages as one of your accounts sees them. Closed beta. |

The `view_` tools never change anything, so an assistant can run them without asking first. The `manage_` tools still accept the same read actions, so connections made before the `view_` tools existed keep working.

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
