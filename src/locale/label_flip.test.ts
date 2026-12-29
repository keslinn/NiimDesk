import { describe, expect, it } from "vitest";
import { labelFlipText } from "$/locale/label_flip";

type Leaf = { path: string; text: string };
const samples = ["50.0", "30.0", "左", "30.0", "50.0", "上"] as const;

function collectLeaves(value: unknown, path: string[] = []): Leaf[] {
  if (typeof value === "string") return [{ path: path.join("."), text: value }];
  if (typeof value === "function") {
    const args = samples.slice(0, (value as (...args: unknown[]) => string).length);
    return [{ path: path.join("."), text: (value as (...args: unknown[]) => string)(...args) }];
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => collectLeaves(child, [...path, key]));
  }
  return [];
}

describe("label flip dialog text", () => {
  it("covers every control in both languages without an empty fallback", () => {
    const zh = collectLeaves(labelFlipText.zh_cn);
    const en = collectLeaves(labelFlipText.en);
    expect(zh.map(leaf => leaf.path)).toEqual(en.map(leaf => leaf.path));
    for (const leaf of [...zh, ...en]) expect(leaf.text.trim(), leaf.path).not.toBe("");
  });

  it("names the two actions and cancellation clearly in each language", () => {
    expect(labelFlipText.zh_cn.paperOnly).toBe("只转标签纸");
    expect(labelFlipText.zh_cn.rotateContent).toBe("一起旋转");
    expect(labelFlipText.zh_cn.cancel).toBe("取消");
    expect(labelFlipText.en.paperOnly).toBe("Paper only");
    expect(labelFlipText.en.rotateContent).toBe("Rotate together");
    expect(labelFlipText.en.cancel).toBe("Cancel");
    expect(labelFlipText.zh_cn.title).toBe("内容也跟着转吗？");
    expect(labelFlipText.en.title).toBe("Rotate the content too?");
  });
});
