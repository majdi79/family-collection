import { getSupabaseServerConfig } from '../lib/supabaseAdmin.ts';

interface VercelReq {
  method?: string;
}

interface VercelRes {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (body: unknown) => void };
}

export default function handler(req: VercelReq, res: VercelRes): void {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const { url, serviceRoleKey } = getSupabaseServerConfig();
  res.status(200).json({
    ok: true,
    supabaseServerReady: Boolean(url && serviceRoleKey),
  });
}
