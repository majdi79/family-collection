import {
  handleChangeOwnPassword,
  handleEnrollManagementSubscribers,
  handleGetAdminContact,
  handleGetFamilyDirectory,
  handleGetManagementSubscribers,
  handleListRamadanPayments,
  handleListReceiptSubmissions,
  handleMutateReceiptSubmission,
  handleSaveRamadanPayment,
  handleUpdateOwnProfile,
} from '../../lib/supabaseAdmin.js';

interface VercelReq {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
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

function resolveAction(req: VercelReq): string {
  const fromQuery = req.query?.action;
  if (typeof fromQuery === 'string' && fromQuery.trim()) {
    return fromQuery.trim();
  }
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string' && fromQuery[0].trim()) {
    return fromQuery[0].trim();
  }
  if (typeof req.url === 'string') {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const segments = pathname.split('/').filter(Boolean);
      const accountIdx = segments.lastIndexOf('account');
      if (accountIdx >= 0 && segments[accountIdx + 1]) {
        return segments[accountIdx + 1];
      }
    } catch {
      return '';
    }
  }
  return '';
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const action = resolveAction(req);

  if (action === 'profile') {
    if (req.method !== 'PATCH') {
      res.setHeader('Allow', 'PATCH');
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const result = await handleUpdateOwnProfile(req.headers.authorization, parseBody(req.body));
    res.status(result.status).json(result.body);
    return;
  }

  if (action === 'change-password') {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const result = await handleChangeOwnPassword(req.headers.authorization, parseBody(req.body));
    res.status(result.status).json(result.body);
    return;
  }

  if (action === 'admin-contact') {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const result = await handleGetAdminContact(req.headers.authorization);
    res.status(result.status).json(result.body);
    return;
  }

  if (action === 'family-directory') {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const result = await handleGetFamilyDirectory(req.headers.authorization);
    res.status(result.status).json(result.body);
    return;
  }

  if (action === 'management-subscribers') {
    if (req.method === 'GET') {
      const result = await handleGetManagementSubscribers(req.headers.authorization);
      res.status(result.status).json(result.body);
      return;
    }
    if (req.method === 'POST') {
      const result = await handleEnrollManagementSubscribers(
        req.headers.authorization,
        parseBody(req.body)
      );
      res.status(result.status).json(result.body);
      return;
    }
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (action === 'ramadan-payments') {
    if (req.method === 'GET') {
      const result = await handleListRamadanPayments(req.headers.authorization);
      res.status(result.status).json(result.body);
      return;
    }
    if (req.method === 'POST') {
      const result = await handleSaveRamadanPayment(
        req.headers.authorization,
        parseBody(req.body)
      );
      res.status(result.status).json(result.body);
      return;
    }
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (action === 'receipt-submissions') {
    if (req.method === 'GET') {
      const result = await handleListReceiptSubmissions(req.headers.authorization);
      res.status(result.status).json(result.body);
      return;
    }
    if (req.method === 'POST') {
      const result = await handleMutateReceiptSubmission(
        req.headers.authorization,
        parseBody(req.body)
      );
      res.status(result.status).json(result.body);
      return;
    }
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  res.status(404).json({ error: 'Not found.' });
}
