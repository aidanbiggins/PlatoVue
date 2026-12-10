// /v3/job_posts → the v1 /job_posts row processJobPosts reads: job_id,
// external, internal, live, first_published_at.

import type { V3Session } from '../greenhouseV3.ts';
import { asV1Page, walkV3, type V1ShapedPage } from './common.ts';

export interface V3JobPost {
  id: number;
  job_id?: number | null;
  title?: string | null;
  internal?: boolean | null;
  live?: boolean | null;
  active?: boolean | null;
  first_published_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface V1JobPost {
  id: number;
  job_id: number | null;
  title: string | null;
  internal: boolean;
  external: boolean;
  live: boolean;
  active: boolean;
  first_published_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/**
 * v3 drops v1's `external` flag; a post is on exactly one board, internal or
 * external, so external = (internal === false). A post with no internal flag
 * at all is neither (it is not counted as posted anywhere).
 */
export function jobPostToV1(post: V3JobPost): V1JobPost {
  return {
    id: post.id,
    job_id: post.job_id ?? null,
    title: post.title ?? null,
    internal: post.internal === true,
    external: post.internal === false,
    live: post.live === true,
    active: post.active !== false,
    first_published_at: post.first_published_at ?? null,
    created_at: post.created_at ?? null,
    updated_at: post.updated_at ?? null,
  };
}

/**
 * The live, active posts (same filters as v1: live=true&active=true), as v1
 * pages. Pulled in full every pass, as today: the reconcile needs the whole
 * live set to clear posts that came down. The `fields` list keeps post HTML
 * and application questions out of the response.
 */
export async function* fetchV3LiveJobPostPages(session: V3Session): AsyncGenerator<V1ShapedPage<V1JobPost>> {
  const fields = 'id,job_id,title,internal,live,active,first_published_at,created_at,updated_at';
  for await (const page of walkV3<V3JobPost>(session, '/v3/job_posts', {}, { live: true, active: true, fields })) {
    yield asV1Page(page, page.rows.map(jobPostToV1));
  }
}
