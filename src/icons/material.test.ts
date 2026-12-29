import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { material } from "./material";

it("pins the selected IDs and their converted Material Icons 1.13.14 outlines", () => {
  expect(material).toHaveLength(135);
  const paths = new Map(material.map(({ id, path }) => [id, path]));
  expect(paths.size).toBe(135);
  expect(new Set(paths.values()).size).toBe(135);
  const digest = createHash("sha256").update(JSON.stringify([...paths].sort())).digest("hex");
  expect(digest).toBe("af641fc24edb1eb8c36a47ceb1b4b2d1123266a8d4c852bf8471ef7be063a284");
});
