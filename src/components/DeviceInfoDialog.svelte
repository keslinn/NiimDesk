<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import NumberField from "./NumberField.svelte";
  import { dragDialog } from "$/utils/dialog_drag";
  import { tick, untrack } from "svelte";
  import { ShutdownCode } from "$/printer-adapter/preferences";
  import { DEFAULT_PACKET_INTERVAL_MS } from "$/printer-adapter/runtime";
  import {
    connectionSessionRevision,
    connectionState,
    deviceInfoError,
    deviceInfoRefreshing,
    deviceInfoPaperStale,
    deviceSettingWrite,
    deviceSettings,
    deviceSettingsAttempted,
    deviceSettingsError,
    deviceSettingsReading,
    firmwareUpdate,
    heartbeat,
    heartbeatRunning,
    printerInfo,
    printerMeta,
    printerName,
    printState,
    readDeviceSettings,
    refreshDeviceInfo,
    resetPrinterDevice,
    rfidInfo,
    runFirmwareUpgrade,
    setDeviceAutoShutdownTime,
    setDeviceConnectionSound,
    setDevicePowerSound,
    startPrinterHeartbeat,
    stopPrinterHeartbeat,
  } from "$/printer";
  import { appConfig, setPacketIntervalMs } from "$/utils/app_config_store";
  import { FileUtils } from "$/utils/file_utils";
  import { firmwareVersionFromImage, parseFirmwareVersion, type FirmwareVersionSource } from "$/utils/firmware";
  import { buildDeviceInfoView, textOrUnavailable } from "$/utils/device_info";
  import type { DeviceInfoDialogLabels, DeviceInfoGuardFailure } from "$/locale/device_info";
  import { paperSizeConflictText, paperSizeFailureText, paperSizeSourceText } from "$/locale/paper_size";
  import { tabWrapTarget } from "$/utils/device_focus";
  import { formatMillimetres } from "$/utils/label_resolution";
  import { planPaperSize, type PaperSizePlan, type PaperSizeResult } from "$/utils/paper_size";
  import type { LabelProps } from "$/types";

  interface Props {
    interfaceLocale?: import("$/locale/interface_language").InterfaceLocale;
    open: boolean;
    onClose: () => void;
    labelProps: LabelProps;
    labels: DeviceInfoDialogLabels;
    onApplyPaperSize: (plan: PaperSizePlan) => boolean;
  }

  let { interfaceLocale = "en", open, onClose, labelProps, labels, onApplyPaperSize }: Props = $props();

  let dialog = $state<HTMLDivElement>();
  let closeButton = $state<HTMLButtonElement>();
  let refreshButton = $state<HTMLButtonElement>();

  /** The proposal keeps data, not rendered sentences, so a language switch
   *  only re-renders it. Guard failures are app-owned reasons with no plan. */
  type Proposal = { kind: "app"; failure: DeviceInfoGuardFailure } | { kind: "plan"; result: PaperSizeResult };
  type AppliedSize = { width: number; height: number; dpmm: number; dpi: number };

  let proposal = $state<Proposal | null>(null);
  let applied = $state<AppliedSize | null>(null);
  let usePaperButton = $state<HTMLButtonElement>();
  let applyButton = $state<HTMLButtonElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let advancedButton = $state<HTMLButtonElement>();
  let packetIntervalInput = $state<HTMLInputElement>();

  let advancedOpen = $state(false);
  let packetIntervalError = $state("");
  let firmwareStartButton = $state<HTMLButtonElement>();
  let firmwareConfirmButton = $state<HTMLButtonElement>();
  let firmwareWarning = $state<HTMLElement>();
  let firmwareName = $state("");
  let firmwareData = $state<Uint8Array>();
  let firmwareVersion = $state("");
  let firmwareVersionSource = $state<FirmwareVersionSource | "manual">("none");
  // Store the cause, not rendered text, so a language switch re-renders it.
  type FirmwareFileProblem =
    | { code: "type" }
    | { code: "empty" }
    | { code: "read"; detail: string };
  type FirmwareActionProblem = "busy" | { code: "run"; detail: string };
  /**
   * The exact device, file and version shown in the confirmation. It is a
   * snapshot, not a live view of the selection fields: a late file read or a
   * replacement must never rewrite what the employee is looking at.
   */
  type FirmwareConfirmation = {
    generation: number;
    sessionRevision: number;
    device: string;
    name: string;
    data: Uint8Array;
    version: string;
  };
  let firmwareFileProblem = $state<FirmwareFileProblem | null>(null);
  let firmwareActionProblem = $state<FirmwareActionProblem | null>(null);
  let firmwareConfirmation = $state<FirmwareConfirmation | null>(null);
  let firmwareSubmitting = $state(false);
  // Every browse or reset advances this. A file read may only publish while
  // its own generation is still the current one.
  let firmwareSelectionGeneration = $state(0);
  // True from opening the picker until the chosen file is loaded or rejected.
  // Start stays blocked meanwhile so an older, valid image cannot be confirmed
  // as if it were the employee's new choice.
  let firmwareSelectionPending = $state(false);
  // The first opening reads the settings once; later openings reuse the values
  // already proven by this connection.
  let settingsAutoReadStarted = $state(false);
  // Identifies the latest settings interaction, so a late reply from a write
  // that no longer owns the control cannot write over the current state.
  let settingInteraction = 0;
  // Activation keys still held while the firmware warning opens. The key's
  // auto-repeat would otherwise reach the destructive confirmation as soon as
  // focus moves there, before the employee has read the warning or released
  // the key. Tracking is non-reactive: it only gates the focus move.
  const heldActivationKeys = new Set<string>();
  let firmwareConfirmationFocusPending = false;
  // Identity of each Enter/Space press. A press keeps its id through
  // auto-repeat; a new id means the key was released and pressed again. This
  // lets the confirmation reject its own opening press even after Tab moved
  // focus, without rejecting the employee's later, deliberate press.
  const activationPressIds = new Map<string, number>();
  let nextActivationPressId = 0;
  let firmwareOpeningPressId: number | null = null;

  const settingWriteRunning = $derived($deviceSettingWrite?.state === "running");
  const settingsBusy = $derived($deviceSettingsReading || settingWriteRunning);
  const firmwareRunning = $derived($firmwareUpdate?.state === "running");
  const firmwareConfirming = $derived(firmwareConfirmation !== null);
  const canRefresh = $derived(
    $connectionState === "connected" && $printState === "idle" && !firmwareRunning,
  );
  const canReadSettings = $derived(
    $connectionState === "connected" &&
      $printState === "idle" &&
      !$deviceInfoRefreshing &&
      !settingsBusy &&
      !firmwareRunning,
  );
  const canChangeSettings = $derived(canReadSettings);
  const canChangeHeartbeat = $derived(
    $connectionState === "connected" && $printState === "idle" && !settingsBusy && !firmwareRunning,
  );
  const settingsKnown = $derived(
    $deviceSettings.powerSound !== undefined ||
      $deviceSettings.connectionSound !== undefined ||
      $deviceSettings.autoShutdownTime !== undefined,
  );
  const settingsComplete = $derived(
    $deviceSettings.powerSound !== undefined &&
      $deviceSettings.connectionSound !== undefined &&
      $deviceSettings.autoShutdownTime !== undefined,
  );
  const settingsPartial = $derived(settingsKnown && !settingsComplete);
  const autoShutdownOptions = $derived([
    { value: ShutdownCode.ShutdownTime1, label: labels.autoShutdownOptions[ShutdownCode.ShutdownTime1] },
    { value: ShutdownCode.ShutdownTime2, label: labels.autoShutdownOptions[ShutdownCode.ShutdownTime2] },
    { value: ShutdownCode.ShutdownTime3, label: labels.autoShutdownOptions[ShutdownCode.ShutdownTime3] },
    { value: ShutdownCode.ShutdownTime4, label: labels.autoShutdownOptions[ShutdownCode.ShutdownTime4] },
  ]);
  const settingsHint = $derived(
    $connectionState !== "connected"
      ? labels.settingsHintDisconnected
      : $printState !== "idle"
        ? labels.settingsHintPrinting
        : firmwareRunning
          ? labels.settingsHintFirmware
          : $deviceInfoRefreshing
            ? labels.settingsHintReading
            : $deviceSettingsReading
              ? labels.settingsHintReading
              : settingWriteRunning
                ? labels.settingsHintSaving
                : settingsPartial
                  ? labels.settingsHintPartial
                  : settingsKnown
                    ? labels.settingsHintReady
                    : labels.settingsHintUnread,
  );
  const heartbeatHint = $derived(
    $connectionState !== "connected"
      ? labels.settingsHintDisconnected
      : $printState !== "idle"
        ? labels.settingsHintPrinting
        : firmwareRunning
          ? labels.settingsHintFirmware
          : labels.heartbeatHint,
  );
  const settingMessage = $derived.by((): string => {
    const operation = $deviceSettingWrite;
    if (operation === undefined) return "";
    if (operation.state === "running") {
      return operation.field === "reset" ? labels.settingsResetting : labels.settingsSaving;
    }
    if (operation.state === "saved") {
      return operation.field === "reset" ? labels.settingsResetDone : labels.settingsSaved;
    }
    return "";
  });
  const settingFailureDetail = $derived(
    $deviceSettingWrite?.state === "failed" || $deviceSettingWrite?.state === "unconfirmed"
      ? $deviceSettingWrite.detail ?? ""
      : "",
  );
  const settingFailurePrefix = $derived.by(() => {
    const operation = $deviceSettingWrite;
    if (operation?.state === "unconfirmed") {
      return operation.field === "reset" ? labels.resetUnconfirmed : labels.settingsUnconfirmed;
    }
    return operation?.state === "failed" && operation.field === "reset"
      ? labels.resetFailed
      : labels.settingsApplyFailed;
  });
  const rawJson = (value: unknown) => value === undefined ? "" : JSON.stringify(value, null, 2);
  const rawPrinterInfo = $derived(rawJson($printerInfo));
  const rawRfidInfo = $derived(rawJson($rfidInfo));
  const rawHeartbeat = $derived(rawJson($heartbeat));
  const rawModelMeta = $derived(rawJson($printerMeta));
  const view = $derived(buildDeviceInfoView($printerMeta, $printerInfo, $rfidInfo, labels.values));
  // No tag is a real result. Only missing readings need the per-query reason.
  const labelIssue = $derived($rfidInfo?.labelRfidInfo === undefined
    ? labels.readState[$rfidInfo?.readIssues?.labelTag ?? "unread"] : undefined);
  const ribbonIssue = $derived($rfidInfo?.ribbonRfidInfo === undefined
    ? labels.readState[$rfidInfo?.readIssues?.ribbonTag ?? "unread"] : undefined);
  const paperIssue = $derived($rfidInfo?.paperInfo === undefined
    ? labels.readState[$rfidInfo?.readIssues?.paper ?? "unread"] : undefined);
  const canApplyPaper = $derived(
    canRefresh && !$deviceInfoRefreshing && $deviceInfoError === "" && !$deviceInfoPaperStale && !paperIssue,
  );
  const refreshHint = $derived(
    $printState !== "idle"
      ? labels.refreshHintPrinting
      : $connectionState !== "connected"
        ? labels.refreshHintDisconnected
        : firmwareRunning
          ? labels.settingsHintFirmware
          : "",
  );
  const proposalView = $derived.by((): { ok: true; plan: PaperSizePlan } | { ok: false; reason: string } | null => {
    if (proposal === null) return null;
    if (proposal.kind === "app") return { ok: false, reason: labels.guardFailures[proposal.failure] };
    if (!proposal.result.ok) {
      return { ok: false, reason: paperSizeFailureText(labels.locale, proposal.result.failure) };
    }
    return { ok: true, plan: proposal.result.plan };
  });

  const firmwareVersionValid = $derived(parseFirmwareVersion(firmwareVersion) !== null);
  const firmwareFileProblemText = $derived.by((): string => {
    const problem = firmwareFileProblem;
    if (problem === null) return "";
    if (problem.code === "type") return labels.firmwareFileType;
    if (problem.code === "empty") return labels.firmwareFileEmpty;
    return labels.firmwareFileReadFailed(problem.detail);
  });
  const firmwareActionProblemText = $derived.by((): string => {
    const problem = firmwareActionProblem;
    if (problem === null) return "";
    if (problem === "busy") return labels.firmwareHintBusy;
    return `${labels.firmwareFailed}${labels.errorSeparator}${problem.detail}`;
  });
  const firmwareReady = $derived(
    firmwareData !== undefined &&
      firmwareData.byteLength > 0 &&
      firmwareVersionValid &&
      !firmwareSelectionPending,
  );
  const firmwareVersionHint = $derived.by((): string => {
    if (firmwareData === undefined) return "";
    if (firmwareVersionSource === "none") return labels.firmwareVersionMissing;
    if (!firmwareVersionValid) return labels.firmwareVersionInvalid;
    if (firmwareVersionSource === "header") return labels.firmwareVersionHeader;
    if (firmwareVersionSource === "filename") return labels.firmwareVersionFilename;
    return labels.firmwareVersionManual;
  });
  // The first blocker in the same order as the printer service. The start
  // button is disabled for all of them; the hint explains the current one.
  const firmwareBlockedReason = $derived(
    $connectionState !== "connected"
      ? labels.firmwareHintDisconnected
      : $printState !== "idle"
        ? labels.firmwareHintPrinting
        : $deviceInfoRefreshing || settingsBusy
          ? labels.firmwareHintBusy
          : "",
  );
  const canStartFirmware = $derived(
    firmwareBlockedReason === "" && firmwareReady && !firmwareRunning && !firmwareSubmitting,
  );
  // A warning may only be acted on while it still describes the current
  // selection and the connection it was opened on.
  const canConfirmFirmware = $derived(
    canStartFirmware &&
      firmwareConfirmation !== null &&
      firmwareConfirmation.generation === firmwareSelectionGeneration &&
      firmwareConfirmation.sessionRevision === $connectionSessionRevision,
  );
  const firmwareProgress = $derived.by((): { text: string; current: number; total: number } | null => {
    const update = $firmwareUpdate;
    if (update?.state !== "running") return null;
    if (
      update.currentChunk === undefined ||
      update.totalChunks === undefined ||
      update.totalChunks <= 0
    ) {
      return { text: labels.firmwarePreparing, current: 0, total: 0 };
    }
    const percent = Math.max(0, Math.min(100, Math.floor(
      (update.currentChunk / update.totalChunks) * 100,
    )));
    return {
      text: labels.firmwareProgress(update.currentChunk, update.totalChunks, percent),
      current: update.currentChunk,
      total: update.totalChunks,
    };
  });

  // Opening moves focus into the dialog so Escape and Tab act on it directly.
  $effect(() => {
    if (open) {
      void tick().then(() => closeButton?.focus());
    }
  });

  // A focused Refresh can become disabled (read in flight, printing started).
  // Keep focus inside the dialog instead of letting it fall to the page body.
  $effect(() => {
    if (!open) return;
    const disabled = !canRefresh || $deviceInfoRefreshing;
    if (!disabled) return;
    const active = document.activeElement;
    const outside = active === null || active === document.body;
    if (active === refreshButton || outside) closeButton?.focus();
  });

  // The first opening reads the settings once. Reopening in the same session
  // reuses the values already proven; a failed read leaves the explicit Read
  // settings button available instead of retrying on every render.
  $effect(() => {
    if (!open) return;
    if (settingsAutoReadStarted) return;
    if ($deviceSettingsAttempted) {
      settingsAutoReadStarted = true;
      return;
    }
    if (!canReadSettings) return;
    settingsAutoReadStarted = true;
    void readDeviceSettings();
  });

  // Closing resets presentation-only state so the next opening starts from the
  // device values already held by the printer stores.
  $effect(() => {
    if (open) return;
    advancedOpen = false;
    packetIntervalError = "";
    // The write must not read the same reactive counter and re-enter the effect.
    firmwareSelectionGeneration = untrack(() => firmwareSelectionGeneration) + 1;
    firmwareSelectionPending = false;
    firmwareConfirmation = null;
    firmwareSubmitting = false;
    settingsAutoReadStarted = false;
  });

  // A confirmation belongs to the connection it was opened on. Drop it when a
  // different session owns the printer instead of reusing the old device name.
  let firmwareSessionRevisionSeen: number | undefined;
  $effect(() => {
    const revision = $connectionSessionRevision;
    if (firmwareSessionRevisionSeen === undefined) {
      firmwareSessionRevisionSeen = revision;
      return;
    }
    if (firmwareSessionRevisionSeen === revision) return;
    firmwareSessionRevisionSeen = revision;
    firmwareSelectionGeneration = untrack(() => firmwareSelectionGeneration) + 1;
    firmwareSelectionPending = false;
    firmwareConfirmation = null;
  });

  // Settings controls become disabled while a read/write is running and when
  // the printer starts printing. In those cases the focused control can leave
  // the tab order; keep focus on the dialog close button instead of the page.
  $effect(() => {
    if (!open) return;
    void $deviceSettingsReading;
    void $deviceSettingWrite;
    void $deviceSettingsAttempted;
    void $deviceSettings;
    void $deviceInfoRefreshing;
    void $firmwareUpdate;
    void $printState;
    void $connectionState;
    const active = document.activeElement;
    const focusedControl =
      active instanceof HTMLButtonElement ||
      active instanceof HTMLInputElement ||
      active instanceof HTMLSelectElement ||
      active instanceof HTMLTextAreaElement
        ? active
        : undefined;
    if (active === null || active === document.body || focusedControl?.disabled === true) {
      closeButton?.focus();
    }
  });

  const readSettings = async () => {
    if (!canReadSettings) return;
    await readDeviceSettings();
  };

  const togglePowerSound = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const previous = $deviceSettings.powerSound === true;
    const interaction = ++settingInteraction;
    const applied = await setDevicePowerSound(input.checked);
    // An explicit refusal leaves the old value proven, so the control goes
    // back to it. An unconfirmed result or a replaced session has already
    // changed the store; Svelte renders that state, so never restore the
    // value captured before the write.
    if (!applied && interaction === settingInteraction && $deviceSettings.powerSound === previous) {
      input.checked = previous;
    }
  };

  const choosePowerSoundTarget = async (event: Event) => {
    const select = event.currentTarget as HTMLSelectElement;
    const target = select.value;
    if (target !== "on" && target !== "off") return;
    const interaction = ++settingInteraction;
    const applied = await setDevicePowerSound(target === "on");
    // This selector only exists while the value is unknown; a refused or
    // unconfirmed write must leave it on the unknown placeholder.
    if (!applied && interaction === settingInteraction && $deviceSettings.powerSound === undefined) {
      select.value = "";
    }
  };

  const toggleConnectionSound = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const previous = $deviceSettings.connectionSound === true;
    const interaction = ++settingInteraction;
    const applied = await setDeviceConnectionSound(input.checked);
    // See togglePowerSound: only a definitive refusal keeps the old value.
    if (!applied && interaction === settingInteraction && $deviceSettings.connectionSound === previous) {
      input.checked = previous;
    }
  };

  const chooseConnectionSoundTarget = async (event: Event) => {
    const select = event.currentTarget as HTMLSelectElement;
    const target = select.value;
    if (target !== "on" && target !== "off") return;
    const interaction = ++settingInteraction;
    const applied = await setDeviceConnectionSound(target === "on");
    // See choosePowerSoundTarget: keep the unknown placeholder when rejected.
    if (!applied && interaction === settingInteraction && $deviceSettings.connectionSound === undefined) {
      select.value = "";
    }
  };

  const chooseAutoShutdown = async (event: Event) => {
    const select = event.currentTarget as HTMLSelectElement;
    const value = Number(select.value) as ShutdownCode;
    const previous = $deviceSettings.autoShutdownTime;
    if (![1, 2, 3, 4].includes(value)) {
      select.value = previous === undefined ? "" : String(previous);
      return;
    }
    const interaction = ++settingInteraction;
    const applied = await setDeviceAutoShutdownTime(value);
    // Restoring `previous` is only right when the device definitively refused
    // the write, because the store still proves that value then. An
    // unconfirmed write drops it, and a replaced session may already hold a
    // different value, so leave those states to Svelte.
    if (
      !applied &&
      interaction === settingInteraction &&
      $deviceSettings.autoShutdownTime === previous
    ) {
      select.value = previous === undefined ? "" : String(previous);
    }
  };

  const applyPacketInterval = (value: number | undefined): boolean => {
    packetIntervalError = "";
    try {
      setPacketIntervalMs(value);
      return true;
    } catch {
      packetIntervalError = labels.packetIntervalStorageFailed;
      return false;
    }
  };

  const storedPacketIntervalText = () =>
    $appConfig.packetIntervalMs === undefined ? "" : String($appConfig.packetIntervalMs);

  const onPacketIntervalChange = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const raw = input.value.trim();
    if (raw === "") {
      if (!applyPacketInterval(undefined)) input.value = storedPacketIntervalText();
      else input.value = "";
      return;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      packetIntervalError = labels.packetIntervalInvalid;
      input.value = storedPacketIntervalText();
      return;
    }
    if (applyPacketInterval(value)) input.value = String(value);
    else input.value = storedPacketIntervalText();
  };

  const resetPacketInterval = () => {
    if (applyPacketInterval(undefined) && packetIntervalInput !== undefined) {
      packetIntervalInput.value = "";
    } else if (packetIntervalInput !== undefined) {
      packetIntervalInput.value = storedPacketIntervalText();
    }
  };

  const toggleAdvanced = () => {
    advancedOpen = !advancedOpen;
    void tick().then(() => advancedButton?.focus());
  };

  const toggleHeartbeat = () => {
    if ($heartbeatRunning) stopPrinterHeartbeat();
    else startPrinterHeartbeat();
  };

  const resetDevice = async () => {
    await resetPrinterDevice();
  };

  const clearFirmwareSelection = () => {
    firmwareName = "";
    firmwareData = undefined;
    firmwareVersion = "";
    firmwareVersionSource = "none";
    firmwareConfirmation = null;
  };

  const resetFirmwareSelection = () => {
    firmwareSelectionGeneration += 1;
    firmwareSelectionPending = false;
    clearFirmwareSelection();
    firmwareFileProblem = null;
    firmwareActionProblem = null;
  };

  const browseFirmware = async () => {
    if (firmwareRunning || firmwareSubmitting) return;
    // A new pick supersedes any pending read and invalidates an older warning
    // before the picker opens.
    const generation = ++firmwareSelectionGeneration;
    firmwareSelectionPending = true;
    firmwareConfirmation = null;
    firmwareFileProblem = null;
    firmwareActionProblem = null;
    const owns = () => open && generation === firmwareSelectionGeneration;
    try {
      const files = await FileUtils.pickFileAsync("bin", false);
      if (!owns()) return;
      // Closing the picker is a cancel: keep the file and version already on
      // screen, exactly as the employee left them.
      if (files.length === 0) {
        firmwareSelectionPending = false;
        return;
      }
      const file = files[0];
      // A replacement was chosen. The previous image stops being armed now,
      // before its bytes arrive, so Start cannot confirm it as the new pick.
      clearFirmwareSelection();
      firmwareName = file.name;
      if (!file.name.toLowerCase().endsWith(".bin")) {
        firmwareSelectionPending = false;
        firmwareFileProblem = { code: "type" };
        return;
      }
      if (file.size === 0) {
        firmwareSelectionPending = false;
        firmwareFileProblem = { code: "empty" };
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      // A newer pick, a close or a session change owns the state now.
      if (!owns()) return;
      if (bytes.byteLength === 0) {
        firmwareSelectionPending = false;
        clearFirmwareSelection();
        firmwareName = file.name;
        firmwareFileProblem = { code: "empty" };
        return;
      }
      const extracted = firmwareVersionFromImage(bytes, file.name);
      firmwareName = file.name;
      firmwareData = bytes;
      firmwareVersion = extracted.version;
      firmwareVersionSource = extracted.source;
      firmwareSelectionPending = false;
    } catch (error) {
      if (!owns()) return;
      firmwareSelectionPending = false;
      clearFirmwareSelection();
      firmwareFileProblem = {
        code: "read",
        detail: error instanceof Error ? error.message : `${error}`,
      };
    }
  };

  const onFirmwareVersionInput = (event: Event) => {
    firmwareVersion = (event.currentTarget as HTMLInputElement).value;
    firmwareVersionSource = "manual";
    firmwareActionProblem = null;
  };

  const prepareFirmware = () => {
    if (!canStartFirmware || firmwareData === undefined) return;
    firmwareActionProblem = null;
    // Bind the warning to a snapshot of the selection and connection. Later
    // reads or selection changes cannot rewrite what the employee is reading.
    firmwareConfirmation = {
      generation: firmwareSelectionGeneration,
      sessionRevision: $connectionSessionRevision,
      device: $printerName,
      name: firmwareName,
      data: firmwareData,
      version: firmwareVersion,
    };
    firmwareOpeningPressId = currentActivationPressId();
    requestFirmwareConfirmationFocus();
  };

  const currentActivationPressId = (): number | null => {
    for (const key of ["Enter", " "]) {
      const id = activationPressIds.get(key);
      if (id !== undefined) return id;
    }
    return null;
  };

  /** Whether the still-held press is the one that opened the warning. */
  const pressOpenedFirmwareConfirmation = (key: string): boolean => {
    const id = activationPressIds.get(key);
    return id !== undefined && id === firmwareOpeningPressId;
  };

  /**
   * Move focus to the destructive action only after the held key is released.
   * While it is down, keep focus on the warning itself: the repeat must not
   * land on a control and focus must stay inside the dialog.
   */
  const requestFirmwareConfirmationFocus = () => {
    if (heldActivationKeys.size > 0) {
      firmwareConfirmationFocusPending = true;
      void tick().then(() => firmwareWarning?.focus());
      return;
    }
    focusFirmwareConfirmation();
  };

  const focusFirmwareConfirmation = () => {
    firmwareConfirmationFocusPending = false;
    void tick().then(() => firmwareConfirmButton?.focus());
  };

  const onWindowKeyUp = (event: KeyboardEvent) => {
    heldActivationKeys.delete(event.key);
    activationPressIds.delete(event.key);
    if (!firmwareConfirmationFocusPending || heldActivationKeys.size > 0) return;
    if (firmwareConfirmation === null) {
      firmwareConfirmationFocusPending = false;
      return;
    }
    focusFirmwareConfirmation();
  };

  const onWindowBlur = () => {
    // A key released outside the window never delivers keyup here. Drop the
    // stale tracking instead of leaving a pending focus forever.
    heldActivationKeys.clear();
    activationPressIds.clear();
  };

  const cancelFirmware = () => {
    if (firmwareSubmitting) return;
    firmwareConfirmation = null;
    firmwareOpeningPressId = null;
    void tick().then(() => firmwareStartButton?.focus());
  };

  /**
   * The confirmation is a destructive action, so a keyboard activation must
   * come from its own press. If the Enter/Space that opened the warning is
   * still down, its auto-repeat may reach this button after Tab; block the
   * keydown (and the keyup that activates a button with Space) for that press.
   * A released and pressed-again key has a new press id and works normally.
   */
  const onFirmwareConfirmKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!pressOpenedFirmwareConfirmation(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onFirmwareConfirmKeyup = (event: KeyboardEvent) => {
    if (event.key !== " " || !pressOpenedFirmwareConfirmation(" ")) return;
    // A button activates on Space keyup, not on keydown.
    event.preventDefault();
  };

  const onFirmwareConfirmClick = (event: MouseEvent) => {
    // detail 0 marks a keyboard (or programmatic) activation. A mouse click
    // while a key happens to be held is a separate, deliberate confirmation.
    if (event.detail === 0) {
      const key = activationPressIds.has("Enter")
        ? "Enter"
        : activationPressIds.has(" ")
          ? " "
          : undefined;
      if (key !== undefined && pressOpenedFirmwareConfirmation(key)) return;
    }
    void confirmFirmware();
  };

  const confirmFirmware = async () => {
    // A double click must not queue a second upload even before the running
    // state has rendered; the service token is the final backstop.
    const confirmation = firmwareConfirmation;
    if (firmwareSubmitting || confirmation === null || !canConfirmFirmware) {
      firmwareConfirmation = null;
      return;
    }
    firmwareSubmitting = true;
    firmwareConfirmation = null;
    firmwareOpeningPressId = null;
    firmwareActionProblem = null;
    try {
      // Send the snapshot the employee saw, not whatever the selection fields
      // hold after an async read.
      const completed = await runFirmwareUpgrade(confirmation.data, confirmation.version);
      if (completed) {
        resetFirmwareSelection();
      } else if ($firmwareUpdate === undefined) {
        // The service refused at its submission boundary (another operation
        // won the race) and published no result of its own.
        firmwareActionProblem = "busy";
      }
    } catch (error) {
      firmwareActionProblem = {
        code: "run",
        detail: error instanceof Error ? error.message : `${error}`,
      };
    } finally {
      firmwareSubmitting = false;
    }
  };

  const onDialogKeydown = (event: KeyboardEvent) => {
    // The warning can open from this key's own activation (click on keydown
    // for Enter, on keyup for Space). Remember an Enter/Space that is still
    // down; it must be released before the destructive action can receive
    // focus. Other keys only pass through to the existing handling below.
    if (event.key === "Enter" || event.key === " ") {
      heldActivationKeys.add(event.key);
      // Auto-repeat keeps the same press id; a released and pressed-again
      // key starts a new one.
      if (!activationPressIds.has(event.key)) {
        nextActivationPressId += 1;
        activationPressIds.set(event.key, nextActivationPressId);
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || dialog === undefined) {
      event.stopPropagation();
      return;
    }
    const focusables = [...dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )];
    if (focusables.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const activeIndex = focusables.indexOf(document.activeElement as HTMLElement);
    // Also covers a control that just became disabled: it leaves the usable
    // list, and focus must go to an end of the dialog, not into the page.
    const target = tabWrapTarget(focusables.length, activeIndex, event.shiftKey);
    if (target !== null) {
      event.preventDefault();
      focusables[target].focus();
    }
    event.stopPropagation();
  };

  const refresh = async () => {
    if (!canRefresh || $deviceInfoRefreshing || settingsBusy || firmwareRunning) return;
    await refreshDeviceInfo();
  };

  // Any new device data, refresh state, connection or print state invalidates
  // the proposed application; opening/closing also clears it. A refresh start
  // clears the preview before the first read resolves, and neither success nor
  // failure restores it.
  const focusSurvivor = (target?: HTMLButtonElement) => {
    void tick().then(() => {
      if (!open) return;
      const preferred =
        target && !target.disabled
          ? target
          : usePaperButton !== undefined && !usePaperButton.disabled
            ? usePaperButton
            : closeButton;
      const active = document.activeElement;
      const inside = active instanceof HTMLElement && dialog !== undefined && dialog.contains(active) && active !== document.body;
      if (!inside || target !== undefined) preferred?.focus();
    });
  };

  $effect(() => {
    void $rfidInfo;
    void $printerInfo;
    void $printerMeta;
    void $connectionState;
    void $printState;
    void $deviceInfoRefreshing;
    void $deviceInfoError;
    void $deviceInfoPaperStale;
    void open;
    proposal = null;
    applied = null;
    if (open) focusSurvivor();
  });

  const preparePaperSize = () => {
    if (!canApplyPaper) {
      const failure: DeviceInfoGuardFailure =
        $deviceInfoError !== ""
          ? "read-failed"
          : $deviceInfoPaperStale
            ? "read-incomplete"
            : $printState !== "idle"
              ? "printing"
              : $connectionState !== "connected"
                ? "not-connected"
                : "reading";
      proposal = { kind: "app", failure };
      applied = null;
      return;
    }
    proposal = {
      kind: "plan",
      result: planPaperSize($rfidInfo?.paperInfo, $printerInfo, $printerMeta, labelProps.printDirection, labelProps.dpmm),
    };
    applied = null;
  };

  const confirmPaperSize = () => {
    const current = proposal;
    if (current?.kind !== "plan" || !current.result.ok) return;
    if (!canApplyPaper) {
      proposal = { kind: "app", failure: "busy" };
      return;
    }
    const latest = planPaperSize($rfidInfo?.paperInfo, $printerInfo, $printerMeta, labelProps.printDirection, labelProps.dpmm);
    if (!latest.ok) {
      proposal = { kind: "plan", result: latest };
      focusSurvivor();
      return;
    }
    const earlier = current.result.plan;
    if (
      latest.plan.crossAxis !== earlier.crossAxis ||
      latest.plan.paperWidthMm !== earlier.paperWidthMm || latest.plan.paperHeightMm !== earlier.paperHeightMm ||
      latest.plan.width !== earlier.width ||
      latest.plan.height !== earlier.height ||
      latest.plan.dpmm !== earlier.dpmm
    ) {
      // Device data or direction changed since the preview: show the new plan
      // instead of applying something the user did not review.
      proposal = { kind: "plan", result: latest };
      focusSurvivor();
      return;
    }
    if (!onApplyPaperSize(latest.plan)) {
      proposal = { kind: "app", failure: "apply-failed" };
      focusSurvivor();
      return;
    }
    applied = {
      width: latest.plan.width,
      height: latest.plan.height,
      dpmm: latest.plan.dpmm,
      dpi: latest.plan.dpi,
    };
    proposal = null;
    focusSurvivor(usePaperButton);
  };

  const cancelPaperSize = () => {
    proposal = null;
    focusSurvivor(usePaperButton);
  };
</script>

<svelte:window onkeyup={onWindowKeyUp} onblur={onWindowBlur} />

{#if open}
  <div class="backdrop" role="presentation" onclick={onClose}>
    <div
      class="dialog"
      data-i7-dialog="device" role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={labels.title}
      lang={labels.lang}
      bind:this={dialog}
      onclick={(event) => event.stopPropagation()}
      onkeydown={onDialogKeydown}
    >
      <header class="dlg-head" data-dialog-handle {@attach dragDialog}>
        <b>{labels.title}</b>
        <button class="x dialog-close" bind:this={closeButton} onclick={onClose} aria-label={labels.close}><ControlIcon name="close" size={18} /></button>
      </header>
      <div class="body">
        <section>
          <h3>{labels.printer}</h3>
          <dl>
            <dt>{labels.name}</dt>
            <dd>{textOrUnavailable($printerName, labels.values)}</dd>
            <dt>{labels.model}</dt>
            <dd>{view.model ?? labels.values.unavailable}</dd>
            <dt>{labels.hardware}</dt>
            <dd>{textOrUnavailable($printerInfo?.hardwareVersion, labels.values)}</dd>
            <dt>{labels.firmware}</dt>
            <dd>{textOrUnavailable($printerInfo?.softwareVersion, labels.values)}</dd>
          </dl>
        </section>

        <section>
          <h3>{labels.label}</h3>
          <dl>
            <dt>{labels.rfid}</dt>
            <dd>{labelIssue ?? view.labelTagText}</dd>
            <dt>{labels.type}</dt>
            <dd>{view.labelType ?? labelIssue ?? labels.values.unavailable}</dd>
            <dt>{labels.usage}</dt>
            <dd>{view.labelUsage ?? labelIssue ?? labels.values.unavailable}</dd>
            <dt>{labels.size}</dt>
            <dd>{view.size ?? paperIssue ?? labels.values.unavailable}</dd>
          </dl>
          {#if view.labelPercent !== null}
            <div class="bar" aria-label={labels.labelUsageAria(view.labelPercent)}>
              <span style:width={`${view.labelPercent}%`}></span>
            </div>
          {/if}
        </section>

        <section>
          <h3>{labels.paper}</h3>
          <dl>
            <dt>{labels.deviceSize}</dt>
            <dd>{view.size ?? paperIssue ?? labels.values.unavailable}</dd>
          </dl>
          <div class="apply-row">
            <button class="refresh" bind:this={usePaperButton} disabled={!canApplyPaper} onclick={preparePaperSize}>
              {labels.useDevicePaperSize}
            </button>
            <span class="hint">
              {#if $deviceInfoError}
                {labels.hintReadFailed}
              {:else if $deviceInfoPaperStale}
                {labels.hintReadIncomplete}
              {:else if $printState !== "idle"}
                {labels.hintPrinting}
              {:else if firmwareRunning}
                {labels.settingsHintFirmware}
              {:else if $connectionState !== "connected"}
                {labels.hintDisconnected}
              {:else if $deviceInfoRefreshing}
                {labels.hintRefreshing}
              {:else if !view.size}
                {labels.hintManualSize}
              {:else}
                {labels.hintPreview}
              {/if}
            </span>
          </div>
          {#if $deviceInfoError}
            <p class="hint stale" role="status">
              {labels.staleReadFailed}
            </p>
          {:else if $deviceInfoPaperStale}
            <p class="hint stale" role="status">
              {labels.staleReadIncomplete}
            </p>
          {/if}
          {#if proposalView}
            {#if proposalView.ok}
              <div class="proposal" role="group" aria-label={labels.proposalGroup}>
                <p>
                  {labels.locale === "zh_cn" ? "当前画布" : "Current canvas"}
                  {formatMillimetres(labelProps.size.width, labelProps.dpmm)} × {formatMillimetres(labelProps.size.height, labelProps.dpmm)} mm →
                  {labels.applyPrefix}<b>{formatMillimetres(proposalView.plan.width, proposalView.plan.dpmm)} × {formatMillimetres(proposalView.plan.height, proposalView.plan.dpmm)} mm</b>{labels.applySuffix(
                    proposalView.plan.width, proposalView.plan.height, proposalView.plan.dpi,
                    proposalView.plan.resolutionSource === "design"
                      ? (labels.locale === "zh_cn" ? "原稿网格" : "design grid")
                      : paperSizeSourceText(labels.locale, proposalView.plan.resolutionSource),
                  )}
                </p>
                <p class="hint">
                  {labels.paperOrigin(proposalView.plan.paperWidthMm, proposalView.plan.paperHeightMm, proposalView.plan.crossAxis)}
                  {labels.locale === "zh_cn" ? "请核对实物，未扣除间隙。仅修改纸张尺寸。" : "Check the roll. No gap deduction. Only paper size changes."}
                </p>
                {#each proposalView.plan.conflictDetails as conflict, index (index)}
                  <p class="error">{paperSizeConflictText(labels.locale, conflict)}</p>
                {/each}
                <div class="proposal-actions">
                  <button class="refresh" bind:this={applyButton} disabled={!canApplyPaper} onclick={confirmPaperSize}>
                    {labels.applySize}
                  </button>
                  <button class="cancel" bind:this={cancelButton} onclick={cancelPaperSize}>{labels.cancel}</button>
                </div>
              </div>
            {:else}
              <p class="error">{proposalView.reason}</p>
            {/if}
          {/if}
          {#if applied}
            <p class="hint" aria-live="polite">
              {labels.applied(
                formatMillimetres(applied.width, applied.dpmm),
                formatMillimetres(applied.height, applied.dpmm),
                applied.width,
                applied.height,
                applied.dpi,
              )}
            </p>
          {/if}
        </section>

        <section>
          <h3>{labels.ribbon}</h3>
          <dl>
            <dt>{labels.rfid}</dt>
            <dd>{ribbonIssue ?? view.ribbonTagText}</dd>
            <dt>{labels.usage}</dt>
            <dd>{view.ribbonUsage ?? ribbonIssue ?? labels.values.unavailable}</dd>
          </dl>
          {#if view.ribbonPercent !== null}
            <div class="bar" aria-label={labels.ribbonUsageAria(view.ribbonPercent)}>
              <span style:width={`${view.ribbonPercent}%`}></span>
            </div>
          {/if}
        </section>

        <section>
          <h3>{labels.settings}</h3>
          <div class="settings-head">
            <button class="refresh" disabled={!canReadSettings} onclick={readSettings}>
              {$deviceSettingsReading
                ? labels.settingsReading
                : $deviceSettingsAttempted
                  ? labels.settingsReadAgain
                  : labels.settingsRead}
            </button>
            <span class="hint" aria-live="polite">{settingsHint}</span>
          </div>

          {#if $deviceSettingsError}
            <p class="error" role="alert">
              <span class="error-prefix">{labels.settingsReadFailed}</span>{labels.errorSeparator}<span class="raw-detail">{$deviceSettingsError}</span>
            </p>
          {/if}
          {#if settingFailureDetail}
            <p class="error" role="alert">
              <span class="error-prefix">{settingFailurePrefix}</span>{labels.errorSeparator}<span class="raw-detail">{settingFailureDetail}</span>
            </p>
          {:else if settingMessage}
            <p class="hint status" aria-live="polite">{settingMessage}</p>
          {/if}

          <div class="setting-row">
            {#if $deviceSettings.powerSound === undefined}
              <label for="device-power-sound-target">{labels.powerSound}</label>
              <select
                id="device-power-sound-target"
                class="mode-select"
                value=""
                disabled={!canChangeSettings}
                onchange={choosePowerSoundTarget}
              >
                <option value="" disabled>{labels.settingUnknown}</option>
                <option value="on">{labels.settingOn}</option>
                <option value="off">{labels.settingOff}</option>
              </select>
            {:else}
              <label for="device-power-sound">
                <input
                  id="device-power-sound"
                  type="checkbox"
                  checked={$deviceSettings.powerSound === true}
                  disabled={!canChangeSettings}
                  onchange={togglePowerSound}
                />
                {labels.powerSound}
              </label>
            {/if}
          </div>

          <div class="setting-row">
            {#if $deviceSettings.connectionSound === undefined}
              <label for="device-connection-sound-target">{labels.connectionSound}</label>
              <select
                id="device-connection-sound-target"
                class="mode-select"
                value=""
                disabled={!canChangeSettings}
                onchange={chooseConnectionSoundTarget}
              >
                <option value="" disabled>{labels.settingUnknown}</option>
                <option value="on">{labels.settingOn}</option>
                <option value="off">{labels.settingOff}</option>
              </select>
            {:else}
              <label for="device-connection-sound">
                <input
                  id="device-connection-sound"
                  type="checkbox"
                  checked={$deviceSettings.connectionSound === true}
                  disabled={!canChangeSettings}
                  onchange={toggleConnectionSound}
                />
                {labels.connectionSound}
              </label>
            {/if}
          </div>

          <div class="setting-row">
            <label for="device-auto-shutdown">{labels.autoShutdown}</label>
            <select
              id="device-auto-shutdown"
              class="mode-select"
              value={$deviceSettings.autoShutdownTime === undefined ? "" : String($deviceSettings.autoShutdownTime)}
              disabled={!canChangeSettings}
              onchange={chooseAutoShutdown}
            >
              <option value="" disabled>{labels.settingUnknown}</option>
              {#each autoShutdownOptions as option (option.value)}
                <option value={String(option.value)}>{option.label}</option>
              {/each}
            </select>
          </div>
        </section>

        <section>
          <h3>{labels.advanced}</h3>
          <button
            class="refresh adv-toggle"
            bind:this={advancedButton}
            aria-expanded={advancedOpen}
            onclick={toggleAdvanced}
          >{advancedOpen ? labels.advancedHide : labels.advancedShow}</button>

          {#if advancedOpen}
            <div class="advanced-body">
              <h4>{labels.heartbeat}</h4>
              <div class="setting-row">
                <span>{labels.heartbeatState}{labels.errorSeparator}<b>{$heartbeatRunning ? labels.heartbeatRunning : labels.heartbeatStopped}</b></span>
                <button
                  class="refresh"
                  disabled={!canChangeHeartbeat}
                  onclick={toggleHeartbeat}
                >{$heartbeatRunning ? labels.heartbeatStop : labels.heartbeatStart}</button>
              </div>
              <p class="hint">{heartbeatHint}</p>

              <h4>{labels.firmwareUpdate}</h4>
              {#if firmwareProgress}
                <p class="hint status" role="status" aria-live="polite">{firmwareProgress.text}</p>
                {#if firmwareProgress.total > 0}
                  <progress
                    class="firmware-progress"
                    max={firmwareProgress.total}
                    value={firmwareProgress.current}
                    aria-label={firmwareProgress.text}
                  ></progress>
                {/if}
              {:else if $firmwareUpdate?.state === "succeeded"}
                <p class="hint status" role="status">
                  {$firmwareUpdate.finalizing
                    ? labels.firmwareDisconnecting
                    : $firmwareUpdate.disconnectError === undefined
                      ? labels.firmwareSucceeded
                      : labels.firmwareSucceededDisconnectFailed}
                </p>
              {:else if $firmwareUpdate?.state === "failed"}
                <p class="error" role="alert">
                  <span class="error-prefix">{labels.firmwareFailed}</span>{labels.errorSeparator}<span class="raw-detail">{$firmwareUpdate.detail ?? ""}</span>
                </p>
                <p class="hint">
                  {$firmwareUpdate.commit === "unconfirmed"
                    ? labels.firmwareRetryHintCommitUnconfirmed
                    : labels.firmwareRetryHint}
                </p>
              {:else if $firmwareUpdate?.state === "interrupted"}
                <p class="error" role="alert">
                  {$firmwareUpdate.commit === "not-sent"
                    ? labels.firmwareInterrupted
                    : labels.firmwareInterruptedCommitUnconfirmed}
                </p>
              {/if}

              <div class="firmware-row">
                <span class="firmware-file-label">{labels.firmwareFile}</span>
                <button
                  class="refresh"
                  onclick={browseFirmware}
                  disabled={firmwareRunning || firmwareSubmitting || firmwareConfirming}
                >{labels.firmwareBrowse}</button>
                <span class="hint firmware-file" title={firmwareName}>
                  {firmwareName === "" ? labels.firmwareNoFile : firmwareName}
                </span>
              </div>
              <div class="firmware-row">
                <label for="device-firmware-version">{labels.firmwareVersionLabel}</label>
                <input
                  id="device-firmware-version"
                  class="firmware-version"
                  type="text"
                  inputmode="decimal"
                  placeholder={labels.firmwareVersionPlaceholder}
                  value={firmwareVersion}
                  disabled={firmwareRunning || firmwareSubmitting || firmwareConfirming}
                  oninput={onFirmwareVersionInput}
                />
                <span class="hint">{firmwareVersionHint}</span>
              </div>
              {#if firmwareFileProblemText !== ""}
                <p class="error" role="alert">{firmwareFileProblemText}</p>
              {/if}
              {#if firmwareActionProblemText !== ""}
                <p class="error" role="alert">{firmwareActionProblemText}</p>
              {/if}
              {#if firmwareConfirmation}
                <div
                  class="proposal"
                  role="group"
                  aria-label={labels.firmwareConfirmGroup}
                  tabindex="-1"
                  bind:this={firmwareWarning}
                >
                  <p>
                    {labels.firmwareWarning(
                      firmwareConfirmation.device || labels.values.unavailable,
                      firmwareConfirmation.name,
                      firmwareConfirmation.version,
                    )}
                  </p>
                  <div class="proposal-actions">
                    <button
                      class="refresh danger"
                      bind:this={firmwareConfirmButton}
                      disabled={!canConfirmFirmware}
                      onclick={onFirmwareConfirmClick}
                      onkeydown={onFirmwareConfirmKeydown}
                      onkeyup={onFirmwareConfirmKeyup}
                    >{labels.firmwareConfirm}</button>
                    <button class="cancel" onclick={cancelFirmware}>{labels.cancel}</button>
                  </div>
                </div>
              {:else if !firmwareRunning}
                <button
                  class="refresh danger"
                  bind:this={firmwareStartButton}
                  disabled={!canStartFirmware}
                  onclick={prepareFirmware}
                >{labels.firmwareStart}</button>
              {/if}
              {#if firmwareBlockedReason !== "" && !firmwareRunning}
                <p class="hint">{firmwareBlockedReason}</p>
              {/if}

              <h4>{labels.reset}</h4>
              <p class="hint">{labels.resetHint}</p>
              <button class="refresh danger" disabled={!canChangeSettings} onclick={resetDevice}>
                {settingWriteRunning && $deviceSettingWrite?.field === "reset" ? labels.settingsResetting : labels.reset}
              </button>

              <h4>{labels.packetInterval}</h4>
              <div class="interval-row">
                <NumberField locale={interfaceLocale}>
                  <input
                    bind:this={packetIntervalInput}
                    type="number"
                    min="0"
                    step="1"
                    value={$appConfig.packetIntervalMs ?? ""}
                    placeholder={String(DEFAULT_PACKET_INTERVAL_MS)}
                    aria-label={labels.packetInterval}
                    onchange={onPacketIntervalChange}
                  />
                </NumberField>
                <span>ms</span>
                <button class="refresh" onclick={resetPacketInterval}>{labels.packetIntervalReset}</button>
              </div>
              <p class="hint">{labels.packetIntervalHint}</p>
              <p class="hint">{labels.packetIntervalDefault(DEFAULT_PACKET_INTERVAL_MS)}</p>
              {#if packetIntervalError}
                <p class="error" role="alert">{packetIntervalError}</p>
              {/if}

              <h4>{labels.rawData}</h4>
              <p class="hint">{labels.rawNote}</p>
              <h5>{labels.rawPrinterInfo}</h5>
              <textarea class="raw-json" readonly aria-label={labels.rawPrinterInfo}>{rawPrinterInfo}</textarea>
              <h5>{labels.rawRfidInfo}</h5>
              <textarea class="raw-json" readonly aria-label={labels.rawRfidInfo}>{rawRfidInfo}</textarea>
              <h5>{labels.rawHeartbeat}</h5>
              <textarea class="raw-json" readonly aria-label={labels.rawHeartbeat}>{rawHeartbeat}</textarea>
              <h5>{labels.rawModelMeta}</h5>
              <textarea class="raw-json" readonly aria-label={labels.rawModelMeta}>{rawModelMeta}</textarea>
            </div>
          {/if}
        </section>

        <div class="refresh-row">
          <button
            class="refresh"
            bind:this={refreshButton}
            disabled={!canRefresh || $deviceInfoRefreshing || settingsBusy}
            onclick={refresh}
          >
            {$deviceInfoRefreshing ? labels.reading : labels.refresh}
          </button>
          <span class="hint" aria-live="polite">{refreshHint}</span>
        </div>
        {#if $deviceInfoError}
          <p class="error" role="alert">
            <span class="error-prefix">{labels.refreshFailed}</span>{labels.errorSeparator}<span class="raw-detail">{$deviceInfoError}</span>
          </p>
        {/if}
        <p class="note">
          {labels.note}
        </p>
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--i7-backdrop);
  }

  .dialog {
    width: min(584px, calc(100vw - 32px));
    max-height: min(820px, calc(100dvh - 36px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: var(--shadow-lg);
  }

  .dlg-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    border-bottom: 1.5px solid var(--ink);
    background: var(--paper);
    flex: none;
  }

  .dlg-head b {
    font-size: 14px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 1px;
  }

  .body {
    padding: 16px 18px;
    overflow: auto;
    min-height: 0;
    overscroll-behavior: contain;
    scroll-padding-block: 10px;
    font-size: 13px;
    line-height: 1.5;
  }

  section + section {
    border-top: 1px solid var(--line);
    margin-top: 16px;
    padding-top: 14px;
  }

  h3 {
    margin: 0 0 10px;
    font: 650 14px/1.4 var(--font-ui);
    color: var(--ink);
  }

  dl {
    display: grid;
    grid-template-columns: minmax(88px, 27%) minmax(0, 1fr);
    gap: 6px 12px;
    margin: 0;
  }

  dt {
    color: var(--ink-3);
  }

  dd {
    margin: 0;
    font-family: var(--font-mono);
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .bar {
    height: 6px;
    margin-top: 8px;
    border: 1px solid var(--line-2);
    border-radius: 3px;
    background: var(--paper-2);
    overflow: hidden;
  }

  .bar span {
    display: block;
    height: 100%;
    background: var(--i7-accent);
  }

  .apply-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 10px;
    flex-wrap: wrap;
  }

  .firmware-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin: 6px 0;
  }

  .firmware-row label,
  .firmware-file-label {
    color: var(--ink-2);
    font-weight: 600;
  }

  .firmware-file {
    overflow-wrap: anywhere;
  }

  .firmware-version {
    width: 76px;
    padding: 6px 8px;
    color: var(--ink);
    background: var(--paper);
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .firmware-progress {
    width: 100%;
    height: 10px;
    accent-color: var(--ink);
  }

  .proposal {
    margin-top: 10px;
    padding: 10px 12px;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
  }

  .proposal p {
    margin: 0 0 6px;
  }

  .proposal-actions {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }

  .cancel {
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    padding: 7px 14px;
    border: 1.5px solid var(--line-2);
    border-radius: var(--r-s);
    background: transparent;
    color: var(--ink-2);
    cursor: pointer;
  }

  .refresh-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }

  .refresh {
    min-height: 32px;
    max-width: 100%;
    overflow-wrap: anywhere;
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    padding: 7px 14px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    box-shadow: var(--shadow);
    cursor: pointer;
  }

  .refresh:disabled {
    opacity: 0.45;
    cursor: default;
    box-shadow: none;
  }

  .hint {
    font-size: 12px;
    color: var(--ink-3);
  }

  .hint.stale {
    padding: 8px 10px;
    border-radius: var(--r-s);
    background: var(--i7-warning-bg);
    color: var(--i7-warning);
    margin: 8px 0 0;
  }

  .error {
    margin: 10px 0 0;
    padding: 8px 10px;
    border-radius: var(--r-s);
    overflow-wrap: anywhere;
    color: var(--red-2);
    font-size: 11.5px;
  }

  .error-prefix {
    font-weight: 600;
  }

  .raw-detail {
    overflow-wrap: anywhere;
  }

  .settings-head {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 10px;
    flex-wrap: wrap;
  }

  .setting-row label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    color: var(--ink-2);
    font-weight: 600;
  }

  .setting-row input[type="checkbox"] {
    width: 15px;
    height: 15px;
    accent-color: var(--ink);
  }

  .setting-row .mode-select {
    width: min(260px, 100%);
    padding: 6px 8px;
    color: var(--ink);
    background: var(--paper);
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .hint.status {
    color: var(--ink-2);
  }

  .advanced-body {
    margin-top: 10px;
    padding: 12px;
    background: var(--i7-value-bg);
    border: 1px solid var(--line);
    border-radius: 9px;
  }

  .advanced-body h4 {
    margin: 16px 0 6px;
    color: var(--ink-2);
    font: 650 13px/1.4 var(--font-ui);
  }

  .advanced-body h4:first-child {
    margin-top: 0;
  }

  .advanced-body h5 {
    margin: 10px 0 4px;
    color: var(--ink-3);
    font-size: 12px;
    font-weight: 600;
  }

  .adv-toggle {
    width: 100%;
  }

  .danger {
    color: var(--red-2);
    border-color: var(--red-2);
  }

  .interval-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .interval-row :global(.number-field) { flex: 0 0 120px; }

  .interval-row input {
    width: 100%;
    padding: 6px 8px;
    color: var(--ink);
    background: var(--paper);
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .raw-json {
    width: 100%;
    max-height: 180px;
    min-height: 88px;
    margin: 0;
    padding: 8px 10px;
    overflow: auto;
    border: 1px solid var(--line-2);
    border-radius: 3px;
    background: var(--paper-2);
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.35;
    resize: vertical;
    white-space: pre;
  }

  .note {
    margin: 14px 0 0;
    color: var(--ink-3);
    font-size: 12px;
  }

  @media (max-width: 768px) {
    .body {
      padding: 14px;
    }

    dl {
      grid-template-columns: 76px minmax(0, 1fr);
    }
  }
</style>
