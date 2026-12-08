import {
  handleCreateUser,
  handleDeleteUser,
  handleListUsers,
  handleUpdateUser,
} from '../../lib/supabaseAdmin.ts';

interface VercelReq {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelRes {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (body: unknown) => void };
}

function parseBody(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const authHeader = req.headers.authorization;

  if (req.method === 'GET') {
    const result = await handleListUsers(authHeader);
    res.status(result.status).json(result.body);
    return;
  }

  if (req.method === 'POST') {
    const result = await handleCreateUser(authHeader, parseBody(req.body));
    res.status(result.status).json(result.body);
    return;
  }

  if (req.method === 'PATCH') {
    const result = await handleUpdateUser(authHeader, parseBody(req.body));
    res.status(result.status).json(result.body);
    return;
  }

  if (req.method === 'DELETE') {
    const result = await handleDeleteUser(authHeader, parseBody(req.body));
    res.status(result.status).json(result.body);
    return;
  }

  res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
  res.status(405).json({ error: 'Method not allowed' });
}
