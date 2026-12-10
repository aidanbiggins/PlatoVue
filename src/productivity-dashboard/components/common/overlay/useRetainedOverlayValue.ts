import { useEffect, useRef } from 'react';

export function useRetainedOverlayValue<Value>(value: Value | null): Value | null {
  const previous = useRef(value);
  useEffect(() => {
    if (value !== null) previous.current = value;
  }, [value]);
  return value ?? previous.current;
}
