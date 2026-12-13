type Headers = Record<string, string> | undefined;

/** Our authorising file route, asked for with this session's token. */
export function isPrivateFile(url: string | undefined, headers: Headers): url is string {
  return Boolean(headers?.Authorization && url && /\/api\/v1\/files\/[^/?]+\/url/.test(url));
}

/**
 * The short-lived storage link behind a private file (ID photo, payment proof).
 *
 * The phone follows the route's redirect to storage. A browser cannot: after two
 * hops between origins it calls the page `null`, which storage refuses, so every
 * private picture failed here with "could not be loaded". `format=json` hands the
 * link over instead, and one straight request is allowed.
 */
export async function privateFileLink(url: string, headers: Headers): Promise<string> {
  const route = new URL(url);

  route.searchParams.set("format", "json");

  const response = await fetch(route, { headers });

  if (!response.ok) {
    throw new Error(`It could not be opened (error ${response.status}).`);
  }

  return ((await response.json()) as { data: { url: string } }).data.url;
}
