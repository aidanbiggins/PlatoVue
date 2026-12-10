// The phone home's screens and their addresses. Kept apart from the screens
// themselves so the layout can name and link them without loading them.
//
//   /                       Today
//   /?section=candidates    with &list=offer|stuck|offers|parked
//   /?section=people
//   /?section=roles         with &roles=all for every open role

export type PhoneSection = 'today' | 'candidates' | 'people' | 'roles';
export type CandidateList = 'offer' | 'stuck' | 'offers' | 'parked';
export type RolesView = 'attention' | 'all';

export const PHONE_SECTIONS: PhoneSection[] = ['today', 'candidates', 'people', 'roles'];
export const CANDIDATE_LISTS: CandidateList[] = ['offer', 'stuck', 'offers', 'parked'];

export const PHONE_SECTION_TITLE: Record<PhoneSection, string> = { today: 'Today', candidates: 'Candidates', people: 'People', roles: 'Roles' };

/** The phone screen a URL names; Today when it names none. */
export function phoneSectionOf(search: string): PhoneSection {
  const value = new URLSearchParams(search).get('section');
  return PHONE_SECTIONS.includes(value as PhoneSection) ? (value as PhoneSection) : 'today';
}

/** The candidate list a URL names; Close to offer when it names none. */
export function candidateListOf(search: string): CandidateList {
  const value = new URLSearchParams(search).get('list');
  return CANDIDATE_LISTS.includes(value as CandidateList) ? (value as CandidateList) : 'offer';
}

/** The roles a URL asks for; those needing attention when it asks for none. */
export function rolesViewOf(search: string): RolesView {
  return new URLSearchParams(search).get('roles') === 'all' ? 'all' : 'attention';
}

/** The query for a phone screen, keeping the given parameters (the master filters). */
export function phoneSectionSearch(search: string, section: PhoneSection, options: { list?: CandidateList; roles?: RolesView } = {}): string {
  const next = new URLSearchParams(search);
  if (section === 'today') next.delete('section'); else next.set('section', section);
  if (section === 'candidates' && options.list) next.set('list', options.list); else next.delete('list');
  if (section === 'roles' && options.roles === 'all') next.set('roles', 'all'); else next.delete('roles');
  const text = next.toString();
  return text ? `?${text}` : '';
}
