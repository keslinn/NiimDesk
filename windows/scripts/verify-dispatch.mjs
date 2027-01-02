#!/usr/bin/env node
// Enforce source, branch, commit, CI, conflict and run controls for the two
// manually dispatched Windows workflows. Uses the GitHub CLI with a read-only
// token for the build workflow and the draft-preparation workflow's scoped token.
// Usage: node windows/scripts/verify-dispatch.mjs build|draft

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_CONFIG } from "./lib/package-layout.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");

export function validateDispatchContext(input) {
  const {
    mode, repository, ref, refType, refName, sha, workflowSha, workflowRef,
    version, commit, runId,
  } = input;
  if (mode !== "build" && mode !== "draft") throw new Error(`Unknown dispatch mode: ${mode}`);
  const expectedWorkflow = mode === "build" ? "windows-build.yml" : "windows-prepare-draft.yml";
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? "")) {
    throw new Error(`Version must be X.Y.Z without a leading v: ${version}`);
  }
  if (version !== RELEASE_CONFIG.version) {
    throw new Error(`Requested version ${version} does not match committed release version ${RELEASE_CONFIG.version}`);
  }
  if (RELEASE_CONFIG.tag !== `v${version}` || RELEASE_CONFIG.prerelease !== true) {
    throw new Error("Committed release configuration is not the expected prerelease tag");
  }
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) {
    throw new Error(`commit must be a full lowercase 40-character Git SHA: ${commit}`);
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "")) {
    throw new Error(`Invalid repository: ${repository}`);
  }
  if (ref !== "refs/heads/main") throw new Error(`Workflow must run from refs/heads/main, got ${ref}`);
  if (refType !== "branch") throw new Error(`Workflow ref type must be branch, got ${refType}`);
  if (refName !== "main") throw new Error(`Workflow branch must be main, got ${refName}`);
  if (sha !== commit) throw new Error(`github.sha ${sha} must equal requested commit ${commit}`);
  if (workflowSha !== commit) {
    throw new Error(`Workflow file SHA ${workflowSha} must equal requested commit ${commit}`);
  }
  const expectedRef = `${repository}/.github/workflows/${expectedWorkflow}@refs/heads/main`;
  if (workflowRef !== expectedRef) {
    throw new Error(`Workflow ref mismatch: expected ${expectedRef}, got ${workflowRef}`);
  }
  if (mode === "draft") {
    if (!/^\d+$/.test(String(runId ?? ""))) throw new Error(`run_id must be numeric: ${runId}`);
  }
  return { mode, repository, version, commit, tag: `v${version}`, runId: mode === "draft" ? String(runId) : undefined };
}

function ghApi(path) {
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error("GH_TOKEN is required for GitHub API verification");
  const result = spawnSync("gh", ["api", path], {
    encoding: "utf8",
    env: { ...process.env, GH_TOKEN: token },
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`gh api ${path} failed (exit ${result.status}): ${result.stderr || result.stdout}`);
  }
  const text = (result.stdout ?? "").trim();
  return text ? JSON.parse(text) : null;
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

export function verifyRepositoryControls(context, { api = ghApi } = {}) {
  const { repository, commit, tag, mode, runId } = context;
  const repo = api(`repos/${repository}`);
  requireCondition(repo.default_branch === "main", `Default branch is ${repo.default_branch}, expected main`);
  requireCondition(repo.full_name === repository, `Repository identity mismatch: ${repo.full_name}`);
  const mainRef = api(`repos/${repository}/git/ref/heads/main`);
  requireCondition(mainRef?.object?.sha === commit, `main is ${mainRef?.object?.sha}, requested commit is ${commit}`);

  const tags = api(`repos/${repository}/git/matching-refs/tags/${encodeURIComponent(tag)}`);
  requireCondition(Array.isArray(tags) && tags.length === 0, `Tag ${tag} already exists`);
  const releases = api(`repos/${repository}/releases?per_page=100`);
  requireCondition(Array.isArray(releases), "Unexpected releases response");
  const conflict = releases.find(release => release.tag_name === tag);
  requireCondition(!conflict, `A release or draft for ${tag} already exists (draft=${conflict?.draft})`);

  if (mode === "build") {
    const runs = api(
      `repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${commit}&branch=main&event=push&per_page=20`,
    );
    const list = Array.isArray(runs?.workflow_runs) ? runs.workflow_runs : [];
    requireCondition(list.length > 0, `No regular CI push run found for ${commit} on main`);
    const latest = [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    requireCondition(latest.head_sha === commit, "Latest CI run commit mismatch");
    requireCondition(latest.head_branch === "main", "Latest CI run branch mismatch");
    requireCondition(latest.event === "push", "Latest CI run event mismatch");
    requireCondition(latest.path === ".github/workflows/ci.yml", `Latest CI run workflow mismatch: ${latest.path}`);
    requireCondition(latest.status === "completed" && latest.conclusion === "success",
      `Regular CI has not passed for ${commit}: status=${latest.status} conclusion=${latest.conclusion} url=${latest.html_url}`);
    return { ...context, ciRun: { id: latest.id, url: latest.html_url, conclusion: latest.conclusion } };
  }

  // Draft preparation must refer to a successful manual build run for the same commit.
  const buildRun = api(`repos/${repository}/actions/runs/${runId}`);
  requireCondition(buildRun.repository?.full_name === repository, "Build run repository mismatch");
  requireCondition(buildRun.event === "workflow_dispatch", `Build run event is ${buildRun.event}`);
  requireCondition(buildRun.path === ".github/workflows/windows-build.yml" || buildRun.path?.endsWith("/.github/workflows/windows-build.yml"),
    `Build run workflow path mismatch: ${buildRun.path}`);
  requireCondition(buildRun.head_branch === "main", `Build run branch is ${buildRun.head_branch}`);
  requireCondition(buildRun.head_sha === commit, `Build run commit ${buildRun.head_sha} does not match ${commit}`);
  requireCondition(buildRun.status === "completed" && buildRun.conclusion === "success",
    `Build run ${runId} is not successful: status=${buildRun.status} conclusion=${buildRun.conclusion}`);
  const artifacts = api(`repos/${repository}/actions/runs/${runId}/artifacts?per_page=100`);
  const artifactName = `niimdesk-v${context.version}-${commit}-windows-x64`;
  const artifact = (artifacts?.artifacts ?? []).find(item => item.name === artifactName);
  requireCondition(artifact, `Final artifact ${artifactName} not found in build run ${runId}`);
  requireCondition(artifact.expired !== true, `Final artifact ${artifactName} has expired`);
  return { ...context, buildRun: { id: buildRun.id, url: buildRun.html_url, attempt: buildRun.run_attempt }, artifact };
}

function main() {
  const mode = process.argv[2];
  const sourceVersion = JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8")).version;
  const context = validateDispatchContext({
    mode,
    repository: process.env.GITHUB_REPOSITORY,
    ref: process.env.GITHUB_REF,
    refType: process.env.GITHUB_REF_TYPE,
    refName: process.env.GITHUB_REF_NAME,
    sha: process.env.GITHUB_SHA,
    workflowSha: process.env.GITHUB_WORKFLOW_SHA,
    workflowRef: process.env.GITHUB_WORKFLOW_REF,
    version: process.env.INPUT_VERSION,
    commit: process.env.INPUT_COMMIT,
    runId: process.env.INPUT_RUN_ID,
  });
  if (sourceVersion !== context.version) {
    throw new Error(`package.json version ${sourceVersion} does not match requested version ${context.version}`);
  }
  const releaseNotes = resolve(REPO_ROOT, RELEASE_CONFIG.releaseNotes);
  requireCondition(existsSync(releaseNotes), `Release notes file is missing: ${RELEASE_CONFIG.releaseNotes}`);
  const result = verifyRepositoryControls(context);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
