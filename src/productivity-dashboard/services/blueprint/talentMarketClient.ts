/**
 * The browser half of the talent market pilot: asks api/talent-market.mjs
 * for one role and place, as the signed-in user. The server holds the keys
 * and the cache; this only carries the user's token and reads the answer.
 */

import { getSupabaseClient } from '../../../lib/supabase';

export interface MarketChoice { code: string; name: string }

export interface TalentMarketAnswer {
  occupation: (MarketChoice & { how: 'picked' | 'saved' | 'listed' | 'closest'; options: MarketChoice[] }) | null;
  place: { office: string | null; code: string | null; name: string | null; how: 'picked' | 'saved' | 'named' | 'remote' | null; options: MarketChoice[] };
  bls:
    | { status: 'ready'; year: number | null; national: { employment: number | null; medianWage: number | null }; area: { employment: number | null; medianWage: number | null; locationQuotient: number | null } | null; placeIsNational: boolean; fetchedAt: string; stale?: boolean }
    | { status: 'no_occupation' | 'error'; reason?: string; placeIsNational?: boolean };
  pdl:
    | { status: 'ready'; title: string; where: string; total: number; fetchedAt: string; stale?: boolean }
    | { status: 'not_configured' | 'not_enabled' | 'cap_reached' | 'members_only' | 'no_title' | 'no_occupation' | 'error'; title?: string; where?: string; reason?: string };
  sources: { onet: string };
}

export interface TalentMarketRequest {
  organizationId: string;
  title: string | null;
  office: string | null;
  areaCode?: string | null;
  socCode?: string | null;
  save?: boolean;
}

export class TalentMarketUnavailable extends Error {}

export async function fetchTalentMarket(req: TalentMarketRequest, signal?: AbortSignal): Promise<TalentMarketAnswer> {
  const client = getSupabaseClient();
  const token = client ? (await client.auth.getSession()).data.session?.access_token : null;
  if (!token) throw new TalentMarketUnavailable('Sign in to a workspace to see the market.');
  let res: Response;
  try {
    res = await fetch('/api/talent-market', {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ organization_id: req.organizationId, title: req.title, office: req.office, area_code: req.areaCode ?? undefined, soc_code: req.socCode ?? undefined, save: req.save === true }),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new TalentMarketUnavailable('The market figures could not be reached.');
  }
  if (!res.ok) throw new TalentMarketUnavailable(res.status === 403 ? 'Only members of this workspace can see its market figures.' : 'The market figures could not be reached.');
  return res.json();
}
