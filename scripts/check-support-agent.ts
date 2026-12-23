/**
 * Direct-agent support: ticket logic, webhook signature, fallback, reply contract,
 * and the Node ESM import crash that takes down every /api route with a relative import.
 */
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { handleSupportPost, handleSupportReply, type SupportDeps } from '../lib/support/service';
import { conversationParticipants, decideNotification } from '../lib/security/notifications';
import { supportSignature, supportSignaturesMatch } from '../lib/support/signature';
import {
  evaluateSupportRateLimit,
  readGlobalRateState,
  readUserRateState,
  supportRateLimits,
  type GlobalRateState,
  type UserRateState,
} from '../lib/support/rateLimit';
import { deliverSupportWebhook } from '../lib/support/webhook';
import {
  AGENT_ACK,
  HUMAN_ACK,
  RESOLVED_TEXT,
  sanitizeTicketText,
  supportConversationId,
  threadForDisplay,
  ticketForStore,
  type SupportTicket,
} from '../utils/supportTicket';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

function mockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
    redirect(url: string) {
      this.body = url;
      return this;
    },
  };
}

function mockReq(partial: {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  query?: Record<string, string>;
}) {
  return {
    method: partial.method || 'POST',
    headers: partial.headers || {},
    body: partial.body,
    query: partial.query || {},
  };
}

function memoryDeps(partial: Partial<SupportDeps> = {}) {
  const tickets = new Map<string, SupportTicket>();
  const mirrored: unknown[] = [];
  const notified: unknown[] = [];
  let clock = 1_700_000_000_000;
  let seq = 0;
  const deps: SupportDeps = {
    verifyIdToken: async (token) => {
      if (token !== 'good-token') throw new Error('bad token');
      return { uid: 'user123' };
    },
    loadProfiles: async () => ({ userType: 'user' }),
    loadTicket: async (id) => tickets.get(id) ?? null,
    updateTicket: async (id, mutate) => {
      const next = mutate(tickets.get(id) ?? null);
      if (next.id !== id || next.userId !== id) throw new Error('ticket id mismatch');
      tickets.set(id, next);
      return next;
    },
    deliverWebhook: async () => ({ ok: true, status: 200 }),
    webhookConfigured: () => true,
    resolveAdmin: async () => ({ uid: 'adminABC', hasClaim: true }),
    mirrorHumanThread: async (input) => {
      mirrored.push(input);
    },
    notifyAdmin: async (input) => {
      notified.push(input);
    },
    now: () => {
      clock += 1000;
      return clock;
    },
    newId: (prefix) => `${prefix}_${++seq}`,
    replySecret: () => 'reply-secret',
    consumeSupportQuota: async () => ({ ok: true }),
    consumeReplyQuota: async () => ({ ok: true }),
    ...partial,
  };
  return { deps, tickets, mirrored, notified };
}

async function listen(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return {
    url: `http://127.0.0.1:${address.port}/hook`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

async function checkHelpers() {
  const cleaned = sanitizeTicketText('  <b>Hola</b>\n<script>alert(1)</script>  ');
  assert(cleaned.ok && cleaned.text === 'Hola\nalert(1)', `sanitize kept markup: ${JSON.stringify(cleaned)}`);
  assert(!cleaned.ok || !cleaned.text.includes('<'), 'stored text must not contain tags');
  assert(sanitizeTicketText('   ').ok === false, 'blank text is rejected');
  assert(sanitizeTicketText('x'.repeat(2001)).ok === false, 'over-long text is rejected');

  const stored = ticketForStore({
    id: 'user123',
    userId: 'user123',
    role: 'user',
    messages: [],
    status: 'open',
    category: 'general',
    createdAt: 't',
    updatedAt: 't',
    needsHuman: false,
  });
  assert(!('adminUid' in stored), 'absent optional fields are omitted');

  const conversationId = supportConversationId('user123', 'adminABC');
  assert(conversationId === 'conv_adminABC_user123', `conversation id ${conversationId}`);
  const participants = conversationParticipants(conversationId || '');
  assert(participants?.includes('user123') && participants.includes('adminABC'), 'participants round-trip');
  const decision = decideNotification({
    callerUid: 'user123',
    callerIsAdmin: false,
    template: 'support_requested',
    recipientId: 'adminABC',
    entityId: conversationId,
    recipientIsAdmin: true,
    conversationParticipantIds: participants,
  });
  assert(decision.ok, 'support_requested is accepted for the admin claim');

  const shown = threadForDisplay({
    id: 'user123',
    userId: 'user123',
    role: 'user',
    status: 'needs_human',
    category: 'general',
    needsHuman: true,
    adminUid: 'adminABC',
    humanSince: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:01.000Z',
    messages: [
      { id: 'u', role: 'user', text: 'ayuda', createdAt: '2026-01-01T00:00:00.000Z', source: 'user' },
      { id: 'a', role: 'agent', text: HUMAN_ACK, createdAt: '2026-01-01T00:00:01.000Z', source: 'fallback' },
    ],
  }, [
    { id: 'dup', senderId: 'adminABC', receiverId: 'user123', text: HUMAN_ACK, timestamp: '2026-01-01T00:00:01.000Z' },
    { id: 'admin-reply', senderId: 'adminABC', receiverId: 'user123', text: 'Ya lo vemos', timestamp: '2026-01-01T00:05:00.000Z' },
    { id: 'old', senderId: 'adminABC', receiverId: 'user123', text: 'viejo', timestamp: '2025-01-01T00:00:00.000Z' },
  ]);
  assert(shown.filter((message) => message.text === HUMAN_ACK).length === 1, 'fallback ack is not duplicated');
  assert(shown.some((message) => message.text === 'Ya lo vemos'), 'admin reply from the messages inbox is shown');
  assert(!shown.some((message) => message.text === 'viejo'), 'older inbox messages stay out of this escalation');
}

async function checkHappyPath() {
  let captured: { body: string; signature: string; timestamp: string } | null = null;
  const server = await listen((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      captured = {
        body: Buffer.concat(chunks).toString('utf8'),
        signature: String(req.headers['x-tufix-signature'] || ''),
        timestamp: String(req.headers['x-tufix-timestamp'] || ''),
      };
      res.statusCode = 200;
      res.end('ok');
    });
  });
  try {
    const { deps, tickets } = memoryDeps({
      webhookConfigured: () => true,
      deliverWebhook: (rawBody, timestamp) => deliverSupportWebhook({
        url: server.url,
        secret: 'whsec_test',
        rawBody,
        timestamp,
      }),
    });
    const res = mockRes();
    await handleSupportPost(mockReq({
      headers: { authorization: 'Bearer good-token', origin: 'https://tufix.vercel.app' },
      body: { text: 'La app no abre', role: 'worker', category: 'billing' },
    }) as never, res as never, deps);
    assert(res.statusCode === 200, `happy path status ${res.statusCode}`);
    assert(res.headers['Access-Control-Allow-Origin'] === 'https://tufix.vercel.app', 'cors allows the app origin');
    assert(res.body.fallback === false, 'webhook success is not a fallback');
    assert(res.body.ack === AGENT_ACK, 'immediate ack text');
    assert(res.body.ticket.status === 'open', 'ticket stays open');
    assert(res.body.ticket.role === 'user', 'role is taken from the profile, not the request');
    assert(res.body.ticket.messages.some((message: { text: string }) => message.text === AGENT_ACK), 'ack is stored');
    assert(captured, 'webhook was called');
    const payload = JSON.parse(captured.body);
    assert(payload.v === 1 && payload.event === 'support.ticket.message' && payload.untrusted === true, 'webhook envelope');
    assert(payload.ticketId === 'user123' && payload.userId === 'user123', 'ticket id is the user id');
    assert(payload.message.text === 'La app no abre' && payload.message.role === 'user', 'webhook message is the user text');
    assert(!payload.messages.some((message: { text: string }) => message.text === AGENT_ACK), 'ack is written after the webhook returns');
    const expected = `sha256=${createHmac('sha256', 'whsec_test').update(`${captured.timestamp}.${captured.body}`, 'utf8').digest('hex')}`;
    assert(captured.signature === expected, 'signature is HMAC-SHA256 of timestamp.body');
    assert(supportSignaturesMatch(captured.signature, supportSignature('whsec_test', captured.timestamp, captured.body)), 'verifier accepts the header');
    assert(!supportSignaturesMatch(captured.signature, supportSignature('other', captured.timestamp, captured.body)), 'wrong secret is rejected');

    const reply = mockRes();
    await handleSupportReply(mockReq({
      headers: { authorization: 'Bearer reply-secret' },
      body: { ticketId: 'user123', status: 'resolved' },
    }) as never, reply as never, deps);
    assert(reply.statusCode === 200, `resolve status ${reply.statusCode}`);
    const ticket = tickets.get('user123');
    assert(ticket?.status === 'resolved', 'ticket is resolved');
    assert(ticket?.messages.at(-1)?.text === RESOLVED_TEXT, `resolved text was ${ticket?.messages.at(-1)?.text}`);

    const progress = mockRes();
    await handleSupportReply(mockReq({
      headers: { authorization: 'Bearer reply-secret' },
      body: { ticketId: 'user123', status: 'in_progress', text: 'Estamos revisando el inicio.' },
    }) as never, progress as never, deps);
    assert(progress.statusCode === 200, 'agent reply is accepted');
    assert(tickets.get('user123')?.messages.some((message) => message.text === 'Estamos revisando el inicio.'), 'agent text is appended');
  } finally {
    await server.close();
  }
}

async function checkFallback() {
  const { deps, tickets, mirrored, notified } = memoryDeps({
    webhookConfigured: () => false,
    deliverWebhook: async () => {
      throw new Error('webhook should not be called when it is not configured');
    },
  });
  const res = mockRes();
  await handleSupportPost(mockReq({
    headers: { authorization: 'Bearer good-token' },
    body: { text: '<img src=x onerror=alert(1)>No carga el mapa' },
  }) as never, res as never, deps);
  assert(res.statusCode === 200 && res.body.fallback === true, 'missing webhook falls back');
  assert(res.body.ack === HUMAN_ACK, 'human ack text');
  const ticket = tickets.get('user123');
  assert(ticket?.status === 'needs_human' && ticket.needsHuman, 'ticket is marked needs_human');
  assert(ticket?.messages[0].text === 'No carga el mapa', `tag stripped text was ${ticket?.messages[0].text}`);
  assert(!ticket?.messages[0].text.includes('<'), 'fallback text has no tags');
  assert(ticket?.conversationId === 'conv_adminABC_user123', 'human thread id');
  assert(mirrored.length === 1, 'fallback mirrors into messages');
  assert(notified.length === 1, 'fallback alerts the admin');

  const down = await listen((_req, res) => {
    res.statusCode = 503;
    res.end('exhausted');
  });
  try {
    const failing = memoryDeps({
      deliverWebhook: (rawBody, timestamp) => deliverSupportWebhook({
        url: down.url,
        secret: 'whsec_test',
        rawBody,
        timestamp,
        timeoutMs: 1000,
      }),
    });
    const failed = mockRes();
    await handleSupportPost(mockReq({
      headers: { authorization: 'Bearer good-token' },
      body: { text: 'sigo sin poder entrar' },
    }) as never, failed as never, failing.deps);
    assert(failed.body.fallback === true, 'non-2xx webhook falls back');
    assert(failing.tickets.get('user123')?.status === 'needs_human', 'http failure marks needs_human');
    assert(failing.notified.length === 1, 'http failure alerts the admin');
  } finally {
    await down.close();
  }

  const hung = await listen(() => {
    /* never respond */
  });
  try {
    const slow = memoryDeps({
      deliverWebhook: (rawBody, timestamp) => deliverSupportWebhook({
        url: hung.url,
        secret: 'whsec_test',
        rawBody,
        timestamp,
        timeoutMs: 200,
      }),
    });
    const started = Date.now();
    const timed = mockRes();
    await handleSupportPost(mockReq({
      headers: { authorization: 'Bearer good-token' },
      body: { text: 'se queda cargando' },
    }) as never, timed as never, slow.deps);
    const elapsed = Date.now() - started;
    assert(timed.body.fallback === true, 'timeout falls back');
    assert(slow.tickets.get('user123')?.messages.some((message) => message.text === HUMAN_ACK), 'timeout stores the human ack');
    assert(elapsed < 2000, `timeout took ${elapsed}ms`);
  } finally {
    await hung.close();
  }
}

async function checkReplyGuards() {
  const { deps, tickets } = memoryDeps();
  await handleSupportPost(mockReq({
    headers: { authorization: 'Bearer good-token' },
    body: { text: 'hola' },
  }) as never, mockRes() as never, deps);

  const missing = mockRes();
  await handleSupportPost(mockReq({ body: { text: 'hola' } }) as never, missing as never, deps);
  assert(missing.statusCode === 401, 'missing firebase token is 401');

  const empty = mockRes();
  await handleSupportPost(mockReq({
    headers: { authorization: 'Bearer good-token' },
    body: { text: '   ' },
  }) as never, empty as never, deps);
  assert(empty.statusCode === 400 && empty.body.error === 'empty_message', 'empty message is 400');

  const get = mockRes();
  await handleSupportPost(mockReq({ method: 'GET' }) as never, get as never, deps);
  assert(get.statusCode === 405, 'GET /api/support is 405');

  const evil = mockRes();
  await handleSupportPost(mockReq({
    method: 'GET',
    headers: { origin: 'https://evil.example' },
  }) as never, evil as never, deps);
  assert(!evil.headers['Access-Control-Allow-Origin'], 'unknown origins are not reflected');

  const wrong = mockRes();
  await handleSupportReply(mockReq({
    headers: { authorization: 'Bearer nope' },
    body: { ticketId: 'user123', text: 'no' },
  }) as never, wrong as never, deps);
  assert(wrong.statusCode === 401, 'wrong reply secret is 401');
  assert(!tickets.get('user123')?.messages.some((message) => message.text === 'no'), 'rejected reply is not stored');

  const unconfigured = mockRes();
  await handleSupportReply(mockReq({
    headers: { authorization: 'Bearer reply-secret' },
    body: { ticketId: 'user123', status: 'resolved' },
  }) as never, unconfigured as never, memoryDeps({ replySecret: () => '' }).deps);
  assert(unconfigured.statusCode === 503, 'missing reply secret is 503, not a crash');

  const absent = mockRes();
  await handleSupportReply(mockReq({
    headers: { authorization: 'Bearer reply-secret' },
    body: { ticketId: 'missingUser', text: 'hola' },
  }) as never, absent as never, deps);
  assert(absent.statusCode === 404, 'unknown ticket is 404');
}

function checkSources() {
  const bubble = source('components/shared/AiSupportBubble.tsx');
  const app = source('App.tsx');
  const vite = source('vite.config.ts');
  assert(!bubble.includes('dangerouslySetInnerHTML'), 'support replies are not injected as HTML');
  assert(!bubble.includes('getAiSupportResponse') && !bubble.includes('@google/genai'), 'the bubble does not call Gemini');
  assert(!app.includes('@google/genai'), 'the app shell does not import Gemini');
  assert(!vite.includes('GEMINI_API_KEY') && !vite.includes('VITE_GEMINI'), 'vite no longer inlines the Gemini key');
  assert(!fs.existsSync(path.join(root, 'services/geminiService.ts')), 'the client Gemini service is gone');
  assert(bubble.includes("apiUrl('/api/support')"), 'the bubble posts to /api/support');
  assert(bubble.includes('onSnapshot'), 'the bubble listens to the ticket');

  const rules = source('firestore.rules');
  const block = rules.slice(rules.indexOf('match /supportTickets/'));
  assert(block.includes('allow read: if isOwner(ticketId) && resource.data.userId == request.auth.uid;'), 'users read only their ticket');
  assert(block.includes('allow create, update, delete: if false;'), 'clients cannot write tickets');
  for (const collection of ['supportRateLimits', 'supportGlobalLimits', 'supportReplyLimits']) {
    const start = rules.indexOf(`match /${collection}/`);
    assert(start >= 0, `${collection} rules are missing`);
    assert(rules.slice(start, start + 180).includes('allow read, write: if false;'), `${collection} must be server-only`);
  }
  const apiFiles: string[] = [];
  const walkApi = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walkApi(full);
      else if (entry.name.endsWith('.ts')) apiFiles.push(full);
    }
  };
  walkApi(path.join(root, 'api'));
  assert(apiFiles.length === 12, `expected 12 serverless functions, found ${apiFiles.length}`);
  assert(!fs.existsSync(path.join(root, 'api/support/reply.ts')), 'reply must share the support function');
  assert(source('vercel.json').includes('/api/support?supportAction=reply'), 'reply path must rewrite onto /api/support');
  assert(!source('package.json').includes('@google/genai'), 'unused Gemini package must be removed');

  const spec = /from ['"](\.\.?\/[^'"]+)['"]/g;
  for (const dir of ['api', 'lib']) {
    const files: string[] = [];
    const walk = (current: string) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) files.push(full);
      }
    };
    walk(path.join(root, dir));
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(spec)) {
        assert(match[1].endsWith('.js'), `${path.relative(root, file)} imports ${match[1]} without a .js extension`);
      }
    }
  }
}

async function checkEsmLoad() {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'tufix-esm-'));
  fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.mkdirSync(path.join(fixture, 'lib'));
  fs.writeFileSync(path.join(fixture, 'lib', 'http.js'), 'export function ping(){ return 1 }\n');
  fs.mkdirSync(path.join(fixture, 'api'));
  fs.writeFileSync(path.join(fixture, 'api', 'fail.js'), "import { ping } from '../lib/http';\nexport default ping;\n");
  const failed = spawnSync(process.execPath, ['api/fail.js'], { cwd: fixture, encoding: 'utf8' });
  assert(failed.status !== 0, 'extensionless ESM import should fail');
  assert(failed.stderr.includes('ERR_MODULE_NOT_FOUND'), `expected ERR_MODULE_NOT_FOUND, got ${failed.stderr}`);
  fs.rmSync(fixture, { recursive: true, force: true });

  const require = createRequire(import.meta.url);
  const { nodeFileTrace } = require('@vercel/nft') as {
    nodeFileTrace: (files: string[], opts: Record<string, unknown>) => Promise<{ fileList: Iterable<string>; warnings: Iterable<Error> }>;
  };
  const configFile = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root);
  const traced = await nodeFileTrace([path.join(root, 'api/auth/reset-password.ts')], {
    base: root,
    processCwd: root,
    ts: true,
    readFile(fsPath: string) {
      const text = fs.readFileSync(fsPath);
      if (fsPath.endsWith('.ts') && !fsPath.endsWith('.d.ts')) {
        return ts.transpileModule(text.toString('utf8'), {
          fileName: fsPath,
          compilerOptions: { ...parsed.options, noEmit: false, sourceMap: false },
        }).outputText;
      }
      return text;
    },
  });
  const files = [...traced.fileList].map((file) => file.replaceAll('\\', '/'));
  const warnings = [...traced.warnings].map((warning) => warning.message).join('\n');
  assert(
    files.some((file) => file.endsWith('lib/http.ts') || file.endsWith('lib/http.js')),
    `nft did not trace lib/http.\nfiles: ${files.join('\n')}\nwarnings: ${warnings}`,
  );

  const outDir = path.join(root, '.tmp-api-esm');
  fs.rmSync(outDir, { recursive: true, force: true });
  const compile = (relative: string) => {
    const sourceText = fs.readFileSync(path.join(root, relative), 'utf8');
    const emitted = ts.transpileModule(sourceText, {
      fileName: relative,
      compilerOptions: { ...parsed.options, noEmit: false, sourceMap: false, inlineSourceMap: false },
    }).outputText;
    const destination = path.join(outDir, relative.replace(/\.tsx?$/, '.js'));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, emitted);
  };
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (entry.name.endsWith('.ts')) compile(relative);
    }
  };
  walk('api');
  walk('lib');
  compile('utils/platformFee.ts');
  compile('utils/notificationTemplates.ts');
  compile('utils/supportTicket.ts');

  const handlers: Array<{ file: string; method: string; expect: number }> = [
    { file: 'api/auth/reset-password.js', method: 'GET', expect: 410 },
    { file: 'api/Stripe/create-session.js', method: 'GET', expect: 405 },
    { file: 'api/Stripe/webhook.js', method: 'GET', expect: 405 },
    { file: 'api/admin/approve-payout.js', method: 'GET', expect: 405 },
    { file: 'api/admin/delete-user.js', method: 'GET', expect: 405 },
    { file: 'api/mercadopago/create-preference.js', method: 'GET', expect: 405 },
    { file: 'api/mercadopago/auth-url.js', method: 'POST', expect: 405 },
    { file: 'api/notifications/send.js', method: 'GET', expect: 405 },
    { file: 'api/send-otp.js', method: 'GET', expect: 405 },
    { file: 'api/verify-otp.js', method: 'GET', expect: 405 },
    { file: 'api/support/index.js', method: 'GET', expect: 405 },
  ];
  for (const handler of handlers) {
    const loaded = await import(pathToFileURL(path.join(outDir, handler.file)).href);
    assert(typeof loaded.default === 'function', `${handler.file} has no default handler`);
    const res = mockRes();
    await loaded.default(mockReq({ method: handler.method, query: {} }), res);
    assert(res.statusCode === handler.expect, `${handler.file} ${handler.method} returned ${res.statusCode}, expected ${handler.expect}`);
  }
  const support = await import(pathToFileURL(path.join(outDir, 'api/support/index.js')).href);
  const replyGet = mockRes();
  await support.default(mockReq({ method: 'GET', query: { supportAction: 'reply' } }), replyGet);
  assert(replyGet.statusCode === 405, `rewritten reply GET returned ${replyGet.statusCode}, expected 405`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

function limitedDeps(options: { globalDailyLimit?: number } = {}) {
  const users = new Map<string, UserRateState>();
  let global: GlobalRateState = { dayWindowStart: 0, dayCount: 0 };
  let clock = 1_800_000_000_000;
  let webhookCalls = 0;
  const limits = { ...supportRateLimits({}), ...(options.globalDailyLimit ? { globalDailyLimit: options.globalDailyLimit } : {}) };
  const harness = memoryDeps({
    now: () => clock,
    deliverWebhook: async () => {
      webhookCalls += 1;
      return { ok: true, status: 200 };
    },
    consumeSupportQuota: async ({ uid, text, now }) => {
      const decision = evaluateSupportRateLimit({
        now,
        text,
        user: readUserRateState(users.get(uid) as unknown as Record<string, unknown> | undefined),
        global: readGlobalRateState(global as unknown as Record<string, unknown>),
        limits,
      });
      if (decision.ok === false) return decision;
      users.set(uid, decision.user);
      global = decision.global;
      return { ok: true };
    },
  });
  return {
    ...harness,
    webhookCalls: () => webhookCalls,
    advance: (ms: number) => {
      clock += ms;
    },
    setUid: (uid: string) => {
      harness.deps.verifyIdToken = async (token) => {
        if (token !== 'good-token') throw new Error('bad token');
        return { uid };
      };
    },
  };
}

async function postSupport(deps: ReturnType<typeof memoryDeps>['deps'], text: string) {
  const res = mockRes();
  await handleSupportPost(mockReq({
    headers: { authorization: 'Bearer good-token' },
    body: { text },
  }) as never, res as never, deps);
  return res;
}

async function checkRateLimits() {
  const cooldown = limitedDeps();
  const first = await postSupport(cooldown.deps, 'primer mensaje');
  assert(first.statusCode === 200, `first limited post ${first.statusCode}`);
  cooldown.advance(5_000);
  const burst = await postSupport(cooldown.deps, 'segundo mensaje');
  assert(burst.statusCode === 429, `cooldown should 429, got ${burst.statusCode}`);
  assert(burst.headers['Retry-After'], 'cooldown sets Retry-After');
  assert(cooldown.webhookCalls() === 1, 'cooldown must not fire a second webhook');
  assert(cooldown.notified.length === 0, 'cooldown must not notify the admin');
  assert(cooldown.tickets.get('user123')?.messages.filter((message) => message.role === 'user').length === 1, 'cooldown must not store the second message');

  const duplicate = limitedDeps();
  await postSupport(duplicate.deps, 'Mismo   texto');
  duplicate.advance(30_000);
  const again = await postSupport(duplicate.deps, 'mismo texto');
  assert(again.statusCode === 429, `duplicate should 429, got ${again.statusCode}`);
  assert(duplicate.webhookCalls() === 1, 'duplicate must not fire the webhook');

  const hourly = limitedDeps();
  for (let i = 0; i < 5; i += 1) {
    const res = await postSupport(hourly.deps, `mensaje horario ${i}`);
    assert(res.statusCode === 200, `hourly message ${i} status ${res.statusCode}`);
    hourly.advance(130_000);
  }
  const sixth = await postSupport(hourly.deps, 'mensaje horario 5');
  assert(sixth.statusCode === 429, `sixth hourly message should 429, got ${sixth.statusCode}`);
  assert(hourly.webhookCalls() === 5, 'hourly cap must stop the webhook');

  const daily = limitedDeps();
  for (let i = 0; i < 15; i += 1) {
    const res = await postSupport(daily.deps, `mensaje diario ${i}`);
    assert(res.statusCode === 200, `daily message ${i} status ${res.statusCode}`);
    daily.advance((i + 1) % 5 === 0 ? 3_700_000 : 130_000);
  }
  const sixteenth = await postSupport(daily.deps, 'mensaje diario 15');
  assert(sixteenth.statusCode === 429, `daily cap should 429, got ${sixteenth.statusCode}`);
  assert(daily.webhookCalls() === 15, 'daily cap must stop the webhook');

  const global = limitedDeps({ globalDailyLimit: 1 });
  const globalFirst = await postSupport(global.deps, 'usuario uno');
  assert(globalFirst.statusCode === 200, 'first global message is accepted');
  global.setUid('user456');
  global.advance(130_000);
  const globalSecond = await postSupport(global.deps, 'usuario dos');
  assert(globalSecond.statusCode === 429, `global cap should 429, got ${globalSecond.statusCode}`);
  assert(global.webhookCalls() === 1, 'global cap must stop the webhook');
  assert(global.notified.length === 0, 'global cap must not escalate to admin');

  const broken = memoryDeps({
    consumeSupportQuota: async () => {
      throw new Error('firestore unavailable');
    },
    deliverWebhook: async () => {
      throw new Error('webhook must not run when the limiter fails');
    },
  });
  const failed = await postSupport(broken.deps, 'no debe salir');
  assert(failed.statusCode === 503, `limiter failure should 503, got ${failed.statusCode}`);
  assert(broken.tickets.size === 0, 'limiter failure must not write a ticket');
  assert(broken.notified.length === 0, 'limiter failure must not notify the admin');

  const huge = mockRes();
  await handleSupportPost(mockReq({
    headers: { authorization: 'Bearer good-token', 'content-length': '9000' },
    body: { text: 'hola' },
  }) as never, huge as never, memoryDeps().deps);
  assert(huge.statusCode === 413, `oversized body should 413, got ${huge.statusCode}`);

  const foreign = mockRes();
  await handleSupportPost(mockReq({
    headers: { authorization: 'Bearer good-token', origin: 'https://evil.example' },
    body: { text: 'hola' },
  }) as never, foreign as never, memoryDeps().deps);
  assert(foreign.statusCode === 403, `foreign origin should 403, got ${foreign.statusCode}`);
}

async function main() {
  await checkHelpers();
  await checkHappyPath();
  await checkFallback();
  await checkReplyGuards();
  await checkRateLimits();
  checkSources();
  await checkEsmLoad();
  console.log('support agent checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
