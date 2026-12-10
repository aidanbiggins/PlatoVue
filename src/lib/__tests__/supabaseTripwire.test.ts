const mockCreateClient = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
    createClient: (...args: unknown[]) => mockCreateClient(...args),
}));

const { findUnsafeClientVariables } = require('../../../scripts/check-client-env');

describe('Browser credential boundary', () => {
    const originalEnv = process.env;

    beforeEach(() => {
        jest.resetModules();
        process.env = {
            ...originalEnv,
            REACT_APP_SUPABASE_URL: 'https://example.supabase.co',
            REACT_APP_SUPABASE_ANON_KEY: 'public-anon-key',
        };
        mockCreateClient.mockReturnValue({ kind: 'public-client' });
    });

    afterEach(() => {
        process.env = originalEnv;
        localStorage.clear();
    });

    it('only constructs the public client even when local bypass is enabled', () => {
        process.env.REACT_APP_DEV_BYPASS_AUTH = 'true';
        process.env.REACT_APP_SUPABASE_SERVICE_ROLE_KEY = 'private-test-value';
        localStorage.setItem('dev-auth-bypass', '{}');
        const { supabase, getSupabaseClient } = require('../supabase');
        expect(mockCreateClient).toHaveBeenCalledTimes(1);
        expect(mockCreateClient).toHaveBeenCalledWith(
            'https://example.supabase.co', 'public-anon-key', expect.any(Object),
        );
        expect(getSupabaseClient()).toBe(supabase);
    });

    it('rejects private credentials from frontend environment variables', () => {
        expect(findUnsafeClientVariables({
            REACT_APP_SUPABASE_SERVICE_ROLE_KEY: 'private',
            REACT_APP_OTHER_SECRET: 'private',
            SERVER_SECRET: 'server-only',
            REACT_APP_SUPABASE_ANON_KEY: 'public',
        })).toEqual(['REACT_APP_SUPABASE_SERVICE_ROLE_KEY', 'REACT_APP_OTHER_SECRET']);
    });

    it('rejects the candidate names key and any master key from frontend variables', () => {
        expect(findUnsafeClientVariables({
            REACT_APP_CANDIDATE_NAMES_KEY_V1: 'private',
            REACT_APP_AI_VAULT_MASTER_KEY: 'private',
            CANDIDATE_NAMES_KEY_V1: 'server-only',
            REACT_APP_SUPABASE_URL: 'public',
        })).toEqual(['REACT_APP_CANDIDATE_NAMES_KEY_V1', 'REACT_APP_AI_VAULT_MASTER_KEY']);
    });

    it('recognizes a service-role JWT placed in the public key variable', () => {
        const payload = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64');
        expect(findUnsafeClientVariables({ REACT_APP_SUPABASE_ANON_KEY: 'header.' + payload + '.signature' }))
            .toEqual(['REACT_APP_SUPABASE_ANON_KEY']);
    });

    it('rejects secret-format keys but permits public configuration', () => {
        expect(findUnsafeClientVariables({ REACT_APP_SUPABASE_ANON_KEY: 'sb_secret_example' }))
            .toEqual(['REACT_APP_SUPABASE_ANON_KEY']);
        expect(findUnsafeClientVariables({ REACT_APP_SUPABASE_ANON_KEY: 'sb_publishable_example' }))
            .toEqual([]);
    });
});
