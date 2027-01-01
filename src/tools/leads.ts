import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { api } from '../client.js'
import { failure, success } from './result.js'
import { truncateCsv } from './truncate.js'
import { groupScrapeBody } from './group-scrape.js'

const DESCRIPTION = `Manage lead collections: import, scrape groups or pages, merge, rename, delete, export. Browse leads inside a collection. To only look, use view_leads.

Actions and their fields:
- list_collections: optional limit, offset, search (collection name)
- get_collection, delete, export, retry: id
- rescrape: id, optional data { mode: 'preserve' (default, keeps everyone and adds new people) | 'override' (replaces the list: removes people the new scrape does not find, including ones the user added, except people already in a campaign) }. Use override only when the user asks for it.
- get_leads: id, optional limit (max 100), offset, search. Each lead has info_lines: the short lines Facebook shows under the name in the member list, such as job title and company, city, and mutual friends. search matches the name and those lines, so it can count how many leads mention a word. It is not the full About page.
- rename: id, data { name }
- import: data { name, data: [{ id (Facebook ID, letters and digits), name (optional) }] }. Parse a CSV into this array first.
- scrape_group: data { name, group_id (from the group URL), account_id (a healthy account that has joined the group), group_target_countries (optional array of country names, keeps members whose name looks like it comes from those countries; it is estimated from names, not location, so treat it as a rough filter, and it needs AI features on the plan), max (optional), filter_keywords (optional array), things_in_common (optional boolean, default false) }. With things_in_common, collects only the members Facebook lists under "Members with things in common" for that account instead of the whole member list. Results are usually much smaller and depend on the account; if the group shows no such members for it, the collection fails with that reason.
- scrape_suggestions: data { name, account_id, max (optional, up to 500, default 200), min_mutual_friends (optional) }. Builds a collection from the people Facebook suggests to that account, keeping how many mutual friends each has. Campaigns reach people with the most mutual friends first.
- search_groups: data { account_id, query }. Finds Facebook groups. Runs in the background, so poll get_group_action. Results include group_id, name, privacy, members and activity.
- join_group: data { account_id, group_id }. Joins a group from that account. Runs in the background, so poll get_group_action. Up to 5 per account per day, and not during warmup. MessengerFlow paces joins for account safety: joins on one account run at least 2 hours apart, and any two group actions on one account at least 10 minutes apart. Queue all the joins the user wants at once and check back later; do not wait for each one or space them out yourself. The outcome is joined, pending_approval, needs_answers, already_member or unavailable. needs_answers means Facebook already sent the request and asks entry questions; the result includes them (see get_group_questions). Admins often decline requests left unanswered, so offer to answer them.
- get_group_questions: data { account_id, group_id }. Reads the entry questions of a group the account already asked to join, without submitting anything. Runs in the background, so poll get_group_action. The outcome is questions (with questions: [{ question, type multiple_choice | single_choice | text, options, max_length }], rules and agree_to_rules), not_pending (no request: declined, cancelled or never sent), already_member, no_questions or unreadable.
- answer_group_questions: data { account_id, group_id, answers: [{ question (exact text from get_group_questions), answer (text for a text question, a list of options for multiple_choice, one option for single_choice) }] }, one answer per question in the same order. Answers are sent to the group admins in the account's name, and submitting also agrees to the group rules: show the user the questions, rules and your drafted answers, and submit only once they approve. Runs in the background, so poll get_group_action. The outcome is answered, questions_changed (the form differs from the answers, nothing was sent, the current questions are included), incomplete (nothing was sent, see reason), not_pending, already_member or no_questions. Reading and answering questions share a limit of 20 per account per day and do not count as joins.
- get_group_action: id (the action ID). Returns its status, result and any error.
- scrape_pages: data { name, query, locations (1-200 strings), keywords (array, max 10), excludedKeywords (array, max 10) }
- merge: data { name, collection_ids }
- get_limit: no fields. Returns how many imported leads the plan still allows.
- recontact_audience: data { name, inactive_days (1-3650), include_replied (optional, default false) }. Builds a collection of people whose last message from this user is older than inactive_days. People who replied or booked are left out by default.

Scrapes run in the background and can take hours, so check progress with get_collection. export returns CSV text and shortens very large collections.`

const VIEW_DESCRIPTION = `Look at lead collections and the people in them. Changes nothing and starts no scrape. To import, scrape, join groups or change a collection use manage_leads.

Actions and their fields:
- list_collections: optional limit, offset, search (collection name)
- get_collection: id. Also shows the progress of a scrape.
- get_leads: id, optional limit (max 100), offset, search. Each lead has info_lines: the short lines Facebook shows under the name in the member list, such as job title, city and mutual friends. search matches the name and those lines.
- export: id. Returns CSV text and shortens very large collections.
- get_limit: no fields. How many imported leads the plan still allows.
- get_group_action: id (the action ID). Status, result and any error of a group search, join or question started with manage_leads.`

const VIEW_ACTIONS = ['list_collections', 'get_collection', 'get_leads', 'export', 'get_limit', 'get_group_action'] as const

export function registerLeadTools(server: McpServer) {
  const input = {
    action: z.enum([
      'list_collections', 'get_collection', 'import', 'scrape_group', 'scrape_suggestions', 'scrape_pages',
      'search_groups', 'join_group', 'get_group_questions', 'answer_group_questions', 'get_group_action',
      'merge', 'rename', 'delete', 'get_leads', 'export', 'rescrape', 'retry', 'get_limit', 'recontact_audience',
    ]).describe('Action to perform'),
    id: z.guid().optional().describe('Collection ID, or the action ID for get_group_action'),
    data: z.record(z.string(), z.unknown()).optional().describe('Fields for import/scrape/merge/rename, listed in the tool description'),
    limit: z.number().optional().describe('Page size'),
    offset: z.number().optional().describe('Rows to skip'),
    search: z.string().optional().describe('Search query'),
  }

  const handle = async ({ action, id, data, limit, offset, search }: z.infer<z.ZodObject<typeof input>>) => {
    try {
      let result: unknown

      switch (action) {
        case 'list_collections':
          result = await api('/leads', { params: { limit, offset, search } })
          break
        case 'get_collection':
          if (!id) return failure('Collection ID is required')
          result = await api(`/leads/${id}`)
          break
        case 'import':
          result = await api('/leads/import', { method: 'POST', body: data })
          break
        case 'scrape_group':
          result = await api('/leads/groups', { method: 'POST', body: groupScrapeBody(data) })
          break
        case 'scrape_suggestions':
          result = await api('/leads/suggestions', { method: 'POST', body: data })
          break
        case 'search_groups':
          result = await api('/groups/search', { method: 'POST', body: data })
          break
        case 'join_group':
          result = await api('/groups/join', { method: 'POST', body: data })
          break
        case 'get_group_questions':
          result = await api('/groups/questions', { method: 'POST', body: data })
          break
        case 'answer_group_questions':
          result = await api('/groups/answer', { method: 'POST', body: data })
          break
        case 'get_group_action':
          if (!id) return failure('Action ID is required')
          result = await api(`/groups/actions/${id}`)
          break
        case 'scrape_pages':
          result = await api('/leads/pages', { method: 'POST', body: data })
          break
        case 'merge':
          result = await api('/leads/merge', { method: 'POST', body: data })
          break
        case 'rename':
          if (!id) return failure('Collection ID is required')
          result = await api(`/leads/${id}`, { method: 'PATCH', body: data })
          break
        case 'delete':
          if (!id) return failure('Collection ID is required')
          result = await api(`/leads/${id}`, { method: 'DELETE' })
          break
        case 'get_leads':
          if (!id) return failure('Collection ID is required')
          result = await api(`/leads/${id}/leads`, { params: { limit, offset, search } })
          break
        case 'export':
          if (!id) return failure('Collection ID is required')
          result = truncateCsv(await api<string>(`/leads/${id}/export`))
          break
        case 'recontact_audience':
          result = await api('/leads/recontact', { method: 'POST', body: data })
          break
        case 'get_limit':
          result = await api('/leads/limit')
          break
        case 'rescrape':
          if (!id) return failure('Collection ID is required')
          result = await api(`/leads/${id}/rescrape`, { method: 'POST', body: { mode: 'preserve', ...data } })
          break
        case 'retry':
          if (!id) return failure('Collection ID is required')
          result = await api(`/leads/${id}/retry`, { method: 'POST' })
          break
      }

      return success(result)
    } catch (e: any) {
      return failure(e.message)
    }
  }

  server.tool('manage_leads', DESCRIPTION, input, { title: 'Lead collections', readOnlyHint: false, destructiveHint: true, openWorldHint: true }, handle)

  server.tool(
    'view_leads',
    VIEW_DESCRIPTION,
    { action: z.enum(VIEW_ACTIONS).describe('What to look at'), id: input.id, limit: input.limit, offset: input.offset, search: input.search },
    { title: 'Lead collections (view)', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    handle,
  )
}
