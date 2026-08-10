import { Router } from 'express';
import {
  createRoom,
  listRooms,
  roomExists,
} from '../game/engine.js';

const router: Router = Router();

// 创建房间
router.post('/', (req, res) => {
  const { hostName, roomName, initialChips, smallBlind, bigBlind, maxPlayers, botIntelligence, targetHands, spectatorSeeCards } = req.body || {};
  if (!hostName || !roomName) {
    res.status(400).json({ success: false, error: '房主昵称与房名必填' });
    return;
  }
  const chips = Number(initialChips) || 1000;
  const sb = Number(smallBlind) || 10;
  const bb = Number(bigBlind) || 20;
  const max = Math.min(16, Math.max(2, Number(maxPlayers) || 6));
  const botIntel = botIntelligence === 'deepseek' ? 'deepseek' : 'rule';
  const target = Number(targetHands);
  const { roomId } = createRoom({
    hostName,
    roomName,
    initialChips: chips,
    smallBlind: sb,
    bigBlind: bb,
    maxPlayers: max,
    botIntelligence: botIntel,
    targetHands: Number.isFinite(target) ? target : 0,
    spectatorSeeCards: spectatorSeeCards !== false,
  });
  res.json({ success: true, roomId });
});

// 房间列表
router.get('/', (_req, res) => {
  res.json({ success: true, rooms: listRooms() });
});

// 房间详情
router.get('/:roomId', (req, res) => {
  const { roomId } = req.params;
  if (!roomExists(roomId)) {
    res.status(404).json({ success: false, error: '房间不存在' });
    return;
  }
  res.json({ success: true, roomId });
});

export default router;
