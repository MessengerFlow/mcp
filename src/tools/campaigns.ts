import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { api } from '../client.js'
import { failure, success } from './result.js'

const DESCRIPTION = `Create, update, start, stop and delete campaigns. View campaign leads and activity. Manage campaign accounts. To only look, use view_campaigns.

Actions and their fields:
- list: optional limit, offset, search (campaign name)
- get, start, stop, delete: id
- get_count: no fields
- get_leads: id, optional limit (max 100), offset, search, status
- get_activity: id, optional limit (max 50)
- add_account, remove_account: id, account_id
- add_leads: id, leads [{ id (Facebook ID or username), name }] (max 100,000). Adds people to an existing campaign and spreads them across its accounts, so a new batch does not need a new campaign. Skips anyone already in this campaign or waiting in another of the user's open campaigns, and reopens a finished campaign, paused if reopening it would go over the plan's campaign limit. When the campaign was built from an import, new leads count toward the plan's import limit
- update: id, data with any create field except collection and accounts
- create: data {
    name (max 50 chars), collection (lead collection UUID, must be finished and contain leads),
    accounts (array of account UUIDs), messages (1-5 strings, max 2048 chars each),
    range_min, range_max (messages per account per day, 1-15),
    timezone (IANA name such as America/New_York),
    active_days (1 = Monday through 7 = Sunday),
    send_friend_requests (boolean),
    optional: active_hours [{ start: 'HH:MM', end: 'HH:MM' }],
    follow_ups [{ message, send_after (days, 0-90) }] (max 10), send_on_accept (boolean, wait for the friend request to be accepted),
    accept_delay_days (0-90, with send_on_accept: how many days to wait after acceptance before messaging),
    recontact_after_days (1-3650, allows messaging people this campaign would otherwise skip because they were messaged before, as long as their last message is older than this; leave out to never message anyone twice),
    friend_request_ttl_days (3-14),
    skip_existing_friends (boolean, default true: leave out people already friends with any of the user's accounts; people who accept this campaign's own friend requests are still messaged. Friends lists are read during inbox syncs, so an account's friends are known from its first sync on)
  }

To message people again after a gap, build the audience with manage_leads recontact_audience, then create a campaign on it with the same number of days in recontact_after_days. Without that field every lead in it is skipped as already messaged.

Every lead receives every entry in messages, in order, so entries are consecutive parts of one conversation and not alternatives. For variation use spintax inside a message: {Hi|Hello}. Variables: {{first}}, {{last}}, {{name}}, {{id}}.

Accounts speed up on their own: each has its own self-calibrating daily limit that starts low and rises while it sends without problems, and the lower of that limit and the campaign's range applies. There is nothing to set for this.

Campaigns are created paused. Nothing is sent until the start action runs.`

const VIEW_DESCRIPTION = `Look at the user's campaigns. Changes nothing. To change a campaign use manage_campaigns.

Actions and their fields:
- list: optional limit, offset, search (campaign name)
- get: id
- get_count: no fields
- get_leads: id, optional limit (max 100), offset, search, status
- get_activity: id, optional limit (max 50)`

const VIEW_ACTIONS = ['list', 'get', 'get_leads', 'get_activity', 'get_count'] as const

export function registerCampaignTools(server: McpServer) {
  const input = {
    action: z.enum([
      'list', 'get', 'create', 'update', 'start', 'stop', 'delete',
      'get_leads', 'get_activity', 'get_count', 'add_account', 'remove_account', 'add_leads',
    ]).describe('Action to perform'),
    id: z.guid().optional().describe('Campaign ID'),
    data: z.record(z.string(), z.unknown()).optional().describe('Fields for create/update, listed in the tool description'),
    account_id: z.guid().optional().describe('Account ID for add_account/remove_account'),
    limit: z.number().optional().describe('Page size'),
    offset: z.number().optional().describe('Rows to skip'),
    search: z.string().optional().describe('Search query'),
    status: z.string().optional().describe('Lead status filter for get_leads'),
    leads: z.array(z.object({ id: z.string(), name: z.string().optional() })).optional()
      .describe('People to add for add_leads'),
  }

  const handle = async ({ action, id, data, account_id, limit, offset, search, status, leads }: z.infer<z.ZodObject<typeof input>>) => {
    try {
      let result: unknown

      switch (action) {
        case 'list':
          result = await api('/campaigns', { params: { limit, offset, search } })
          break
        case 'get':
          if (!id) return failure('Campaign ID is required')
          result = await api(`/campaigns/${id}`)
          break
        case 'create':
          result = await api('/campaigns', { method: 'POST', body: { paused: true, ...data } })
          break
        case 'update':
          if (!id) return failure('Campaign ID is required')
          result = await api('/campaigns', { method: 'PATCH', body: { id, ...data } })
          break
        case 'start':
          if (!id) return failure('Campaign ID is required')
          result = await api('/campaigns', { method: 'PATCH', body: { id, paused: false } })
          break
        case 'stop':
          if (!id) return failure('Campaign ID is required')
          result = await api('/campaigns', { method: 'PATCH', body: { id, paused: true } })
          break
        case 'delete':
          if (!id) return failure('Campaign ID is required')
          await api('/campaigns/destroy', { method: 'POST', body: { id } })
          result = { success: true, deleted: id }
          break
        case 'get_leads':
          if (!id) return failure('Campaign ID is required')
          result = await api(`/campaigns/${id}/leads`, { params: { limit, offset, search, status } })
          break
        case 'get_activity':
          if (!id) return failure('Campaign ID is required')
          result = await api(`/campaigns/${id}/activity`, { params: { limit } })
          break
        case 'get_count':
          result = await api('/campaigns/count')
          break
        case 'add_account':
          if (!id) return failure('Campaign ID is required')
          if (!account_id) return failure('Account ID is required')
          result = await api('/campaigns/accounts', { method: 'POST', body: { campaign_id: id, account_id } })
          break
        case 'add_leads':
          if (!id) return failure('Campaign ID is required')
          if (!leads?.length) return failure('leads is required')
          result = await api('/campaigns/leads', { method: 'POST', body: { id, data: leads } })
          break
        case 'remove_account':
          if (!id) return failure('Campaign ID is required')
          if (!account_id) return failure('Account ID is required')
          result = await api('/campaigns/accounts', { method: 'DELETE', body: { campaign_id: id, account_id } })
          break
      }

      return success(result)
    } catch (e: any) {
      return failure(e.message)
    }
  }

  server.tool('manage_campaigns', DESCRIPTION, input, { title: 'Campaigns', readOnlyHint: false, destructiveHint: true, openWorldHint: true }, handle)

  server.tool(
    'view_campaigns',
    VIEW_DESCRIPTION,
    { action: z.enum(VIEW_ACTIONS).describe('What to look at'), id: input.id, limit: input.limit, offset: input.offset, search: input.search, status: input.status },
    { title: 'Campaigns (view)', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    handle,
  )
}
