export function normalizeEndpoint(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, "");
}

export function fetchBudgets(endpoint: string, apiKey: string, fetchApi: typeof fetch): Promise<Response> {
  return fetchApi(`${normalizeEndpoint(endpoint)}/api/v1/llm-router/me/usage`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
}
