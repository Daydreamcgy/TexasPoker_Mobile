import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, Plus, LogIn, RefreshCw, Users, Coins, Dices, Bot, BrainCircuit, Maximize, Minimize } from 'lucide-react';
import { useGameStore } from '@/store/gameStore';
import { connectSocket } from '@/lib/socket';

interface RoomListItem {
  roomId: string;
  roomName: string;
  playerCount: number;
  maxPlayers: number;
  hostName: string;
}

const DEFAULT_NAME = (() => {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('texpoker_name') : '';
  return saved || '';
})();

const RANDOM_NICKNAMES = [
  '赌神', '发牌员', '老K', '红桃A', '黑桃J', '翻牌专家', '偷鸡大师',
  '河牌杀手', '小盲友', '大盲侠', '满堂红', '同花顺', '梅花皇后', '皇家同花顺',
];
const RANDOM_ROOM_NAMES = [
  '周五夜战', '高手过招', '梅花之夜', '孤注一掷', 'ALL IN', '河牌见分晓',
  '最后一手', '诈唬俱乐部', '翻牌局', '赌场风云', '深筹码', '盲注之战',
];

export default function Home() {
  const navigate = useNavigate();
  const setIdentity = useGameStore(s => s.setIdentity);
  const reset = useGameStore(s => s.reset);

  const [playerName, setPlayerName] = useState(DEFAULT_NAME);
  const [loading, setLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [serverAddress, setServerAddress] = useState('');

  // 创建房间表单
  const [roomName, setRoomName] = useState('');
  const [initialChips, setInitialChips] = useState(1000);
  const [smallBlind, setSmallBlind] = useState(10);
  const [bigBlind, setBigBlind] = useState(20);
  const [maxPlayers, setMaxPlayers] = useState(8);
  const [targetHands, setTargetHands] = useState(10);
  const [spectatorSeeCards, setSpectatorSeeCards] = useState(true);
  const [botIntelligence, setBotIntelligence] = useState<'rule' | 'deepseek'>('rule');
  const [deepSeekStatus, setDeepSeekStatus] = useState<'checking' | 'available' | 'unavailable'>('checking');
  const [deepSeekHint, setDeepSeekHint] = useState('');

  // 加入房间
  const [joinRoomId, setJoinRoomId] = useState('');
  const [roomList, setRoomList] = useState<RoomListItem[]>([]);
  const [listLoading, setListLoading] = useState(false);

  // 浮动扑克牌粒子
  const particles = Array.from({ length: 10 }, (_, i) => ({
    id: i,
    left: Math.random() * 100,
    delay: Math.random() * 18,
    duration: 18 + Math.random() * 14,
    symbol: ['♠', '♥', '♦', '♣'][i % 4],
    color: ['♥', '♦'].includes(['♠', '♥', '♦', '♣'][i % 4]) ? '#c41e3a' : '#1a1a1a',
    size: 16 + Math.random() * 22,
  }));

  useEffect(() => {
    refreshRooms();
    checkDeepSeekStatus();
    fetch('/api/health')
      .then(r => r.json())
      .then(d => {
        const ip = Array.isArray(d.ips) ? d.ips[0] : '';
        if (ip) setServerAddress(`http://${ip}:${location.port || '5199'}`);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        (screen.orientation as any)?.unlock?.();
      } else {
        await document.documentElement.requestFullscreen?.();
        (screen.orientation as any)?.lock?.('portrait')?.catch?.(() => {});
      }
    } catch {
      // 浏览器不支持时忽略
    }
  }

  async function refreshRooms() {
    setListLoading(true);
    try {
      const res = await fetch('/api/rooms');
      const data = await res.json();
      setRoomList(data.rooms || []);
    } catch {
      // 忽略
    } finally {
      setListLoading(false);
    }
  }

  function saveName(name: string) {
    setPlayerName(name);
    if (name) localStorage.setItem('texpoker_name', name);
  }

  function randomNickname() {
    const name = RANDOM_NICKNAMES[Math.floor(Math.random() * RANDOM_NICKNAMES.length)];
    saveName(name);
  }

  function randomRoomName() {
    setRoomName(RANDOM_ROOM_NAMES[Math.floor(Math.random() * RANDOM_ROOM_NAMES.length)]);
  }

  async function checkDeepSeekStatus() {
    setDeepSeekStatus('checking');
    setDeepSeekHint('');
    try {
      const res = await fetch('/api/ai/status');
      const data = await res.json();
      if (data?.success && data.available) {
        setDeepSeekStatus('available');
      } else {
        setDeepSeekStatus('unavailable');
        const missing = Array.isArray(data?.missing) && data.missing.length > 0
          ? `缺少 ${data.missing.join('、')}`
          : '';
        const reason = missing
          || (data?.status === 'auth_failed' ? 'API Key 无效'
            : data?.status === 'bad_request' ? '模型或接口不可用'
              : data?.status === 'no_env' ? '环境变量未配置'
                : '连接失败');
        setDeepSeekHint(reason);
      }
    } catch {
      setDeepSeekStatus('unavailable');
      setDeepSeekHint('无法连接服务器');
    }
  }

  function handleSelectBotIntelligence(type: 'rule' | 'deepseek') {
    if (type === 'deepseek' && deepSeekStatus !== 'available') return;
    setBotIntelligence(type);
  }

  async function handleCreate() {
    if (!playerName.trim()) {
      alert('请输入昵称');
      return;
    }
    if (!roomName.trim()) {
      alert('请输入房名');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostName: playerName.trim(),
          roomName: roomName.trim(),
          initialChips,
          smallBlind,
          bigBlind,
          maxPlayers,
          targetHands,
          spectatorSeeCards,
          botIntelligence,
        }),
      });
      const data = await res.json();
      if (data.success) {
        reset();
        setIdentity('', playerName.trim(), data.roomId, false);
        connectSocket();
        navigate(`/room/${data.roomId}`);
      } else {
        alert(data.error || '创建失败');
      }
    } catch (e: any) {
      alert('创建房间失败：' + (e?.message || '网络错误') + '，请查看 APP 服务器日志');
    } finally {
      setLoading(false);
    }
  }

  function handleJoin(roomId: string) {
    const id = (roomId || joinRoomId).trim();
    if (!playerName.trim()) {
      alert('请输入昵称');
      return;
    }
    if (!id) {
      alert('请输入房间号');
      return;
    }
    reset();
    setIdentity('', playerName.trim(), id, false);
    connectSocket();
    navigate(`/room/${id}`);
  }

  return (
    <div className="h-dvh w-full relative overflow-hidden felt-texture">
      {/* 全屏入口 */}
      <button
        onClick={toggleFullscreen}
        className="absolute top-3 right-3 z-20 p-3 rounded-full bg-black/50 border border-amber-400/30 text-amber-200/80 active:bg-amber-500/10 transition"
        title={isFullscreen ? '退出全屏' : '全屏'}
      >
        {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
      </button>

      {/* 浮动扑克牌粒子 */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {particles.map(p => (
          <div
            key={p.id}
            className="absolute opacity-20 font-display select-none"
            style={{
              left: `${p.left}%`,
              top: '100%',
              fontSize: p.size,
              color: p.color,
              animation: `float-up ${p.duration}s linear ${p.delay}s infinite`,
            }}
          >
            {p.symbol}
          </div>
        ))}
      </div>

        <div className="relative z-10 h-full overflow-y-auto overflow-x-hidden safe-top">
        <div className="min-h-full flex flex-col px-4 py-5 landscape:px-3 landscape:py-2">
          {/* 标题 */}
          <div className="text-center mb-6 select-none landscape:mb-2">
            <div className="flex items-center justify-center gap-2 mb-1">
              <Sparkles className="w-5 h-5 text-yellow-400" />
              <h1
                className="font-display text-4xl font-black tracking-wider landscape:text-2xl"
                style={{ color: '#d4af37', textShadow: '0 4px 12px rgba(0,0,0,0.6), 0 0 30px rgba(212,175,55,0.4)' }}
              >
                TexPoker
              </h1>
              <Sparkles className="w-5 h-5 text-yellow-400" />
            </div>
            <p className="font-display text-[11px] tracking-[0.4em] text-amber-200/70 uppercase landscape:hidden">
              手机 · 德州扑克
            </p>
          </div>

          <div className="grid grid-cols-1 landscape:grid-cols-2 gap-4 landscape:gap-3">
          {/* 创建房间 */}
          <div className="glass-card rounded-2xl p-4 space-y-4 mb-4 landscape:p-3 landscape:space-y-2">
            <h2 className="font-display text-lg text-amber-200 flex items-center gap-2 landscape:text-base">
              <Dices className="w-5 h-5" />
              创建房间
            </h2>

            <div className="grid grid-cols-1 landscape:grid-cols-2 gap-3">
            <Field label="你的昵称">
              <div className="relative">
                <input
                  type="text"
                  value={playerName}
                  onChange={e => saveName(e.target.value.slice(0, 16))}
                  placeholder="输入昵称"
                  className="w-full bg-black/40 border border-amber-500/40 rounded-xl px-4 py-3 pr-14 text-base text-ivory outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30 transition placeholder:text-amber-100/30 landscape:py-2"
                />
                <button
                  type="button"
                  onClick={randomNickname}
                  title="随机生成昵称"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-full text-xl leading-none active:scale-110 active:bg-white/10 transition"
                >
                  🎲
                </button>
              </div>
            </Field>

            <Field label="房间名称">
              <div className="relative">
                <input
                  type="text"
                  value={roomName}
                  onChange={e => setRoomName(e.target.value.slice(0, 20))}
                  placeholder="如：周五夜战"
                  className="w-full bg-black/40 border border-amber-500/40 rounded-xl px-4 py-3 pr-14 text-base text-ivory outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30 transition placeholder:text-amber-100/30 landscape:py-2"
                />
                <button
                  type="button"
                  onClick={randomRoomName}
                  title="随机生成房名"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-full text-xl leading-none active:scale-110 active:bg-white/10 transition"
                >
                  🎲
                </button>
              </div>
            </Field>
            </div>

            <div className="grid grid-cols-2 landscape:grid-cols-4 gap-3">
              <NumberField label="初始筹码" value={initialChips} onChange={setInitialChips} min={200} step={100} icon={<Coins className="w-4 h-4" />} />
              <NumberField label="最大人数" value={maxPlayers} onChange={v => setMaxPlayers(Math.min(16, Math.max(2, v)))} min={2} max={16} step={2} icon={<Users className="w-4 h-4" />} />
              <NumberField label="小盲注" value={smallBlind} onChange={setSmallBlind} min={1} step={1} />
              <NumberField label="大盲注" value={bigBlind} onChange={setBigBlind} min={2} step={1} />
              <NumberField label="对局手数" value={targetHands} onChange={setTargetHands} min={0} max={100} step={1} />
              <div>
                <label className="block text-xs text-amber-100/70 mb-1.5 tracking-wider uppercase">观众看牌</label>
                <button
                  type="button"
                  onClick={() => setSpectatorSeeCards(v => !v)}
                  className={`flex items-center justify-between w-full h-11 px-3 rounded-xl border transition ${
                    spectatorSeeCards
                      ? 'border-amber-400/60 bg-amber-500/15'
                      : 'border-amber-500/25 bg-black/30'
                  }`}
                >
                  <span className="text-xs text-amber-100/80">
                    {spectatorSeeCards ? '可看底牌' : '不可看底牌'}
                  </span>
                  <span className={`relative w-11 h-6 rounded-full transition ${spectatorSeeCards ? 'bg-amber-400' : 'bg-gray-600'}`}>
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                        spectatorSeeCards ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>
            <p className="text-[10px] text-amber-100/40 -mt-2 landscape:hidden">对局手数：玩满后展示最终积分排名，0 = 不限</p>

            {/* 机器人智能等级 */}
            <div>
              <label className="block text-xs text-amber-100/70 mb-1.5 tracking-wider uppercase">机器人智能等级</label>
              <div className="flex gap-2 p-1 bg-black/30 rounded-xl border border-amber-500/20">
                <button
                  onClick={() => handleSelectBotIntelligence('rule')}
                  className={`flex-1 py-3.5 rounded-lg font-display text-xs tracking-wider flex items-center justify-center gap-1.5 transition landscape:py-2.5 ${botIntelligence === 'rule' ? 'bg-amber-500/30 text-amber-200 gold-border' : 'text-amber-100/50 active:text-amber-100'}`}
                >
                  <Bot className="w-4 h-4" />
                  规则 AI
                </button>
                <button
                  onClick={() => handleSelectBotIntelligence('deepseek')}
                  disabled={deepSeekStatus !== 'available'}
                  title={deepSeekStatus === 'unavailable' ? `DeepSeek 不可用：${deepSeekHint}` : undefined}
                  className={`flex-1 py-3.5 rounded-lg font-display text-xs tracking-wider flex items-center justify-center gap-1.5 transition landscape:py-2.5 ${botIntelligence === 'deepseek' ? 'bg-amber-500/30 text-amber-200 gold-border' : 'text-amber-100/50 active:text-amber-100'} ${deepSeekStatus !== 'available' ? 'opacity-50' : ''}`}
                >
                  <BrainCircuit className="w-4 h-4" />
                  DeepSeek AI
                  <span
                    className={`w-2 h-2 rounded-full ${
                      deepSeekStatus === 'checking'
                        ? 'bg-yellow-400 animate-pulse'
                        : deepSeekStatus === 'available'
                          ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                          : 'bg-red-400/80'
                    }`}
                  />
                </button>
              </div>
              <p className="text-[10px] text-amber-100/40 mt-1 landscape:hidden">
                {botIntelligence === 'deepseek' ? '使用大模型决策，更聪明但每步需 1~3 秒' : '内置规则策略，响应快'}
                {deepSeekStatus !== 'checking' && deepSeekStatus !== 'available' && (
                  <span className="text-red-300/80">（DeepSeek 不可用：{deepSeekHint}）</span>
                )}
              </p>
            </div>

            <button
              onClick={handleCreate}
              disabled={loading}
              className="btn-3d btn-gold w-full !py-3.5 landscape:!py-2.5 flex items-center justify-center gap-2 text-sm"
            >
              <Plus className="w-4 h-4" />
              {loading ? '创建中...' : '创建并进入'}
            </button>
          </div>

          {/* 加入房间 */}
          <div className="glass-card rounded-2xl p-4 space-y-4 mb-4 landscape:p-3 landscape:space-y-2">
            <h2 className="font-display text-lg text-amber-200 flex items-center gap-2 landscape:text-base">
              <LogIn className="w-5 h-5" />
              加入房间
            </h2>

            <div className="flex gap-2">
              <input
                type="text"
                value={joinRoomId}
                onChange={e => setJoinRoomId(e.target.value.toUpperCase().slice(0, 8))}
                placeholder="输入房间号"
                className="flex-1 min-w-0 bg-black/40 border border-amber-500/40 rounded-xl px-4 py-3 text-base uppercase tracking-widest text-ivory outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30 transition placeholder:text-amber-100/30 placeholder:normal-case placeholder:tracking-normal"
              />
              <button
                onClick={() => handleJoin('')}
                className="btn-3d btn-gold !py-3.5 landscape:!py-2.5 px-5 flex items-center gap-1.5 text-sm whitespace-nowrap"
              >
                <LogIn className="w-4 h-4" />
                加入
              </button>
            </div>

            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm text-amber-200/80 tracking-wider">局域网房间</h3>
              <button
                onClick={refreshRooms}
                className="p-3 rounded-lg text-amber-200/70 active:text-amber-200 active:bg-amber-500/10 transition"
                title="刷新"
              >
                <RefreshCw className={`w-4 h-4 ${listLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto scroll-thin pr-1">
              {roomList.length === 0 ? (
                <div className="text-center text-amber-100/40 py-8 text-sm">
                  <Dices className="w-8 h-8 mx-auto mb-2 opacity-50" />
                  暂无公开房间
                </div>
              ) : (
                roomList.map(r => (
                  <div
                    key={r.roomId}
                    className="flex items-center justify-between p-3 rounded-xl bg-black/30 border border-amber-500/20 active:border-amber-400/60 active:bg-amber-500/10 transition"
                    onClick={() => handleJoin(r.roomId)}
                  >
                    <div className="min-w-0">
                      <div className="font-display text-amber-100 tracking-wide truncate">{r.roomName}</div>
                      <div className="text-xs text-amber-100/50 mt-0.5 truncate">
                        房主 {r.hostName} · 房号 <span className="font-mono text-amber-300">{r.roomId}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-amber-200/70 flex-shrink-0">
                      <span className="flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {r.playerCount}/{r.maxPlayers}
                      </span>
                      <button className="btn-3d btn-gold !py-3.5 !px-3.5 text-xs flex items-center gap-1">
                        <LogIn className="w-3 h-3" />
                        加入
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
          </div>

          <p className="text-center text-[11px] text-amber-100/40 tracking-wider pb-4">
            {serverAddress ? (
              <>朋友连接：<span className="text-amber-100/80 font-mono">{serverAddress}</span></>
            ) : (
              '同一网络下任何设备打开本页即可加入对局'
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs text-amber-100/70 mb-1.5 tracking-wider uppercase">{label}</label>
      {children}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step,
  icon,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  icon?: React.ReactNode;
}) {
  const clamp = (v: number) => Math.min(max ?? Number.MAX_SAFE_INTEGER, Math.max(min ?? Number.MIN_SAFE_INTEGER, v));
  const s = step || 1;
  return (
    <div>
      <label className="flex items-center gap-1 text-xs text-amber-100/70 mb-1.5 tracking-wider uppercase">
        {icon}
        {label}
      </label>
      <div className="flex items-stretch gap-1">
        <button
          type="button"
          onClick={() => onChange(clamp(value - s))}
          className="w-11 h-11 flex items-center justify-center rounded-xl bg-amber-500/15 active:bg-amber-500/35 text-amber-200 text-xl font-bold border border-amber-500/25 flex-shrink-0"
          aria-label={`减少${label}`}
        >
          −
        </button>
        <input
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={e => onChange(Number(e.target.value))}
          className="flex-1 min-w-0 bg-black/40 border border-amber-500/40 rounded-xl px-2 py-3 text-center text-base text-ivory outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30 transition landscape:py-2"
        />
        <button
          type="button"
          onClick={() => onChange(clamp(value + s))}
          className="w-11 h-11 flex items-center justify-center rounded-xl bg-amber-500/15 active:bg-amber-500/35 text-amber-200 text-xl font-bold border border-amber-500/25 flex-shrink-0"
          aria-label={`增加${label}`}
        >
          +
        </button>
      </div>
    </div>
  );
}
