import { type FormEvent, useEffect, useState } from 'react';
import { ApiError, api, type Note, session } from './api';

const MESSAGES: Record<string, string> = {
  'bad-email': 'That email doesn’t look right.',
  'wait-to-resend': 'Wait a minute before asking for another code.',
  'wrong-code': 'Wrong code.',
  'no-code': 'The code expired. Ask for a new one.',
  'too-many-attempts': 'Too many tries. Ask for a new code.',
};
const message = (e: unknown) => (e instanceof ApiError ? (MESSAGES[e.code] ?? `Something went wrong (${e.code}).`) : 'Network error.');

export function App() {
  const [email, setEmail] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!session.get()) return setEmail(null);
    api<{ email: string }>('GET', '/me')
      .then((me) => setEmail(me.email))
      .catch(() => {
        session.clear();
        setEmail(null);
      });
  }, []);

  if (email === undefined) return null;
  return (
    <main>
      <h1>Notes</h1>
      {email ? (
        <Notes
          email={email}
          onLogout={() => {
            api('POST', '/logout').catch(() => {});
            session.clear();
            setEmail(null);
          }}
        />
      ) : (
        <Login onLogin={setEmail} />
      )}
    </main>
  );
}

function Login({ onLogin }: { onLogin: (email: string) => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (!sent) {
        await api('POST', '/login/code', { email });
        setSent(true);
      } else {
        const { token } = await api<{ token: string }>('POST', '/login', { email, code });
        session.set(token);
        onLogin(email.trim().toLowerCase());
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <p>{sent ? `We sent a 6-digit code to ${email}.` : 'Log in with your email. No password.'}</p>
      {sent ? (
        <input autoFocus inputMode="numeric" autoComplete="one-time-code" placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} />
      ) : (
        <input autoFocus type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      )}
      <button disabled={busy}>{sent ? 'Log in' : 'Send code'}</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function Notes({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ notes: Note[] }>('GET', '/notes')
      .then((r) => setNotes(r.notes))
      .catch((e) => setError(message(e)));
  }, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      const { note } = await api<{ note: Note }>('POST', '/notes', { text });
      setNotes((n) => [note, ...n]);
      setText('');
    } catch (err) {
      setError(message(err));
    }
  }

  async function del(id: string) {
    setNotes((n) => n.filter((x) => x.id !== id));
    await api('DELETE', `/notes/${id}`).catch((e) => setError(message(e)));
  }

  return (
    <>
      <p className="muted">
        {email} · <button className="link" onClick={onLogout}>log out</button>
      </p>
      <form onSubmit={add}>
        <input autoFocus placeholder="Write a note" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        <button>Add</button>
      </form>
      {error && <p className="error">{error}</p>}
      <ul>
        {notes.map((n) => (
          <li key={n.id}>
            <span>{n.text}</span>
            <button className="link" onClick={() => del(n.id)} aria-label="Delete">
              ×
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
