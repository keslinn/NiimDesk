import { describe, expect, it } from "vitest";
import {
  ImportFileError,
  MAX_TEMPLATE_FILE_BYTES,
} from "$/utils/import_safety";
import { problemFromError } from "$/utils/preset_problems";

describe("preset problem mapping", () => {
  it("maps structured file rejections without re-reading their messages", () => {
    const extension = new ImportFileError("Only json allowed", {
      code: "wrong-extension",
      name: "paper-presets.txt",
      expected: ".json",
    });
    expect(problemFromError(extension, "import")).toEqual({
      code: "file-extension",
      name: "paper-presets.txt",
      expected: ".json",
    });

    const size = new ImportFileError('JSON "too-big.json" is larger than 16 MB.', {
      code: "too-large",
      name: "too-big.json",
      maximumBytes: MAX_TEMPLATE_FILE_BYTES,
      maximumMb: 16,
    });
    expect(problemFromError(size, "import")).toEqual({
      code: "file-too-large",
      name: "too-big.json",
      maximumBytes: MAX_TEMPLATE_FILE_BYTES,
    });
  });

  it("recognizes quota exhaustion by DOMException identity and not message text", () => {
    const quota = new DOMException("The quota has been exceeded.", "QuotaExceededError");
    expect(problemFromError(quota, "save")).toEqual({ code: "storage-quota", action: "save" });
    expect(problemFromError(quota, "write")).toEqual({ code: "storage-quota", action: "write" });
    expect(problemFromError(quota, "import")).toEqual({ code: "storage-quota", action: "import" });
    expect(problemFromError({ name: "QuotaExceededError" }, "save")).toEqual({
      code: "storage-quota",
      action: "save",
    });
    expect(problemFromError({ code: 22 }, "save")).toEqual({ code: "storage-quota", action: "save" });
    expect(problemFromError({ code: 1014 }, "save")).toEqual({ code: "storage-quota", action: "save" });

    // The old diagnostics must stay ordinary unknown errors; their wording is
    // not a category signal.
    expect(problemFromError(new Error("Only json allowed"), "import")).toEqual({
      code: "unknown",
      detail: "Only json allowed",
    });
    expect(
      problemFromError(new Error('JSON "too-big.json" is larger than 16 MB.'), "import"),
    ).toEqual({
      code: "unknown",
      detail: 'JSON "too-big.json" is larger than 16 MB.',
    });
    expect(
      problemFromError(new Error("QuotaExceededError: quota exceeded"), "save"),
    ).toEqual({
      code: "unknown",
      detail: "QuotaExceededError: quota exceeded",
    });
  });

  it("keeps ordinary unknown errors independent and detailed", () => {
    expect(problemFromError(new Error("storage offline"), "save")).toEqual({
      code: "unknown",
      detail: "storage offline",
    });
    expect(problemFromError("plain failure", "import")).toEqual({
      code: "unknown",
      detail: "plain failure",
    });
  });
});
