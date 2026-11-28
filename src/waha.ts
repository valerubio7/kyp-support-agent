export type ResolveLid = (session: string, lid: string) => Promise<{ lid: string; pn: string | null }>;

export interface Waha {
  resolveLid: ResolveLid;
}

export function createWaha({ url, apiKey }: { url: string; apiKey: string }): Waha {
  return {
    async resolveLid(session, lid) {
      const res = await fetch(
        `${url.replace(/\/$/, '')}/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(lid)}`,
        { headers: { 'X-Api-Key': apiKey } },
      );
      if (!res.ok) throw new Error(`WAHA lids respondió ${res.status}`);
      return (await res.json()) as { lid: string; pn: string | null };
    },
  };
}
