import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, MessageCircle, Send, X } from 'lucide-react';
import { CHAT_MAX_LEN, type ChatMessageView } from '../../shared/types';
import { formatClock } from '../format';

export type ChatSendResult = { ok: true } | { ok: false; message: string };

interface RoomChatProps {
  roomCode: string;
  messages: ChatMessageView[];
  onSend: (text: string) => Promise<ChatSendResult>;
}

export function RoomChat({ roomCode, messages, onSend }: RoomChatProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  const newestId = messages.reduce((max, message) => Math.max(max, message.id), 0);
  const newestIdRef = useRef(newestId);
  const seenIdRef = useRef(newestId);
  newestIdRef.current = newestId;
  openRef.current = open;

  // Count messages that arrive while the panel is closed. Opening it marks all as seen.
  useEffect(() => {
    const newest = messages.reduce((max, message) => Math.max(max, message.id), 0);
    if (newest <= seenIdRef.current) return;
    if (openRef.current) {
      seenIdRef.current = newest;
      setUnread(0);
      return;
    }
    const fresh = messages.filter((message) => message.id > seenIdRef.current && !message.is_you).length;
    seenIdRef.current = newest;
    if (fresh > 0) setUnread((count) => count + fresh);
  }, [messages]);

  // Keep the newest message in view while the panel is open.
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [open, messages.length, newestId]);

  // Focus the input when the panel opens.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const openChat = () => {
    seenIdRef.current = newestIdRef.current;
    setUnread(0);
    setOpen(true);
  };

  const closeChat = () => {
    seenIdRef.current = newestIdRef.current;
    setOpen(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = draft.trim();
    if (sending || clean.length === 0) return;
    if ([...clean].length > CHAT_MAX_LEN) {
      setError(`Keep messages to ${CHAT_MAX_LEN} characters or fewer.`);
      return;
    }
    setSending(true);
    setError(null);
    const result = await onSend(clean);
    setSending(false);
    if (result.ok) {
      setDraft((current) => (current.trim() === clean ? '' : current));
    } else {
      setError(result.message);
    }
  };

  return (
    <div className="room-chat">
      {!open && (
        <button
          type="button"
          className={`chat-fab ${unread > 0 ? 'has-unread' : ''}`}
          onClick={openChat}
          aria-label={
            unread > 0
              ? `Open team chat, ${unread} unread message${unread === 1 ? '' : 's'}`
              : 'Open team chat'
          }
          data-testid="chat-toggle"
        >
          <MessageCircle size={19} aria-hidden="true" />
          <span>Chat</span>
          {unread > 0 && (
            <span className="chat-unread" aria-hidden="true">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      )}

      {open && (
        <>
          <div className="chat-scrim" onClick={closeChat} aria-hidden="true" />
          <section
            className="chat-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Team chat"
            data-testid="chat-sheet"
          >
            <header className="chat-head">
              <div className="chat-head-text">
                <span className="chat-title">
                  <MessageCircle size={15} aria-hidden="true" /> TEAM CHAT
                </span>
                <span className="chat-sub">Room {roomCode} · share clues without talking out loud</span>
              </div>
              <button type="button" className="chat-close" onClick={closeChat} aria-label="Close team chat">
                <X size={19} aria-hidden="true" />
              </button>
            </header>

            <div className="chat-list" ref={listRef} role="log" aria-live="polite" aria-label="Chat messages">
              {messages.length === 0 && (
                <p className="chat-empty">No messages yet. Send the first clue.</p>
              )}
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`chat-msg ${message.is_you ? 'mine' : ''}`}
                  data-testid="chat-message"
                >
                  <div className="chat-meta">
                    <span className="chat-sender">{message.is_you ? 'You' : message.sender}</span>
                    {message.elapsed_sec > 0 && (
                      <span className="chat-time">{formatClock(message.elapsed_sec)}</span>
                    )}
                  </div>
                  <p className="chat-bubble">{message.text}</p>
                </div>
              ))}
            </div>

            {error && (
              <p className="chat-error" role="alert">
                {error}
              </p>
            )}

            <form className="chat-form" onSubmit={submit}>
              <input
                ref={inputRef}
                className="chat-input"
                type="text"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (error) setError(null);
                }}
                maxLength={CHAT_MAX_LEN}
                placeholder="Type a clue…"
                aria-label="Chat message"
                autoComplete="off"
                autoCorrect="off"
                enterKeyHint="send"
              />
              <button
                type="submit"
                className="chat-send"
                disabled={sending || draft.trim().length === 0}
                aria-label="Send message"
              >
                {sending ? (
                  <LoaderCircle className="spin" size={18} aria-hidden="true" />
                ) : (
                  <Send size={18} aria-hidden="true" />
                )}
                <span>Send</span>
              </button>
            </form>
          </section>
        </>
      )}
    </div>
  );
}
