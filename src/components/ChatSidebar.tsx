import { useEffect, useRef, useState } from 'react';
import { MessageSquare, X, Send } from 'lucide-react';
import { useGameStore } from '@/store/gameStore';
import { getSocket } from '@/lib/socket';

export const EMOJIS = [
  '😂', '😄', '😭', '😡', '😱', '🤔', '😎',
  '😅', '🤣', '😤', '💩', '🎉', '👍', '👎',
  '❤️', '💔', '🔥', '💰', '🍀', '🃏', '🙏',
];

export default function ChatSidebar({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const messages = useGameStore(s => s.chatMessages);
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const justOpenedRef = useRef(false);
  const [viewportH, setViewportH] = useState<number | null>(null);

  useEffect(() => {
    // 打开时直接定位到底部，不做滚动动画
    if (open) {
      justOpenedRef.current = true;
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (justOpenedRef.current) {
      justOpenedRef.current = false;
      return;
    }
    // 只有新消息时才平滑滚到底
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  // 输入法弹出时，抽屉高度跟随可见区域，输入框不会被键盘挡住
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setViewportH(vv.height);
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  function send() {
    const t = text.trim();
    if (!t) return;
    getSocket().emit('chat:message', t);
    setText('');
  }

  function sendEmoji(emoji: string) {
    getSocket().emit('chat:message', emoji);
  }

  if (!open) return null;

  return (
    <div className="fixed inset-x-0 top-0 z-50 flex justify-end bg-black/60 animate-fade-in" style={{ height: viewportH ?? '100%' }}>
      <div className="w-[min(88vw,360px)] h-full flex flex-col bg-[#14100c]/95 backdrop-blur-xl border-l border-amber-500/30 animate-drawer-in">
        {/* 标题栏 */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-amber-500/20 flex-shrink-0 safe-top">
          <h3 className="font-display text-amber-200 text-sm tracking-wider flex items-center gap-2">
            <MessageSquare className="w-4 h-4" />
            聊天
          </h3>
          <button
            onClick={onToggle}
            className="p-3 rounded-full text-amber-100/60 active:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 输入框放在顶部，键盘弹出也不会被挡住 */}
        <div className="p-3 border-b border-amber-500/20 flex gap-2 flex-shrink-0">
          <input
            type="text"
            value={text}
            onChange={e => setText(e.target.value.slice(0, 200))}
            onKeyDown={e => e.key === 'Enter' && send()}
            placeholder="发送消息..."
            className="flex-1 min-w-0 bg-black/50 border border-amber-500/25 rounded-xl px-3 py-2.5 text-base text-ivory outline-none focus:border-amber-400/60 transition placeholder:text-amber-100/30"
          />
          <button
            onClick={send}
            disabled={!text.trim()}
            className="px-4 rounded-xl bg-amber-500/20 active:bg-amber-500/40 text-amber-300 transition flex items-center disabled:opacity-40"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>

        {/* 消息列表 */}
        <div ref={listRef} className="flex-1 overflow-y-auto scroll-thin px-3 py-2 space-y-1.5 min-h-0">
          {messages.length === 0 ? (
            <div className="text-center text-amber-100/30 text-sm py-8">暂无消息</div>
          ) : (
            messages.map((m, i) => (
              <div key={i} className="msg-in">
                {m.system ? (
                  <div className="text-center text-xs text-amber-100/50 italic py-1 leading-relaxed">
                    — {m.text} —
                  </div>
                ) : (
                  <div className="text-sm leading-relaxed break-words">
                    <span className="text-amber-300 font-medium">{m.playerName}: </span>
                    <span className="text-amber-100/90">{m.text}</span>
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>

        {/* 常用表情：点击直接发送 */}
        <div className="px-3 py-2 border-t border-amber-500/20 flex flex-wrap gap-1.5 flex-shrink-0 safe-bottom">
          {EMOJIS.map(e => (
            <button
              key={e}
              onClick={() => sendEmoji(e)}
              className="w-10 h-10 flex items-center justify-center rounded-xl bg-black/30 active:bg-amber-500/20 text-xl"
            >
              {e}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
