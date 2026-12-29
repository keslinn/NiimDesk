// Same-origin hybrid storage for heavy NiimDesk records.
//
// Small preferences stay in localStorage. Label archives, the default
// template, custom fonts and custom icons are mirrored once into IndexedDB
// (raw string values, keyed by their original localStorage keys) and from then
// on IndexedDB is the only authority for them. The old localStorage values are
// left untouched as a recovery copy, but a small authority marker prevents
// them from being treated as current again if IndexedDB is later unavailable.

export const HYBRID_DB_NAME = "labeldesk-hybrid-storage";
export const HYBRID_DB_VERSION = 1;
export const HYBRID_RECORDS_STORE = "records";
export const HYBRID_META_STORE = "meta";
export const HYBRID_META_KEY = "migration_v1";
export const HYBRID_MARKER_KEY = "labeldesk_hybrid_storage_v1";
export const HYBRID_SYNC_KEY = "labeldesk_hybrid_sync_v1";
export const HYBRID_MIGRATION_LOCK = "labeldesk-hybrid-migration";
export const HYBRID_OPEN_TIMEOUT_MS = 2000;
export const LEGACY_LABEL_MIGRATION_KEY = "label_library_migrations_v1";
export const HYBRID_LEGACY_DATA_KEYS = [
  "default_template",
  "user_fonts",
  "user_icons",
  LEGACY_LABEL_MIGRATION_KEY,
] as const;

export const isHybridManagedKey = (key: string): boolean =>
  key.startsWith("saved_label") || key === "default_template" ||
  key === "user_fonts" || key === "user_icons" ||
  key === LEGACY_LABEL_MIGRATION_KEY;

export type HybridStorageWarning =
  | { code: "indexeddb-unavailable" }
  | { code: "indexeddb-blocked"; detail: string }
  | { code: "indexeddb-open-failed"; detail: string }
  | { code: "migration-coordination-unavailable" }
  | { code: "migration-read-failed"; detail: string }
  | { code: "migration-write-failed"; detail: string }
  | { code: "migration-verify-failed"; detail: string }
  | { code: "migration-marker-failed"; detail: string };

export type HybridStorageState =
  | { mode: "legacy"; warning: HybridStorageWarning | null }
  | { mode: "indexeddb"; warning: null }
  | { mode: "unavailable"; error: HybridStorageUnavailableError; detail: string };

export type HybridChangeSection =
  | "labels"
  | "default_template"
  | "user_fonts"
  | "user_icons";

export class HybridStorageUnavailableError extends Error {
  constructor(readonly detail: string, options?: ErrorOptions) {
    super(`Hybrid storage is unavailable: ${detail}`, options);
    this.name = "HybridStorageUnavailableError";
  }
}

const unavailableState = (detail: string, cause?: unknown): HybridStorageState => ({
  mode: "unavailable",
  error: new HybridStorageUnavailableError(detail, { cause }),
  detail,
});

const legacyState = (warning: HybridStorageWarning | null): HybridStorageState => ({
  mode: "legacy",
  warning,
});

const errorDetail = (error: unknown): string => {
  if (error && typeof error === "object") {
    const named = error as { name?: unknown; message?: unknown };
    const name = typeof named.name === "string" && named.name !== "Error" ? named.name : "";
    const message = typeof named.message === "string" ? named.message : "";
    if (name && message) return `${name}: ${message}`;
    if (name) return name;
    if (message) return message;
  }
  return String(error);
};

const indexedDBApi = (): IDBFactory | null => {
  try {
    const candidate = globalThis.indexedDB as IDBFactory | undefined;
    return candidate && typeof candidate.open === "function" ? candidate : null;
  } catch {
    return null;
  }
};

export const hasIndexedDBApi = (): boolean => indexedDBApi() !== null;

type MarkerState =
  | { status: "absent" }
  | { status: "active" }
  | { status: "invalid"; detail: string };

const storageKeyPresent = (key: string): boolean => {
  try {
    if (typeof localStorage.length === "number" && typeof localStorage.key === "function") {
      for (let index = 0; index < localStorage.length; index++) {
        if (localStorage.key(index) === key) return true;
      }
      return false;
    }
    return key in localStorage;
  } catch {
    return true;
  }
};

const readMarker = (): MarkerState => {
  if (!storageKeyPresent(HYBRID_MARKER_KEY)) return { status: "absent" };
  let raw: string | null;
  try {
    raw = localStorage.getItem(HYBRID_MARKER_KEY);
  } catch (error) {
    return { status: "invalid", detail: `authority marker could not be read (${errorDetail(error)})` };
  }
  if (raw === null) return { status: "absent" };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) &&
      (parsed as Record<string, unknown>).version === 1 &&
      (parsed as Record<string, unknown>).authority === "indexeddb"
    ) {
      return { status: "active" };
    }
    return { status: "invalid", detail: "authority marker has an unsupported shape" };
  } catch (error) {
    return { status: "invalid", detail: `authority marker is invalid (${errorDetail(error)})` };
  }
};

/** True when localStorage records a completed migration to IndexedDB. */
export const hasHybridAuthorityMarker = (): boolean => readMarker().status === "active";

/**
 * True when any authority marker is present, including an unreadable or
 * corrupted one. A present marker must never let a caller fall back to the
 * synchronous legacy localStorage path, but only hasHybridAuthorityMarker()
 * proves that migration was completed successfully.
 */
export const hasHybridStorageMarker = (): boolean => readMarker().status !== "absent";

/** Hybrid mode is required whenever IndexedDB exists or any marker is present. */
export const requiresHybridStorage = (): boolean =>
  hasIndexedDBApi() || hasHybridStorageMarker();

let cachedDb: IDBDatabase | null = null;
let openingDb: Promise<IDBDatabase> | null = null;

const openDatabase = (): Promise<IDBDatabase> => {
  if (cachedDb) return Promise.resolve(cachedDb);
  if (openingDb) return openingDb;
  const factory = indexedDBApi();
  if (!factory) return Promise.reject(new Error("IndexedDB is not available"));
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    let blocked = false;
    const request = factory.open(HYBRID_DB_NAME, HYBRID_DB_VERSION);
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      action();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error(blocked
        ? "IndexedDB open was blocked"
        : "IndexedDB open timed out")));
    }, HYBRID_OPEN_TIMEOUT_MS);
    request.onupgradeneeded = () => {
      try {
        const db = request.result;
        if (!db.objectStoreNames.contains(HYBRID_RECORDS_STORE)) {
          db.createObjectStore(HYBRID_RECORDS_STORE);
        }
        if (!db.objectStoreNames.contains(HYBRID_META_STORE)) {
          db.createObjectStore(HYBRID_META_STORE);
        }
      } catch (error) {
        finish(() => reject(error));
      }
    };
    request.onblocked = () => {
      blocked = true;
      finish(() => reject(new Error("IndexedDB open was blocked")));
    };
    request.onerror = () => {
      finish(() => reject(request.error ?? new Error("IndexedDB open failed")));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        try { db.close(); } catch { /* ignore */ }
        return;
      }
      finish(() => {
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // Ignore close errors from a version change.
          }
          if (cachedDb === db) cachedDb = null;
        };
        db.onclose = () => {
          if (cachedDb === db) cachedDb = null;
        };
        cachedDb = db;
        resolve(db);
      });
    };
  });
  const wrapped = opening.finally(() => {
    if (openingDb === wrapped) openingDb = null;
  });
  openingDb = wrapped;
  return wrapped;
};

const runTransaction = <T>(
  stores: string[],
  mode: IDBTransactionMode,
  operation: (
    tx: IDBTransaction,
    setResult: (value: T) => void,
    fail: (error: unknown) => void,
  ) => void,
): Promise<T> => {
  let db: IDBDatabase;
  return openDatabase().then(candidate => {
    db = candidate;
    if (candidate.objectStoreNames.contains(HYBRID_RECORDS_STORE) === false) {
      throw new Error("IndexedDB records store is missing");
    }
    return undefined;
  }).then(() => new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db!.transaction(stores, mode);
    } catch (error) {
      reject(error);
      return;
    }
    let result!: T;
    let failure: unknown;
    const fail = (error: unknown) => {
      if (failure === undefined) failure = error;
      try {
        tx.abort();
      } catch {
        // Transaction may already be aborting.
      }
    };
    tx.oncomplete = () => {
      if (failure !== undefined) reject(failure);
      else resolve(result);
    };
    tx.onabort = () => {
      reject(failure ?? tx.error ?? new DOMException("IndexedDB transaction aborted", "AbortError"));
    };
    tx.onerror = () => {
      if (failure === undefined) failure = tx.error ?? new Error("IndexedDB transaction failed");
    };
    try {
      operation(tx, value => { result = value; }, fail);
    } catch (error) {
      fail(error);
    }
  }));
};

type StoredRecord = [key: string, raw: string];

type MigrationMeta =
  | { status: "missing" }
  | { status: "invalid"; detail: string }
  | { status: "prepared"; migrationId: string; recordCount?: number }
  | { status: "active"; migrationId: string };

const parseMigrationMeta = (value: unknown): MigrationMeta => {
  if (value === undefined || value === null) return { status: "missing" };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { status: "invalid", detail: "browser storage metadata is not an object" };
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1) {
    return { status: "invalid", detail: "browser storage metadata has an unsupported version" };
  }
  if (typeof record.migrationId !== "string" || record.migrationId.length === 0) {
    return { status: "invalid", detail: "browser storage metadata has no valid migration id" };
  }
  if (record.state === "active") {
    return { status: "active", migrationId: record.migrationId };
  }
  if (record.state === "prepared") {
    const count = record.recordCount;
    if (
      count !== undefined &&
      (typeof count !== "number" || !Number.isInteger(count) || count < 0)
    ) {
      return { status: "invalid", detail: "browser storage metadata has an invalid record count" };
    }
    return {
      status: "prepared",
      migrationId: record.migrationId,
      ...(typeof count === "number" ? { recordCount: count } : {}),
    };
  }
  return { status: "invalid", detail: "browser storage metadata has an unsupported state" };
};

const requireActiveMeta = (value: unknown): void => {
  if (parseMigrationMeta(value).status !== "active") {
    throw new Error("hybrid storage is not activated; refusing to modify records");
  }
};

const readAllRecordsInTx = (tx: IDBTransaction): Promise<StoredRecord[]> => {
  return new Promise((resolve, reject) => {
    const store = tx.objectStore(HYBRID_RECORDS_STORE);
    const keys = store.getAllKeys();
    const values = store.getAll();
    let failure: unknown;
    keys.onerror = () => { failure = keys.error; };
    values.onerror = () => { failure = values.error; };
    tx.addEventListener("complete", () => {
      if (failure) reject(failure);
      else resolve((keys.result as IDBValidKey[]).map((key, index) => [
        String(key),
        String(values.result[index]),
      ]));
    });
    tx.addEventListener("abort", () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError")));
  });
};

const openReadTx = async (): Promise<IDBDatabase> => openDatabase();

export const hybridGetRecord = async (key: string): Promise<string | null> => {
  const db = await openReadTx();
  return new Promise<string | null>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([HYBRID_RECORDS_STORE], "readonly");
    } catch (error) {
      reject(error);
      return;
    }
    let value: string | null = null;
    let failure: unknown;
    tx.oncomplete = () => {
      if (failure !== undefined) reject(failure);
      else resolve(value);
    };
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { if (failure === undefined) failure = tx.error ?? new Error("IndexedDB read failed"); };
    const request = tx.objectStore(HYBRID_RECORDS_STORE).get(key);
    request.onsuccess = () => {
      value = request.result === undefined || request.result === null
        ? null
        : String(request.result);
    };
    request.onerror = () => { if (failure === undefined) failure = request.error; };
  });
};

export const hybridGetAllRecords = async (): Promise<StoredRecord[]> => {
  const db = await openReadTx();
  const tx = db.transaction([HYBRID_RECORDS_STORE], "readonly");
  return readAllRecordsInTx(tx);
};

export const hybridPutRecord = async (key: string, raw: string): Promise<void> => {
  const db = await openReadTx();
  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([HYBRID_RECORDS_STORE, HYBRID_META_STORE], "readwrite");
    } catch (error) {
      reject(error);
      return;
    }
    let failure: unknown;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { if (failure === undefined) failure = tx.error ?? new Error("IndexedDB write failed"); };
    try {
      const metaRequest = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
      metaRequest.onerror = () => {
        if (failure === undefined) failure = metaRequest.error;
      };
      metaRequest.onsuccess = () => {
        try {
          requireActiveMeta(metaRequest.result);
          const request = tx.objectStore(HYBRID_RECORDS_STORE).put(raw, key);
          request.onerror = () => { if (failure === undefined) failure = request.error; };
        } catch (error) {
          failure = error;
          try { tx.abort(); } catch { /* already aborting */ }
        }
      };
    } catch (error) {
      failure = error;
      try { tx.abort(); } catch { /* already aborting */ }
    }
  });
};

export const hybridDeleteRecord = async (key: string): Promise<void> => {
  const db = await openReadTx();
  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([HYBRID_RECORDS_STORE, HYBRID_META_STORE], "readwrite");
    } catch (error) {
      reject(error);
      return;
    }
    let failure: unknown;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { if (failure === undefined) failure = tx.error ?? new Error("IndexedDB delete failed"); };
    try {
      const metaRequest = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
      metaRequest.onerror = () => {
        if (failure === undefined) failure = metaRequest.error;
      };
      metaRequest.onsuccess = () => {
        try {
          requireActiveMeta(metaRequest.result);
          const request = tx.objectStore(HYBRID_RECORDS_STORE).delete(key);
          request.onerror = () => { if (failure === undefined) failure = request.error; };
        } catch (error) {
          failure = error;
          try { tx.abort(); } catch { /* already aborting */ }
        }
      };
    } catch (error) {
      failure = error;
      try { tx.abort(); } catch { /* already aborting */ }
    }
  });
};

export type CompareWriteResult = "written" | "changed";

export const hybridCompareAndSet = (
  key: string,
  expectedRaw: string | null,
  nextRaw: string,
): Promise<CompareWriteResult> => runTransaction(
  [HYBRID_RECORDS_STORE, HYBRID_META_STORE],
  "readwrite",
  (tx, setResult, fail) => {
    const metaRequest = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
    metaRequest.onerror = () => fail(metaRequest.error);
    metaRequest.onsuccess = () => {
      try {
        requireActiveMeta(metaRequest.result);
        const request = tx.objectStore(HYBRID_RECORDS_STORE).get(key);
        request.onerror = () => fail(request.error);
        request.onsuccess = () => {
          try {
            const current = request.result === undefined || request.result === null
              ? null
              : String(request.result);
            if (current !== expectedRaw) {
              setResult("changed");
              return;
            }
            const put = tx.objectStore(HYBRID_RECORDS_STORE).put(nextRaw, key);
            put.onerror = () => fail(put.error);
            put.onsuccess = () => setResult("written");
          } catch (error) {
            fail(error);
          }
        };
      } catch (error) {
        fail(error);
      }
    };
  },
);

export const hybridCompareAndDelete = (
  key: string,
  expectedRaw: string | null,
): Promise<CompareWriteResult> => runTransaction(
  [HYBRID_RECORDS_STORE, HYBRID_META_STORE],
  "readwrite",
  (tx, setResult, fail) => {
    const metaRequest = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
    metaRequest.onerror = () => fail(metaRequest.error);
    metaRequest.onsuccess = () => {
      try {
        requireActiveMeta(metaRequest.result);
        const request = tx.objectStore(HYBRID_RECORDS_STORE).get(key);
        request.onerror = () => fail(request.error);
        request.onsuccess = () => {
          try {
            const current = request.result === undefined || request.result === null
              ? null
              : String(request.result);
            if (current !== expectedRaw) {
              setResult("changed");
              return;
            }
            const remove = tx.objectStore(HYBRID_RECORDS_STORE).delete(key);
            remove.onerror = () => fail(remove.error);
            remove.onsuccess = () => setResult("written");
          } catch (error) {
            fail(error);
          }
        };
      } catch (error) {
        fail(error);
      }
    };
  },
);

export type HybridCasOperation = {
  key: string;
  expectedRaw: string | null;
  /** Omit to verify the key without writing; null deletes it. */
  nextRaw?: string | null;
};

export type HybridCasResult =
  | { status: "written" }
  | { status: "conflict"; key: string };

/** Carries the key whose write failed while preserving the native error as
 *  `cause` so quota classification and diagnostics keep working. */
export class HybridCasWriteError extends Error {
  readonly key: string;
  override readonly cause: unknown;
  readonly stage: "write" | "verify";
  constructor(key: string, cause: unknown, stage: "write" | "verify" = "write") {
    super(errorDetail(cause), { cause });
    this.name = "HybridCasWriteError";
    this.key = key;
    this.cause = cause;
    this.stage = stage;
  }
}

/**
 * Compare-and-apply several exact records in one IndexedDB transaction.
 * Every expected value is checked before any write is issued, every resulting
 * value is read back in the same readwrite transaction, and success resolves
 * only after transaction.complete. A mismatch or read/write failure aborts
 * before commit and leaves all previous records and bindings untouched.
 */
export const hybridCompareAndApply = (
  operations: HybridCasOperation[],
): Promise<HybridCasResult> => runTransaction(
  [HYBRID_RECORDS_STORE, HYBRID_META_STORE],
  "readwrite",
  (tx, setResult, fail) => {
    const seen = new Set<string>();
    for (const operation of operations) {
      if (seen.has(operation.key)) {
        fail(new Error(`duplicate compare-and-apply key ${operation.key}`));
        return;
      }
      seen.add(operation.key);
    }
    const metaRequest = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
    metaRequest.onerror = () => fail(metaRequest.error);
    metaRequest.onsuccess = () => {
      try {
        requireActiveMeta(metaRequest.result);
        const store = tx.objectStore(HYBRID_RECORDS_STORE);
        const currents = new Array<string | null>(operations.length);
        let remaining = operations.length;
        if (remaining === 0) {
          setResult({ status: "written" });
          return;
        }
        operations.forEach((operation, index) => {
          const request = store.get(operation.key);
          request.onerror = () => fail(request.error);
          request.onsuccess = () => {
            try {
              currents[index] = request.result === undefined || request.result === null
                ? null
                : String(request.result);
              remaining--;
              if (remaining > 0) return;
              for (let i = 0; i < operations.length; i++) {
                if (currents[i] !== operations[i].expectedRaw) {
                  setResult({ status: "conflict", key: operations[i].key });
                  return;
                }
              }
              for (const operation of operations) {
                if (operation.nextRaw === undefined) continue;
                if (operation.nextRaw === null) {
                  const remove = store.delete(operation.key);
                  remove.onerror = () => fail(
                    new HybridCasWriteError(operation.key, remove.error),
                  );
                } else {
                  const put = store.put(operation.nextRaw, operation.key);
                  put.onerror = () => fail(
                    new HybridCasWriteError(operation.key, put.error),
                  );
                }
              }
              // Verify every operation's final bytes inside the same readwrite
              // transaction. A read failure or mismatch aborts the transaction
              // before commit, keeping all previous records and bindings intact.
              let pendingReadbacks = operations.length;
              for (const operation of operations) {
                const expectedAfter = operation.nextRaw === undefined
                  ? operation.expectedRaw
                  : operation.nextRaw;
                const verify = store.get(operation.key);
                verify.onerror = () => fail(new HybridCasWriteError(
                  operation.key,
                  verify.error,
                  "verify",
                ));
                verify.onsuccess = () => {
                  try {
                    const actual = verify.result === undefined || verify.result === null
                      ? null
                      : String(verify.result);
                    if (actual !== expectedAfter) {
                      fail(new HybridCasWriteError(
                        operation.key,
                        new Error(`readback mismatch for ${operation.key}`),
                        "verify",
                      ));
                      return;
                    }
                    pendingReadbacks--;
                    if (pendingReadbacks === 0) setResult({ status: "written" });
                  } catch (error) {
                    fail(error);
                  }
                };
              }
            } catch (error) {
              fail(error);
            }
          };
        });
      } catch (error) {
        fail(error);
      }
    };
  },
);

/**
 * Restore exact raw values (or remove keys) in one transaction for explicit
 * coordinated rollback. Replacement verification itself runs inside the
 * original compare-and-apply transaction before commit.
 */
export const hybridRestoreRecords = (
  records: Array<{ key: string; raw: string | null }>,
): Promise<void> => runTransaction(
  [HYBRID_RECORDS_STORE, HYBRID_META_STORE],
  "readwrite",
  (tx, _setResult, fail) => {
    const metaRequest = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
    metaRequest.onerror = () => fail(metaRequest.error);
    metaRequest.onsuccess = () => {
      try {
        requireActiveMeta(metaRequest.result);
        const store = tx.objectStore(HYBRID_RECORDS_STORE);
        for (const record of records) {
          if (record.raw === null) {
            const remove = store.delete(record.key);
            remove.onerror = () => fail(
              new HybridCasWriteError(record.key, remove.error),
            );
          } else {
            const put = store.put(record.raw, record.key);
            put.onerror = () => fail(
              new HybridCasWriteError(record.key, put.error),
            );
          }
        }
      } catch (error) {
        fail(error);
      }
    };
  },
);

export type BatchRecordInput = { key: string; raw: string };

/**
 * Add all records in one transaction. `makeRecords` receives every key that
 * already exists in the authority (IndexedDB plus readable legacy
 * localStorage keys) so same-ID collisions are avoided without rewriting any
 * existing record. A failure aborts the whole transaction.
 */
export const hybridAddRecords = (
  makeRecords: (existingKeys: Set<string>) => BatchRecordInput[],
): Promise<BatchRecordInput[]> => runTransaction(
  [HYBRID_RECORDS_STORE, HYBRID_META_STORE],
  "readwrite",
  (tx, setResult, fail) => {
    const metaRequest = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
    metaRequest.onerror = () => fail(metaRequest.error);
    metaRequest.onsuccess = () => {
      try {
        requireActiveMeta(metaRequest.result);
        const keysRequest = tx.objectStore(HYBRID_RECORDS_STORE).getAllKeys();
        keysRequest.onerror = () => fail(keysRequest.error);
        keysRequest.onsuccess = () => {
          try {
            const existing = new Set((keysRequest.result as IDBValidKey[]).map(String));
            try {
              for (const key of Object.keys(localStorage)) {
                if (key.startsWith("saved_label")) existing.add(key);
              }
            } catch {
              // The IndexedDB keys alone still protect the authority.
            }
            const existingBeforeBatch = new Set(existing);
            const records = makeRecords(existing);
            if (records.length === 0) {
              setResult(records);
              return;
            }
            const store = tx.objectStore(HYBRID_RECORDS_STORE);
            const created = new Set<string>();
            for (const record of records) {
              if (existingBeforeBatch.has(record.key) || created.has(record.key)) {
                throw new Error(
                  `record ${record.key} already exists; refusing to overwrite an existing record`,
                );
              }
              created.add(record.key);
              const request = store.put(record.raw, record.key);
              request.onerror = () => fail(request.error);
            }
            setResult(records);
          } catch (error) {
            fail(error);
          }
        };
      } catch (error) {
        fail(error);
      }
    };
  },
);

export const hybridEstimateUsageBytes = async (): Promise<number> => {
  let total = 0;
  const records = await hybridGetAllRecords();
  for (const [key, raw] of records) total += (raw.length + key.length) * 2;
  return total;
};

let state: HybridStorageState = legacyState(null);
let initPromise: Promise<HybridStorageState> | null = null;
let initToken = 0;
const stateListeners = new Set<() => void>();

export const getHybridStorageState = (): HybridStorageState => state;

/** Notify the UI after an initialization or retry changes storage authority,
 *  so a resolved degradation notice disappears and a new one appears in place. */
export const subscribeHybridStorageState = (listener: () => void): (() => void) => {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
};

const setHybridStorageState = (next: HybridStorageState): void => {
  state = next;
  for (const listener of [...stateListeners]) {
    try {
      listener();
    } catch {
      // A display listener must never change storage initialization.
    }
  }
};

const legacySnapshot = (): Record<string, string> => {
  const keys = Object.keys(localStorage).filter(isHybridManagedKey).sort();
  const snapshot: Record<string, string> = {};
  for (const key of keys) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    snapshot[key] = raw;
  }
  // Re-read to reject a snapshot taken while another old writer was mutating
  // localStorage. Any mismatch is retryable and never writes the marker.
  const secondKeys = Object.keys(localStorage).filter(isHybridManagedKey).sort();
  if (secondKeys.length !== keys.length || secondKeys.some((key, index) => key !== keys[index])) {
    throw new Error("localStorage records changed while preparing migration");
  }
  for (const key of keys) {
    const stored = snapshot[key];
    if (stored !== undefined && localStorage.getItem(key) !== stored) {
      throw new Error("localStorage record changed while preparing migration");
    }
  }
  return snapshot;
};

class MigrationConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationConflictError";
  }
}

const writeMigrationTransaction = async (
  snapshot: Record<string, string>,
  migrationId: string,
): Promise<void> => {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([HYBRID_RECORDS_STORE, HYBRID_META_STORE], "readwrite");
    } catch (error) {
      reject(error);
      return;
    }
    let failure: unknown;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { if (failure === undefined) failure = tx.error ?? new Error("IndexedDB transaction failed"); };
    try {
      const records = tx.objectStore(HYBRID_RECORDS_STORE);
      const meta = tx.objectStore(HYBRID_META_STORE);
      const metaRequest = meta.get(HYBRID_META_KEY);
      metaRequest.onerror = () => {
        if (failure === undefined) failure = metaRequest.error;
      };
      metaRequest.onsuccess = () => {
        try {
          const currentMeta = parseMigrationMeta(metaRequest.result);
          if (currentMeta.status === "active") {
            throw new MigrationConflictError(
              "an activated browser storage database cannot be overwritten by migration",
            );
          }
          if (readMarker().status !== "absent") {
            throw new MigrationConflictError(
              "an authority marker is present; migration refused to overwrite browser storage records",
            );
          }
          const keysRequest = records.getAllKeys();
          keysRequest.onerror = () => {
            if (failure === undefined) failure = keysRequest.error;
          };
          keysRequest.onsuccess = () => {
            try {
              const existingKeys = keysRequest.result as IDBValidKey[];
              if (
                (currentMeta.status === "missing" || currentMeta.status === "invalid") &&
                existingKeys.length > 0
              ) {
                const reason = currentMeta.status === "missing"
                  ? "metadata is missing"
                  : `metadata is unreadable (${currentMeta.detail})`;
                throw new MigrationConflictError(
                  `browser storage has ${existingKeys.length} existing record(s) but ${reason}; refusing to overwrite them`,
                );
              }
              if (
                currentMeta.status === "prepared" &&
                currentMeta.recordCount !== undefined &&
                existingKeys.length !== currentMeta.recordCount
              ) {
                throw new MigrationConflictError(
                  `prepared browser storage records changed (${existingKeys.length} instead of ${currentMeta.recordCount}); refusing to overwrite them`,
                );
              }
              const clear = records.clear();
              clear.onerror = () => { if (failure === undefined) failure = clear.error; };
              for (const [key, raw] of Object.entries(snapshot)) {
                const put = records.put(raw, key);
                put.onerror = () => { if (failure === undefined) failure = put.error; };
              }
              const metaPut = meta.put({
                version: 1,
                state: "prepared",
                migrationId,
                migratedAt: Date.now(),
                recordCount: Object.keys(snapshot).length,
              }, HYBRID_META_KEY);
              metaPut.onerror = () => { if (failure === undefined) failure = metaPut.error; };
            } catch (error) {
              failure = error;
              try { tx.abort(); } catch { /* already aborting */ }
            }
          };
        } catch (error) {
          failure = error;
          try { tx.abort(); } catch { /* already aborting */ }
        }
      };
    } catch (error) {
      failure = error;
      try { tx.abort(); } catch { /* already aborting */ }
    }
  });
};

const verifyMigrationReadback = async (
  snapshot: Record<string, string>,
  migrationId: string,
): Promise<void> => {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([HYBRID_RECORDS_STORE, HYBRID_META_STORE], "readonly");
    } catch (error) {
      reject(error);
      return;
    }
    let failure: unknown;
    let metaValue: unknown;
    let keys: IDBValidKey[] = [];
    let values: unknown[] = [];
    tx.oncomplete = () => {
      if (failure !== undefined) {
        reject(failure);
        return;
      }
      try {
        const meta = metaValue as { version?: unknown; migrationId?: unknown; recordCount?: unknown } | undefined;
        if (!meta || meta.version !== 1 || meta.migrationId !== migrationId ||
            meta.recordCount !== Object.keys(snapshot).length) {
          throw new Error("migrated metadata did not match");
        }
        if (keys.length !== values.length || keys.length !== Object.keys(snapshot).length) {
          throw new Error("migrated record count did not match");
        }
        for (let index = 0; index < keys.length; index++) {
          const key = String(keys[index]);
          if (snapshot[key] !== String(values[index])) {
            throw new Error(`migrated record did not match for ${key}`);
          }
        }
        resolve();
      } catch (error) {
        reject(error);
      }
    };
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { if (failure === undefined) failure = tx.error ?? new Error("IndexedDB verification failed"); };
    try {
      const metaReq = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
      metaReq.onsuccess = () => { metaValue = metaReq.result; };
      metaReq.onerror = () => { failure = metaReq.error; };
      const keysReq = tx.objectStore(HYBRID_RECORDS_STORE).getAllKeys();
      keysReq.onsuccess = () => { keys = keysReq.result as IDBValidKey[]; };
      keysReq.onerror = () => { failure = keysReq.error; };
      const valuesReq = tx.objectStore(HYBRID_RECORDS_STORE).getAll();
      valuesReq.onsuccess = () => { values = valuesReq.result as unknown[]; };
      valuesReq.onerror = () => { failure = valuesReq.error; };
    } catch (error) {
      failure = error;
    }
  });
};

const writeMarker = (): void => {
  localStorage.setItem(HYBRID_MARKER_KEY, JSON.stringify({
    version: 1,
    authority: "indexeddb",
    completedAt: Date.now(),
  }));
  const check = readMarker();
  if (check.status !== "active") {
    throw new Error("authority marker verification failed");
  }
};

const readAuthoritySnapshot = async (): Promise<{
  meta: MigrationMeta;
  recordCount: number;
}> => {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([HYBRID_RECORDS_STORE, HYBRID_META_STORE], "readonly");
    } catch (error) {
      reject(error);
      return;
    }
    let value: unknown;
    let keys: IDBValidKey[] = [];
    let failure: unknown;
    tx.oncomplete = () => {
      if (failure !== undefined) {
        reject(failure);
        return;
      }
      resolve({
        meta: parseMigrationMeta(value),
        recordCount: keys.length,
      });
    };
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { if (failure === undefined) failure = tx.error ?? new Error("IndexedDB metadata read failed"); };
    try {
      const req = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
      req.onsuccess = () => { value = req.result; };
      req.onerror = () => { failure = req.error; };
      const keysReq = tx.objectStore(HYBRID_RECORDS_STORE).getAllKeys();
      keysReq.onsuccess = () => { keys = keysReq.result as IDBValidKey[]; };
      keysReq.onerror = () => { failure = keysReq.error; };
    } catch (error) {
      failure = error;
    }
  });
};

const migrationId = (): string => {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  } catch {
    // Fall through.
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
};

const withMigrationLock = async <T>(action: () => Promise<T>): Promise<T> => {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== "function") {
    throw new Error("Cross-tab coordination is unavailable");
  }
  return locks.request(HYBRID_MIGRATION_LOCK, { mode: "exclusive" }, action) as Promise<T>;
};

const markMigrationActive = async (migrationId: string): Promise<void> => {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([HYBRID_META_STORE], "readwrite");
    } catch (error) {
      reject(error);
      return;
    }
    let failure: unknown;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { if (failure === undefined) failure = tx.error ?? new Error("IndexedDB metadata write failed"); };
    const req = tx.objectStore(HYBRID_META_STORE).get(HYBRID_META_KEY);
    req.onerror = () => { failure = req.error; };
    req.onsuccess = () => {
      try {
        const meta = parseMigrationMeta(req.result);
        if (
          (meta.status !== "prepared" && meta.status !== "active") ||
          meta.migrationId !== migrationId
        ) {
          throw new Error("migration metadata changed before activation");
        }
        if (meta.status === "active") return;
        const raw = req.result as Record<string, unknown>;
        const put = tx.objectStore(HYBRID_META_STORE).put({ ...raw, state: "active" }, HYBRID_META_KEY);
        put.onerror = () => { failure = put.error; };
      } catch (error) {
        failure = error;
        try { tx.abort(); } catch { /* already aborting */ }
      }
    };
  });
};

const activatePreparedMigration = async (expectedMigrationId: string): Promise<void> => {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await markMigrationActive(expectedMigrationId);
      const snapshot = await readAuthoritySnapshot();
      if (
        snapshot.meta.status === "active" &&
        snapshot.meta.migrationId === expectedMigrationId
      ) {
        return;
      }
      throw new Error("migration metadata was not active after activation");
    } catch (error) {
      lastError = error;
      try {
        const snapshot = await readAuthoritySnapshot();
        if (
          snapshot.meta.status === "active" &&
          snapshot.meta.migrationId === expectedMigrationId
        ) {
          return;
        }
        if (
          snapshot.meta.status !== "prepared" ||
          snapshot.meta.migrationId !== expectedMigrationId
        ) {
          break;
        }
      } catch {
        // Try the activation once more when metadata can still be retried.
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(errorDetail(lastError));
};

const resolveMigratedAuthority = async (options: {
  allowPreparedActivation: boolean;
  prefix?: string;
}): Promise<HybridStorageState> => {
  const prefix = options.prefix ? `${options.prefix}; ` : "";
  try {
    const snapshot = await readAuthoritySnapshot();
    const { meta, recordCount } = snapshot;
    if (meta.status === "active") {
      return { mode: "indexeddb", warning: null };
    }
    if (meta.status === "prepared") {
      if (!options.allowPreparedActivation) {
        return unavailableState(
          `${prefix}the migrated browser storage is not activated; existing records were left untouched`,
        );
      }
      try {
        await activatePreparedMigration(meta.migrationId);
        return { mode: "indexeddb", warning: null };
      } catch (error) {
        return unavailableState(
          `${prefix}the migrated browser storage could not be activated (${errorDetail(error)}); existing records were left untouched`,
          error,
        );
      }
    }
    if (meta.status === "missing") {
      return unavailableState(
        `${prefix}browser storage metadata is missing${recordCount > 0 ? ` while ${recordCount} record(s) exist` : ""}; existing records were left untouched`,
      );
    }
    return unavailableState(
      `${prefix}browser storage metadata is unreadable (${meta.detail})${recordCount > 0 ? ` while ${recordCount} record(s) exist` : ""}; existing records were left untouched`,
    );
  } catch (error) {
    return unavailableState(
      `${prefix}the migrated browser storage could not be opened or verified (${errorDetail(error)}); the original localStorage copy was left untouched`,
      error,
    );
  }
};

const migrateLegacyRecords = async (): Promise<HybridStorageState> => {
  let snapshot: Record<string, string>;
  try {
    snapshot = legacySnapshot();
  } catch (error) {
    throw new Error(`migration read failed: ${errorDetail(error)}`);
  }
  const id = migrationId();
  try {
    await writeMigrationTransaction(snapshot, id);
  } catch (error) {
    if (error instanceof MigrationConflictError) throw error;
    throw new Error(`migration write failed: ${errorDetail(error)}`);
  }
  try {
    await verifyMigrationReadback(snapshot, id);
  } catch (error) {
    throw new Error(`migration readback failed: ${errorDetail(error)}`);
  }
  try {
    const latestSnapshot = legacySnapshot();
    const previousKeys = Object.keys(snapshot).sort();
    const latestKeys = Object.keys(latestSnapshot).sort();
    if (
      previousKeys.length !== latestKeys.length ||
      previousKeys.some((key, index) => key !== latestKeys[index] || snapshot[key] !== latestSnapshot[key])
    ) {
      throw new Error("localStorage records changed during migration");
    }
  } catch (error) {
    throw new Error(`migration read failed: ${errorDetail(error)}`);
  }
  try {
    writeMarker();
  } catch (error) {
    throw new Error(`migration marker failed: ${errorDetail(error)}`);
  }
  try {
    await activatePreparedMigration(id);
  } catch (error) {
    throw new Error(`migration activation failed: ${errorDetail(error)}`);
  }
  return { mode: "indexeddb", warning: null };
};

const initialize = async (): Promise<HybridStorageState> => {
  const marker = readMarker();
  const factory = indexedDBApi();
  if (marker.status === "active") {
    if (!factory) {
      return unavailableState("the browser storage database is unavailable; the original localStorage copy was left untouched");
    }
    return resolveMigratedAuthority({ allowPreparedActivation: true });
  }
  if (marker.status === "invalid") {
    // Be conservative: never reset to the old localStorage store when an
    // authority marker exists in an unreadable form.
    if (!factory) {
      return unavailableState(marker.detail);
    }
    return resolveMigratedAuthority({
      allowPreparedActivation: false,
      prefix: marker.detail,
    });
  }
  if (!factory) {
    return legacyState({ code: "indexeddb-unavailable" });
  }
  try {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks || typeof locks.request !== "function") {
      return legacyState({ code: "migration-coordination-unavailable" });
    }
    const result = await withMigrationLock(async () => {
      // Another tab may have completed the migration while this one waited.
      const latest = readMarker();
      if (latest.status === "active") {
        return resolveMigratedAuthority({ allowPreparedActivation: true });
      }
      if (latest.status === "invalid") {
        return unavailableState(
          `${latest.detail}; the original localStorage library remains authoritative`,
        );
      }
      // A previously active migration whose localStorage marker disappeared is
      // still authoritative in IndexedDB; never overwrite it from stale old
      // localStorage data. A prepared-only migration (marker write failed) is
      // not active and is safely rewritten from the localStorage authority.
      const snapshot = await readAuthoritySnapshot();
      if (snapshot.meta.status === "active") {
        try { writeMarker(); } catch { /* IDB remains authoritative */ }
        return { mode: "indexeddb", warning: null } satisfies HybridStorageState;
      }
      if (snapshot.meta.status === "prepared") {
        return migrateLegacyRecords();
      }
      if (snapshot.meta.status === "missing" || snapshot.meta.status === "invalid") {
        if (snapshot.recordCount > 0) {
          const reason = snapshot.meta.status === "missing"
            ? "metadata is missing"
            : `metadata is unreadable (${snapshot.meta.detail})`;
          return unavailableState(
            `browser storage has ${snapshot.recordCount} existing record(s) but ${reason}; refusing to overwrite them`,
          );
        }
        return migrateLegacyRecords();
      }
      return unavailableState("browser storage metadata is in an unexpected state");
    });
    return result;
  } catch (error) {
    if (error instanceof MigrationConflictError) {
      try {
        const snapshot = await readAuthoritySnapshot();
        if (snapshot.meta.status === "active") {
          try { writeMarker(); } catch { /* IDB remains authoritative */ }
          return { mode: "indexeddb", warning: null };
        }
      } catch {
        // Keep the concrete conflict detail below.
      }
      return unavailableState(error.message, error);
    }
    // If another tab completed the switch, never fall back to the old copy.
    const now = readMarker();
    if (now.status === "active") {
      // The localStorage marker may already have been written even though the
      // activation transaction failed. Complete and await activation before
      // ever exposing IndexedDB to business writes; otherwise stay unavailable.
      return resolveMigratedAuthority({ allowPreparedActivation: true });
    }
    if (now.status === "invalid") {
      return unavailableState(
        `${now.detail}; migration was not completed and the original localStorage library remains authoritative`,
      );
    }
    const detail = errorDetail(error);
    let warning: HybridStorageWarning = { code: "migration-write-failed", detail };
    if (detail.includes("migration marker failed")) {
      warning = { code: "migration-marker-failed", detail };
    } else if (detail.includes("migration readback failed")) {
      warning = { code: "migration-verify-failed", detail };
    } else if (detail.includes("migration read failed")) {
      warning = { code: "migration-read-failed", detail };
    } else if (detail.includes("blocked")) {
      warning = { code: "indexeddb-blocked", detail };
    } else if (detail.includes("timed out") || detail.includes("open failed")) {
      warning = { code: "indexeddb-open-failed", detail };
    } else if (detail.includes("migration write failed")) {
      warning = { code: "migration-write-failed", detail };
    } else if (detail.includes("coordinated") || detail.includes("coordination")) {
      warning = { code: "migration-coordination-unavailable" };
    } else if (detail.includes("localStorage records changed")) {
      warning = { code: "migration-read-failed", detail };
    } else if (detail.includes("readback") || detail.includes("did not match")) {
      warning = { code: "migration-verify-failed", detail };
    } else if (detail.includes("authority marker") || detail.includes("marker")) {
      warning = { code: "migration-marker-failed", detail };
    }
    return legacyState(warning);
  }
};

/**
 * Resolve (and retry when needed) the storage authority. A completed migration
 * is never downgraded to the old localStorage copy, even when IndexedDB is
 * temporarily unavailable. A failed pre-migration attempt safely falls back to
 * the legacy localStorage store with a warning and can be retried later.
 */
export const ensureHybridStorage = (forceRetry = false): Promise<HybridStorageState> => {
  if (state.mode === "indexeddb") return Promise.resolve(state);
  if (initPromise) return initPromise;
  if (!forceRetry && state.mode === "legacy" && state.warning !== null) {
    return Promise.resolve(state);
  }
  if (!forceRetry && state.mode === "unavailable") {
    return Promise.resolve(state);
  }
  const token = ++initToken;
  const current = initialize().then(result => {
    if (token === initToken) setHybridStorageState(result);
    return result;
  }).catch(error => {
    const fallbackMarker = readMarker();
    const fallback = fallbackMarker.status !== "absent"
      ? unavailableState(
          fallbackMarker.status === "invalid"
            ? fallbackMarker.detail
            : `the migrated browser storage could not be activated or verified (${errorDetail(error)}); existing records were left untouched`,
          error,
        )
      : legacyState({
          code: "indexeddb-open-failed",
          detail: errorDetail(error),
        });
    if (token === initToken) setHybridStorageState(fallback);
    return fallback;
  }).finally(() => {
    if (token === initToken) initPromise = null;
  });
  initPromise = current;
  return current;
};

/** Retry after a legacy fallback or a temporary IndexedDB failure; a verified
 *  switch is never downgraded to the old localStorage copy. */
export const retryHybridStorage = (): Promise<HybridStorageState> => {
  if (state.mode === "indexeddb") return Promise.resolve(state);
  return ensureHybridStorage(true);
};

export const resetHybridStorageForTests = (): void => {
  initToken++;
  initPromise = null;
  openingDb = null;
  if (cachedDb) {
    try { cachedDb.close(); } catch { /* ignore */ }
  }
  cachedDb = null;
  state = legacyState(null);
};

let channel: BroadcastChannel | null | undefined;
let tabIdentity = "";
const getTabIdentity = (): string => {
  if (tabIdentity) return tabIdentity;
  try {
    tabIdentity = typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  } catch {
    tabIdentity = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  }
  return tabIdentity;
};

const getChannel = (): BroadcastChannel | null => {
  if (channel !== undefined) return channel;
  try {
    channel = typeof BroadcastChannel === "function"
      ? new BroadcastChannel("labeldesk-hybrid-storage-sync")
      : null;
  } catch {
    channel = null;
  }
  return channel;
};

export const notifyHybridChange = (section: HybridChangeSection): void => {
  if (state.mode !== "indexeddb") return;
  const message = { section, source: getTabIdentity(), at: Date.now() };
  try {
    getChannel()?.postMessage(message);
  } catch {
    // Cross-tab notification is best effort; data is already committed.
  }
  try {
    localStorage.setItem(HYBRID_SYNC_KEY, JSON.stringify(message));
  } catch {
    // A blocked localStorage must not turn a committed IndexedDB write into a
    // failure.
  }
};

export const subscribeHybridChanges = (
  listener: (section: HybridChangeSection) => void,
): (() => void) => {
  const own = getTabIdentity();
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { section?: unknown; source?: unknown } | null;
    if (!data || typeof data.section !== "string" || data.source === own) return;
    if (
      data.section === "labels" || data.section === "default_template" ||
      data.section === "user_fonts" || data.section === "user_icons"
    ) {
      listener(data.section);
    }
  };
  const broadcast = getChannel();
  broadcast?.addEventListener("message", onMessage);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== HYBRID_SYNC_KEY || !event.newValue) return;
    try {
      const data = JSON.parse(event.newValue) as { section?: unknown; source?: unknown };
      if (data.source === own) return;
      if (
        data.section === "labels" || data.section === "default_template" ||
        data.section === "user_fonts" || data.section === "user_icons"
      ) {
        listener(data.section);
      }
    } catch {
      // Ignore malformed sync notifications.
    }
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    broadcast?.removeEventListener("message", onMessage);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
};
