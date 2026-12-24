// The local-AI pipeline against a stand-in Ollama HTTP server (real HTTP, fake model),
// so we can check retrieval, citations, tool use and graceful failure without a GPU.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const VOCAB = ['fasting', 'hours', 'sample', 'report', 'parking', 'insurance', 'blood', 'friday'];
const vec = (t: string) => VOCAB.map((w) => (t.toLowerCase().includes(w) ? 1 : 0.01));
const calls: any[] = [];
let server: http.Server;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const j = body ? JSON.parse(body) : {};
      calls.push({ url: req.url, body: j });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'llama3.2:3b' }, { name: 'nomic-embed-text:latest' }] }));
      if (req.url === '/api/embed') return res.end(JSON.stringify({ embeddings: j.input.map(vec) }));
      if (req.url === '/api/chat') {
        if (j.tools && !j.messages.some((m: any) => m.role === 'tool')) {
          return res.end(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'get_summary', arguments: { from: '2026-01-01', to: '2026-12-31' } } }] } }));
        }
        const last = j.messages[j.messages.length - 1].content as string;
        return res.end(JSON.stringify({ message: { role: 'assistant', content: j.tools ? `Data: ${last}` : `Answer based on [1]` } }));
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.OLLAMA_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('local assistant', () => {
  it('is off by default, then indexes documents, retrieves the right chunk and cites it', async () => {
    const { makeApp } = await import('./helpers.ts');
    const t = await makeApp();
    const ws = await t.workspace();
    const status = (await t.call('GET', '/api/ai/status', undefined, ws.cookie)).json;
    expect(status).toMatchObject({ enabled: false, reachable: true, chatModelReady: true, embedModelReady: true });
    expect((await t.call('POST', '/api/ai/ask', { question: 'hi there', mode: 'docs' }, ws.cookie)).json.code).toBe('ai_disabled');

    const cfg = (await t.call('GET', '/api/admin/config', undefined, ws.cookie)).json;
    await t.call('PUT', '/api/admin/business', { ...cfg.business, settings: { ...cfg.business.settings, aiEnabled: true } }, ws.cookie);
    const doc = await t.call('POST', '/api/ai/documents', { title: 'Lab SOP', text: 'Fasting samples are collected 8–10 am.\n\nParking is behind the building.\n\nReports are ready on Friday.' }, ws.cookie);
    expect(doc.json).toMatchObject({ embedded: true });

    const r = (await t.call('POST', '/api/ai/ask', { question: 'When is fasting sample collection?', mode: 'docs' }, ws.cookie)).json;
    expect(r.sources[0].title).toBe('Lab SOP');
    expect(r.sources[0].excerpt).toContain('Fasting');
    const chat = calls.filter((c) => c.url === '/api/chat').at(-1);
    expect(chat.body.messages[0].content).toContain('ONLY'); // grounded prompt
    await t.app.close();
  });

  it('operations questions go through read-only tools with real numbers', async () => {
    const { makeApp } = await import('./helpers.ts');
    const t = await makeApp();
    const ws = await t.workspace();
    const cfg = (await t.call('GET', '/api/admin/config', undefined, ws.cookie)).json;
    await t.call('PUT', '/api/admin/business', { ...cfg.business, settings: { ...cfg.business.settings, aiEnabled: true } }, ws.cookie);
    for (let i = 0; i < 3; i++) await t.call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie);
    const r = (await t.call('POST', '/api/ai/ask', { question: 'How many customers this year?', mode: 'ops' }, ws.cookie)).json;
    expect(r.toolsUsed[0].tool).toBe('get_summary');
    expect(r.answer).toContain('"total":3');
    const rec = await t.user(ws.cookie, 'receptionist');
    expect((await t.call('POST', '/api/ai/ask', { question: 'How many?', mode: 'ops' }, rec)).status).toBe(403);
    await t.app.close();
  });

  it('rejects unknown tools and bad arguments', async () => {
    const { runTool } = await import('../server/ai.ts');
    const { makeApp } = await import('./helpers.ts');
    const t = await makeApp();
    const ws = await t.workspace();
    const { getBusiness } = await import('../server/queue.ts');
    const biz = getBusiness(t.db, ws.businessId)!;
    expect(() => runTool(t.db, biz, 'delete_everything', {})).toThrow(/Unknown tool/);
    expect(() => runTool(t.db, biz, 'get_summary', { from: "1; DROP TABLE tokens", to: '2026-01-01' })).toThrow();
    await t.app.close();
  });

  it('chunks long text with overlap', async () => {
    const { chunkText } = await import('../server/ai.ts');
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} `.repeat(10)).join('\n\n');
    const chunks = chunkText(text, 500, 100);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.length <= 750)).toBe(true);
  });
});
