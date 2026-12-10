/**
 * The Recruiter page's address picks the person: /diagnose/recruiter/<id>
 * is that recruiter's 1:1, the bare /diagnose/recruiter is the whole team.
 * Landing on the team address, by a link or by Back, lets go of the person
 * picked before, so a step back from a recruiter to the team stays on the
 * team. (The shell used to rewrite the team address to the person still
 * picked, and Back bounced forward to them.) Every in-app pick goes through
 * the address, recruiterPath(id); an old ?id= link is rewritten to that one
 * shape, keeping the rest of its query.
 *
 * `datasetEpoch`: loading an org resets the dashboard, and the pick with it,
 * after this first ran, so an opened or shared /diagnose/recruiter/<id>
 * address is read again once the data is in.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { parseUrl } from '../../../routes';
import { recruiterPath } from '../../../routes/entityPaths';

export function useRecruiterAddress(
  selectedRecruiterId: string | null,
  selectRecruiter: (recruiterId: string | null) => void,
  datasetEpoch: number,
): void {
  const location = useLocation();
  const navigate = useNavigate();
  // The pick as this render saw it: letting go of nobody dispatches nothing.
  const picked = useRef(selectedRecruiterId);
  picked.current = selectedRecruiterId;

  useEffect(() => {
    const { tab, recruiterId } = parseUrl(location.pathname, location.search);
    if (tab !== 'recruiter') return;
    if (!recruiterId) {
      if (picked.current) selectRecruiter(null);
      return;
    }
    selectRecruiter(recruiterId);
    if (/\/diagnose\/recruiter\/[^/]+$/.test(location.pathname)) return;
    const params = new URLSearchParams(location.search);
    params.delete('id');
    const rest = params.toString();
    navigate(`${recruiterPath(recruiterId)}${rest ? `?${rest}` : ''}`, { replace: true });
  }, [location.pathname, location.search, selectRecruiter, navigate, datasetEpoch]);
}
