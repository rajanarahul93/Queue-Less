import { useEffect, useState } from 'react';
import { api, toastError } from '../lib';
import { Badge, Button, Card, Empty, Input, PageHeader, Spinner, Table } from '../ui';

type Ev = { id: number; action: string; actor_type: string; actor_name: string | null; token_code: string | null; from_status: string | null; to_status: string | null; detail: string | null; created_at: number };

function summary(e: Ev) {
  if (!e.detail) return '';
  try {
    const d = JSON.parse(e.detail);
    return Object.entries(d).filter(([k, v]) => v != null && k !== 'settings' && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · ');
  } catch { return ''; }
}

export default function Audit() {
  const [rows, setRows] = useState<Ev[] | null>(null);
  const [filter, setFilter] = useState('');
  const [more, setMore] = useState(true);
  const load = async (before?: number) => {
    try {
      const qs = new URLSearchParams({ limit: '100', ...(before ? { before: String(before) } : {}), ...(filter ? { action: filter } : {}) });
      const r = await api<Ev[]>(`/api/admin/audit?${qs}`);
      setRows((prev) => (before ? [...(prev ?? []), ...r] : r));
      setMore(r.length === 100);
    } catch (e) { toastError(e); }
  };
  useEffect(() => { const t = setTimeout(() => load(), 200); return () => clearTimeout(t); }, [filter]);

  return (
    <>
      <PageHeader title="Audit log" sub="Every queue action, booking, setting change and sign-in, with who did it. Entries cannot be edited."
        actions={<Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter, e.g. token.prioritize" className="w-64" />} />
      <Card pad={false}>
        {!rows ? <Spinner /> : (
          <Table head={['Time', 'Who', 'Action', 'Token', 'Change', 'Details']} empty={!rows.length && <Empty title="No entries" />}>
            {rows.map((e) => (
              <tr key={e.id}>
                <td className="px-3 py-2 whitespace-nowrap text-zinc-500 tabular">{new Date(e.created_at).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                <td className="px-3 py-2">{e.actor_name ?? <Badge>{e.actor_type}</Badge>}</td>
                <td className="px-3 py-2 font-mono text-xs">{e.action}</td>
                <td className="px-3 py-2 font-mono">{e.token_code ?? ''}</td>
                <td className="px-3 py-2 text-xs text-zinc-600 whitespace-nowrap">{e.from_status || e.to_status ? `${e.from_status ?? '∅'} → ${e.to_status ?? '∅'}` : ''}</td>
                <td className="px-3 py-2 text-xs text-zinc-600 max-w-md truncate" title={summary(e)}>{summary(e)}</td>
              </tr>
            ))}
          </Table>
        )}
        {rows && more && <div className="border-t border-zinc-100 p-3 text-center"><Button size="sm" onClick={() => load(rows[rows.length - 1]?.id)}>Load older</Button></div>}
      </Card>
    </>
  );
}
