import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  extractClientIp,
  getSupabaseServerConfig,
  handleBackupExport,
  handleBackupRestore,
  handleBootstrapAdmin,
  handleChangeOwnPassword,
  handleCreateUser,
  handleDeleteUser,
  handleEnrollManagementSubscribers,
  handleGetAdminContact,
  handleGetBootstrapStatus,
  handleGetFamilyDirectory,
  handleGetManagementSubscribers,
  handleListRamadanPayments,
  handleListReceiptSubmissions,
  handleListRecoveryRequests,
  handleListUsers,
  handleMigrateLocalData,
  handleMutateReceiptSubmission,
  handlePasswordRecoveryRequest,
  handlePhoneRegister,
  handleResolveRecoveryRequest,
  handleRevokeUserSessions,
  handleSaveRamadanPayment,
  handleUpdateOwnProfile,
  handleUpdateUser,
} from './lib/supabaseAdmin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { url, serviceRoleKey } = getSupabaseServerConfig();
    res.status(200).json({
      ok: true,
      supabaseServerReady: Boolean(url && serviceRoleKey),
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const clientIp = extractClientIp(req.headers) || req.ip || 'unknown';
    const result = await handlePhoneRegister(body, clientIp);
    res.status(result.status).json(result.body);
  });

  app.post('/api/auth/recovery-request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const clientIp = extractClientIp(req.headers) || req.ip || 'unknown';
    const result = await handlePasswordRecoveryRequest(body, clientIp);
    res.status(result.status).json(result.body);
  });

  app.get('/api/auth/bootstrap-admin', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleGetBootstrapStatus();
    res.status(result.status).json(result.body);
  });

  app.post('/api/auth/bootstrap-admin', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const clientIp = extractClientIp(req.headers) || req.ip || 'unknown';
    const result = await handleBootstrapAdmin(body, clientIp);
    res.status(result.status).json(result.body);
  });

  app.patch('/api/account/profile', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleUpdateOwnProfile(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/account/change-password', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleChangeOwnPassword(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.get('/api/account/admin-contact', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleGetAdminContact(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.get('/api/account/family-directory', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleGetFamilyDirectory(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.get('/api/account/management-subscribers', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleGetManagementSubscribers(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.post('/api/account/management-subscribers', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleEnrollManagementSubscribers(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.get('/api/account/ramadan-payments', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleListRamadanPayments(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.post('/api/account/ramadan-payments', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleSaveRamadanPayment(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.get('/api/account/receipt-submissions', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleListReceiptSubmissions(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.post('/api/account/receipt-submissions', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleMutateReceiptSubmission(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.get('/api/admin/users', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleListUsers(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/users', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleCreateUser(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.patch('/api/admin/users', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleUpdateUser(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.delete('/api/admin/users', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleDeleteUser(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/sessions', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleRevokeUserSessions(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.get('/api/admin/recovery-requests', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleListRecoveryRequests(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/recovery-requests', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleResolveRecoveryRequest(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/backup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handleBackupExport(req.headers.authorization);
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/restore', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleBackupRestore(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/migrate', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleMigrateLocalData(req.headers.authorization, body);
    res.status(result.status).json(result.body);
  });

  // Prevent any unmatched /api/* methods/paths or /lib/* server modules from falling through to Vite/static files
  app.use('/api', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method or API endpoint not allowed.' });
  });

  app.use('/lib', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Not found.' });
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
