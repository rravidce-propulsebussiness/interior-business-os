'use client';
import { useEffect, useState } from 'react';
type Pending = {
  id: string;
  name: string;
  phone: string;
  location: string;
  review: boolean;
};
type Phone = Window & {
  businessPendingLeads?: (owner: string) => Promise<{ items?: Pending[] }>;
};
export function PendingLeads({ owner }: { owner: string }) {
  const [items, setItems] = useState<Pending[]>([]);
  useEffect(() => {
    const load = (window as Phone).businessPendingLeads;
    if (!load) return;
    let active = true;
    let request = 0;
    function refresh() {
      const seq = ++request;
      void load?.(owner)
        .then((r) => {
          if (active && request === seq) setItems(r.items ?? []);
        })
        .catch(() => {});
    }
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 15000);
    window.addEventListener('business-lead-saved', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('business-lead-saved', refresh);
    };
  }, [owner]);
  if (!items.length) return null;
  return (
    <details open className="phone-lead-list">
      <summary>Saved on this phone ({items.length})</summary>
      {items.map((item) => (
        <div key={item.id}>
          <strong>{item.name}</strong>
          <span>{[item.phone, item.location].filter(Boolean).join(' · ')}</span>
          <small>
            {item.review ? 'Review pending changes' : 'Waiting to sync'}
          </small>
        </div>
      ))}
    </details>
  );
}
