'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useStoreSession } from './store-session';
import { XeroUsageBanner, XeroUsageContext, type XeroObservation } from './admin/xero-usage';

type Alert = { source_id: string; opened_at: string; email_failed: number; email_accepted: number; email_pending: number };

export function AdminAlerts({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user } = useStoreSession();
  const isAdmin = user?.role === 'admin' && !user.impersonatedBy;
  // A missing reading (null) can fall back to Settings. Lost access (undefined) cannot.
  const [usage, setUsage] = useState<XeroObservation | null | undefined>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    async function load() {
      if (loading || controller.signal.aborted) return;
      loading = true;
      clearTimeout(timer);
      try {
        const response = await fetch('/api/admin/supplier-auth-alerts', { cache: 'no-store', signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 403 || response.status === 401) { setAlerts([]); setUsage(undefined); setUnavailable(false); return; }
        if (!response.ok) throw new Error('Unavailable');
        const data = await response.json();
        if (controller.signal.aborted) return;
        setAlerts(data.alerts);
        setUsage(data.xeroUsage ?? null);
        setUnavailable(false);
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      } finally {
        loading = false;
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void load(), 60_000);
    }
    function focus() { if (document.visibilityState === 'visible') void load(); }
    void load();
    window.addEventListener('focus', focus);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('focus', focus); };
  }, [isAdmin, pathname]);
  return <XeroUsageContext.Provider value={isAdmin ? usage : undefined}>
    {isAdmin && usage && pathname !== '/admin/settings' && <XeroUsageBanner observation={usage} unavailable={unavailable} />}
    {isAdmin && alerts.length > 0 && <aside role="alert" aria-label="Supplier authentication alert" className="border-b border-red-300 bg-red-50 px-4 py-3 text-sm text-red-950">
      <div className="mx-auto max-w-7xl space-y-1">
        {alerts.map(alert => <p key={alert.source_id}><strong>{alert.source_id === 'renogy' ? 'Renogy' : 'Supplier'} login needs attention.</strong> Supplier stock updates cannot continue. Ask the Store maintainer to check the partner login and catalogue refresh. {alert.email_failed > 0 ? 'Email alert delivery also needs attention.' : alert.email_pending > 0 || !alert.email_accepted ? 'Administrator emails are pending, limited to one per address per day.' : 'Administrator email alerts have been accepted.'}</p>)}
        <Link href="/admin/data-health" className="inline-block font-semibold underline">Review data health</Link>
        {unavailable && <p className="text-xs">The latest alert status could not be checked. The last known alert remains visible.</p>}
      </div>
    </aside>}
    {children}
  </XeroUsageContext.Provider>;
}
