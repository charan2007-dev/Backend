// In-memory presence tracking to avoid excessive MongoDB writes.
const userSockets = new Map(); // userId -> Set<socketId>
const roomOnline = new Map();  // roomId -> Map<userId, userSummary>

export function registerSocket(userId, socketId) {
  const uid = String(userId);
  if (!userSockets.has(uid)) userSockets.set(uid, new Set());
  userSockets.get(uid).add(socketId);
  return userSockets.get(uid).size === 1;
}

export function unregisterSocket(userId, socketId) {
  const uid = String(userId);
  const set = userSockets.get(uid);
  if (!set) return true;
  set.delete(socketId);
  if (set.size === 0) {
    userSockets.delete(uid);
    return true;
  }
  return false;
}

export function isUserOnline(userId) {
  const set = userSockets.get(String(userId));
  return Boolean(set && set.size > 0);
}

export function getTotalOnlineCount() {
  return userSockets.size;
}

export function joinRoomPresence(roomId, user) {
  const rid = String(roomId);
  const uid = String(user._id || user.id);
  if (!roomOnline.has(rid)) roomOnline.set(rid, new Map());
  roomOnline.get(rid).set(uid, {
    _id: uid,
    id: uid,
    username: user.username,
    displayName: user.displayName || user.username,
    avatar: user.avatar || '',
    isOnline: true,
  });
  return getRoomOnlineUsers(rid);
}

export function leaveRoomPresence(roomId, userId) {
  const rid = String(roomId);
  const uid = String(userId);
  const map = roomOnline.get(rid);
  if (!map) return [];
  map.delete(uid);
  if (map.size === 0) roomOnline.delete(rid);
  return getRoomOnlineUsers(rid);
}

export function removeUserFromAllRooms(userId) {
  const uid = String(userId);
  const affectedRoomIds = [];
  for (const [rid, map] of roomOnline.entries()) {
    if (map.has(uid)) {
      map.delete(uid);
      affectedRoomIds.push(rid);
      if (map.size === 0) roomOnline.delete(rid);
    }
  }
  return affectedRoomIds;
}

export function getRoomOnlineUsers(roomId) {
  const map = roomOnline.get(String(roomId));
  return map ? Array.from(map.values()) : [];
}

export function getRoomOnlineCount(roomId) {
  const map = roomOnline.get(String(roomId));
  return map ? map.size : 0;
}

export function clearRoomPresence(roomId) {
  roomOnline.delete(String(roomId));
}
