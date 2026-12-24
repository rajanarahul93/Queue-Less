import { useState } from 'react';
import { Bot, CheckCircle2, FileText, Trash2, Upload, XCircle } from 'lucide-react';
import { api, post, useAction, useApi } from '../lib';
import { Badge, Button, Card, Empty, Field, Input, PageHeader, Spinner, Tabs, Textarea, Toggle } from '../ui';
import { can, useMe } from './Shell';

type Status = { enabled: boolean; reachable: boolean; url: string; local: boolean; models: string[]; chatModel: string; chatModelReady: boolean; embedModel: string; embedModelReady: boolean };
type Answer = { answer: string; sources?: { n: number; title: string; excerpt: string }[]; toolsUsed?: { tool: string; args: unknown }[] };

const Ok = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <li className="flex items-start gap-2 text-sm">{ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-zinc-400" />}<span>{children}</span></li>
);

export default function Assistant() {
  const { me, reloadMe } = useMe();
  const admin = can(me, 'settings.manage');
  const status = useApi<Status>('/api/ai/status');
  const docs = useApi<{ id: number; title: string; chars: number; chunks: number; embed_model: string | null; created_at: number }[]>('/api/ai/documents');
  const cfg = useApi<any>(admin ? '/api/admin/config' : null);
  const [mode, setMode] = useState<'docs' | 'ops'>('docs');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [doc, setDoc] = useState({ title: '', text: '' });
  const [models, setModels] = useState<{ chat: string; embed: string } | null>(null);
  const { busy, run } = useAction();
  const s = status.data;

  const saveAi = (patch: Record<string, unknown>) => run(async () => {
    const b = cfg.data.business;
    await api('/api/admin/business', { method: 'PUT', body: { name: b.name, category: b.category, address: b.address, phone: b.phone, email: b.email, about: b.about, timezone: b.timezone, logo: b.logo, settings: { ...b.settings, ...patch } } });
    await Promise.all([status.reload(), cfg.reload()]); reloadMe();
  }, 'Assistant settings saved');

  const onFile = async (f?: File) => {
    if (!f) return;
    if (!/\.(txt|md|markdown|csv)$/i.test(f.name)) return alert('Upload plain text or Markdown (.txt, .md). For PDFs or Word files, copy the text and paste it below.');
    setDoc({ title: f.name.replace(/\.\w+$/, ''), text: await f.text() });
  };

  return (
    <>
      <PageHeader title="Local assistant" sub="Optional. Runs on this computer with Ollama — no data leaves your network. QueueLess works fully without it." />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          {!s?.enabled ? (
            <Card><Empty icon={<Bot className="size-8" />} title="The assistant is turned off">{admin ? 'Check the setup on the right, then turn it on.' : 'Ask an admin to enable it.'}</Empty></Card>
          ) : (
            <Card title="Ask">
              {can(me, 'analytics.view') && <div className="mb-3"><Tabs value={mode} onChange={(m) => { setMode(m); setAnswer(null); }} items={[{ value: 'docs', label: 'Our documents' }, { value: 'ops', label: 'Operations data' }]} /></div>}
              <form onSubmit={(e) => { e.preventDefault(); run(async () => setAnswer(await post('/api/ai/ask', { question, mode }))); }} className="flex gap-2">
                <Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={mode === 'docs' ? 'e.g. What is the fasting rule for lipid profile?' : 'e.g. Which hours had the longest waits this week?'} required minLength={2} />
                <Button type="submit" variant="primary" busy={busy}>Ask</Button>
              </form>
              <p className="mt-2 text-xs text-zinc-500">{mode === 'docs' ? 'Answers only from documents uploaded here, with sources. Not medical advice.' : 'Uses read-only report tools. It cannot change the queue, bookings or settings.'}</p>
              {busy && <Spinner label="Thinking… local models can take a while on ordinary computers" />}
              {answer && !busy && (
                <div className="mt-4 rounded-lg bg-zinc-50 p-4">
                  <p className="whitespace-pre-wrap text-sm">{answer.answer}</p>
                  {answer.sources && answer.sources.length > 0 && (
                    <div className="mt-3 space-y-1.5 border-t border-zinc-200 pt-3">
                      <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Sources</p>
                      {answer.sources.map((src) => <details key={src.n} className="text-sm"><summary className="cursor-pointer">[{src.n}] {src.title}</summary><p className="mt-1 whitespace-pre-wrap text-xs text-zinc-600">{src.excerpt}…</p></details>)}
                    </div>
                  )}
                  {answer.toolsUsed && answer.toolsUsed.length > 0 && <p className="mt-3 text-xs text-zinc-500">Data used: {answer.toolsUsed.map((t) => `${t.tool}(${Object.values(t.args as object).join(' → ')})`).join(', ')}</p>}
                </div>
              )}
            </Card>
          )}

          <Card title="Documents" pad={false}>
            {admin && s?.enabled && (
              <form className="space-y-2 border-b border-zinc-100 p-4" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await post('/api/ai/documents', doc); setDoc({ title: '', text: '' }); docs.reload(); return r; }, 'Document added'); }}>
                <div className="flex gap-2">
                  <Input value={doc.title} onChange={(e) => setDoc({ ...doc, title: e.target.value })} placeholder="Title, e.g. Sample collection SOP" required />
                  <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm ring-1 ring-zinc-300 hover:bg-zinc-50"><Upload className="size-4" />File<input type="file" className="hidden" accept=".txt,.md,.markdown,.csv" onChange={(e) => onFile(e.target.files?.[0])} /></label>
                </div>
                <Textarea rows={5} value={doc.text} onChange={(e) => setDoc({ ...doc, text: e.target.value })} placeholder="Paste procedures, FAQs, service descriptions, staff instructions…" required />
                <Button type="submit" busy={busy}>Add document</Button>
              </form>
            )}
            {!docs.data ? <Spinner /> : docs.data.length === 0 ? <Empty icon={<FileText className="size-8" />} title="No documents yet" /> : (
              <ul className="divide-y divide-zinc-100">{docs.data.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span><span className="font-medium">{d.title}</span> <span className="text-zinc-500">· {d.chunks} chunks · {d.embed_model ? 'semantic search' : 'keyword search only'}</span></span>
                  {admin && <Button size="sm" variant="ghost" aria-label="Delete" onClick={() => confirm('Delete this document?') && run(() => api(`/api/ai/documents/${d.id}`, { method: 'DELETE' }).then(docs.reload))}><Trash2 className="size-4" /></Button>}
                </li>
              ))}</ul>
            )}
          </Card>
        </div>

        <Card title="Setup">
          {!s ? <Spinner /> : (
            <div className="space-y-4">
              <ul className="space-y-1.5">
                <Ok ok={s.reachable}>Ollama {s.reachable ? 'is running' : 'not found'} at <code className="text-xs">{s.url}</code></Ok>
                <Ok ok={s.chatModelReady}>Chat model <code className="text-xs">{s.chatModel}</code></Ok>
                <Ok ok={s.embedModelReady}>Embedding model <code className="text-xs">{s.embedModel}</code> (optional, improves search)</Ok>
                {!s.local && <li className="text-sm text-amber-700">Warning: the Ollama address is not on this computer. Document text and questions will be sent there.</li>}
              </ul>
              {(!s.reachable || !s.chatModelReady) && (
                <div className="rounded-lg bg-zinc-50 p-3 text-xs text-zinc-700">
                  <p className="mb-1 font-medium">To set up (one time, needs internet once):</p>
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>Install Ollama from ollama.com</li>
                    <li>Run <code>ollama pull {s.chatModel}</code> (about 2 GB; needs ~4 GB free RAM)</li>
                    <li>Run <code>ollama pull {s.embedModel}</code> (about 300 MB)</li>
                  </ol>
                  <p className="mt-1">On a computer with 8 GB RAM or less, try <code>qwen2.5:1.5b</code> or <code>llama3.2:1b</code>. See docs/AI.md.</p>
                </div>
              )}
              {s.models.length > 0 && <div><p className="mb-1 text-xs text-zinc-500">Installed models</p><div className="flex flex-wrap gap-1">{s.models.map((m) => <Badge key={m}>{m}</Badge>)}</div></div>}
              {admin && cfg.data && (
                <>
                  <Toggle checked={s.enabled} onChange={(v) => saveAi({ aiEnabled: v })} label="Enable assistant" hint="Staff see the Assistant page when on." />
                  <div className="space-y-2">
                    <Field label="Chat model"><Input value={models?.chat ?? s.chatModel} onChange={(e) => setModels({ chat: e.target.value, embed: models?.embed ?? s.embedModel })} /></Field>
                    <Field label="Embedding model"><Input value={models?.embed ?? s.embedModel} onChange={(e) => setModels({ chat: models?.chat ?? s.chatModel, embed: e.target.value })} /></Field>
                    <Button size="sm" disabled={!models} busy={busy} onClick={() => saveAi({ aiChatModel: models!.chat, aiEmbedModel: models!.embed }).then(() => setModels(null))}>Save models</Button>
                  </div>
                </>
              )}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
