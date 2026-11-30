declare const process: { env: Record<string, string | undefined> };

interface ApiRequest {
  method?: string;
}

interface ApiResponse {
  setHeader(name: string, value: string): void;
  status(code: number): { json(body: unknown): void };
}

interface RawIceServer {
  urls?: string | string[];
  username?: string;
  credential?: string;
}

interface CloudflareIceResponse {
  iceServers?: RawIceServer | RawIceServer[];
}

const DEFAULT_TTL_SEC = 43200; // 12 hours

function extractTurnServers(raw: RawIceServer | RawIceServer[] | undefined) {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const turnServers: { urls: string[]; username?: string; credential?: string }[] = [];

  for (const entry of list) {
    if (!entry?.urls) continue;
    const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls]).filter(
      (u): u is string => typeof u === 'string' && /^turns?:/i.test(u)
    );
    if (urls.length === 0) continue;

    turnServers.push({
      urls,
      ...(entry.username ? { username: entry.username } : {}),
      ...(entry.credential ? { credential: entry.credential } : {}),
    });
  }

  return turnServers;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  if (req.method && req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const keyId = (process.env.CF_TURN_KEY_ID || process.env.CLOUDFLARE_TURN_KEY_ID || '').trim();
  const apiToken = (process.env.CF_TURN_API_TOKEN || process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim();

  if (!keyId || !apiToken) {
    res.status(200).json({ configured: false, turnServers: [], ttl: 0 });
    return;
  }

  try {
    const cfRes = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: DEFAULT_TTL_SEC }),
      }
    );

    if (!cfRes.ok) {
      res.status(502).json({
        configured: true,
        turnServers: [],
        error: `Cloudflare TURN API returned ${cfRes.status}`,
      });
      return;
    }

    const payload = (await cfRes.json()) as CloudflareIceResponse;
    const turnServers = extractTurnServers(payload.iceServers);

    res.status(200).json({
      configured: true,
      turnServers,
      ttl: DEFAULT_TTL_SEC,
    });
  } catch (err) {
    res.status(502).json({
      configured: true,
      turnServers: [],
      error: err instanceof Error ? err.message : 'Failed to fetch TURN credentials',
    });
  }
}
