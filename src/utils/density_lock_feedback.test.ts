import { describe, expect, it } from "vitest";
import {
  densityFailureText,
  densityNoticeText,
  densityObservationText,
  densityReadFailure,
  densityWriteFailure,
  type DensityObservation,
} from "$/utils/density_lock_feedback";

const saved = (value: number): DensityObservation => ({ kind: "density", value });

describe("density lock feedback", () => {
  it("explains an incompatible saved density while keeping it", () => {
    const notice = densityNoticeText("en", {
      density: 2,
      densityLocked: true,
      autoFallback: true,
      savedDensity: 14,
      savedDensityCompatible: false,
      observation: saved(14),
    });
    expect(notice).toContain("Saved density 14");
    expect(notice).toContain("default 2");
    expect(notice).toContain("kept");
  });

  it("does not call a now-compatible saved density unavailable after a failed read of it", () => {
    const notice = densityNoticeText("en", {
      density: 2,
      densityLocked: true,
      autoFallback: true,
      savedDensity: 3,
      savedDensityCompatible: true,
      observation: saved(3),
    });
    expect(notice).not.toContain("unavailable");
    expect(notice).toContain("density 2");
    expect(notice).toContain("density 3");
  });

  it("does not claim the saved value is kept when storage is unknown", () => {
    const notice = densityNoticeText("en", {
      density: 2,
      densityLocked: true,
      autoFallback: true,
      savedDensity: 14,
      savedDensityCompatible: false,
      observation: { kind: "unknown" },
    });
    expect(notice).toContain("Saved density 14");
    expect(notice).toContain("default 2");
    expect(notice).toContain("could not be checked");
    expect(notice).not.toContain("saved value is kept");
  });

  it("names the current print and action-time stored density", () => {
    const notice = densityNoticeText("en", {
      density: 9,
      densityLocked: true,
      autoFallback: false,
      savedDensity: 6,
      savedDensityCompatible: false,
      observation: saved(6),
    });
    expect(notice).toContain("density 9");
    expect(notice).toContain("density 6");
    expect(densityWriteFailure("en", "save", "quota", 9, saved(6))).toContain("density 6");
  });

  it("does not claim a lock when the last check found no density or no answer", () => {
    expect(densityNoticeText("en", {
      density: 5,
      densityLocked: true,
      autoFallback: false,
      savedDensity: undefined,
      savedDensityCompatible: false,
      observation: { kind: "none" },
    })).toContain("no density");
    const unknown: DensityObservation = { kind: "unknown" };
    expect(densityObservationText("en", unknown)).toContain("could not be checked");
    expect(densityReadFailure("en", "denied", 5, unknown)).toContain("density 5");
    expect(densityReadFailure("en", "denied", 5, unknown)).not.toContain("density 14");
  });

  it("re-derives the current density after failure and a change", () => {
    const failure = { kind: "write" as const, action: "save" as const, reason: "quota" };
    expect(densityFailureText("en", failure, 14, saved(6))).toContain("density 14");
    expect(densityFailureText("en", failure, 9, saved(6))).toContain("density 9");
    expect(densityFailureText("en", failure, 9, saved(6))).not.toContain("density 14");
  });

  it("renders the same density states in Simplified Chinese with their numbers", () => {
    const notice = densityNoticeText("zh_cn", {
      density: 2,
      densityLocked: true,
      autoFallback: true,
      savedDensity: 14,
      savedDensityCompatible: false,
      observation: saved(14),
    });
    expect(notice).toContain("已保存的浓度 14");
    expect(notice).toContain("安全默认值 2");
    expect(notice).toContain("保持不变");

    expect(densityNoticeText("zh_cn", {
      density: 9,
      densityLocked: true,
      autoFallback: false,
      savedDensity: 6,
      savedDensityCompatible: false,
      observation: saved(6),
    })).toContain("本次打印使用浓度 9");

    expect(densityNoticeText("zh_cn", {
      density: 5,
      densityLocked: false,
      autoFallback: false,
      savedDensity: 6,
      savedDensityCompatible: true,
      observation: saved(6),
    })).toBe("浓度未记忆；本次打印只使用所选值。");

    expect(densityObservationText("zh_cn", { kind: "none" }))
      .toContain("打印机默认值");
    expect(densityObservationText("zh_cn", { kind: "unknown" }))
      .toContain("无法确认");
  });

  it("keeps the raw cause and current value in a Chinese read failure", () => {
    const error = densityReadFailure("zh_cn", "denied", 5, { kind: "unknown" });
    expect(error).toContain("denied");
    expect(error).toContain("浓度锁定状态未改变");
    expect(error).toContain("本次打印使用浓度 5");
    expect(error).toContain("没有写入任何内容");
  });

  it("localizes every app-owned save-read cause and keeps external detail", () => {
    const unknown: DensityObservation = { kind: "unknown" };
    const invalidJson = densityReadFailure(
      "zh_cn",
      "Saved print-preview settings are not valid JSON.",
      5,
      unknown,
      { code: "invalidJson" },
    );
    expect(invalidJson).toContain("已保存的打印预览设置不是有效的 JSON。");
    expect(invalidJson).not.toContain("Saved print-preview settings are not valid JSON.");
    expect(invalidJson).toContain("本次打印使用浓度 5");

    expect(densityReadFailure(
      "zh_cn",
      "Saved print-preview settings must be an object.",
      5,
      unknown,
      { code: "notObject" },
    )).toContain("已保存的打印预览设置必须是对象。");

    const schema = densityReadFailure(
      "zh_cn",
      "Saved print-preview settings are invalid: density: expected number",
      5,
      unknown,
      { code: "schema", detail: "density: expected number" },
    );
    expect(schema).toContain("已保存的打印预览设置无效：density: expected number");

    const unreadable = densityReadFailure(
      "zh_cn",
      "Saved print-preview settings could not be read: Error: denied",
      5,
      unknown,
      { code: "unreadable", detail: "Error: denied" },
    );
    expect(unreadable).toContain("无法读取已保存的打印预览设置：Error: denied");

    expect(densityReadFailure(
      "en",
      "Saved print-preview settings are not valid JSON.",
      5,
      unknown,
      { code: "invalidJson" },
    )).toBe(
      "Saved print-preview settings are not valid JSON. Density locking was not changed. " +
      "The stored preference could not be checked. If reading it again next time fails, the printer default density will be used. " +
      "This print uses density 5; nothing was written.",
    );

    expect(densityObservationText("zh_cn", unknown)).toContain("仍无法读取时使用打印机默认浓度");
    expect(densityFailureText("zh_cn", {
      kind: "read",
      reason: "Saved print-preview settings are not valid JSON.",
      problem: { code: "invalidJson" },
    }, 5, unknown)).toContain("已保存的打印预览设置不是有效的 JSON。");
  });
});
