// Small in-memory IndexedDB subset used by the hybrid-storage regression
// tests. It implements only the operations the production adapter uses and
// allows deterministic open/transaction/quota failures.

type Listener = (event: unknown) => void;

class MiniEmitter {
  private listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: unknown) {
    const property = (this as unknown as Record<string, unknown>)[`on${type}`];
    if (typeof property === "function") (property as Listener)(event);
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

class FakeRequest extends MiniEmitter {
  result: unknown;
  error: unknown = null;
  onsuccess: Listener | null = null;
  onerror: Listener | null = null;
  onblocked: Listener | null = null;
  onupgradeneeded: Listener | null = null;
}

type StoreApi = {
  get: (key: string) => FakeRequest;
  getAllKeys: () => FakeRequest;
  getAll: () => FakeRequest;
  put: (value: unknown, key: string) => FakeRequest;
  delete: (key: string) => FakeRequest;
  clear: () => FakeRequest;
};

class FakeTransaction extends MiniEmitter {
  error: unknown = null;
  oncomplete: Listener | null = null;
  onabort: Listener | null = null;
  onerror: Listener | null = null;
  private active = true;
  private pending = 0;
  private commitScheduled = false;
  private local = new Map<string, Map<string, unknown>>();

  constructor(
    private readonly factory: FakeIndexedDB,
    private readonly databaseName: string,
    private readonly dbStores: Map<string, Map<string, unknown>>,
    private readonly storeNames: string[],
    private readonly mode: IDBTransactionMode,
  ) {
    super();
    for (const name of storeNames) {
      const source = dbStores.get(name);
      if (!source) throw new DOMException(`Store ${name} missing`, "NotFoundError");
      this.local.set(name, mode === "readwrite" ? new Map(source) : source);
    }
  }

  private enqueue(run: (request: FakeRequest) => void): FakeRequest {
    const request = new FakeRequest();
    if (!this.active) {
      request.error = new DOMException("Transaction is not active", "TransactionInactiveError");
      queueMicrotask(() => request.emit("error", { target: request }));
      return request;
    }
    this.pending++;
    queueMicrotask(() => {
      if (!this.active) return;
      run(request);
      this.pending--;
      this.maybeCommit();
    });
    return request;
  }

  objectStore(name: string): StoreApi {
    if (!this.active) throw new DOMException("Transaction is not active", "TransactionInactiveError");
    if (!this.storeNames.includes(name)) {
      throw new DOMException(`Store ${name} not in transaction`, "NotFoundError");
    }
    const map = this.local.get(name)!;
    const write = (
      action: "put" | "delete" | "clear",
      args: unknown[],
    ): FakeRequest => {
      const key = action === "put" ? String(args[1]) : action === "delete" ? String(args[0]) : undefined;
      return this.enqueue((request) => {
        const factory = this.factory;
        const injected = factory.beforeWrite?.({
          databaseName: this.databaseName,
          storeName: name,
          action,
          key,
          value: args[0],
          mode: this.mode,
          stores: this.storeNames,
        });
        const shouldFail = injected !== undefined || (factory.failWrites && (
          factory.failWriteKey === undefined ||
          (key !== undefined && key === factory.failWriteKey)
        ));
        if (shouldFail) {
          const error = injected !== undefined ? injected : factory.writeError;
          request.error = error;
          request.emit("error", { target: request });
          this.abortInternal(error);
          return;
        }
        if (action === "put") map.set(key!, args[0]);
        else if (action === "delete") map.delete(key!);
        else map.clear();
        request.result = key;
        request.emit("success", { target: request });
      });
    };
    return {
      get: (key: string) => this.enqueue((request) => {
        const injected = this.factory.beforeRead?.({
          databaseName: this.databaseName,
          storeName: name,
          key,
          mode: this.mode,
          stores: this.storeNames,
        });
        if (injected && "error" in injected) {
          request.error = injected.error;
          request.emit("error", { target: request });
          this.abortInternal(injected.error);
          return;
        }
        request.result = injected && "value" in injected ? injected.value : map.get(key);
        request.emit("success", { target: request });
      }),
      getAllKeys: () => this.enqueue((request) => {
        request.result = [...map.keys()];
        request.emit("success", { target: request });
      }),
      getAll: () => this.enqueue((request) => {
        request.result = [...map.values()];
        request.emit("success", { target: request });
      }),
      put: (value: unknown, key: string) => write("put", [value, key]),
      delete: (key: string) => write("delete", [key]),
      clear: () => write("clear", []),
    };
  }

  private maybeCommit() {
    if (!this.active || this.pending > 0 || this.commitScheduled) return;
    this.commitScheduled = true;
    queueMicrotask(() => {
      this.commitScheduled = false;
      if (!this.active || this.pending > 0) return;
      this.commit();
    });
  }

  private commit() {
    if (!this.active) return;
    this.active = false;
    if (this.mode === "readwrite") {
      for (const [name, map] of this.local) {
        this.dbStores.set(name, new Map(map));
      }
      this.factory.afterCommit?.(this.databaseName);
    }
    this.emit("complete", { target: this });
  }

  abortInternal(error: unknown) {
    if (!this.active) return;
    this.active = false;
    this.error = error;
    this.emit("error", { target: this });
    this.emit("abort", { target: this });
  }

  abort() {
    this.abortInternal(new DOMException("Transaction aborted", "AbortError"));
  }
}

export class FakeIndexedDB {
  private databases = new Map<string, Map<string, Map<string, unknown>>>();
  openMode: "ok" | "fail" | "blocked" | "hang" = "ok";
  openCalls = 0;
  failWrites = false;
  writeError: unknown = new DOMException("Quota exceeded", "QuotaExceededError");
  failWriteKey: string | undefined;
  afterCommit: ((databaseName: string) => void) | undefined;
  beforeWrite: ((info: {
    databaseName: string;
    storeName: string;
    action: "put" | "delete" | "clear";
    key: string | undefined;
    value: unknown;
    mode: IDBTransactionMode;
    stores: readonly string[];
  }) => unknown) | undefined;
  beforeRead: ((info: {
    databaseName: string;
    storeName: string;
    key: string;
    mode: IDBTransactionMode;
    stores: readonly string[];
  }) => { error: unknown } | { value: unknown } | undefined) | undefined;
  beforeTransaction: ((info: {
    databaseName: string;
    stores: readonly string[];
    mode: IDBTransactionMode;
  }) => unknown) | undefined;

  open(name: string, _version?: number): FakeOpenRequest {
    this.openCalls++;
    const request = new FakeOpenRequest();
    queueMicrotask(() => {
      if (this.openMode === "hang") return;
      if (this.openMode === "blocked") {
        request.emit("blocked", { target: request });
        return;
      }
      if (this.openMode === "fail") {
        request.error = new DOMException("Open failed", "UnknownError");
        request.emit("error", { target: request });
        return;
      }
      const existed = this.databases.has(name);
      if (!existed) this.databases.set(name, new Map());
      const stores = this.databases.get(name)!;
      const db = new FakeDatabase(this, stores);
      request.result = db;
      if (!existed) request.emit("upgradeneeded", { target: request });
      request.emit("success", { target: request });
    });
    return request;
  }

  records(databaseName = "labeldesk-hybrid-storage"): Map<string, unknown> {
    return this.databases.get(databaseName)?.get("records") ?? new Map();
  }

  meta(databaseName = "labeldesk-hybrid-storage"): Map<string, unknown> {
    return this.databases.get(databaseName)?.get("meta") ?? new Map();
  }
}

class FakeOpenRequest extends MiniEmitter {
  result: unknown;
  error: unknown = null;
  onupgradeneeded: Listener | null = null;
  onsuccess: Listener | null = null;
  onerror: Listener | null = null;
  onblocked: Listener | null = null;
}

class FakeStoreNames {
  constructor(private readonly stores: Map<string, Map<string, unknown>>) {}
  contains(name: string) { return this.stores.has(name); }
  get length() { return this.stores.size; }
  *[Symbol.iterator]() { yield* this.stores.keys(); }
}

class FakeDatabase {
  onversionchange: Listener | null = null;
  onclose: Listener | null = null;
  objectStoreNames: FakeStoreNames;

  constructor(
    private readonly factory: FakeIndexedDB,
    private readonly stores: Map<string, Map<string, unknown>>,
  ) {
    this.objectStoreNames = new FakeStoreNames(stores);
  }

  createObjectStore(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new Map());
    return { name };
  }

  transaction(storeNames: string | string[], mode: IDBTransactionMode = "readonly"): FakeTransaction {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];
    const injected = this.factory.beforeTransaction?.({
      databaseName: "labeldesk-hybrid-storage",
      stores: names,
      mode,
    });
    if (injected !== undefined) {
      throw injected instanceof Error
        ? injected
        : new DOMException("Transaction rejected", "InvalidStateError");
    }
    return new FakeTransaction(
      this.factory,
      "labeldesk-hybrid-storage",
      this.stores,
      names,
      mode,
    );
  }

  close() { /* no-op */ }
}

/** Install a fake IndexedDB on globalThis and return the factory. */
export const installFakeIndexedDB = (): FakeIndexedDB => {
  const factory = new FakeIndexedDB();
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: factory,
  });
  return factory;
};

export const uninstallFakeIndexedDB = (): void => {
  Reflect.deleteProperty(globalThis, "indexedDB");
};
