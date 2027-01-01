import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { api } from '../client.js'
import { config } from '../config.js'
import { redactAccounts } from './redact.js'
import { failure, success } from './result.js'

const DESCRIPTION = `Add, update and delete Facebook accounts. View account stats and logs. To only look, use view_accounts.

Actions and their fields:
- list: optional limit, offset
- get, get_stats: id
- delete: id. Refused when this server runs on an API key; the user then deletes the account in the app.
- get_health: optional id, leave it out for every account. Call it first when something about an account isn't working, or to see which accounts work. Returns how many accounts are needs_user (the user has to do something), waiting (resolves by itself), off or healthy, and for each account a one-sentence summary and every reason, most serious first, with message, since, next_step and needs_user. Also the last sign-ins, warmup, rate limit, proxy state, sign_in_paused when we paused automatic sign-in after repeated failures, and paused_work with the other work we paused, such as campaign messages or inbox sync, each with next_try_at. Tell the user the next_step as it is. A Facebook check, PIN or password problem is always theirs to handle, normally in a Live Session (live_session_link).
- get_usage: optional id, leave it out for every account. Returns the last 24 hours of friend requests, cold messages, group joins and scrapes, pending friend requests against the cap, the daily budget, and warnings. Check it before anything that adds volume.
- get_logs: id, optional limit, offset
- add: data { email (email, FB username or phone), password (6+ chars), secret (optional 2FA setup key, 16-39 chars, not a 6-digit code), display_name (optional), chat_pin (optional, 6 digits), proxy (optional, UUID of the user's own proxy), nexus (optional, default true: after its warmup the account keeps browsing Facebook 1 to 3 times a day and likes a few posts; false stops that when the warmup ends) }
- update: id, data { display_name, enabled, password, secret, chat_pin, proxy }
- get_activity: id, optional limit (max 100), offset
- list_friends: id, optional limit, offset, data { search (name, profile handle or numeric id) }. The account's current Facebook friends with their mutual friend counts, most mutuals first. The list is read about once a day during inbox syncs, so synced_at says how fresh it is; null means it has not been read yet. Campaigns with skip_existing_friends leave out people on any of the user's accounts' lists.
- get_setup: id. Returns the account's post and profile plan, the progress of each step, account_enabled, and credits (account setups the user has left).
- set_setup: id, data { the full plan, see below }. Replaces every step that has not run yet, so start from get_setup and send everything you want to keep, or those steps are cancelled. The first plan saved for an account uses one account setup credit; later changes to that account's plan are free. With no credits left it fails with 402 "No account setups left": tell the user, who gets more from MessengerFlow, and do not retry.
- resume_setup: id. Resumes a paused plan.
- cancel_setup: id. Cancels the steps that have not run yet. If no step has run, the account setup credit is given back.
- get_warming: id. Returns the Nexus warming settings.
- set_warming: id, data { niche (20-500 chars, what the account is about), enabled, like_enabled, like_rate (0-100), emotion (0-100), scroll_enabled, posting_enabled }
- remove_warming: id. Takes the account out of Nexus warming. An account still in its warmup keeps one feed visit a day and leaves when the warmup ends.
- skip_warmup: id, data { confirm: true }. Ends the warmup hold now, so outreach, scraping and inbox sync start at once. Only when the user asks for it by name, after you tell them the risk: new logins that act straight away are more likely to be restricted. Never on an account with a sign-in or Facebook problem.
- live_session_link: id. Returns the page where the user clears a captcha or login checkpoint in a browser. This cannot be done through MCP.
- create_shared_link: id, data { confirm: true }. Returns a link that opens this one account's Live Session without a MessengerFlow login, for a teammate who has to sign in or clear a check. Only when the user asks for it, after you tell them that anyone with the link can control the account until it expires, 24 hours later. It is refused until the user has signed in to the account once themselves, through live_session_link. If the account already has an active link this is also refused. Add replace: true to data only when the user wants the old link turned off, which also ends a session opened with it. The link is shown once: give it to the user and never send it to anyone else or open it yourself.
- get_shared_link: id. Returns whether the account can be shared (can_share), whether a shared link is active, when it expires and when it was last used. It cannot return the link itself.
- revoke_shared_link: id. Turns the shared link off now and ends a session opened with it.

The setup plan is the only way to publish posts and change a profile: picture, cover, bio, work, education, city and hometown. The Facebook name cannot be changed here. Steps run in stages about a day apart, during daytime in the account's proxy location, and only once the account has finished its warmup hold: picture and cover, then bio, work and education, then city and hometown, then one post per day. So a post is not instant. Nothing runs while account_enabled is false, so tell the user to turn the account on. It needs the setup feature on the user's account. Tell the user that adding work or education makes Facebook publish a public update, and so does a new picture or cover. All plan fields are optional: picture and cover (keys from upload_media), bio (max 101 chars), work { company, position } (Facebook needs both), education { school }, city, hometown, posts [{ text (max 2000 chars), image (key from upload_media), audience: 'public' or 'friends' }] (max 10), cleanup (boolean, clears old posts first). A step that already ran is not repeated.

To find out whether an account needs attention and why, use get_health instead of reading the flags returned by list and get. sign_in_paused { since, next_try_at } means signing in kept failing, so MessengerFlow stopped and retries by itself. next_try_at is only when the next try can happen: a failed try moves it on. To start sooner, the user signs in through live_session_link.`

const VIEW_DESCRIPTION = `Look at the user's Facebook accounts. Changes nothing. To change an account use manage_accounts.

Actions and their fields:
- list: optional limit, offset
- get, get_stats: id
- get_health: optional id, leave it out for every account. Call it first when something about an account isn't working, or to see which accounts work. Returns how many accounts are needs_user (the user has to do something), waiting (resolves by itself), off or healthy, and for each account a one-sentence summary and every reason, most serious first, with its next_step. Tell the user the next_step as it is.
- get_usage: optional id, leave it out for every account. The last 24 hours of friend requests, cold messages, group joins and scrapes, pending friend requests against the cap, the daily budget, and warnings. Check it before anything that adds volume.
- get_logs: id, optional limit, offset
- get_activity: id, optional limit (max 100), offset
- list_friends: id, optional limit, offset, data { search (name, profile handle or numeric id) }. The account's current Facebook friends, most mutual friends first. synced_at says when the list was last read, null means not yet.
- get_setup: id. The account's post and profile plan, the progress of each step, account_enabled, and credits (account setups the user has left).
- get_warming: id. The Nexus warming settings.
- live_session_link: id. Returns the page where the user clears a captcha or login checkpoint in a browser. The user has to open it.
- get_shared_link: id. Whether the account can be shared, whether a shared link is active, when it expires and when it was last used. It cannot return the link itself.`

const VIEW_ACTIONS = ['list', 'get', 'get_stats', 'get_logs', 'get_activity', 'get_health', 'get_usage', 'list_friends', 'get_setup', 'get_warming', 'get_shared_link', 'live_session_link'] as const

export function registerAccountTools(server: McpServer) {
  const input = {
    action: z.enum([
      'list', 'get', 'add', 'update', 'delete', 'get_stats', 'get_logs', 'get_activity',
      'get_setup', 'set_setup', 'resume_setup', 'cancel_setup',
      'get_warming', 'set_warming', 'remove_warming', 'live_session_link', 'get_health', 'get_usage', 'skip_warmup',
      'list_friends', 'create_shared_link', 'get_shared_link', 'revoke_shared_link',
    ]).describe('Action to perform'),
    id: z.guid().optional().describe('Account ID'),
    data: z.record(z.string(), z.unknown()).optional().describe('Fields for the action, listed in the tool description'),
    limit: z.number().optional().describe('Page size, up to 200'),
    offset: z.number().optional().describe('Rows to skip'),
  }

  const handle = async ({ action, id, data, limit, offset }: z.infer<z.ZodObject<typeof input>>) => {
    try {
      let result: unknown

      switch (action) {
        case 'list':
          result = redactAccounts(await api('/accounts', { params: { limit, offset } }))
          break
        case 'get':
          if (!id) return failure('Account ID is required')
          result = redactAccounts(await api(`/accounts/${id}`))
          break
        case 'add':
          result = await api('/accounts', { method: 'POST', body: data })
          break
        case 'update':
          if (!id) return failure('Account ID is required')
          result = await api('/accounts', { method: 'PATCH', body: { id, ...data } })
          break
        case 'delete':
          if (!id) return failure('Account ID is required')
          result = await api('/accounts', { method: 'DELETE', body: { id } })
          break
        case 'get_stats':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/stats`)
          break
        case 'get_logs':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/logs`, { params: { limit, offset } })
          break
        case 'get_activity':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/activity`, { params: { limit, offset } })
          break
        case 'list_friends':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/friends`, { params: { limit, offset, search: typeof data?.search === 'string' ? data.search : undefined } })
          break
        case 'get_setup':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/setup`)
          break
        case 'set_setup':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/setup`, { method: 'PUT', body: data })
          break
        case 'resume_setup':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/setup/resume`, { method: 'POST' })
          break
        case 'cancel_setup':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/setup`, { method: 'DELETE' })
          break
        case 'get_warming':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/nexus`)
          break
        case 'set_warming':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/nexus`, { method: 'POST', body: data })
          break
        case 'remove_warming':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/nexus`, { method: 'DELETE' })
          break
        case 'get_health':
          result = await api('/accounts/health', { params: { id } })
          break
        case 'get_usage':
          result = await api('/accounts/usage', { params: { id } })
          break
        case 'skip_warmup':
          if (!id) return failure('Account ID is required')
          if (data?.confirm !== true) return failure('Tell the user the risk, then call again with data { confirm: true } once they have asked for it')
          result = await api(`/accounts/${id}/skip-warmup`, { method: 'POST' })
          break
        case 'live_session_link':
          if (!id) return failure('Account ID is required')
          result = {
            url: `${new URL(config.baseUrl).origin}/dashboard/accounts/${id}`,
            instructions: 'Open this page and start a Live Session to clear the captcha or login checkpoint.',
          }
          break
        case 'create_shared_link':
          if (!id) return failure('Account ID is required')
          if (data?.confirm !== true) return failure('Tell the user that anyone with the link can control this account for 24 hours, then call again with data { confirm: true } once they have asked for it')
          result = await api(`/accounts/${id}/session-link`, { method: 'POST', body: { replace: data.replace === true } })
          break
        case 'get_shared_link':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/session-link`)
          break
        case 'revoke_shared_link':
          if (!id) return failure('Account ID is required')
          result = await api(`/accounts/${id}/session-link`, { method: 'DELETE' })
          break
      }

      return success(result)
    } catch (e: any) {
      return failure(e.message)
    }
  }

  server.tool('manage_accounts', DESCRIPTION, input, { title: 'Facebook accounts', readOnlyHint: false, destructiveHint: true, openWorldHint: true }, handle)

  server.tool(
    'view_accounts',
    VIEW_DESCRIPTION,
    { action: z.enum(VIEW_ACTIONS).describe('What to look at'), id: input.id, data: input.data, limit: input.limit, offset: input.offset },
    { title: 'Facebook accounts (view)', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    handle,
  )
}
