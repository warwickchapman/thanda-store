import { currentUser } from '@/lib/auth/server';
import pool from '@/lib/db';
import { supplierAuthAlerts } from '@/lib/supplier-auth-alerts.mjs';
import { readAllowance } from '@/lib/xero/allowance-snapshot.mjs';

export async function GET() {
  const user = await currentUser();
  if (user?.role !== 'admin' || user.impersonatedBy) return Response.json({ error: 'Admin access required.' }, { status: 403 });
  try {
    const [alerts, xeroUsage] = await Promise.all([supplierAuthAlerts(pool), readAllowance()]);
    return Response.json({ alerts, xeroUsage }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch { return Response.json({ error: 'Authentication alert status is unavailable.' }, { status: 503 }); }
}
