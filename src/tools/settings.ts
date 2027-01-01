import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { api } from '../client.js'
import { tokenStore } from '../auth.js'
import { config } from '../config.js'
import { toPlanSummary } from './plan.js'
import { failure, success } from './result.js'

const DESCRIPTION = `Account-level items: plan and limits, billing, notifications, saved replies, campaign drafts, webhooks, AI message rewriting, and feedback to the MessengerFlow team. To only look, use view_settings.

Actions and their fields:
- get_plan: no fields. Returns the plan, what it allows, current usage, and what every plan includes.
- list_invoices: optional limit
- billing_portal_link: no fields. Returns a link where the user manages payment details themselves.
- preview_plan_change: data { plan: 'ignition', 'momentum' or 'apex', interval: 'monthly' or 'yearly' }. Shows the cost of a change without making it: proratedAmount is charged today when chargedNow is true (an interval change), otherwise it is added to the next invoice on effectiveDate. Plan changes are made by the user.
- list_notifications: no fields
- mark_notifications_read: data { ids: [numbers] } or data { all: true }
- list_saved_replies: no fields
- add_saved_reply: data { body }
- delete_saved_reply: id
- list_drafts: no fields
- save_draft: data { name, data } saves a new campaign draft. With id, updates that draft.
- delete_draft: id
- list_webhooks: no fields
- create_webhook: data { url (https), events }
- update_webhook: id, data { url, events, enabled }
- delete_webhook, test_webhook: id
- rewrite_message: data { text }. Returns an improved version of a message. Needs AI features on the plan.
- send_feedback: data { type: 'bug', 'feature' or 'feedback', subject (one line), description }. Sends it to the MessengerFlow team. Describe the problem or wish in your own words with the steps or numbers that matter; do not paste lead lists, conversations or credentials. Up to 10 a day.

Webhook events: message.sent, message.failed, conversation.created, conversation.reply, conversation.booked, campaign.completed, account.status_changed.`

const ACTIONS = [
  'get_plan', 'list_invoices', 'billing_portal_link', 'preview_plan_change',
  'list_notifications', 'mark_notifications_read',
  'list_saved_replies', 'add_saved_reply', 'delete_saved_reply',
  'list_drafts', 'save_draft', 'delete_draft',
  'list_webhooks', 'create_webhook', 'update_webhook', 'delete_webhook', 'test_webhook',
  'rewrite_message', 'send_feedback',
] as const

const VIEW_DESCRIPTION = `Look at the plan and limits, invoices, notifications, saved replies, campaign drafts and webhooks. Changes nothing. To change them use manage_settings.

Actions and their fields:
- get_plan: no fields. Returns the plan, what it allows, current usage, and what every plan includes.
- list_invoices: optional limit
- preview_plan_change: data { plan: 'ignition', 'momentum' or 'apex', interval: 'monthly' or 'yearly' }. Shows the cost of a change without making it: proratedAmount is charged today when chargedNow is true (an interval change), otherwise it is added to the next invoice on effectiveDate.
- list_notifications, list_saved_replies, list_drafts, list_webhooks: no fields`

const VIEW_ACTIONS = ['get_plan', 'list_invoices', 'preview_plan_change', 'list_notifications', 'list_saved_replies', 'list_drafts', 'list_webhooks'] as const

export function registerSettingsTools(server: McpServer) {
  const input = {
    action: z.enum(ACTIONS).describe('Action to perform'),
    id: z.guid().optional().describe('ID of the saved reply, draft or webhook'),
    data: z.record(z.string(), z.unknown()).optional().describe('Fields for the action, listed in the tool description'),
    limit: z.number().optional().describe('Page size'),
  }

  const handle = async ({ action, id, data, limit }: z.infer<z.ZodObject<typeof input>>) => {
    try {
      let result: unknown

      switch (action) {
        case 'get_plan':
          result = toPlanSummary(await api('/billing/status'))
          break
        case 'list_invoices':
          result = await api('/billing/invoices', { params: { limit } })
          break
        case 'billing_portal_link':
          result = tokenStore.getStore()
            ? await api('/billing/portal', { method: 'POST' })
            : {
                url: `${new URL(config.baseUrl).origin}/settings/billing`,
                note: 'An API key cannot open the billing portal. The user signs in at this page to manage payment details.',
              }
          break
        case 'preview_plan_change':
          result = await api('/billing/change-plan-preview', { method: 'POST', body: data })
          break
        case 'list_notifications':
          result = await api('/notifications')
          break
        case 'mark_notifications_read':
          result = await api('/notifications/read', { method: 'PATCH', body: data })
          break
        case 'list_saved_replies':
          result = await api('/presets')
          break
        case 'add_saved_reply':
          result = await api('/presets', { method: 'POST', body: data })
          break
        case 'delete_saved_reply':
          if (!id) return failure('Saved reply ID is required')
          result = await api(`/presets/${id}`, { method: 'DELETE' })
          break
        case 'list_drafts':
          result = await api('/drafts')
          break
        case 'save_draft':
          result = id
            ? await api(`/drafts/${id}`, { method: 'PUT', body: data })
            : await api('/drafts', { method: 'POST', body: data })
          break
        case 'delete_draft':
          if (!id) return failure('Draft ID is required')
          result = await api(`/drafts/${id}`, { method: 'DELETE' })
          break
        case 'list_webhooks':
          result = await api('/webhooks/endpoints')
          break
        case 'create_webhook':
          result = await api('/webhooks/endpoints', { method: 'POST', body: data })
          break
        case 'update_webhook':
          if (!id) return failure('Webhook ID is required')
          result = await api(`/webhooks/endpoints/${id}`, { method: 'PATCH', body: data })
          break
        case 'delete_webhook':
          if (!id) return failure('Webhook ID is required')
          result = await api(`/webhooks/endpoints/${id}`, { method: 'DELETE' })
          break
        case 'test_webhook':
          if (!id) return failure('Webhook ID is required')
          result = await api(`/webhooks/endpoints/${id}/test`, { method: 'POST' })
          break
        case 'rewrite_message':
          result = await api('/ai/enhance', { method: 'POST', body: data })
          break
        case 'send_feedback':
          result = await api('/feedback', {
            method: 'POST',
            body: { type: data?.type, subject: data?.subject, description: data?.description, source: 'mcp' },
          })
          break
      }

      return success(result)
    } catch (e: any) {
      return failure(e.message)
    }
  }

  server.tool('manage_settings', DESCRIPTION, input, { title: 'Settings', readOnlyHint: false, destructiveHint: true, openWorldHint: true }, handle)

  server.tool(
    'view_settings',
    VIEW_DESCRIPTION,
    { action: z.enum(VIEW_ACTIONS).describe('What to look at'), data: input.data, limit: input.limit },
    { title: 'Settings (view)', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    handle,
  )
}
