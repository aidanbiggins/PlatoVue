export async function boundedQuery<Result>(
  query: PromiseLike<Result> & { abortSignal?: (signal: AbortSignal) => PromiseLike<Result> },
  label: string,
  timeoutMs = 30000,
): Promise<Result> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = query.abortSignal ? query.abortSignal(controller.signal) : query;
    const deadline = new Promise<never>((resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`${label} timed out. Please check your connection and try again.`));
      }, timeoutMs);
    });
    return await Promise.race([request, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
