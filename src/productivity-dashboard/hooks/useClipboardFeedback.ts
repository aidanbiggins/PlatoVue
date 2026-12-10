import { useCallback, useEffect, useRef, useState } from 'react';

export function useClipboardFeedback(resetKey?: unknown) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const versionRef = useRef(0);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    versionRef.current += 1;
    setCopied(false);
    setError(null);
    return () => {
      versionRef.current += 1;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [resetKey]);

  const copy = useCallback(async (text: string): Promise<boolean> => {
    const version = ++versionRef.current;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    setCopied(false);
    setError(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      if (version !== versionRef.current) return false;
      setCopied(true);
      timeoutRef.current = setTimeout(() => setCopied(false), 2500);
      return true;
    } catch {
      if (version === versionRef.current) {
        setError('Your browser could not copy this. Select the text and copy it manually.');
      }
      return false;
    }
  }, []);

  return { copy, copied, error };
}
