import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { api } from '../client.js'
import { failure, success } from './result.js'

const DESCRIPTION = `Read the posts on one of the user's own Facebook accounts and move posts to Facebook's trash. Posts stay in the trash for about 30 days and the user can restore them on Facebook. This tool never deletes permanently, never archives and never empties the trash. To only look at posts already read, use view_posts.

Actions, each with id (the account id):
- read_posts: opens the account and reads its list of posts in the background, month by month, friends-only posts included. Optional data with one of { before }, { after } or { from, to } reads only the months those dates touch: use it whenever the user cares about certain dates. Without dates it reads back to the month the account was opened, which takes about 25 minutes for 5 years of posts. While a read or a deletion runs, campaigns, follow-ups and replies on that account wait: say so before a long one. Returns a job. Call get_job until status is 'done', then list_posts.
- list_posts: the posts from the last finished read, newest first. Optional data { limit (default 50, at most 200), offset }. post_id is the number that identifies a post from one read to the next; url can change. Each post has post_id, posted_at, kind, text, audience, url and can_delete. covers is the range of dates that was read, and uncertain_months are months where Facebook may not have shown every post. Never call the list complete when complete is false, and tell the user about any warning.
- preview_delete: data with exactly one of { post_ids }, { before }, { after }, { from, to } or { all: true }. Returns the exact posts that would be deleted and a preview id. It deletes nothing. It works from the last read, which must be less than 6 hours old and cover the dates: otherwise it asks for a new read with the same dates. Use all only when the user asked for exactly that: to delete every post on the account.
- confirm_delete: data { job_id, confirm: true }, where job_id is the preview id. Moves exactly the previewed posts to the trash in the background. A preview works once and expires after 1 hour.
- get_job: data { job_id }. The status of a read, a preview or a deletion, with a result for each post.
- stop_job: data { job_id }. Stops a read or a deletion. A deletion stops between small groups of posts, so a group that has started is finished first.

Always preview first. Show the user how many posts will be deleted and which ones, what was left out and why, and any warning about an incomplete list or older posts that were not read. Call confirm_delete only after the user agreed to that preview.

Dates are YYYY-MM-DD and match the date Facebook shows for the account. before and after do not include the day itself, from and to do. A life event counts on the day it was added, not the day it is about; event_date is the day it is about.

Profile picture and cover changes are left out of date and all selections, and are deleted only when picked by post_id. Videos sent in Messenger chats can show up in the list too: they have can_delete false and are never deleted. Comments, and posts by other people that tag the account, are not covered.

One run deletes at most 50 posts, in small groups with pauses, and can take 30 minutes or more. When remaining is above 0, tell the user another run is needed: preview again after the first one ends.

Job status: 'preview' waits for confirmation, 'expired' is a preview that was not confirmed in time, 'pending' waits for its turn or for the account to be free, which can take hours when other posts work is ahead, 'running', 'done', 'stopped', 'failed'. message says it in words. Do not poll more than once a minute. Status of each post: 'waiting', 'in_progress', 'trashed', 'not_found' (no longer in the list), 'failed' (not moved, error says why), 'unconfirmed' (Facebook did not show enough to prove the result, so the user should look at the trash on Facebook: never call it deleted), 'skipped'.

Limits: one posts job per account at a time, and per account in 24 hours 10 reads, of which 3 longer than a year, and 6 deletions. The account's Facebook language must be English. If Facebook asks the account to sign in or pass a check, the job fails and says so: tell the user and do not try again until they have signed in through a Live Session.`

const VIEW_DESCRIPTION = `Look at the posts already read from one of the user's own Facebook accounts, and at the status of a read or deletion. Changes nothing and does not open the account. To read the posts again or delete some use manage_posts.

Actions, each with id (the account id):
- list_posts: the posts from the last finished read, newest first. Optional data { limit (default 50, at most 200), offset }. covers is the range of dates that was read, and uncertain_months are months where Facebook may not have shown every post. Never call the list complete when complete is false, and tell the user about any warning.
- get_job: data { job_id }. The status of a read, a preview or a deletion, with a result for each post. Do not poll more than once a minute.`

const READ_FIELDS = new Set(['before', 'after', 'from', 'to'])

export type PostsAction = 'read_posts' | 'list_posts' | 'preview_delete' | 'confirm_delete' | 'get_job' | 'stop_job'

export interface PostsData {
  limit?: number
  offset?: number
  post_ids?: string[]
  before?: string
  after?: string
  from?: string
  to?: string
  all?: boolean
  job_id?: string
  confirm?: boolean
}

export async function runPostsAction(action: PostsAction, id: string, data: PostsData = {}) {
  const path = `/accounts/${id}/posts`
  const { limit, offset, job_id, confirm, ...selection } = data

  switch (action) {
    case 'read_posts':
      if (Object.entries(data).some(([key, value]) => value !== undefined && !READ_FIELDS.has(key))) {
        return failure('read_posts takes only data.before, data.after, or data.from with data.to.')
      }
      return success(await api(path, { method: 'POST', body: selection }))
    case 'list_posts':
      return success(await api(path, { params: { limit: limit ?? 50, offset: offset ?? 0 } }))
    case 'preview_delete':
      if (Object.values(selection).every(value => value === undefined)) {
        return failure('Choose which posts to preview with exactly one of data.post_ids, data.before, data.after, data.from with data.to, or data.all.')
      }
      return success(await api(`${path}/delete`, { method: 'POST', body: selection }))
    case 'confirm_delete':
      if (!job_id) return failure('data.job_id is required. It is the id that preview_delete returned.')
      if (Object.values(selection).some(value => value !== undefined)) {
        return failure('confirm_delete takes only data.job_id and data.confirm. It deletes exactly the posts in that preview.')
      }
      if (confirm !== true) {
        return failure('Show the user the previewed posts first. When they agree, call confirm_delete again with data.confirm set to true.')
      }
      return success(await api(`${path}/jobs/${job_id}/confirm`, { method: 'POST' }))
    case 'get_job':
      if (!job_id) return failure('data.job_id is required')
      return success(await api(`${path}/jobs/${job_id}`))
    case 'stop_job':
      if (!job_id) return failure('data.job_id is required')
      return success(await api(`${path}/jobs/${job_id}/stop`, { method: 'POST' }))
  }
}

export function registerPostsTools(server: McpServer) {
  server.tool(
    'manage_posts',
    DESCRIPTION,
    {
      action: z.enum(['read_posts', 'list_posts', 'preview_delete', 'confirm_delete', 'get_job', 'stop_job']).describe('Action to perform'),
      id: z.guid().describe('Account ID'),
      data: z.object({
        limit: z.number().int().min(1).max(200).optional().describe('list_posts: how many posts to return (default 50)'),
        offset: z.number().int().min(0).optional().describe('list_posts: how many posts to skip'),
        post_ids: z.array(z.string()).optional().describe('preview_delete: post_id values from list_posts'),
        before: z.string().optional().describe('read_posts, preview_delete: posts dated earlier than this day, YYYY-MM-DD'),
        after: z.string().optional().describe('read_posts, preview_delete: posts dated later than this day, YYYY-MM-DD'),
        from: z.string().optional().describe('read_posts, preview_delete: first day of a range, included. Needs to'),
        to: z.string().optional().describe('read_posts, preview_delete: last day of a range, included. Needs from'),
        all: z.boolean().optional().describe('preview_delete: every post. Only when the user asked for exactly that'),
        job_id: z.guid().optional().describe('confirm_delete, get_job, stop_job: the id returned by read_posts or preview_delete'),
        confirm: z.boolean().optional().describe('confirm_delete: true once the user agreed to the previewed posts'),
      }).strict().optional().describe('Fields for the action, listed in the tool description'),
    },
    { title: 'Account posts', readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    async ({ action, id, data }) => {
      try {
        return await runPostsAction(action, id, data)
      } catch (e: any) {
        return failure(e.message)
      }
    },
  )

  server.tool(
    'view_posts',
    VIEW_DESCRIPTION,
    {
      action: z.enum(['list_posts', 'get_job']).describe('What to look at'),
      id: z.guid().describe('Account ID'),
      data: z.object({
        limit: z.number().int().min(1).max(200).optional().describe('list_posts: how many posts to return (default 50)'),
        offset: z.number().int().min(0).optional().describe('list_posts: how many posts to skip'),
        job_id: z.guid().optional().describe('get_job: the id returned by read_posts or preview_delete'),
      }).strict().optional().describe('Fields for the action, listed in the tool description'),
    },
    { title: 'Account posts (view)', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async ({ action, id, data }) => {
      try {
        return await runPostsAction(action, id, data)
      } catch (e: any) {
        return failure(e.message)
      }
    },
  )
}
