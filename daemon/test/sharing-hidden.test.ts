import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { RelaySharing, SHARING_AVAILABLE } from "../src/connectors/relay";
import { MemorySecretStore } from "../src/connectors/secrets";
import { EventBus } from "../src/events";
import { SharingState } from "../src/protocol";
import { Store } from "../src/store";
import { rmrf, tmpHome } from "./helpers";

// Operator decision 8 Nov (case c_186e3e80): Sharing can be hidden behind SHARING_AVAILABLE. Hidden means no relay
// call and nothing for the app to show, whatever the saved setting says. Since 11 Dec the switch is on and Sharing
// is an experimental feature, off by default (docs/decisions/2026-12-11-sharing-experimental.md).

let home: string;
let store: Store;
let calls: string[];
let sharing: RelaySharing;

beforeEach(() => {
  home = tmpHome();
  store = new Store(new Database(join(home, "knock.db")), home, new EventBus());
  calls = [];
  const secrets = new MemorySecretStore();
  secrets.set("relay-device", "tok-device");
  // A Mac that had Sharing on before the hide.
  store.setConnectorSetting("relay", { enabled: true, account_email: "me@example.com" });
  sharing = new RelaySharing({
    store,
    secrets,
    available: false,
    baseUrl: "http://127.0.0.1:9",
    log: () => {},
    fetch: (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response("{}", { status: 500 });
    }) as typeof fetch,
  });
});

afterEach(() => {
  sharing.stop();
  rmrf(home);
});

describe("Sharing available, off by default", () => {
  test("the switch is on in this version", () => {
    expect(SHARING_AVAILABLE).toBe(true);
  });

  test("a fresh Mac has Sharing off and makes no relay call", async () => {
    const freshHome = tmpHome();
    const freshStore = new Store(new Database(join(freshHome, "knock.db")), freshHome, new EventBus());
    const freshCalls: string[] = [];
    const fresh = new RelaySharing({
      store: freshStore,
      secrets: new MemorySecretStore(),
      available: true,
      baseUrl: "http://127.0.0.1:9",
      log: () => {},
      fetch: (async (url: string | URL | Request) => {
        freshCalls.push(String(url));
        return new Response("{}", { status: 500 });
      }) as typeof fetch,
    });
    try {
      expect(fresh.enabled()).toBe(false);
      const state = fresh.state("c_any");
      expect(state.available).toBe(true);
      expect(state.enabled).toBe(false);
      expect(freshCalls).toEqual([]);
    } finally {
      fresh.stop();
      rmrf(freshHome);
    }
  });
});

describe("Sharing saved before the hide", () => {
  // Operator, 11 Dec: Sharing is off by default and turns on from the Experimental page. A Mac that had it on
  // before 8 Nov must not come back with Sharing on.
  test("an old saved switch counts as off, and the Experimental switch turns it on", async () => {
    const oldHome = tmpHome();
    const oldStore = new Store(new Database(join(oldHome, "knock.db")), oldHome, new EventBus());
    oldStore.setConnectorSetting("relay", { enabled: true, account_email: "me@example.com" });
    const oldCalls: string[] = [];
    const old = new RelaySharing({
      store: oldStore,
      secrets: new MemorySecretStore(),
      available: true,
      baseUrl: "http://127.0.0.1:9",
      log: () => {},
      fetch: (async (url: string | URL | Request) => {
        oldCalls.push(String(url));
        return new Response("{}", { status: 500 });
      }) as typeof fetch,
    });
    try {
      expect(old.enabled()).toBe(false);
      expect(old.state("c_any").enabled).toBe(false);
      expect(old.setEnabled(true).enabled).toBe(true);
      expect(old.enabled()).toBe(true);
      expect(old.setEnabled(false).enabled).toBe(false);
      expect(oldCalls).toEqual([]);
    } finally {
      old.stop();
      rmrf(oldHome);
    }
  });
});

describe("Sharing hidden", () => {

  test("the saved setting does not turn it on, and the state shows nothing", () => {
    expect(sharing.enabled()).toBe(false);
    const state = sharing.state("c_any");
    expect(SharingState.parse(state)).toEqual(state);
    expect(state.available).toBe(false);
    expect(state.enabled).toBe(false);
    expect(state.share).toBeNull();
    expect(state.account.signed_in).toBe(false);
  });

  test("it cannot be turned on", () => {
    expect(() => sharing.setEnabled(true)).toThrow("Sharing is not available in this version.");
  });

  test("the background makes no relay call", async () => {
    await (sharing as unknown as { tick(): Promise<void> }).tick();
    expect(calls).toEqual([]);
  });
});
