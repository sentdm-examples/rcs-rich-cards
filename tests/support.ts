import type { Store, StoreOps } from '../src/store.ts';

export interface Hooks {
  // Runs before every write of a message, inside or outside a transaction.
  beforeSaveMessage?: (message: Parameters<StoreOps['saveMessage']>[0]) => void | Promise<void>;
  // Runs before every write of a send.
  beforeSaveSend?: (send: Parameters<StoreOps['saveSend']>[0]) => void | Promise<void>;
  // Runs before a send is inserted.
  beforeInsertSend?: (send: Parameters<StoreOps['insertSend']>[0]) => void | Promise<void>;
}

const wrap = (ops: StoreOps, hooks: Hooks): StoreOps => ({
  ...ops,
  async saveMessage(message) {
    await hooks.beforeSaveMessage?.(message);
    return ops.saveMessage(message);
  },
  async saveSend(send) {
    await hooks.beforeSaveSend?.(send);
    return ops.saveSend(send);
  },
  async insertSend(send) {
    await hooks.beforeInsertSend?.(send);
    return ops.insertSend(send);
  },
});

// A store that calls the hooks before the writes they name, for the top level calls and for the calls made inside `atomically`.
export function instrument(store: Store, hooks: Hooks): Store {
  return {
    ...wrap(store, hooks),
    atomically: (work) => store.atomically((ops) => work(wrap(ops, hooks))),
    close: () => store.close(),
  };
}
