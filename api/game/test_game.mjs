/**
 * 快速验证游戏引擎的翻牌逻辑
 */
import {
  createRoom,
  addPlayer,
  sitDown,
  startNewHand,
  handleAction,
  getPublicState,
  getRoom,
} from './engine.js';

// 创建房间
const { roomId } = createRoom({
  hostName: 'TestHost',
  roomName: 'Test',
  initialChips: 1000,
  smallBlind: 10,
  bigBlind: 20,
  maxPlayers: 6,
});

// 添加 2 个玩家
const p1 = addPlayer(roomId, 'Alice');
const p2 = addPlayer(roomId, 'Bob');
if ('error' in p1 || 'error' in p2) {
  console.error('Failed to add players');
  process.exit(1);
}

const aId = (p1 as { playerId: string }).playerId;
const bId = (p2 as { playerId: string }).playerId;

// 更新 hostId（第一个加入的成为房主）
const room = getRoom(roomId)!;
room.state.hostId = aId;

// 入座
sitDown(roomId, aId, 0);
sitDown(roomId, bId, 1);

// 开始游戏
const result = startNewHand(roomId, aId);
if (!result.success) {
  console.error('Failed to start:', result.message);
  process.exit(1);
}

console.log('=== 发牌后状态 ===');
let state = getPublicState(roomId)!;
console.log(`Phase: ${state.phase}, Pot: ${state.pot}, CurrentBet: ${state.currentBet}`);
console.log(`Dealer: seat${state.dealerIndex}, CurrentPlayer: seat${state.currentPlayerIndex}`);
for (const p of state.players) {
  console.log(`  ${p.name}: chips=${p.chips} seat=${p.seatIndex} bet=${p.currentBet} acted=${p.hasActed} sitting=${p.isSitting} folded=${p.isFolded}`);
}

// 翻前第一人行动（SB 或 UTG）
const firstAction: any = { type: 'call' };
const r1 = handleAction(roomId, room.players.find(p => p.seatIndex === state.currentPlayerIndex)!.playerId, firstAction);
console.log(`\n=== 第1人叫注(${room.players.find(p => p.seatIndex === state.currentPlayerIndex)?.name}) ===`);
console.log(`Result: ${JSON.stringify(r1)}`);

state = getPublicState(roomId)!;
console.log(`Phase: ${state.phase}, Pot: ${state.pot}, CurrentBet: ${state.currentBet}, CurrentPlayer: seat${state.currentPlayerIndex}`);
for (const p of state.players) {
  console.log(`  ${p.name}: chips=${p.chips} seat=${p.seatIndex} bet=${p.currentBet} acted=${p.hasActed} folded=${p.isFolded}`);
}

// 如果还有玩家需要行动
while (state.phase === 'preflop') {
  const cpIdx = state.currentPlayerIndex;
  const cp = room.players.find(p => p.seatIndex === cpIdx);
  if (!cp) {
    console.log(`No player at seat ${cpIdx}, breaking`);
    break;
  }
  const callAmount = state.currentBet - cp.currentBet;
  const actionType = callAmount === 0 ? 'check' : 'call';
  const r = handleAction(roomId, cp.playerId, { type: actionType } as any);
  console.log(`\n=== ${cp.name} ${actionType}${actionType === 'call' ? ` ${callAmount}` : ''} ===`);
  console.log(`Result: ${JSON.stringify(r)}`);
  
  state = getPublicState(roomId)!;
  console.log(`Phase: ${state.phase}, Pot: ${state.pot}, CommunityCards: ${state.communityCards.length}`);
  if (state.phase === 'flop') {
    console.log(`FLOP DEALT! Cards: ${JSON.stringify(state.communityCards)}`);
  }
}

console.log('\n=== FINAL ===');
console.log(`Phase: ${state.phase}, Pot: ${state.pot}, CommunityCards: ${state.communityCards.length}`);
