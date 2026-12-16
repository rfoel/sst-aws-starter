// The whole API is one Lambda behind API Gateway's $default route, with Hono doing the routing.
//
//   POST   /login/code  {email}        emails a 6-digit code
//   POST   /login       {email, code}  → {token}; send it as "Authorization: Bearer <token>"
//   POST   /logout
//   GET    /me                         → {email} | 401
//   GET    /notes                      → {notes}
//   POST   /notes       {text}         → {note}
//   DELETE /notes/:id
import { handle } from '@hono/aws-lambda';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { get, increment, now, put, query, remove } from './db';
import { sendLoginCode } from './email';

type Session = { email: string };
type Code = { code: string; createdAt: number };
type Note = { id: string; text: string; createdAt: number };

const app = new Hono<{ Variables: { email: string } }>();

const fail = (status: 400 | 401 | 404 | 429, error: string) => new HTTPException(status, { res: Response.json({ error }, { status }) });

async function body(c: { req: { json: () => Promise<unknown> } }) {
  const data = await c.req.json().catch(() => null);
  if (!data || typeof data !== 'object') throw fail(400, 'bad-json');
  return data as Record<string, unknown>;
}

function readEmail(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw fail(400, 'bad-email');
  return email;
}

app.post('/login/code', async (c) => {
  const email = readEmail((await body(c)).email);
  const pending = await get<Code>(`CODE#${email}`, 'CODE');
  if (pending && now() - pending.createdAt < 60) throw fail(429, 'wait-to-resend');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await put({ pk: `CODE#${email}`, sk: 'CODE', code, createdAt: now(), attempts: 0, expiresAt: now() + 600 });
  await sendLoginCode(email, code);
  return c.json({ ok: true });
});

app.post('/login', async (c) => {
  const data = await body(c);
  const email = readEmail(data.email);
  const pending = await get<Code>(`CODE#${email}`, 'CODE');
  if (!pending) throw fail(400, 'no-code');
  // 5 wrong guesses and the code is gone: guessing 1 in a million that way isn't worth it
  if ((await increment(`CODE#${email}`, 'CODE', 'attempts')) > 5) {
    await remove(`CODE#${email}`, 'CODE');
    throw fail(429, 'too-many-attempts');
  }
  const given = Buffer.from(String(data.code ?? '').trim());
  const expected = Buffer.from(pending.code);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw fail(400, 'wrong-code');

  await remove(`CODE#${email}`, 'CODE');
  const token = randomBytes(32).toString('base64url');
  await put({ pk: `SESSION#${token}`, sk: 'SESSION', email, expiresAt: now() + 30 * 86400 });
  return c.json({ token });
});

// CORS preflight: the $default route sends OPTIONS here too. API Gateway adds the CORS headers (sst.config.ts).
app.options('*', (c) => c.body(null, 204));

// Everything below needs a session
const token = (header?: string) => (header?.startsWith('Bearer ') ? header.slice(7) : '');

app.use('*', async (c, next) => {
  const t = token(c.req.header('authorization'));
  const session = t ? await get<Session>(`SESSION#${t}`, 'SESSION') : undefined;
  if (!session) throw fail(401, 'need-login');
  c.set('email', session.email);
  await next();
});

app.post('/logout', async (c) => {
  await remove(`SESSION#${token(c.req.header('authorization'))}`, 'SESSION');
  return c.json({ ok: true });
});

app.get('/me', (c) => c.json({ email: c.get('email') }));

app.get('/notes', async (c) => {
  const notes = await query<Note>(`USER#${c.get('email')}`, 'NOTE#');
  return c.json({ notes: notes.map(({ id, text, createdAt }) => ({ id, text, createdAt })) });
});

app.post('/notes', async (c) => {
  const text = String((await body(c)).text ?? '').trim();
  if (!text || text.length > 1000) throw fail(400, 'bad-text');
  // ids start with the time, so sorting by sk sorts by creation
  const note: Note = { id: Date.now().toString(36).padStart(9, '0') + randomBytes(4).toString('hex'), text, createdAt: now() };
  await put({ pk: `USER#${c.get('email')}`, sk: `NOTE#${note.id}`, ...note });
  return c.json({ note });
});

app.delete('/notes/:id', async (c) => {
  // the user's email is part of the key, so nobody can delete someone else's note
  await remove(`USER#${c.get('email')}`, `NOTE#${c.req.param('id')}`);
  return c.json({ ok: true });
});

export const handler = handle(app);
