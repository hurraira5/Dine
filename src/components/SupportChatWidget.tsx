import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  Loader2,
  MessageCircle,
  Plus,
  Send,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  SupportChatMessage,
  SupportChatThread,
  PublicUser,
} from '../../shared/types.ts';
import {
  apiRequest,
  createRealtimeSocket,
  formatDateTime,
  getAuthToken,
} from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';

interface SupportChatWidgetProps {
  mode: 'tenant' | 'super_admin';
  user: PublicUser;
  onFeedback?: (msg: string) => void;
}

function mergeThreadList(
  prev: SupportChatThread[],
  incoming: SupportChatThread
): SupportChatThread[] {
  const exists = prev.some((t) => t.id === incoming.id);
  const next = exists
    ? prev.map((t) => (t.id === incoming.id ? incoming : t))
    : [incoming, ...prev];
  return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const SupportChatWidget: React.FC<SupportChatWidgetProps> = ({
  mode,
  user,
  onFeedback,
}) => {
  const [open, setOpen] = useState(mode === 'super_admin');
  const [threads, setThreads] = useState<SupportChatThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedThreadId, setSelectedThreadId] = useState<string>('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [connected, setConnected] = useState(false);

  // Filters (Super Admin)
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'active' | 'closed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Super Admin mandatory Agent Name
  const [agentNameInput, setAgentNameInput] = useState('');
  const [joiningAgent, setJoiningAgent] = useState(false);

  // New Ticket composer (Tenant)
  const [creatingNew, setCreatingNew] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [submittingNew, setSubmittingNew] = useState(false);

  // Reply composer
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [closingBusy, setClosingBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const socketRef = useRef<ReturnType<typeof createRealtimeSocket> | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const selectedIdRef = useRef(selectedThreadId);
  selectedIdRef.current = selectedThreadId;

  const loadThreads = useCallback(async () => {
    try {
      const res = await apiRequest<{ threads: SupportChatThread[] }>('/api/support/threads');
      setThreads(res.threads);
      setSelectedThreadId((prev) => {
        if (prev && res.threads.some((t) => t.id === prev)) return prev;
        return res.threads[0]?.id || '';
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to load support threads.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  // Live Socket.IO subscription (operates independently even during Maintenance Mode)
  useEffect(() => {
    const socket = createRealtimeSocket();
    socketRef.current = socket;

    const emitJoin = (threadId?: string) => {
      socket.emit('join:support', {
        token: getAuthToken() || undefined,
        threadId: threadId || selectedIdRef.current || undefined,
      });
    };

    socket.on('connect', () => {
      emitJoin();
    });
    socket.on('support:joined', () => {
      setConnected(true);
    });
    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('support:thread_updated', (updated: SupportChatThread) => {
      setThreads((prev) => mergeThreadList(prev, updated));
      setSelectedThreadId((prev) => prev || updated.id);
    });

    socket.on(
      'support:message',
      (payload: {
        threadId: string;
        message: SupportChatMessage;
        thread?: SupportChatThread;
      }) => {
        setThreads((prev) => {
          const exists = prev.some((t) => t.id === payload.threadId);
          if (!exists && payload.thread) {
            return mergeThreadList(prev, payload.thread);
          }
          const updatedList = prev.map((t) => {
            if (t.id !== payload.threadId) return t;
            const alreadyHasMsg = t.messages.some((m) => m.id === payload.message.id);
            const mergedMessages = alreadyHasMsg
              ? t.messages
              : [...t.messages, payload.message];
            return {
              ...(payload.thread || t),
              messages: mergedMessages,
              updatedAt: payload.message.createdAt,
            };
          });
          return [...updatedList].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        });

        if (payload.message.senderUserId !== user.id && !openRef.current) {
          setUnreadCount((c) => c + 1);
        }
      }
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user.id]);

  // Re-join active thread room whenever selected thread changes
  useEffect(() => {
    if (!selectedThreadId || !socketRef.current?.connected) return;
    socketRef.current.emit('join:support', {
      token: getAuthToken() || undefined,
      threadId: selectedThreadId,
    });
  }, [selectedThreadId]);

  const selectedThread = useMemo(
    () => threads.find((t) => t.id === selectedThreadId) || null,
    [threads, selectedThreadId]
  );

  // Sync Super Admin agent name draft when switching threads
  useEffect(() => {
    if (mode !== 'super_admin') return;
    if (selectedThread?.assignedAgentName) {
      setAgentNameInput(selectedThread.assignedAgentName);
    }
  }, [mode, selectedThread?.id, selectedThread?.assignedAgentName]);

  // Scroll to bottom when thread or message count updates
  useEffect(() => {
    if (!open) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [open, selectedThreadId, selectedThread?.messages.length]);

  const handleOpenWidget = () => {
    setOpen(true);
    setUnreadCount(0);
  };

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubject.trim() || !newMessage.trim()) return;
    setSubmittingNew(true);
    setLocalError(null);
    try {
      const res = await apiRequest<{ thread: SupportChatThread }>('/api/support/threads', {
        method: 'POST',
        body: {
          subject: newSubject.trim(),
          message: newMessage.trim(),
        },
      });
      setThreads((prev) => mergeThreadList(prev, res.thread));
      setSelectedThreadId(res.thread.id);
      setCreatingNew(false);
      setNewSubject('');
      setNewMessage('');
      onFeedback?.('Support chat thread opened. Waiting for a platform agent to join.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to start support chat.');
    } finally {
      setSubmittingNew(false);
    }
  };

  const handleJoinAsAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThread) return;
    const trimmed = agentNameInput.trim();
    if (trimmed.length < 2) {
      setLocalError('Please enter your Agent Name (at least 2 characters) to join this chat.');
      return;
    }
    setJoiningAgent(true);
    setLocalError(null);
    try {
      const res = await apiRequest<{ thread: SupportChatThread }>(
        `/api/support/threads/${selectedThread.id}/join`,
        {
          method: 'POST',
          body: { agentName: trimmed },
        }
      );
      setThreads((prev) => mergeThreadList(prev, res.thread));
      onFeedback?.(`Joined ticket "${res.thread.subject}" as ${trimmed}.`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not join support ticket.');
    } finally {
      setJoiningAgent(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThread || !replyText.trim()) return;
    if (mode === 'super_admin') {
      const activeAgent = agentNameInput.trim() || selectedThread.assignedAgentName || '';
      if (activeAgent.length < 2) {
        setLocalError('Enter your Agent Name before joining or replying in support chat.');
        return;
      }
    }
    setSendingReply(true);
    setLocalError(null);
    try {
      const res = await apiRequest<{ message: SupportChatMessage; thread: SupportChatThread }>(
        `/api/support/threads/${selectedThread.id}/messages`,
        {
          method: 'POST',
          body: {
            text: replyText.trim(),
            ...(mode === 'super_admin'
              ? { agentName: agentNameInput.trim() || selectedThread.assignedAgentName }
              : {}),
          },
        }
      );
      setThreads((prev) => mergeThreadList(prev, res.thread));
      setReplyText('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleCloseThread = async () => {
    if (!selectedThread) return;
    setClosingBusy(true);
    setLocalError(null);
    try {
      const res = await apiRequest<{ thread: SupportChatThread }>(
        `/api/support/threads/${selectedThread.id}/close`,
        { method: 'POST' }
      );
      setThreads((prev) => mergeThreadList(prev, res.thread));
      onFeedback?.(`Closed support ticket "${res.thread.subject}".`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not close ticket.');
    } finally {
      setClosingBusy(false);
    }
  };

  const filteredSuperThreads = useMemo(() => {
    return threads.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          t.restaurantName.toLowerCase().includes(q) ||
          (t.branchName || '').toLowerCase().includes(q) ||
          t.createdByName.toLowerCase().includes(q) ||
          t.subject.toLowerCase().includes(q) ||
          (t.assignedAgentName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [threads, statusFilter, searchQuery]);

  // ============================================================================
  // SUPER ADMIN INBOX VIEW
  // ============================================================================
  if (mode === 'super_admin') {
    const activeAgentResolved =
      agentNameInput.trim() || selectedThread?.assignedAgentName?.trim() || '';
    const canSuperSend =
      Boolean(selectedThread) &&
      selectedThread?.status !== 'closed' &&
      activeAgentResolved.length >= 2;

    return (
      <div className="space-y-4">
        <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <h2 className="text-base font-bold text-[var(--console-text)] flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-[var(--console-accent)]" />
              Live Platform Support Desk
            </h2>
            <p className="text-xs text-[var(--console-muted)] mt-0.5">
              Real-time support chat with Restaurant Owners &amp; Branch Managers. Enter your Agent Name before joining or replying.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`px-2.5 py-1 rounded-[10px] font-semibold ${
                connected ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeWarning
              }`}
            >
              {connected ? 'Live Socket Connected' : 'Connecting Live Chat...'}
            </span>
          </div>
        </div>

        {localError && (
          <div className={`px-4 py-2.5 rounded-[14px] text-xs font-medium flex items-center justify-between gap-2 ${CONSOLE_UI.badgeDanger}`}>
            <span>{localError}</span>
            <button type="button" onClick={() => setLocalError(null)} aria-label="Dismiss error">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left Thread Queue */}
          <div className={`lg:col-span-4 ${CONSOLE_UI.cardLg} flex flex-col overflow-hidden min-h-[540px]`}>
            <div className="p-3.5 border-b border-[var(--console-glass-border)] space-y-2.5">
              <div className="flex items-center gap-1 p-1 rounded-[12px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[11px]">
                {(['all', 'open', 'active', 'closed'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`flex-1 py-1.5 px-2 rounded-[8px] font-semibold capitalize transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-[var(--console-surface)] text-[var(--console-text)] shadow-xs'
                        : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search restaurant, branch, subject..."
                className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--console-divider)] max-h-[540px]">
              {loading ? (
                <div className="p-6 text-center text-xs text-[var(--console-muted)]">
                  Loading support threads...
                </div>
              ) : filteredSuperThreads.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--console-muted)]">
                  No matching support tickets yet.
                </div>
              ) : (
                filteredSuperThreads.map((t) => {
                  const selected = t.id === selectedThreadId;
                  const lastMsg = t.messages[t.messages.length - 1];
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setSelectedThreadId(t.id);
                        setLocalError(null);
                      }}
                      className={`w-full text-left p-3.5 transition-colors space-y-1 ${
                        selected
                          ? 'bg-[var(--console-accent-soft)]'
                          : 'hover:bg-[var(--console-glass-hover)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--console-text)] truncate">
                          {t.subject}
                        </span>
                        <span
                          className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                            t.status === 'open'
                              ? CONSOLE_UI.badgeWarning
                              : t.status === 'active'
                                ? CONSOLE_UI.badgeSuccess
                                : CONSOLE_UI.badgeNeutral
                          }`}
                        >
                          {t.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--console-muted)] truncate">
                        {t.restaurantName}
                        {t.branchName ? ` · ${t.branchName}` : ''} · {t.createdByName} (
                        {t.createdByRole === 'boss' ? 'Owner' : 'Manager'})
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--console-muted)]">
                        <span className="truncate">
                          {lastMsg ? lastMsg.text : 'No messages yet'}
                        </span>
                        <span className="font-mono text-[10px] shrink-0">
                          {t.assignedAgentName ? `Agent: ${t.assignedAgentName}` : 'Unassigned'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Conversation Window */}
          <div className={`lg:col-span-8 ${CONSOLE_UI.cardLg} flex flex-col overflow-hidden min-h-[540px]`}>
            {!selectedThread ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-[var(--console-muted)]">
                <MessageCircle className="w-8 h-8 text-[var(--console-accent)] opacity-70 mb-2" />
                Select a conversation on the left to inspect messages and reply as a live support agent.
              </div>
            ) : (
              <>
                {/* Ticket Header + Mandatory Agent Name Gate */}
                <div className="p-4 border-b border-[var(--console-glass-border)] space-y-3 bg-[var(--console-sub-surface)]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-[var(--console-text)]">
                          {selectedThread.subject}
                        </h3>
                        <span
                          className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-[8px] ${
                            selectedThread.status === 'open'
                              ? CONSOLE_UI.badgeWarning
                              : selectedThread.status === 'active'
                                ? CONSOLE_UI.badgeSuccess
                                : CONSOLE_UI.badgeNeutral
                          }`}
                        >
                          {selectedThread.status}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--console-muted)] mt-0.5">
                        {selectedThread.restaurantName}
                        {selectedThread.branchName ? ` · ${selectedThread.branchName}` : ''} · Started by{' '}
                        <span className="font-semibold text-[var(--console-text)]">
                          {selectedThread.createdByName}
                        </span>{' '}
                        ({selectedThread.createdByRole === 'boss' ? 'Restaurant Owner' : 'Branch Manager'})
                      </div>
                    </div>

                    {selectedThread.status !== 'closed' && (
                      <button
                        type="button"
                        disabled={closingBusy}
                        onClick={handleCloseThread}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${CONSOLE_UI.btnSecondary} disabled:opacity-50`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--console-success-text)]" />
                        {closingBusy ? 'Closing...' : 'Close Ticket'}
                      </button>
                    )}
                  </div>

                  {/* Mandatory Agent Name Form */}
                  {selectedThread.status !== 'closed' && (
                    <form
                      onSubmit={handleJoinAsAgent}
                      className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--console-divider)] text-xs"
                    >
                      <label className="inline-flex items-center gap-1.5 font-semibold text-[var(--console-text)] shrink-0">
                        <UserCheck className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                        Agent Name (Required):
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={60}
                        value={agentNameInput}
                        onChange={(e) => setAgentNameInput(e.target.value)}
                        placeholder="e.g. Hamza (Platform Desk)"
                        className={`flex-1 min-w-[180px] h-8 px-2.5 text-xs ${CONSOLE_UI.input}`}
                      />
                      <button
                        type="submit"
                        disabled={joiningAgent || agentNameInput.trim().length < 2}
                        className={`h-8 px-3 text-xs font-semibold whitespace-nowrap ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                      >
                        {joiningAgent
                          ? 'Joining...'
                          : selectedThread.assignedAgentName
                            ? 'Update Agent Name'
                            : 'Join Chat'}
                      </button>
                      {selectedThread.assignedAgentName && (
                        <span className="text-[11px] font-semibold text-[var(--console-success-text)] inline-flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Joined as {selectedThread.assignedAgentName}
                        </span>
                      )}
                    </form>
                  )}
                </div>

                {/* Message Stream */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[420px]">
                  {selectedThread.messages.map((m) => {
                    const isSuper = m.senderRole === 'super_admin';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isSuper ? 'items-end' : 'items-start'}`}
                      >
                        <div className="text-[11px] text-[var(--console-muted)] mb-1 px-1">
                          <span className="font-semibold text-[var(--console-text)]">
                            {m.senderName}
                          </span>{' '}
                          ·{' '}
                          {isSuper
                            ? 'Support Agent'
                            : m.senderRole === 'boss'
                              ? 'Owner'
                              : 'Branch Manager'}{' '}
                          · <span className="font-mono">{formatDateTime(m.createdAt)}</span>
                        </div>
                        <div
                          className={`max-w-[82%] rounded-[14px] px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                            isSuper
                              ? 'bg-[var(--console-accent)] text-white'
                              : 'bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)]'
                          }`}
                        >
                          {m.text}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>

                {/* Composer */}
                <form
                  onSubmit={handleSendReply}
                  className="p-3.5 border-t border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] space-y-2"
                >
                  {selectedThread.status === 'closed' ? (
                    <div className="text-center text-xs text-[var(--console-muted)] py-1.5">
                      This support ticket has been closed.
                    </div>
                  ) : (
                    <>
                      {activeAgentResolved.length < 2 && (
                        <div className="text-[11px] font-semibold text-[var(--console-warning-text)]">
                          Enter your Agent Name above (minimum 2 characters) before replying.
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          disabled={!canSuperSend || sendingReply}
                          placeholder={
                            canSuperSend
                              ? `Reply as ${activeAgentResolved}...`
                              : 'Enter your Agent Name above to enable replying...'
                          }
                          className={`flex-1 h-10 px-3 text-xs disabled:opacity-55 ${CONSOLE_UI.input}`}
                        />
                        <button
                          type="submit"
                          disabled={!canSuperSend || sendingReply || !replyText.trim()}
                          className={`h-10 px-4 inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${CONSOLE_UI.btnPrimary} disabled:opacity-45`}
                        >
                          {sendingReply ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          Send
                        </button>
                      </div>
                    </>
                  )}
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // TENANT FLOATING DRAWER (BOSS & BRANCH MANAGER)
  // ============================================================================
  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={handleOpenWidget}
          className={`fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-4 py-3 text-xs font-bold shadow-xl ${CONSOLE_UI.btnPrimary}`}
        >
          <MessageCircle className="w-4 h-4" />
          <span className="whitespace-nowrap">Live Support Chat</span>
          {unreadCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-white text-[var(--console-accent)] font-mono text-[10px] font-extrabold tabular-nums">
              {unreadCount}
            </span>
          )}
        </button>
      )}

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.97 }}
            transition={{ duration: 0.16 }}
            className={`fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-md h-[540px] max-h-[82vh] flex flex-col overflow-hidden ${CONSOLE_UI.modalCard}`}
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--console-text)] flex items-center gap-1.5">
                  <MessageCircle className="w-4 h-4 text-[var(--console-accent)]" />
                  Platform Live Support
                </div>
                <div className="text-[11px] text-[var(--console-muted)] truncate">
                  {connected ? 'Connected to DineGrid Help Desk' : 'Connecting live support...'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingNew((v) => !v);
                    setLocalError(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap ${CONSOLE_UI.btnSecondary}`}
                >
                  <Plus className="w-3 h-3" />
                  {creatingNew ? 'Back' : 'New Chat'}
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1.5 rounded-[10px] text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)]"
                  aria-label="Minimize support chat"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {localError && (
              <div className={`mx-3 mt-2 px-3 py-2 rounded-[10px] text-[11px] font-medium flex items-center justify-between gap-2 ${CONSOLE_UI.badgeDanger}`}>
                <span>{localError}</span>
                <button type="button" onClick={() => setLocalError(null)}>
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {creatingNew || (!loading && threads.length === 0) ? (
              <form
                onSubmit={handleCreateThread}
                className="flex-1 p-4 flex flex-col justify-between gap-3 overflow-y-auto"
              >
                <div className="space-y-3">
                  <div className="text-xs text-[var(--console-muted)]">
                    Start a real-time support conversation with platform administration. Even during scheduled maintenance, support remains available.
                  </div>
                  <label className="block text-xs">
                    <span className="block font-semibold text-[var(--console-text)] mb-1">
                      Subject
                    </span>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={140}
                      value={newSubject}
                      onChange={(e) => setNewSubject(e.target.value)}
                      placeholder="e.g. Thermal printer setup / POS inquiry"
                      className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                  </label>
                  <label className="block text-xs">
                    <span className="block font-semibold text-[var(--console-text)] mb-1">
                      How can we help?
                    </span>
                    <textarea
                      required
                      rows={5}
                      maxLength={2000}
                      value={newMessage}
                      onChange={(e) => setNewMessage(e.target.value)}
                      placeholder="Describe your question or issue..."
                      className={`w-full p-3 text-xs ${CONSOLE_UI.input}`}
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={submittingNew}
                  className={`w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                >
                  {submittingNew ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Start Live Support Chat
                </button>
              </form>
            ) : (
              <>
                {/* Thread switcher */}
                {threads.length > 0 && (
                  <div className="px-3 py-2 border-b border-[var(--console-divider)] flex items-center gap-2 shrink-0">
                    <select
                      value={selectedThreadId}
                      onChange={(e) => setSelectedThreadId(e.target.value)}
                      className={`flex-1 h-8 px-2 text-xs ${CONSOLE_UI.input}`}
                    >
                      {threads.map((t) => (
                        <option key={t.id} value={t.id}>
                          [{t.status.toUpperCase()}] {t.subject}
                          {t.assignedAgentName ? ` · Agent: ${t.assignedAgentName}` : ''}
                        </option>
                      ))}
                    </select>
                    {selectedThread && selectedThread.status !== 'closed' && (
                      <button
                        type="button"
                        disabled={closingBusy}
                        onClick={handleCloseThread}
                        className={`px-2.5 h-8 text-[11px] font-semibold whitespace-nowrap ${CONSOLE_UI.btnSecondary}`}
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                )}

                {selectedThread && (
                  <div className="px-3.5 py-2 border-b border-[var(--console-divider)] bg-[var(--console-sub-surface)] text-[11px] flex items-center justify-between gap-2 shrink-0">
                    <span className="text-[var(--console-muted)] truncate">
                      {selectedThread.assignedAgentName
                        ? `Support Agent: ${selectedThread.assignedAgentName}`
                        : 'Waiting for platform agent to join...'}
                    </span>
                    <span className="font-mono uppercase font-semibold text-[var(--console-accent)] shrink-0">
                      {selectedThread.status}
                    </span>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                  {loading ? (
                    <div className="py-10 text-center text-xs text-[var(--console-muted)]">
                      Loading messages...
                    </div>
                  ) : !selectedThread ? (
                    <div className="py-10 text-center text-xs text-[var(--console-muted)]">
                      Select or start a chat thread.
                    </div>
                  ) : (
                    selectedThread.messages.map((m) => {
                      const isMine = m.senderUserId === user.id;
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                        >
                          <div className="text-[10px] text-[var(--console-muted)] mb-0.5 px-1">
                            <span className="font-semibold text-[var(--console-text)]">
                              {m.senderName}
                            </span>{' '}
                            · {formatDateTime(m.createdAt)}
                          </div>
                          <div
                            className={`max-w-[85%] rounded-[12px] px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                              isMine
                                ? 'bg-[var(--console-accent)] text-white'
                                : 'bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)]'
                            }`}
                          >
                            {m.text}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {selectedThread && (
                  <form
                    onSubmit={handleSendReply}
                    className="p-3 border-t border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] shrink-0"
                  >
                    {selectedThread.status === 'closed' ? (
                      <div className="text-center text-xs text-[var(--console-muted)] py-1">
                        Ticket closed. Click New Chat above to open a new thread.
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder="Type your message..."
                          className={`flex-1 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                        />
                        <button
                          type="submit"
                          disabled={sendingReply || !replyText.trim()}
                          className={`h-9 px-3 inline-flex items-center gap-1 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-45`}
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </form>
                )}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
