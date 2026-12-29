import React, { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebase';
import { User, UserType, Worker } from '../../types';
import { apiUrl, authorizedJsonHeaders } from '../../utils/api';
import {
  AGENT_ACK,
  HUMAN_ACK,
  RESOLVED_TEXT,
  threadForDisplay,
  ticketFromData,
  type HumanThreadMessage,
  type SupportMessage,
  type SupportStatus,
  type SupportTicket,
} from '../../utils/supportTicket';

function localizeSupportText(text: string, t: (key: string) => string): string {
  if (text === AGENT_ACK) return t('support agent ack');
  if (text === HUMAN_ACK) return t('support human ack');
  if (text === RESOLVED_TEXT) return t('support resolved text');
  return text;
}

interface AiSupportBubbleProps {
  t: (key: string) => string;
  currentUser: User | Worker | null;
  userType: UserType | null;
  humanMessages?: HumanThreadMessage[];
  onOpenHumanThread?: (conversationId: string, adminUid: string) => void;
  compact?: boolean;
}

function MessageText({ text }: { text: string }) {
  return <p className="text-xs whitespace-pre-wrap break-words">{text}</p>;
}

type SupportNotice =
  | { kind: 'key'; key: string }
  | { kind: 'text'; text: string };

const AiSupportBubble: React.FC<AiSupportBubbleProps> = ({
  t,
  currentUser,
  userType,
  humanMessages = [],
  onOpenHumanThread,
  compact = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [pending, setPending] = useState<SupportMessage | null>(null);
  const [notice, setNotice] = useState<SupportNotice | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [userInput, setUserInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!currentUser?.id) {
      setTicket(null);
      return;
    }
    const ref = doc(db, 'supportTickets', currentUser.id);
    return onSnapshot(ref, (snap) => {
      if (!snap.exists()) {
        setTicket(null);
        return;
      }
      setTicket(ticketFromData(currentUser.id, snap.data() as Record<string, unknown>));
      setPending(null);
    }, (error) => {
      console.error('support ticket listener failed', error instanceof Error ? error.message : 'unknown');
    });
  }, [currentUser?.id]);

  const thread = threadForDisplay(ticket, humanMessages);
  const visible = pending && !thread.some((message) => message.role === 'user' && message.text === pending.text && message.createdAt >= pending.createdAt)
    ? [...thread, pending]
    : thread;

  const noticeText = notice?.kind === 'key' ? t(notice.key) : notice?.text ?? null;
  const threadKey = `${visible.map((message) => message.id).join('|')}:${isLoading}:${noticeText ?? ''}`;
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadKey, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || toggleRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('touchstart', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('touchstart', onPointerDown);
    };
  }, [isOpen]);

  const handleSendMessage = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const input = userInput.trim();
    if (!input || isLoading) return;
    if (!currentUser) {
      setNotice({ kind: 'key', key: 'support sign in to send' });
      setUserInput('');
      return;
    }

    const optimistic: SupportMessage = {
      id: `pending-${Date.now()}`,
      role: 'user',
      text: input,
      createdAt: new Date().toISOString(),
      source: 'user',
    };
    setPending(optimistic);
    setUserInput('');
    setNotice(null);
    setIsLoading(true);

    try {
      const response = await fetch(apiUrl('/api/support'), {
        method: 'POST',
        headers: await authorizedJsonHeaders(),
        body: JSON.stringify({
          text: input,
          role: userType || undefined,
          category: 'general',
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setUserInput(input);
        setPending(null);
        setNotice({ kind: 'key', key: 'support sign in welcome' });
        return;
      }
      if (response.status === 429) {
        setUserInput(input);
        setPending(null);
        setNotice({ kind: 'key', key: 'support rate limited' });
        return;
      }
      if (!response.ok || !body?.ticket) {
        setUserInput(input);
        setPending(null);
        setNotice(body?.error === 'message_too_long'
          ? { kind: 'key', key: 'support message too long' }
          : { kind: 'key', key: 'ai support error' });
        return;
      }
      const next = ticketFromData(body.ticket.id, body.ticket);
      if (next) setTicket(next);
      setPending(null);
    } catch (error) {
      console.error('support send failed', error instanceof Error ? error.message : 'unknown');
      setNotice({ kind: 'key', key: 'ai support error' });
    } finally {
      setIsLoading(false);
    }
  };

  const bubbleIcon = (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );

  const closeIcon = (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );

  const welcome = currentUser ? t('ai support welcome') : t('support sign in welcome');
  const statusLabel = ticket ? t(`support status ${ticket.status as SupportStatus}`) : '';

  return (
    <>
      <div
        ref={panelRef}
        className={`fixed z-40 bg-black/40 backdrop-blur-2xl border border-white/30 rounded-2xl shadow-2xl flex flex-col transition-all duration-300 ease-in-out max-sm:left-3 max-sm:right-3 max-sm:top-16 max-sm:bottom-auto max-sm:w-auto max-sm:h-[28vh] max-sm:max-h-[200px] sm:top-24 sm:right-4 sm:w-[calc(100%-2rem)] sm:max-w-sm ${compact ? 'sm:h-[240px] sm:max-h-[240px]' : 'sm:h-[60vh] sm:max-h-[500px]'} ${isOpen ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-6 pointer-events-none'}`}
      >
        <div className="flex-shrink-0 p-3 flex justify-between items-center border-b border-white/30">
          <div>
            <h3 className="text-sm font-bold text-white">{t('tufix ai support')}</h3>
            {ticket && statusLabel && statusLabel !== `support status ${ticket.status}` && (
              <p className="text-[10px] text-purple-200">{statusLabel}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="hidden sm:inline-flex p-1 rounded-full text-white/80 hover:text-white hover:bg-white/10"
            aria-label={t('close ai support chat')}
          >
            {closeIcon}
          </button>
        </div>

        <div className="flex-grow p-3 overflow-y-auto space-y-3">
          <div className="flex items-end gap-2 justify-start">
            <div className="w-6 h-6 rounded-full bg-purple-500 flex items-center justify-center flex-shrink-0">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-white" viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a6 6 0 00-6 6v3.586l-1.707 1.707A1 1 0 003 15v1a1 1 0 001 1h12a1 1 0 001-1v-1a1 1 0 00-.293-.707L16 11.586V8a6 6 0 00-6-6zM10 18a3 3 0 01-3-3h6a3 3 0 01-3 3z" /></svg>
            </div>
            <div className="max-w-[85%] p-2 rounded-lg bg-white/10 text-gray-200">
              <MessageText text={welcome} />
            </div>
          </div>
          {visible.map((message) => (
            <div key={message.id} className={`flex items-end gap-2 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {message.role === 'agent' && (
                <div className="w-6 h-6 rounded-full bg-purple-500 flex items-center justify-center flex-shrink-0">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-white" viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a6 6 0 00-6 6v3.586l-1.707 1.707A1 1 0 003 15v1a1 1 0 001 1h12a1 1 0 001-1v-1a1 1 0 00-.293-.707L16 11.586V8a6 6 0 00-6-6zM10 18a3 3 0 01-3-3h6a3 3 0 01-3 3z" /></svg>
                </div>
              )}
              <div className={`max-w-[85%] p-2 rounded-lg ${message.role === 'user' ? 'bg-white/20 text-white' : 'bg-white/10 text-gray-200'}`}>
                <MessageText text={localizeSupportText(message.text, t)} />
              </div>
            </div>
          ))}
          {noticeText && (
            <div className="flex items-end gap-2 justify-start">
              <div className="max-w-[85%] p-2 rounded-lg bg-white/10 text-gray-200">
                <MessageText text={noticeText} />
              </div>
            </div>
          )}
          {ticket?.needsHuman && (
            <div className="flex items-end gap-2 justify-start">
              <div className="max-w-[85%] p-2 rounded-lg bg-white/10 text-gray-200">
                <MessageText text={t('support human fallback')} />
              </div>
            </div>
          )}
          {ticket?.needsHuman && ticket.conversationId && ticket.adminUid && onOpenHumanThread && (
            <button
              type="button"
              onClick={() => onOpenHumanThread(ticket.conversationId as string, ticket.adminUid as string)}
              className="w-full text-xs text-white bg-white/10 border border-white/30 rounded-full px-3 py-2 hover:bg-white/20"
            >
              {t('open human support chat')}
            </button>
          )}
          {isLoading && (
            <div className="flex items-end gap-2 justify-start">
              <div className="w-6 h-6 rounded-full bg-purple-500 flex items-center justify-center flex-shrink-0">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-white" viewBox="0 0 20 20" fill="currentColor"><path d="M10 2a6 6 0 00-6 6v3.586l-1.707 1.707A1 1 0 003 15v1a1 1 0 001 1h12a1 1 0 001-1v-1a1 1 0 00-.293-.707L16 11.586V8a6 6 0 00-6-6zM10 18a3 3 0 01-3-3h6a3 3 0 01-3 3z" /></svg>
              </div>
              <div className="max-w-xs p-2 rounded-lg bg-white/10 text-gray-200 flex items-center space-x-1">
                <span className="h-1.5 w-1.5 bg-gray-300 rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                <span className="h-1.5 w-1.5 bg-gray-300 rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                <span className="h-1.5 w-1.5 bg-gray-300 rounded-full animate-bounce"></span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <form onSubmit={handleSendMessage} className="flex-shrink-0 p-3 border-t border-white/30 flex items-center space-x-2">
          <input
            type="text"
            value={userInput}
            maxLength={2000}
            onChange={(event) => setUserInput(event.target.value)}
            placeholder={t('ask placeholder')}
            className="flex-1 p-2 bg-white/10 border border-white/30 rounded-full text-xs text-white placeholder-gray-400 focus:ring-2 focus:ring-white/50 focus:border-white/50 transition"
            disabled={isLoading}
          />
          <button type="submit" className="bg-purple-600 text-white p-2 rounded-full hover:bg-purple-700 disabled:bg-purple-800" disabled={isLoading || !userInput.trim()}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 10l7-7m0 0l7 7m-7-7v18" /></svg>
          </button>
        </form>
      </div>

      <button
        ref={toggleRef}
        onClick={() => setIsOpen(!isOpen)}
        className={`fixed top-20 right-4 z-50 w-10 h-10 rounded-full bg-gradient-to-br from-pink-500 to-purple-700 shadow-2xl flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-transparent focus:ring-white transition-transform hover:scale-110 ${isOpen ? 'sm:hidden' : ''}`}
        aria-label={isOpen ? t('close ai support chat') : t('open ai support chat')}
      >
        <div className="transition-transform duration-300 ease-in-out" style={{ transform: isOpen ? 'rotate(180deg) scale(0.75)' : 'rotate(0deg)' }}>
          {isOpen ? closeIcon : bubbleIcon}
        </div>
      </button>
    </>
  );
};

export default AiSupportBubble;
