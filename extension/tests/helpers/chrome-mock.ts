type StorageItems = Record<string, unknown>;

export interface StorageAreaMock {
  get(keys?: string | string[] | StorageItems | null): Promise<StorageItems>;
  set(items: StorageItems): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
  snapshot(): StorageItems;
}

function createStorageArea(): StorageAreaMock {
  let data: StorageItems = {};

  return {
    async get(keys?: string | string[] | StorageItems | null): Promise<StorageItems> {
      if (typeof keys === 'string') {
        return keys in data ? { [keys]: data[keys] } : {};
      }
      if (Array.isArray(keys)) {
        const result: StorageItems = {};
        for (const key of keys) {
          if (key in data) {
            result[key] = data[key];
          }
        }
        return result;
      }
      if (keys && typeof keys === 'object') {
        const result: StorageItems = {};
        for (const [key, fallback] of Object.entries(keys)) {
          result[key] = key in data ? data[key] : fallback;
        }
        return result;
      }
      return { ...data };
    },
    async set(items: StorageItems): Promise<void> {
      Object.assign(data, items);
    },
    async remove(keys: string | string[]): Promise<void> {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        delete data[key];
      }
    },
    async clear(): Promise<void> {
      data = {};
    },
    snapshot(): StorageItems {
      return { ...data };
    },
  };
}

export interface ChromeMock {
  storage: {
    local: StorageAreaMock;
    session: StorageAreaMock;
  };
  reset(): void;
}

export function installChromeMock(): ChromeMock {
  const local = createStorageArea();
  const session = createStorageArea();
  const mock: ChromeMock = {
    storage: { local, session },
    reset() {
      void local.clear();
      void session.clear();
    },
  };
  (globalThis as unknown as { chrome: ChromeMock }).chrome = mock;
  return mock;
}
