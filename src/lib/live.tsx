import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { api, type ChangeEvent } from './api';

type Status = 'live' | 'reconnecting';
type Listener = (e: ChangeEvent) => void;

interface LiveCtx {
  status: Status;
  transport: 'websocket' | 'polling';
  events: ChangeEvent[];
  subscribe: (fn: Listener) => () => void;
}

const Ctx = createContext<LiveCtx>({ status: 'reconnecting', transport: 'polling', events: [], subscribe: () => () => {} });

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Pushes change_events to every page: Supabase Realtime (WebSocket) when configured, otherwise polling /api/events. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('reconnecting');
  const [events, setEvents] = useState<ChangeEvent[]>([]);
  const listeners = useRef(new Set<Listener>());
  const lastId = useRef(0);
  const transport: 'websocket' | 'polling' = URL_ && KEY ? 'websocket' : 'polling';

  const push = (e: ChangeEvent) => {
    if (e.id <= lastId.current) return;
    lastId.current = Math.max(lastId.current, e.id);
    setEvents((prev) => [e, ...prev].slice(0, 200));
    listeners.current.forEach((fn) => fn(e));
  };

  useEffect(() => {
    let cancelled = false;
    api<ChangeEvent[]>('/api/events?limit=60')
      .then((rows) => {
        if (cancelled) return;
        lastId.current = rows[0]?.id ?? 0;
        setEvents(rows);
      })
      .catch(() => {});

    if (transport === 'websocket') {
      const client = createClient(URL_!, KEY!, { auth: { persistSession: false } });
      let channel: RealtimeChannel | null = null;
      let retry: ReturnType<typeof setTimeout> | null = null;
      const connect = () => {
        channel = client
          .channel('change_events')
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'change_events' }, (payload) => push(payload.new as ChangeEvent))
          .subscribe((s) => {
            if (s === 'SUBSCRIBED') setStatus('live');
            else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') {
              setStatus('reconnecting');
              if (!cancelled && !retry) {
                retry = setTimeout(() => {
                  retry = null;
                  if (channel) client.removeChannel(channel);
                  connect();
                }, 3000);
              }
            }
          });
      };
      connect();
      return () => {
        cancelled = true;
        if (retry) clearTimeout(retry);
        if (channel) client.removeChannel(channel);
      };
    }

    const poll = async () => {
      try {
        const rows = await api<ChangeEvent[]>('/api/events?limit=50');
        if (cancelled) return;
        setStatus('live');
        rows.filter((r) => r.id > lastId.current).reverse().forEach(push);
      } catch {
        if (!cancelled) setStatus('reconnecting');
      }
    };
    const t = setInterval(poll, 15_000);
    poll();
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [transport]);

  const subscribe = (fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  };

  return <Ctx.Provider value={{ status, transport, events, subscribe }}>{children}</Ctx.Provider>;
}

export function useLive() {
  return useContext(Ctx);
}

export function LiveIndicator() {
  const { status, transport } = useLive();
  return (
    <span className={`live ${status === 'live' ? 'on' : 'off'}`} title={transport === 'websocket' ? 'Supabase Realtime (WebSocket)' : 'Polling /api/events every 15 s'}>
      <span className="dot" />
      {status}
    </span>
  );
}
