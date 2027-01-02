#!/usr/bin/env node
// Prepare (but never publish) the verified GitHub draft release using gh CLI.
// The human operator (main session) publishes the verified draft in GitHub UI.
// Usage: node windows/scripts/prepare-draft.mjs --dir <artifact-dir> --version <v> --commit <sha> --run-id <id>

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_CONFIG, variantConfig } from "./lib/package-layout.mjs";
import { sha256 } from "./lib/zip.mjs";
import { verifyArtifact } from "./verify-artifact.mjs";

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) throw new Error(`Unexpected argument: ${argv[i]}`);
    const key = argv[i].slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${argv[i]}`);
    result[key] = value;
    i += 1;
  }
  return result;
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function runGh(args, { allowFailure = false, buffer = false } = {}) {
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error("GH_TOKEN is required");
  const result = spawnSync("gh", args, {
    encoding: buffer ? undefined : "utf8",
    env: { ...process.env, GH_TOKEN: token },
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (!allowFailure && result.status !== 0) {
    throw new Error(`gh ${args.join(" ")} failed (exit ${result.status}): ${result.stderr?.toString?.() ?? result.stderr}`);
  }
  return result;
}

function ghApiJson(path) {
  const result = runGh(["api", path]);
  return JSON.parse(result.stdout);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.dir || !args.version || !args.commit || !args["run-id"]) {
    throw new Error("--dir, --version, --commit and --run-id are required");
  }
  const repository = process.env.GITHUB_REPOSITORY;
  requireCondition(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? ""), "GITHUB_REPOSITORY is required");
  const verified = verifyArtifact({
    dir: args.dir,
    version: args.version,
    commit: args.commit,
    runId: args["run-id"],
    repository,
  });
  const tag = `v${args.version}`;
  const standardZip = variantConfig("standard").zipName;
  const nativeZip = variantConfig("native").zipName;
  const checksumFile = "SHA256SUMS.txt";

  // Re-check conflict controls immediately before creating the draft.
  const tags = ghApiJson(`repos/${repository}/git/matching-refs/tags/${encodeURIComponent(tag)}`);
  requireCondition(Array.isArray(tags) && tags.length === 0, `Tag ${tag} already exists; refusing to draft`);
  const releases = ghApiJson(`repos/${repository}/releases?per_page=100`);
  requireCondition(!releases.some(release => release.tag_name === tag),
    `A release or draft for ${tag} already exists; refusing to overwrite`);

  const assetPaths = [standardZip, nativeZip, checksumFile].map(name => resolve(args.dir, name));
  for (const path of assetPaths) requireCondition(existsSync(path), `Draft asset missing: ${path}`);
  const createArgs = [
    "release", "create", tag,
    ...assetPaths,
    "--repo", repository,
    "--draft",
    "--prerelease",
    "--target", args.commit,
    "--title", RELEASE_CONFIG.title,
    "--notes-file", verified.notesPath,
  ];
  const created = runGh(createArgs);
  console.log(`gh release create: ${created.stdout.trim()}`);

  // Verify the draft and uploaded attachments; never publish or rebuild.
  const list = ghApiJson(`repos/${repository}/releases?per_page=100`);
  const drafts = list.filter(release => release.tag_name === tag);
  requireCondition(drafts.length === 1, `Expected exactly one release for ${tag}, found ${drafts.length}`);
  const draft = drafts[0];
  requireCondition(draft.draft === true, "Release was not created as a draft");
  requireCondition(draft.prerelease === true, "Draft release is not marked prerelease");
  requireCondition(draft.name === RELEASE_CONFIG.title, `Draft title mismatch: ${draft.name}`);
  requireCondition(String(draft.target_commitish).toLowerCase() === args.commit.toLowerCase(),
    `Draft target ${draft.target_commitish} does not match ${args.commit}`);
  const expectedAssets = [
    { name: standardZip, path: resolve(args.dir, standardZip) },
    { name: nativeZip, path: resolve(args.dir, nativeZip) },
    { name: checksumFile, path: resolve(args.dir, checksumFile) },
  ].sort((a, b) => a.name.localeCompare(b.name, "en"));
  const actualAssets = [...(draft.assets ?? [])].sort((a, b) => a.name.localeCompare(b.name, "en"));
  requireCondition(actualAssets.length === expectedAssets.length,
    `Draft asset count mismatch: ${actualAssets.map(asset => asset.name).join(",")}`);
  const downloadDir = mkdtempSync(join(tmpdir(), "niimdesk-draft-verify-"));
  try {
    const verifiedAssets = [];
    for (let i = 0; i < expectedAssets.length; i += 1) {
      const expected = expectedAssets[i];
      const actual = actualAssets.find(asset => asset.name === expected.name);
      requireCondition(actual, `Draft is missing asset ${expected.name}`);
      const localData = readFileSync(expected.path);
      requireCondition(actual.size === localData.length, `Draft asset size mismatch for ${expected.name}`);
      if (actual.digest) {
        requireCondition(actual.digest === `sha256:${sha256(localData)}`, `Draft asset digest mismatch for ${expected.name}`);
      }
      // Download through gh CLI to verify the uploaded bytes themselves.
      const downloaded = runGh(
        ["api", `repos/${repository}/releases/assets/${actual.id}`, "-H", "Accept: application/octet-stream"],
        { buffer: true },
      );
      const downloadedPath = join(downloadDir, expected.name);
      writeFileSync(downloadedPath, downloaded.stdout);
      const downloadedHash = sha256(readFileSync(downloadedPath));
      requireCondition(downloadedHash === sha256(localData), `Downloaded draft asset hash mismatch for ${expected.name}`);
      verifiedAssets.push({
        name: expected.name,
        id: actual.id,
        size: localData.length,
        sha256: downloadedHash,
        browserDownloadUrl: actual.browser_download_url,
      });
    }
    const summary = {
      tag,
      commit: args.commit,
      draft: true,
      prerelease: true,
      title: draft.name,
      draftUrl: draft.html_url,
      buildRunId: Number(args["run-id"]),
      assets: verifiedAssets,
      publishedBy: "Human operator publishes this verified draft in GitHub UI; workflow never publishes.",
    };
    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = [
        `## Windows draft release prepared (NOT published) for ${tag}`,
        "",
        `- Commit: \`${args.commit}\``,
        `- Build run: \`${args["run-id"]}\``,
        `- Draft URL: ${draft.html_url}`,
        `- Title: ${draft.name}`,
        `- State: draft=true, prerelease=true (workflow did not publish)`,
        "",
        ...verifiedAssets.map(asset => `- ${asset.name}: \`${asset.sha256}\` (${asset.size} bytes)`),
        "",
        "Main session: verify this draft, then publish it manually in the GitHub Releases UI.",
      ];
      writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`, { flag: "a" });
    }
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    rmSync(downloadDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
