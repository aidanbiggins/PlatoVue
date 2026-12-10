import { createContext } from 'react';

/**
 * Names supplied by the page itself (the public landing's example data):
 * when set, they are the names, and nothing is asked of the server. Null
 * everywhere in the app. Its own module, so a screen can check it without
 * the names hook (and a test that stubs the hook still finds it).
 */
export const DemoCandidateNamesContext = createContext<Map<string, string> | null>(null);
