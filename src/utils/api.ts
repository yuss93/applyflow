/**
 * Executes a JSON POST request with a client-side timeout and safe response parsing
 * so loading spinners always stop cleanly and clear error messages are surfaced.
 */
export async function postJsonApi<T>(
  url: string,
  payload: unknown,
  fallbackError: string,
  timeoutMs = 45000
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    let data: Record<string, unknown> | null = null;
    if (contentType.includes('application/json')) {
      try {
        data = (await response.json()) as Record<string, unknown>;
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const serverError =
        data && typeof data.error === 'string' && data.error.trim()
          ? data.error.trim()
          : response.status === 503 || response.status === 502 || response.status === 504
            ? 'The AI service is temporarily unavailable after retries. Please try again in a few seconds.'
            : fallbackError;
      throw new Error(serverError);
    }

    if (!data) {
      throw new Error(fallbackError);
    }

    return data as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('The request timed out while waiting for the AI service. Please try again.');
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new Error(fallbackError);
  } finally {
    window.clearTimeout(timer);
  }
}
