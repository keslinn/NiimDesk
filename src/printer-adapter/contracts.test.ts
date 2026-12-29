import { readFileSync } from "node:fs";
import { expectTypeOf } from "vitest";
import { describe, expect, it } from "vitest";
import * as contracts from "./index";
import type {
  AdapterCapabilities,
  AdapterError,
  AdapterPrintTaskPort,
  AdapterSession,
  AdapterTransportKind,
  CancelController,
  CapacitorBleSession,
  CopyCount,
  DeviceDataConflict,
  DeviceDataValue,
  DevicePrintheadWidth,
  DeviceSnapshot,
  DeviceSnapshotValues,
  FirmwareCommitStatus,
  FirmwareUpdateOutcome,
  PrintEndOutcome,
  PrintOutcome,
  PrintProgress,
  PrinterAdapter,
  PrintTask,
  RequestOutcome,
  RequestStatus,
  SessionCloseResult,
  SettingWriteOutcome,
  SettingWriteRequest,
  TaskImage,
  WebBluetoothSession,
  WebSerialSession,
} from "./index";

const contractFiles = [
  "core.ts",
  "connection.ts",
  "protocol.ts",
  "device.ts",
  "print.ts",
  "index.ts",
];

describe("printer adapter contract boundaries", () => {
  it("exports only types, with no runtime values", () => {
    expect(Object.keys(contracts)).toEqual([]);
  });

  it("keeps contract sources type-only with relative type imports", () => {
    for (const file of contractFiles) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/^\s*(?:const|let|var|function|class|enum)\b/m);
      for (const line of source.split("\n")) {
        if (/^\s*import\b/.test(line)) expect(line, file).toMatch(/^import type\b/);
        if (/^\s*export\b/.test(line)) expect(line, file).toMatch(/^export (?:type|interface)\b/);
      }
      expect(source, file).not.toMatch(/@mmote|svelte|\$\/|from ["'][^.]/);
    }
  });

  it("enforces the static types of the phase-1 contract", () => {
    expectTypeOf<AdapterTransportKind>().toEqualTypeOf<
      "bluetooth" | "serial" | "capacitor-ble"
    >();
    expectTypeOf<FirmwareCommitStatus>().toEqualTypeOf<"not-sent" | "unconfirmed">();
    expectTypeOf<RequestStatus>().toEqualTypeOf<
      | "not-submitted"
      | "write-started"
      | "possibly-delivered"
      | "explicitly-rejected"
      | "confirmed"
      | "result-unknown"
    >();
    expectTypeOf<PrintOutcome["status"]>().toEqualTypeOf<
      | "not-submitted"
      | "confirmed"
      | "explicitly-rejected"
      | "cancelled"
      | "disconnected"
      | "timeout"
      | "result-unknown"
    >();
    expectTypeOf<PrintEndOutcome["kind"]>().toEqualTypeOf<
      | "not-called"
      | "interrupted-before-write"
      | "written-unconfirmed"
      | "explicitly-rejected"
      | "confirmed"
    >();

    const assertTypes = () => {
      const error: AdapterError = {
        kind: "timeout",
        code: "packet-timeout",
        detail: "raw device text",
        writeStarted: true,
      };
      const guard = {
        operation: "print" as const,
        sessionId: "session-1",
        sessionRevision: 4,
        token: "token-1",
      };
      const cancel: CancelController = {
        signal: { aborted: false, subscribe: () => () => undefined },
        cancel: () => undefined,
      };
      const bluetooth: WebBluetoothSession = {
        transport: "bluetooth",
        id: "session-1",
        revision: 4,
        state: "connected",
        current: true,
        cancel,
      };
      const serial: WebSerialSession = {
        ...bluetooth,
        transport: "serial",
      };
      const capacitor: CapacitorBleSession = {
        ...bluetooth,
        transport: "capacitor-ble",
      };
      const sessions: AdapterSession[] = [bluetooth, serial, capacitor];
      sessions.forEach(session => session.cancel.cancel("cancelled"));
      const close: SessionCloseResult = { closed: true, recoverable: false };
      void close;

      // @ts-expect-error unknown transport literals are rejected
      const badTransport: AdapterTransportKind = "usb";
      // @ts-expect-error a session must use one of the three transports
      const badSession: AdapterSession = { ...bluetooth, transport: "usb" };

      const reply = { accepted: true };
      const notSubmitted: RequestOutcome = {
        status: "not-submitted",
        boundary: "not-submitted",
        maybeDelivered: false,
      };
      const started: RequestOutcome = {
        status: "write-started",
        boundary: "write-started",
        maybeDelivered: true,
      };
      const possiblyDelivered: RequestOutcome = {
        status: "possibly-delivered",
        boundary: "write-started",
        maybeDelivered: true,
        interruption: "cancelled",
      };
      const rejected: RequestOutcome<typeof reply> = {
        status: "explicitly-rejected",
        boundary: "write-started",
        maybeDelivered: true,
        error: { kind: "explicit-rejection", writeStarted: true },
      };
      const confirmed: RequestOutcome<typeof reply> = {
        status: "confirmed",
        boundary: "write-started",
        maybeDelivered: true,
        reply,
      };
      const unknown: RequestOutcome<typeof reply> = {
        status: "result-unknown",
        boundary: "write-started",
        maybeDelivered: true,
        error,
      };
      const outcomes: RequestOutcome<typeof reply>[] = [
        notSubmitted,
        started,
        possiblyDelivered,
        rejected,
        confirmed,
        unknown,
      ];
      void outcomes;

      // @ts-expect-error a started write cannot be reported as not submitted
      const contradiction: RequestOutcome = { status: "not-submitted", boundary: "write-started", maybeDelivered: true };
      // @ts-expect-error confirmed reply type must match the request generic
      const wrongReply: RequestOutcome<typeof reply> = { status: "confirmed", boundary: "write-started", maybeDelivered: true, reply: "wrong" };

      const settingNotSubmitted: SettingWriteOutcome = {
        status: "not-submitted",
        field: "powerSound",
        guard,
        boundary: "not-submitted",
      };
      const settingStarted: SettingWriteOutcome = {
        status: "write-started",
        field: "connectionSound",
        guard,
        boundary: "write-started",
      };
      const settingConfirmed: SettingWriteOutcome = {
        status: "confirmed",
        field: "autoShutdownTime",
        guard,
        boundary: "write-started",
        value: "15-minutes",
      };
      const settingRejected: SettingWriteOutcome = {
        status: "explicitly-rejected",
        field: "reset",
        guard,
        boundary: "write-started",
        error,
      };
      const settingUnconfirmed: SettingWriteOutcome = {
        status: "unconfirmed",
        field: "powerSound",
        guard,
        boundary: "write-started",
        error,
      };
      const settings: SettingWriteOutcome[] = [
        settingNotSubmitted,
        settingStarted,
        settingConfirmed,
        settingRejected,
        settingUnconfirmed,
      ];
      void settings;
      // @ts-expect-error setting outcomes distinguish rejection from unconfirmed
      const badSetting: SettingWriteOutcome = { status: "saved", field: "powerSound", guard, boundary: "write-started" };
      // @ts-expect-error confirmed auto-shutdown uses the adapter-owned value, not an SDK number
      const badSettingValue: SettingWriteOutcome = { status: "confirmed", field: "autoShutdownTime", guard, boundary: "write-started", value: 1 };

      const soundWrite: SettingWriteRequest = {
        field: "connectionSound",
        value: false,
        guard,
        signal: cancel.signal,
      };
      const shutdownWrite: SettingWriteRequest = {
        field: "autoShutdownTime",
        value: "15-minutes",
        guard,
      };
      const resetWrite: SettingWriteRequest = { field: "reset", guard };
      void [soundWrite, shutdownWrite, resetWrite];
      // @ts-expect-error setting request ties each field to its own concrete value type
      const badShutdownWrite: SettingWriteRequest = { field: "autoShutdownTime", value: 1, guard };

      const firmwareNotSubmitted: FirmwareUpdateOutcome = {
        status: "not-submitted",
        guard,
      };
      const firmwareRunning: FirmwareUpdateOutcome = {
        status: "running",
        guard,
        progress: { currentChunk: 1, totalChunks: 4 },
        commit: "not-sent",
      };
      const firmwareConfirmed: FirmwareUpdateOutcome = {
        status: "confirmed",
        guard,
        progress: { currentChunk: 4, totalChunks: 4 },
        cleanupError: error,
      };
      const firmwareRejected: FirmwareUpdateOutcome = {
        status: "explicitly-rejected",
        guard,
        error,
        commit: "not-sent",
      };
      const firmwareInterrupted: FirmwareUpdateOutcome = {
        status: "interrupted",
        guard,
        reason: "disconnected",
        error,
        commit: "unconfirmed",
      };
      const firmwareUnknown: FirmwareUpdateOutcome = {
        status: "unconfirmed",
        guard,
        error,
        commit: "unconfirmed",
      };
      const firmware: FirmwareUpdateOutcome[] = [
        firmwareNotSubmitted,
        firmwareRunning,
        firmwareConfirmed,
        firmwareRejected,
        firmwareInterrupted,
        firmwareUnknown,
      ];
      void firmware;
      // @ts-expect-error an unconfirmed commit cannot claim it was not sent
      const badFirmware: FirmwareUpdateOutcome = { status: "unconfirmed", guard, error, commit: "not-sent" };

      const sourcedValue: DeviceDataValue<boolean> = {
        known: true,
        value: true,
        source: "device",
        confirmed: true,
        stale: false,
      };
      const missingValue: DeviceDataValue<boolean> = {
        known: false,
        source: "fallback",
        reason: "unread",
        stale: false,
      };
      const invalidWidth: DeviceDataValue<DevicePrintheadWidth> = {
        known: false,
        source: "device",
        reason: "invalid",
        stale: false,
        detail: "non-positive head width",
      };
      const retainedValue: DeviceDataValue<boolean> = {
        known: true,
        value: true,
        source: "retained",
        confirmed: true,
        stale: true,
      };
      const modelledWidth: DeviceDataValue<DevicePrintheadWidth> = {
        known: true,
        value: { dots: 296 },
        source: "model",
        confirmed: false,
        stale: false,
      };
      const conflict: DeviceDataConflict<boolean> = {
        field: "settings",
        candidates: [
          { value: false, source: "model", confirmed: false, stale: false },
          { value: true, source: "device", confirmed: true, stale: false },
        ],
        resolved: false,
      };
      const widthConflict: DeviceDataConflict<DevicePrintheadWidth> = {
        field: "printheadWidth",
        candidates: [
          { value: { dots: 296 }, source: "model", confirmed: false, stale: false },
          { value: { dots: 384 }, source: "device", confirmed: true, stale: false },
        ],
        resolved: false,
      };
      // Shape-only sample; capabilities come from task materials, not live readings.
      const snapshotValues: DeviceSnapshotValues = {
        model: {
          known: true,
          value: { id: 7424, name: "A1" },
          source: "model",
          confirmed: false,
          stale: false,
        },
        serialNumber: {
          known: true,
          value: "SN-1",
          source: "device",
          confirmed: true,
          stale: false,
        },
        protocol: {
          known: true,
          value: { version: 4 },
          source: "device",
          confirmed: true,
          stale: false,
        },
        firmware: {
          known: true,
          value: { softwareVersion: "1.2.3" },
          source: "device",
          confirmed: true,
          stale: false,
        },
        battery: {
          known: true,
          value: { percent: 80 },
          source: "device",
          confirmed: true,
          stale: false,
        },
        consumables: {
          known: true,
          value: { paper: { inserted: true, labelType: "continuous" } },
          source: "device",
          confirmed: true,
          stale: false,
        },
        printheadWidth: modelledWidth,
        printheadPosition: {
          known: true,
          value: { alignment: 0 },
          source: "capabilities",
          confirmed: true,
          stale: false,
        },
        resolution: {
          known: true,
          value: { dpi: 300 },
          source: "model",
          confirmed: false,
          stale: false,
        },
        direction: {
          known: true,
          value: "left",
          source: "model",
          confirmed: false,
          stale: false,
        },
        task: {
          known: true,
          value: "d110m-v4",
          source: "model",
          confirmed: false,
          stale: false,
        },
        colorCapability: {
          known: true,
          value: {
            supportsColor: true,
            modes: ["single-color", "double-color", "grayscale"],
          },
          source: "model",
          confirmed: false,
          stale: false,
        },
        settings: {
          known: false,
          source: "fallback",
          reason: "unread",
          stale: false,
        },
        heartbeat: {
          known: false,
          source: "fallback",
          reason: "unread",
          stale: false,
        },
      };
      const snapshot: DeviceSnapshot = {
        sessionId: "session-1",
        sessionRevision: 4,
        stale: true,
        values: snapshotValues,
        conflicts: [widthConflict],
      };
      const fakeConfirmedWidth: DeviceDataValue<DevicePrintheadWidth> = {
        known: true,
        value: { dots: 296 },
        source: "model",
        // @ts-expect-error model-derived head width cannot claim a confirmed device return
        confirmed: true,
        stale: false,
      };
      // @ts-expect-error retained values are always stale
      const freshRetained: DeviceDataValue<boolean> = {
        known: true,
        value: true,
        source: "retained",
        confirmed: true,
        stale: false,
      };

      const capabilities: AdapterCapabilities = {
        transports: ["bluetooth", "serial", "capacitor-ble"],
        deviceInfoRead: true,
        settingsRead: true,
        settingsWrite: true,
        firmwareUpdate: true,
        printEndConfirmation: true,
      };
      void sourcedValue;
      void missingValue;
      void invalidWidth;
      void retainedValue;
      void modelledWidth;
      void conflict;
      void snapshot;
      void capabilities;
      // @ts-expect-error unknown data sources are rejected
      const badSource: DeviceDataValue<boolean> = { known: true, value: true, source: "cache", confirmed: true, stale: false };

      const taskImage: TaskImage = {
        bytes: new Uint8Array([1, 2, 3]),
        width: 384,
        height: 240,
      };
      const printTask: PrintTask = {
        taskId: "task-1",
        route: "b1",
        color: "single-color",
        density: 3,
        labelType: "with-gaps",
        speed: "normal",
        direction: "left",
        rows: [{ sourceRow: 0, image: taskImage, quantity: 2 }],
        totalCopies: 2,
      };
      // @ts-expect-error print routes are adapter-owned, never raw SDK task names
      const badTaskRoute: PrintTask = { ...printTask, route: "D110M_V4" };
      // @ts-expect-error print colors are adapter-owned modes
      const badTaskColor: PrintTask = { ...printTask, color: "red" };
      const taskPort: AdapterPrintTaskPort = {
        printInit: async () => undefined,
        printPage: async (_image: TaskImage, _quantity: CopyCount) => undefined,
        waitForPageFinished: async () => undefined,
        waitForFinished: async () => undefined,
        printEnd: async (_primaryError?: AdapterError) => true,
      };
      const progress: PrintProgress = {
        phase: "sending",
        submittedCopies: 1,
        pendingCopies: 2,
        totalCopies: 3,
        boundary: "write-started",
        checkPaper: true,
        sendPercent: 40,
      };
      const progressBeforeWrite: PrintProgress = {
        phase: "encoding",
        submittedCopies: 0,
        pendingCopies: 0,
        totalCopies: 3,
        boundary: "not-submitted",
        checkPaper: false,
      };
      const progressL2bWrite: PrintProgress = {
        phase: "sending",
        submittedCopies: 0,
        pendingCopies: 1,
        totalCopies: 3,
        boundary: "write-started",
        checkPaper: true,
      };
      const printNotSubmitted: PrintOutcome = {
        status: "not-submitted",
        boundary: "not-submitted",
        totalCopies: 5,
        submittedCopies: 0,
        pendingCopies: 0,
        checkPaper: false,
        reconnect: false,
        end: { kind: "not-called" },
        primaryError: { ...error, kind: "invalid-request", writeStarted: false },
      };
      const printNotSubmittedEndInterrupted: PrintOutcome = {
        status: "not-submitted",
        boundary: "not-submitted",
        totalCopies: 5,
        submittedCopies: 0,
        pendingCopies: 0,
        checkPaper: false,
        reconnect: true,
        end: {
          kind: "interrupted-before-write",
          reason: "disconnected",
          error: { ...error, kind: "disconnected", writeStarted: false },
        },
        primaryError: { ...error, kind: "disconnected", writeStarted: false },
        cleanupError: { ...error, kind: "cleanup", writeStarted: false },
      };
      const cancelled: PrintOutcome = {
        status: "cancelled",
        boundary: "write-started",
        totalCopies: 5,
        submittedCopies: 2,
        pendingCopies: 0,
        checkPaper: true,
        reconnect: true,
        end: { kind: "written-unconfirmed", error },
        primaryError: { ...error, kind: "cancelled" },
        cleanupError: { ...error, kind: "cleanup" },
        interruption: "cancelled",
      };
      const cancelledWithPending: PrintOutcome = {
        status: "cancelled",
        boundary: "write-started",
        totalCopies: 3,
        submittedCopies: 1,
        pendingCopies: 2,
        checkPaper: true,
        reconnect: false,
        interruption: "cancelled",
        end: {
          kind: "interrupted-before-write",
          reason: "cancelled",
          error: { ...error, kind: "cancelled", writeStarted: false },
        },
        primaryError: { ...error, kind: "cancelled", writeStarted: true },
        cleanupError: { ...error, kind: "cleanup", writeStarted: false },
      };
      const l2bWriteFailed: PrintOutcome = {
        status: "disconnected",
        boundary: "write-started",
        totalCopies: 3,
        submittedCopies: 0,
        pendingCopies: 1,
        checkPaper: true,
        reconnect: true,
        interruption: "disconnected",
        end: { kind: "not-called" },
        primaryError: { ...error, kind: "disconnected", writeStarted: true },
      };
      const cancelledAfterInit: PrintOutcome = {
        status: "cancelled",
        boundary: "write-started",
        totalCopies: 3,
        submittedCopies: 0,
        pendingCopies: 0,
        checkPaper: false,
        reconnect: false,
        interruption: "cancelled",
        end: { kind: "confirmed" },
        primaryError: { ...error, kind: "cancelled" },
      };
      const printTimeout: PrintOutcome = {
        status: "timeout",
        boundary: "write-started",
        totalCopies: 3,
        submittedCopies: 0,
        pendingCopies: 2,
        checkPaper: true,
        reconnect: false,
        interruption: "timeout",
        end: { kind: "written-unconfirmed", error: { ...error, kind: "timeout", writeStarted: true } },
        primaryError: { ...error, kind: "timeout", writeStarted: true },
      };
      const printConfirmed: PrintOutcome = {
        status: "confirmed",
        boundary: "write-started",
        totalCopies: 5,
        submittedCopies: 5,
        pendingCopies: 0,
        checkPaper: true,
        reconnect: false,
        end: { kind: "confirmed" },
      };
      const printRejected: PrintOutcome = {
        status: "explicitly-rejected",
        boundary: "write-started",
        totalCopies: 5,
        submittedCopies: 1,
        pendingCopies: 0,
        checkPaper: true,
        reconnect: false,
        end: { kind: "explicitly-rejected", error: { ...error, kind: "explicit-rejection" } },
        primaryError: { ...error, kind: "explicit-rejection" },
      };
      const printUnknown: PrintOutcome = {
        status: "result-unknown",
        boundary: "write-started",
        totalCopies: 5,
        submittedCopies: 5,
        pendingCopies: 0,
        checkPaper: true,
        reconnect: true,
        end: { kind: "written-unconfirmed", error },
        primaryError: error,
      };
      const endOutcomes: PrintEndOutcome[] = [
        { kind: "not-called" },
        { kind: "interrupted-before-write", reason: "disconnected", error },
        { kind: "written-unconfirmed", error },
        { kind: "explicitly-rejected", error },
        { kind: "confirmed" },
      ];
      void taskImage;
      void taskPort;
      void progress;
      void progressBeforeWrite;
      void progressL2bWrite;
      void printNotSubmitted;
      void printNotSubmittedEndInterrupted;
      void cancelled;
      void cancelledWithPending;
      void l2bWriteFailed;
      void cancelledAfterInit;
      void printTimeout;
      void printConfirmed;
      void printRejected;
      void printUnknown;
      void endOutcomes;
      // @ts-expect-error progress cannot report submitted copies before a write starts
      const badProgressNotSubmitted: PrintProgress = { phase: "sending", submittedCopies: 1, pendingCopies: 0, totalCopies: 3, boundary: "not-submitted", checkPaper: false };
      // @ts-expect-error progress cannot report pending copies before a write starts
      const badProgressNotSubmittedPending: PrintProgress = { phase: "sending", submittedCopies: 0, pendingCopies: 1, totalCopies: 3, boundary: "not-submitted", checkPaper: false };
      // @ts-expect-error pending copies require the paper check
      const badProgressPendingNoPaper: PrintProgress = { phase: "sending", submittedCopies: 0, pendingCopies: 2, totalCopies: 3, boundary: "write-started", checkPaper: false };
      // @ts-expect-error a confirmed print requires a confirmed end
      const badConfirmedPrint: PrintOutcome = { status: "confirmed", boundary: "write-started", totalCopies: 5, submittedCopies: 5, pendingCopies: 0, checkPaper: true, reconnect: false, end: { kind: "written-unconfirmed", error } };
      // @ts-expect-error success cannot leave pending copies unconfirmed
      const badConfirmedPending: PrintOutcome = { status: "confirmed", boundary: "write-started", totalCopies: 5, submittedCopies: 3, pendingCopies: 2, checkPaper: true, reconnect: false, end: { kind: "confirmed" } };
      // @ts-expect-error a cancellation keeps its error and cancellation marker
      const badCancelledPrint: PrintOutcome = { status: "cancelled", boundary: "write-started", totalCopies: 5, submittedCopies: 5, pendingCopies: 0, checkPaper: true, reconnect: true, end: { kind: "written-unconfirmed", error }, primaryError: error };
      // @ts-expect-error confirmed print cannot deny that paper may exist
      const badConfirmedNoPaper: PrintOutcome = { status: "confirmed", boundary: "write-started", totalCopies: 5, submittedCopies: 5, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "confirmed" } };
      // @ts-expect-error confirmed print must have started writing
      const badConfirmedNoWrite: PrintOutcome = { status: "confirmed", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "confirmed" } };
      // @ts-expect-error not-submitted cannot claim copies were sent
      const badNotSubmittedCopies: PrintOutcome = { status: "not-submitted", boundary: "not-submitted", totalCopies: 5, submittedCopies: 2, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "not-called" }, primaryError: error };
      // @ts-expect-error not-submitted cannot claim pending copies
      const badNotSubmittedPending: PrintOutcome = { status: "not-submitted", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 1, checkPaper: false, reconnect: false, end: { kind: "not-called" }, primaryError: error };
      // @ts-expect-error not-submitted cannot claim paper may exist
      const badNotSubmittedPaper: PrintOutcome = { status: "not-submitted", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: true, reconnect: false, end: { kind: "not-called" }, primaryError: error };
      // @ts-expect-error printEnd was not called, so no end confirmation may be fabricated
      const badNotSubmittedEnd: PrintOutcome = { status: "not-submitted", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "confirmed" }, primaryError: error };
      // @ts-expect-error no write cannot claim a written end result
      const badNotSubmittedWrittenEnd: PrintOutcome = { status: "not-submitted", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "written-unconfirmed", error }, primaryError: error };
      // @ts-expect-error no write cannot claim a device rejection
      const badNotSubmittedRejectedEnd: PrintOutcome = { status: "not-submitted", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "explicitly-rejected", error }, primaryError: error };
      // @ts-expect-error submitted copies require possible paper output
      const badSentNoPaper: PrintOutcome = { status: "result-unknown", boundary: "write-started", totalCopies: 5, submittedCopies: 5, pendingCopies: 0, checkPaper: false, reconnect: true, end: { kind: "written-unconfirmed", error }, primaryError: error };
      // @ts-expect-error pending copies require possible paper output
      const badPendingNoPaper: PrintOutcome = { status: "result-unknown", boundary: "write-started", totalCopies: 5, submittedCopies: 0, pendingCopies: 2, checkPaper: false, reconnect: true, end: { kind: "written-unconfirmed", error }, primaryError: error };
      // @ts-expect-error post-write result unknown cannot claim nothing was submitted
      const badUnknownNotSubmitted: PrintOutcome = { status: "result-unknown", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: false, reconnect: true, end: { kind: "not-called" }, primaryError: error };
      // @ts-expect-error pre-write rejection is a not-submitted failure, not a post-write rejection
      const badPreWriteRejection: PrintOutcome = { status: "explicitly-rejected", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "not-called" }, primaryError: { ...error, kind: "explicit-rejection", writeStarted: false } };
      // @ts-expect-error pre-write cancellation is a not-submitted failure, not an interruption after writing
      const badPreWriteCancel: PrintOutcome = { status: "cancelled", boundary: "not-submitted", totalCopies: 5, submittedCopies: 0, pendingCopies: 0, checkPaper: false, reconnect: false, end: { kind: "not-called" }, primaryError: { ...error, kind: "cancelled", writeStarted: false }, interruption: "cancelled" };
      // @ts-expect-error a pre-write end interruption keeps its reason and error
      const badEndInterrupted: PrintEndOutcome = { kind: "interrupted-before-write", error };

      const useAdapter = (adapter: PrinterAdapter, session: AdapterSession) => {
        const connecting = adapter.connect({ transport: "bluetooth", signal: cancel.signal });
        const info = adapter.readDeviceInfo(session, {
          guard: { ...guard, operation: "device-info" },
          signal: cancel.signal,
        });
        const heartbeat = adapter.readHeartbeat(session, {
          guard: { ...guard, operation: "heartbeat" },
        });
        const settingsRead = adapter.readSettings(session, {
          guard: { ...guard, operation: "setting-read" },
          timeoutMs: 1000,
        });
        const settingWritten = adapter.writeSetting(session, {
          field: "powerSound",
          value: true,
          guard,
          signal: cancel.signal,
        });
        const firmwareUpdated = adapter.updateFirmware(session, {
          data: new Uint8Array([1]),
          version: "1.0.0",
          guard,
        });
        const printed = adapter.print(
          session,
          { task: printTask, guard, signal: cancel.signal },
          {
            onProgress: () => undefined,
            onSettled: () => undefined,
          },
        );
        return [
          connecting,
          info,
          heartbeat,
          settingsRead,
          settingWritten,
          firmwareUpdated,
          printed,
        ];
      };
      void useAdapter;

      return [
        badTransport,
        badSession,
        contradiction,
        wrongReply,
        badSetting,
        badSettingValue,
        badShutdownWrite,
        badFirmware,
        badSource,
        fakeConfirmedWidth,
        freshRetained,
        badTaskRoute,
        badTaskColor,
        badProgressNotSubmitted,
        badProgressNotSubmittedPending,
        badProgressPendingNoPaper,
        badConfirmedPrint,
        badConfirmedPending,
        badCancelledPrint,
        badConfirmedNoPaper,
        badConfirmedNoWrite,
        badNotSubmittedCopies,
        badNotSubmittedPending,
        badNotSubmittedPaper,
        badNotSubmittedEnd,
        badNotSubmittedWrittenEnd,
        badNotSubmittedRejectedEnd,
        badSentNoPaper,
        badPendingNoPaper,
        badUnknownNotSubmitted,
        badPreWriteRejection,
        badPreWriteCancel,
        badEndInterrupted,
      ];
    };
    void assertTypes;
  });
});
