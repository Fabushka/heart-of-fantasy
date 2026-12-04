import { ID } from '../../core/settings.js';

const KEY = 'hexActionLock';
const PACKET = 'hexActionPacket';

// The active GM arbitrates ownership, but the initiating client runs its own
// callback: dialogs, viewed scene and undo history must stay with that client.
// Ownership is persisted before granting it. A new arbiter cannot overlap a
// still-running operation. Never expire a running action by a wall-clock lease.
export function createActionSync(env) {
  const waiting = new Map();
  const requests = [];
  const finished = new Set();
  const key = packet => `${packet.client}:${packet.request}`;
  let serial = Promise.resolve();
  const dispatch = packet => {
    return env.send({ recipient: null, ...packet, topic: 'hex-action', sender: env.userId, client: env.clientId });
  };
  const reply = (request, kind) => dispatch({ kind, request: request.request, recipient: request.client });

  async function drain() {
    if (!env.isAuthority() || env.readLock()) return;
    while (requests.length) {
      const request = requests.shift();
      if (!env.isGM(request.sender) || finished.has(key(request))) continue;
      await env.writeLock({ request: request.request, client: request.client, user: request.sender });
      if (!env.isAuthority()) return; // Leadership changed while the server acknowledged ownership.
      await reply(request, 'grant');
      return;
    }
  }
  async function arbitrate(packet) {
    if (!env.isAuthority() || !env.isGM(packet.sender)) return;
    const lock = env.readLock();
    if (packet.kind === 'acquire') {
      if (finished.has(key(packet))) return;
      if (lock?.request === packet.request && lock.client === packet.client) return reply(packet, 'grant');
      if (!requests.some(r => r.request === packet.request)) requests.push(packet);
    } else if (packet.kind === 'release' || packet.kind === 'cancel') {
      for (let i = requests.length - 1; i >= 0; i--) {
        if (requests[i].request === packet.request && requests[i].client === packet.client) requests.splice(i, 1);
      }
      if (lock?.request === packet.request && lock.client === packet.client && lock.user === packet.sender) {
        await env.writeLock(null);
      }
      finished.add(key(packet));
      // IDs are random per operation; only recent retransmissions need caching.
      if (finished.size > 1000) finished.delete(finished.values().next().value);
      await reply(packet, 'released');
    }
    await drain();
  }
  function receive(packet) {
    if (packet?.topic !== 'hex-action' || typeof packet.request !== 'string' || typeof packet.client !== 'string') return;
    if (packet.kind === 'grant' || packet.kind === 'released') {
      if (packet.sender !== env.authorityId() || packet.recipient !== env.clientId) return;
      if (env.authorityClient && packet.client !== env.authorityClient()) return;
      const pending = waiting.get(packet.request);
      if (pending?.kind === packet.kind) {
        waiting.delete(packet.request); clearTimeout(pending.timer); pending.resolve();
      }
      return;
    }
    serial = serial.then(() => arbitrate(packet)).catch(env.report);
    return serial;
  }
  function exchange(kind, request, response) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(request);
        if (kind === 'acquire') Promise.resolve(dispatch({ kind: 'cancel', request })).catch(env.report);
        reject(new Error(kind === 'acquire'
          ? 'Не удалось дождаться очереди похода. Действие не выполнено; проверьте подключение ГМ.'
          : 'Действие завершено, но освобождение очереди не подтверждено. Не повторяйте его автоматически.'));
      }, env.timeout ?? 30000);
      waiting.set(request, { kind: response, resolve, timer });
      Promise.resolve(dispatch({ kind, request })).catch(error => {
        waiting.delete(request); clearTimeout(timer); reject(error);
      });
    });
  }
  return {
    receive,
    resume() { serial = serial.then(drain).catch(env.report); return serial; },
    async run(action) {
      if (!env.isGM(env.userId)) return false;
      if (!env.authorityId()) throw new Error('Нет подключённого ГМ для синхронизации похода.');
      if (env.authorityClient && !env.authorityClient()) throw new Error('Обновите открытые GM-клиенты Foundry: координатор похода ещё не подключён.');
      const request = env.randomId();
      await exchange('acquire', request, 'grant');
      try { return await action(); }
      finally { await exchange('release', request, 'released'); }
    },
  };
}

let sync;
export function registerJourneySync() {
  game.settings.register(ID, KEY, { scope: 'world', config: false, type: Object, default: null });
}
export async function startJourneySync() {
  if (sync || !game.user.isGM) return;
  const clientId = foundry.utils.randomID(24);
  // One arbiter session even if the designated GM has several tabs open.
  await game.user.setFlag(ID, 'hexSyncClient', clientId);
  sync = createActionSync({
    userId: game.user.id, clientId,
    authorityId: () => game.users.activeGM?.id,
    authorityClient: () => game.users.activeGM?.getFlag(ID, 'hexSyncClient'),
    isAuthority: () => game.users.activeGM?.id === game.user.id && game.user.getFlag(ID, 'hexSyncClient') === clientId,
    isGM: id => !!game.users.get(id)?.isGM && !!game.users.get(id)?.active,
    readLock: () => game.settings.get(ID, KEY),
    writeLock: value => game.settings.set(ID, KEY, value),
    randomId: () => foundry.utils.randomID(24),
    // Document updates use Foundry's authenticated, server-acknowledged transport.
    // No custom socket channel or world restart is needed. The hook sees remote
    // writes; the local echo also covers updates with no document diff.
    send: async packet => { await game.user.setFlag(ID, PACKET, packet); sync.receive(packet); },
    report: error => console.error(`${ID} | синхронизация похода`, error),
  });
  Hooks.on('updateUser', (user, changes, _options, userId) => {
    if (user.id !== userId || !changes.flags?.[ID]?.[PACKET]) return;
    sync.receive(foundry.utils.deepClone(user.getFlag(ID, PACKET)));
  });
}
export const synchronized = action => {
  if (!sync) throw new Error('Синхронизация похода ещё не готова. Обновите клиент Foundry.');
  return sync.run(action);
};
export const actionLocked = () => !!game.settings.get(ID, KEY);

export async function recoverJourneySync() {
  if (!game.user.isGM) return false;
  if (game.users.activeGM?.id !== game.user.id) {
    ui.notifications.warn('Восстановление очереди выполняет активный ГМ Foundry.');
    return false;
  }
  const lock = game.settings.get(ID, KEY);
  if (!lock) return false;
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: 'Восстановить очередь похода' }, rejectClose: false,
    content: '<p>Снимать блокировку можно только если выполнявший действие клиент закрыт или его действие уже завершилось. Не снимайте её, пока другой ГМ отвечает на диалог.</p><p>Время и события не откатываются. Снять блокировку прерванного действия?</p>',
  });
  if (!confirmed || game.users.activeGM?.id !== game.user.id) return false;
  if (JSON.stringify(game.settings.get(ID, KEY)) !== JSON.stringify(lock)) {
    ui.notifications.info('Очередь уже изменилась; сброс не нужен.');
    return false;
  }
  await game.settings.set(ID, KEY, null);
  await sync?.resume();
  return true;
}
