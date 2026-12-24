// Optional local AI via Ollama. Nothing here is required for the queue to work.
// Data only goes to OLLAMA_URL (default: this machine). No external providers.
import { z } from 'zod';
import type { DB } from './db.ts';
import { analytics } from './analytics.ts';
import type { Business } from './queue.ts';
import { parseSettings } from './settings.ts';
import { bad } from './util.ts';

export const OLLAMA_URL = (process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');

async function ollama<T>(path: string, body?: unknown, timeoutMs = 120_000): Promise<T> {
  const res = await fetch(OLLAMA_URL + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Ollama ${path} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<T>;
}

export async function aiStatus(biz: Business) {
  const s = parseSettings(biz.settings);
  try {
    const { models } = await ollama<{ models: { name: string }[] }>('/api/tags', undefined, 1500);
    const names = models.map((m) => m.name);
    const has = (m: string) => names.some((n) => n === m || n === `${m}:latest` || n.split(':')[0] === m);
    return {
      enabled: s.aiEnabled, reachable: true, url: OLLAMA_URL, local: isLocal(OLLAMA_URL), models: names,
      chatModel: s.aiChatModel, chatModelReady: has(s.aiChatModel), embedModel: s.aiEmbedModel, embedModelReady: has(s.aiEmbedModel),
    };
  } catch {
    return { enabled: s.aiEnabled, reachable: false, url: OLLAMA_URL, local: isLocal(OLLAMA_URL), models: [], chatModel: s.aiChatModel, chatModelReady: false, embedModel: s.aiEmbedModel, embedModelReady: false };
  }
}
const isLocal = (u: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(u);

function requireEnabled(biz: Business) {
  const s = parseSettings(biz.settings);
  if (!s.aiEnabled) throw bad('The local assistant is turned off. An admin can enable it in Settings → Assistant.', 'ai_disabled');
  return s;
}

// ---- Documents: chunk, embed, store ---------------------------------------------
export function chunkText(text: string, size = 900, overlap = 150): string[] {
  const clean = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  const paras = clean.split(/\n\n/);
  const chunks: string[] = [];
  let cur = '';
  for (const p of paras) {
    if ((cur + '\n\n' + p).length > size && cur) {
      chunks.push(cur);
      cur = cur.slice(-overlap) + '\n\n' + p;
    } else cur = cur ? cur + '\n\n' + p : p;
    while (cur.length > size * 1.5) { chunks.push(cur.slice(0, size)); cur = cur.slice(size - overlap); }
  }
  if (cur.trim()) chunks.push(cur);
  return chunks;
}

async function embed(model: string, input: string[]) {
  const { embeddings } = await ollama<{ embeddings: number[][] }>('/api/embed', { model, input });
  return embeddings;
}

export async function addDocument(db: DB, biz: Business, title: string, text: string) {
  const s = requireEnabled(biz);
  const chunks = chunkText(text);
  if (!chunks.length) throw bad('The document is empty');
  if (text.length > 2_000_000) throw bad('Document too large (max 2 MB of text)');
  let vectors: number[][] | null = null;
  try { vectors = await embed(s.aiEmbedModel, chunks); } catch { vectors = null; } // keyword search still works
  return db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO documents (business_id, title, chars, embed_model, created_at) VALUES (?,?,?,?,?)')
      .run(biz.id, title, text.length, vectors ? s.aiEmbedModel : null, Date.now()).lastInsertRowid);
    const ins = db.prepare('INSERT INTO doc_chunks (document_id, business_id, seq, text, embedding) VALUES (?,?,?,?,?)');
    chunks.forEach((c, i) => ins.run(id, biz.id, i, c, vectors ? Buffer.from(new Float32Array(vectors[i]).buffer) : null));
    return { id, chunks: chunks.length, embedded: !!vectors };
  })();
}

const cosine = (a: Float32Array, b: number[]) => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na * nb) || 1);
};
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];

// shortcut: brute-force scan of all chunks; fine for a few thousand chunks, use sqlite-vec past that.
export async function retrieve(db: DB, biz: Business, question: string, k = 5) {
  const s = parseSettings(biz.settings);
  const rows = db.prepare(`SELECT c.id, c.text, c.embedding, c.seq, d.title, d.id doc_id FROM doc_chunks c JOIN documents d ON d.id = c.document_id WHERE c.business_id = ?`)
    .all(biz.id) as { id: number; text: string; embedding: Buffer | null; seq: number; title: string; doc_id: number }[];
  if (!rows.length) return [];
  let qv: number[] | null = null;
  if (rows.some((r) => r.embedding)) { try { qv = (await embed(s.aiEmbedModel, [question]))[0]; } catch { qv = null; } }
  const qw = new Set(words(question));
  const scored = rows.map((r) => {
    let score: number;
    if (qv && r.embedding) score = cosine(new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.byteLength / 4), qv);
    else { const w = words(r.text); score = w.length ? w.filter((x) => qw.has(x)).length / Math.sqrt(w.length) : 0; }
    return { ...r, score };
  });
  return scored.filter((r) => r.score > (qv ? 0.3 : 0)).sort((a, b) => b.score - a.score).slice(0, k)
    .map(({ embedding: _e, ...r }) => r);
}

export async function askDocuments(db: DB, biz: Business, question: string) {
  const s = requireEnabled(biz);
  const hits = await retrieve(db, biz, question);
  const sources = hits.map((h, i) => ({ n: i + 1, documentId: h.doc_id, title: h.title, excerpt: h.text.slice(0, 300) }));
  if (!hits.length) return { answer: "I couldn't find this in the business documents.", sources: [] };
  const context = hits.map((h, i) => `[${i + 1}] (${h.title})\n${h.text}`).join('\n\n');
  const r = await ollama<{ message: { content: string } }>('/api/chat', {
    model: s.aiChatModel, stream: false, options: { temperature: 0.1 },
    messages: [
      { role: 'system', content: `You answer staff questions for ${biz.name} using ONLY the numbered excerpts provided. Cite excerpts like [1]. If the excerpts do not contain the answer, reply exactly: "I couldn't find this in the business documents." Never give medical advice or diagnoses.` },
      { role: 'user', content: `Excerpts:\n${context}\n\nQuestion: ${question}` },
    ],
  });
  return { answer: r.message.content.trim(), sources };
}

// ---- Operations assistant: read-only analytics tools only --------------------------
const range = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const TOOLS = {
  get_summary: 'Totals for a date range: customers, served, waiting time, service time, no-shows, abandonment.',
  get_peak_hours: 'Arrivals and average wait by hour of day for a date range.',
  get_service_stats: 'Per service: customers, served, no-shows, average wait and service minutes.',
  get_counter_utilisation: 'Per counter: customers served and utilisation percentage.',
  get_staff_workload: 'Per staff member: customers served and average service minutes.',
  get_daily_series: 'Per day: customers, served, no-shows, cancellations, average wait.',
} as const;
type ToolName = keyof typeof TOOLS;

export function runTool(db: DB, biz: Business, name: string, args: unknown) {
  if (!(name in TOOLS)) throw new Error(`Unknown tool ${name}`);
  const { from, to } = range.parse(args);
  if (from > to) throw new Error('from must be before to');
  const a = analytics(db, biz, from, to);
  const r2 = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)));
  switch (name as ToolName) {
    case 'get_summary': return r2({ ...a.summary, appointments: a.appointments });
    case 'get_peak_hours': return r2(a.byHour.filter((h) => h.arrivals > 0));
    case 'get_service_stats': return r2(a.byService);
    case 'get_counter_utilisation': return r2(a.byCounter);
    case 'get_staff_workload': return r2(a.byStaff);
    case 'get_daily_series': return r2(a.daily.slice(-62));
  }
}

export async function askOperations(db: DB, biz: Business, question: string, today: string) {
  const s = requireEnabled(biz);
  const tools = Object.entries(TOOLS).map(([name, description]) => ({
    type: 'function',
    function: { name, description, parameters: { type: 'object', required: ['from', 'to'], properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } } } },
  }));
  const messages: unknown[] = [
    { role: 'system', content: `You are an operations analyst for ${biz.name}. Today is ${today}. Use the tools to get real numbers; never guess or invent figures. Waiting times are in minutes. If the data is empty, say so. You cannot change anything; if asked to, explain that a staff member must do it in the app.` },
    { role: 'user', content: question },
  ];
  const used: { tool: string; args: unknown }[] = [];
  for (let round = 0; round < 5; round++) {
    const r = await ollama<{ message: { content: string; tool_calls?: { function: { name: string; arguments: unknown } }[] } }>('/api/chat', {
      model: s.aiChatModel, stream: false, tools, messages, options: { temperature: 0 },
    });
    messages.push(r.message);
    if (!r.message.tool_calls?.length) return { answer: r.message.content.trim(), toolsUsed: used };
    for (const call of r.message.tool_calls) {
      let result: unknown;
      try { result = runTool(db, biz, call.function.name, call.function.arguments); } catch (e) { result = { error: (e as Error).message }; }
      used.push({ tool: call.function.name, args: call.function.arguments });
      messages.push({ role: 'tool', content: JSON.stringify(result) });
    }
  }
  return { answer: 'I could not finish answering within the tool-call limit. Try a narrower question.', toolsUsed: used };
}
