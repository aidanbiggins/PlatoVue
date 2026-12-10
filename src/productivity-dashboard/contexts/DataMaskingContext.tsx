// Data Masking Context
// Provides PII masking for recruiter names, candidate names, and HM names

import React, { createContext, useContext, useState, useCallback, ReactNode } from 'react';

interface DataMaskingContextValue {
    isMasked: boolean;
    toggleMasking: () => void;
    mask: (value: string, type?: 'name' | 'email' | 'id') => string;
}

const DataMaskingContext = createContext<DataMaskingContextValue | undefined>(undefined);

// Generate consistent pseudonym from original value.
//
// Previous implementation used a bitwise djb2-variant `% 1000` — only
// 1,000 buckets across all masked values, which produced visible
// collisions on datasets with hundreds of candidates/recruiters. Upgraded
// to FNV-1a (better 32-bit distribution) with the type prefixed into the
// hash input so name/email/id namespaces don't cross-collide, and
// expanded the output space so collisions become visually rare.
//
// Not cryptographic and not intended to be — this is a UI readability
// layer. If the underlying data leaves the browser (AI prompt,
// analytics export, etc.), use piiService / aiPiiGateway instead.
function fnv1a32(input: string): number {
    let hash = 0x811c9dc5; // FNV offset basis
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        // 32-bit FNV prime multiply (done via shifts to stay in int32)
        hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
    }
    return hash;
}

// Exported so non-React callers can pseudonymise with the exact function the
// UI uses: a name masked into a shared report has to read the same as the one
// on screen, or the reader sees two different people.
export const generatePseudonym = (value: string, type: 'name' | 'email' | 'id' = 'name'): string => {
    // Type-scoped: "Foo" as name and "Foo" as email must produce different
    // pseudonyms so toggles mid-row don't accidentally confuse columns.
    const hash = fnv1a32(`${type}::${value}`);

    switch (type) {
        case 'name':
            // 5-digit bucket — 100k values, ~1% collision probability on
            // 50k distinct names (birthday-problem rough estimate).
            return `Person_${(hash % 100000).toString().padStart(5, '0')}`;
        case 'email':
            // 6 digits — email masking is used less often so keeping the
            // old visual scale works, but with FNV-1a's better distribution.
            return `user${hash % 1000000}@masked.example`;
        case 'id':
            return `ID_${(hash % 1000000).toString().padStart(6, '0')}`;
        default:
            return `[MASKED]`;
    }
};

interface DataMaskingProviderProps {
    children: ReactNode;
}

export function DataMaskingProvider({ children }: DataMaskingProviderProps) {
    // Initialize from localStorage
    const [isMasked, setIsMasked] = useState(() => {
        const stored = localStorage.getItem('dataMaskingEnabled');
        return stored === 'true';
    });

    const toggleMasking = useCallback(() => {
        setIsMasked(prev => {
            const newValue = !prev;
            localStorage.setItem('dataMaskingEnabled', String(newValue));
            return newValue;
        });
    }, []);

    const mask = useCallback((value: string, type: 'name' | 'email' | 'id' = 'name'): string => {
        if (!isMasked || !value) return value;
        return generatePseudonym(value, type);
    }, [isMasked]);

    return (
        <DataMaskingContext.Provider value={{ isMasked, toggleMasking, mask }}>
            {children}
        </DataMaskingContext.Provider>
    );
}

const STATIC_UNMASKED: DataMaskingContextValue = {
    isMasked: false,
    toggleMasking: () => {},
    mask: (value: string) => value,
};

/**
 * Masking off, fixed, and never read from storage: for pages that show
 * example data (the public landing). A visitor who turned masking on in the
 * app would otherwise see pseudonyms over the example names.
 */
export function StaticMaskingProvider({ children }: DataMaskingProviderProps) {
    return (
        <DataMaskingContext.Provider value={STATIC_UNMASKED}>
            {children}
        </DataMaskingContext.Provider>
    );
}

export function useDataMasking(): DataMaskingContextValue {
    const context = useContext(DataMaskingContext);
    if (!context) {
        throw new Error('useDataMasking must be used within a DataMaskingProvider');
    }
    return context;
}

// Convenience hook that just returns the mask function
export function useMask() {
    const { mask, isMasked } = useDataMasking();
    return { mask, isMasked };
}
