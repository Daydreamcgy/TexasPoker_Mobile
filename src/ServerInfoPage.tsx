import { useEffect, useRef, useState } from 'react';
import { Browser } from '@capacitor/browser';

const BASE_URL = 'http://127.0.0.1:5199';

export default function ServerInfoPage() {
  const [status, setStatus] = useState<'starting' | 'ready'>('starting');
  const [address, setAddress] = useState('');
  const [logs, setLogs] = useState<string[]>([]);
  const [devUrl, setDevUrl] = useState(() => localStorage.getItem('texpoker_dev_url') || '10.1.4.196:5199');
  const autoOpened = useRef(false);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`${BASE_URL}/api/health`, { cache: 'no-store' });
        const data = await res.json();
        if (data?.success) {
          setStatus('ready');
          const ip = (data.ips || []).find((x: string) => x && x !== '127.0.0.1');
          if (ip) setAddress(`http://${ip}:5199`);
          if (!autoOpened.current) {
            autoOpened.current = true;
            setTimeout(() => {
              Browser.open({ url: BASE_URL }).catch(() => {});
            }, 1200);
          }
        } else {
          setStatus('starting');
        }
      } catch {
        setStatus('starting');
      }
    };

    const loadLogs = async () => {
      try {
        const res = await fetch(`${BASE_URL}/api/logs`, { cache: 'no-store' });
        const data = await res.json();
        if (data?.lines) setLogs(data.lines.slice(-80));
      } catch {
        // ignore
      }
    };

    load();
    loadLogs();
    const timer = setInterval(() => {
      load();
      loadLogs();
    }, 3000);
    return () => clearInterval(timer);
  }, []);

  const openGame = () => {
    Browser.open({ url: BASE_URL }).catch(() => {});
  };

  const openDevServer = () => {
    const url = devUrl.trim().replace(/^https?:\/\//, '');
    if (!url) return;
    localStorage.setItem('texpoker_dev_url', url);
    Browser.open({ url: `http://${url}` }).catch(() => {});
  };

  return (
    <div className="min-h-screen bg-[#0f1a12] text-[#e8f5ec] p-6 box-border">
      <h1 className="text-[22px] font-bold text-[#7fe0a8] mb-1">德州扑克 · 手机服务器</h1>
      <p className="text-[13px] text-[#8fb99a] mb-5">此页面用于管理服务器，游戏将自动在浏览器中打开</p>

      <div className="text-[15px] mb-4">
        {status === 'ready' ? '🟢 服务器运行中' : '⏳ 正在启动服务器…'}
      </div>

      {address && (
        <div className="bg-[#14261a] border border-[#2d5c3d] rounded-xl p-3.5 mb-4">
          <div className="text-[13px] text-[#8fb99a] mb-1.5">朋友连接地址（同一 Wi-Fi / 热点）</div>
          <div className="text-[20px] font-bold text-[#7fe0a8] break-all">{address}</div>
        </div>
      )}

      {/* 开发模式：连电脑上的开发服务器，免打包热更新调试 */}
      <div className="bg-[#1a1f2e] border border-[#3a4a6b] rounded-xl p-3.5 mb-4">
        <div className="text-[13px] text-[#9fb8e8] mb-1.5">开发模式（免打包调试）</div>
        <div className="flex gap-2 mb-2">
          <input
            type="text"
            value={devUrl}
            onChange={e => setDevUrl(e.target.value)}
            placeholder="电脑IP:5199，如 10.1.4.196:5199"
            className="flex-1 min-w-0 bg-[#0d1117] border border-[#3a4a6b] rounded-lg px-3 py-2 text-[14px] text-white outline-none focus:border-[#6b8fd4]"
          />
          <button
            onClick={openDevServer}
            className="px-3 py-2 rounded-lg bg-[#3a6fd4] text-white text-[14px] active:opacity-80"
          >
            打开
          </button>
        </div>
        <div className="text-[12px] text-[#7c93bd]">
          在电脑上运行 npm run dev，手机和电脑连同一 Wi-Fi，点「打开」即可实时调试，改代码不用重新打包。
        </div>
      </div>

      <button
        onClick={openGame}
        className="w-full py-3.5 text-[16px] rounded-xl bg-[#2f9e57] text-white mb-4 active:opacity-80"
      >
        在浏览器中打开游戏
      </button>

      <div className="text-[13px] text-[#8fb99a] leading-relaxed mb-4">
        · 朋友连上同一个 Wi-Fi 或你的热点<br />
        · 在浏览器打开上方地址即可加入对局<br />
        · 热点密码和房间号就是访问权限<br />
        · 请保持本 APP 在前台并接通电源
      </div>

      <div className="text-[14px] text-[#7fe0a8] mb-1.5">服务器日志</div>
      <pre className="bg-[#0a120c] border border-[#1e3a28] rounded-xl p-2.5 text-[11px] leading-relaxed text-[#9fd3ae] max-h-[38vh] overflow-auto whitespace-pre-wrap break-all">
        {logs.length ? logs.join('\n') : '（暂无日志）'}
      </pre>
    </div>
  );
}
