import { createClient, SupabaseClient, SupabaseClientOptions } from '@supabase/supabase-js';

const supabaseUrl = process.env.REACT_APP_SUPABASE_URL;
const supabaseAnonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;

const noOpLock = async <Result>(
    name: string,
    acquireTimeout: number,
    operation: () => Promise<Result>
): Promise<Result> => operation();

export const supabase = (supabaseUrl && supabaseAnonKey)
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
            autoRefreshToken: true,
            persistSession: true,
            detectSessionInUrl: true,
            flowType: 'implicit',
            storageKey: 'plato-vue-auth',
            lock: noOpLock,
        }
    } as SupabaseClientOptions<'public'>)
    : null;

export function getSupabaseClient(): SupabaseClient | null {
    return supabase;
}
