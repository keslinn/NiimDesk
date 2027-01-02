// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runSourceChecks } from "../scripts/verify-source.mjs";
import {
  checkWorkflowTexts, verifyWorkflowFiles,
} from "../scripts/lib/workflow-checks.mjs";
import {
  validateDispatchContext, verifyRepositoryControls,
} from "../scripts/verify-dispatch.mjs";
import { REPO_ROOT } from "../scripts/lib/package-layout.mjs";
import { assertOrdinaryUserToken, buildExecutionEvidence } from "../scripts/lib/desktop.mjs";

function collectBareImports(entry: string, seen = new Set<string>()): string[] {
  const file = resolve(REPO_ROOT, entry);
  if (seen.has(file)) return [];
  seen.add(file);
  const text = readFileSync(file, "utf8");
  const found: string[] = [];
  for (const match of text.matchAll(/import\s+(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/g)) {
    const specifier = match[1];
    if (specifier.startsWith("node:") || specifier.startsWith(".") || specifier.startsWith("../")) {
      if (!specifier.startsWith("node:")) {
        found.push(...collectBareImports(resolve(file, "..", specifier), seen));
      }
    } else {
      found.push(`${entry} -> ${specifier}`);
    }
  }
  return found;
}

const build = readFileSync(resolve(REPO_ROOT, ".github/workflows/windows-build.yml"), "utf8");
const draft = readFileSync(resolve(REPO_ROOT, ".github/workflows/windows-prepare-draft.yml"), "utf8");
const ci = readFileSync(resolve(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
const deploy = readFileSync(resolve(REPO_ROOT, ".github/workflows/deploy.yml"), "utf8");

const baseContext = {
  repository: "keslinn/NiimDesk",
  ref: "refs/heads/main",
  refType: "branch",
  refName: "main",
  sha: "a".repeat(40),
  workflowSha: "a".repeat(40),
  workflowRef: "keslinn/NiimDesk/.github/workflows/windows-build.yml@refs/heads/main",
  version: "0.1.0",
  commit: "a".repeat(40),
};

describe("Windows source and workflow controls", () => {
  it("passes all static source/workflow checks", () => {
    const result = runSourceChecks();
    expect(result.count).toBeGreaterThan(300);
  });

  it("detects trigger, permission, pinning, credential and publish regressions", () => {
    const checks = verifyWorkflowFiles(REPO_ROOT);
    expect(checks.length).toBeGreaterThan(40);
    expect(() => checkWorkflowTexts({
      build: build.replace("on:\n  workflow_dispatch:", "on:\n  push:\n  workflow_dispatch:"),
      draft, ci, deploy,
    })).toThrow(/only workflow_dispatch/);
    expect(() => checkWorkflowTexts({
      build: `${build}\n# extra\npermissions:\n  contents: write\n`, draft, ci, deploy,
    })).toThrow(/permissions read-only|write permission/);
    expect(() => checkWorkflowTexts({
      build, draft: draft.replace("prepare-draft:", "prepare-draft:\n    permissions:\n      contents: write\n      pages: write"),
      ci, deploy,
    })).toThrow(/contents write|other write scopes/);
    expect(() => checkWorkflowTexts({
      build: build.replace(/actions\/checkout@[0-9a-f]{40}/, "actions/checkout@v4"), draft, ci, deploy,
    })).toThrow(/pinned to full SHA/);
    expect(() => checkWorkflowTexts({
      build: build.replace("persist-credentials: false", "persist-credentials: true"), draft, ci, deploy,
    })).toThrow(/persisted credentials/);
    const allowedUpload = "actions/upload-artifact@bbbca2ddaa5d8feaa63e36b76fdaad77386f024f";
    const previousUpload = "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02";
    const uploads = [...build.matchAll(/uses: (actions\/upload-artifact@[0-9a-f]{40})/g)];
    expect(uploads.map(match => match[1])).toEqual([allowedUpload, allowedUpload, allowedUpload]);
    for (const match of uploads) {
      const offset = match.index!;
      const changed = build.slice(0, offset) + build.slice(offset).replace(allowedUpload, previousUpload);
      expect(() => checkWorkflowTexts({ build: changed, draft, ci, deploy })).toThrow(/pinned to known commit/);
    }
    expect(() => checkWorkflowTexts({
      build: `${build}\n# \${{ secrets.TOKEN }}\n`, draft, ci, deploy,
    })).toThrow(/secrets context/);
    expect(() => checkWorkflowTexts({
      build: build.replace("cancel-in-progress: false", "cancel-in-progress: true"), draft, ci, deploy,
    })).toThrow(/concurrency without cancel/);
    expect(() => checkWorkflowTexts({
      build, draft: draft.replace("prepare-draft:", "prepare-draft:\n    # gh release edit --draft=false\n"),
      ci, deploy,
    })).toThrow(/never publishes/);
  });

  it("fails closed on job guards, trusted checkouts, exact pins and shell mapping", () => {
    const expectReject = (mutated: { build?: string; draft?: string }, pattern: RegExp) => {
      expect(() => checkWorkflowTexts({
        build: mutated.build ?? build,
        draft: mutated.draft ?? draft,
        ci,
        deploy,
      })).toThrow(pattern);
    };
    expectReject({
      build: build.replace(/node-version: 22\.22\.0/g, "node-version: 22"),
    }, /uses Node 22\.22\.0|pins exact Node 22\.22\.0/);
    expectReject({
      build: build.replace("runs-on: windows-2025", "runs-on: windows-latest"),
    }, /floating Windows runner|runs on windows-2025/);
    expectReject({
      build: build.replace(
        '    env:\n      RUSTUP_TOOLCHAIN: "1.90.0"',
        '    env:\n      RUSTUP_TOOLCHAIN: "1.90.0"\n      BAD_CONTEXT: ${{ runner.temp }}',
      ),
    }, /env avoids runner context/);
    expectReject({
      build: build.replace(
        "        env:\n          CARGO_TARGET_DIR: ${{ runner.temp }}/cargo-target-standard\n",
        "",
      ),
    }, /sets CARGO_TARGET_DIR in the cargo step env/);
    expectReject({
      build: build.replace(
        "        run: cargo test --locked --release --lib --manifest-path windows/standard/src-tauri/Cargo.toml",
        "        run: cargo build --release --locked --manifest-path windows/standard/src-tauri/Cargo.toml",
      ),
    }, /Rust library tests/);
    expectReject({
      build: build.replace(
        "      - name: Test Native Rust library\n        shell: pwsh\n        env:\n          CARGO_TARGET_DIR: ${{ runner.temp }}/cargo-target-native",
        "      - name: Test Native Rust library\n        shell: pwsh\n        env:\n          CARGO_TARGET_DIR: ${{ runner.temp }}/cargo-target-other",
      ),
    }, /Rust library tests/);
    expectReject({
      build: build.replace("ref: ${{ github.sha }}", "ref: ${{ inputs.commit }}"),
    }, /all checkouts use trusted github\.sha|never use input commit/);
    expectReject({
      build: build.replace("    if: github.ref == 'refs/heads/main' && github.sha == inputs.commit\n", ""),
    }, /preflight has job-level main\/SHA guard/);
    expectReject({
      draft: draft.replace("    if: github.ref == 'refs/heads/main' && github.sha == inputs.commit\n", ""),
    }, /draft write permission is on the guarded job only/);
    expectReject({
      build: build.replace(
        "node windows/scripts/verify-dispatch.mjs build",
        'node windows/scripts/verify-dispatch.mjs build "${{ inputs.commit }}"',
      ),
    }, /maps inputs instead of shell interpolation/);
    expectReject({
      build: build.replace("          set -euo pipefail\n", ""),
    }, /propagates verification failures/);
    expectReject({
      build: build.replace(
        "        run: node windows/scripts/build-frontend.mjs --variant standard",
        "        continue-on-error: true\n        run: node windows/scripts/build-frontend.mjs --variant standard",
      ),
    }, /tolerates no failed step/);
    expectReject({
      build: build.replace(
        "node windows/scripts/verify-source.mjs",
        "node windows/scripts/verify-source.mjs || true",
      ),
    }, /propagates failures/);
    expectReject({
      draft: draft.replace(
        "          node windows/scripts/verify-dispatch.mjs draft",
        "          node windows/scripts/prepare-draft.mjs\n          node windows/scripts/verify-dispatch.mjs draft",
      ),
    }, /gates run in order/);
    expectReject({
      build: build.replace(
        "      - name: Verify dispatch controls\n",
        "      - name: Install dependencies\n        run: npm ci\n      - name: Verify dispatch controls\n",
      ),
    }, /preflight runs without npm install/);
    expectReject({
      draft: draft.replace(
        '        run: gh run download "$INPUT_RUN_ID"',
        '        run: npm ci && gh run download "$INPUT_RUN_ID"',
      ),
    }, /draft workflow runs without npm install/);
    expectReject({
      build: build.replaceAll('PINNED_WINDOWS_SDK_VERSION: "10.0.26100.0"', 'PINNED_WINDOWS_SDK_VERSION: "10.0.22621.0"'),
    }, /locks Visual Studio 2022 MSVC 14\.44 and Windows SDK 10\.0\.26100\.0/);
    expectReject({
      build: build.replaceAll('PINNED_MSVC_TOOLSET_FAMILY: "14.44"', 'PINNED_MSVC_TOOLSET_FAMILY: "14.43"'),
    }, /locks Visual Studio 2022 MSVC 14\.44 and Windows SDK 10\.0\.26100\.0/);
    expectReject({
      build: build.replaceAll("run: node windows/scripts/configure-msvc.mjs", "run: echo skipped"),
    }, /locks Visual Studio 2022 MSVC 14\.44 and Windows SDK 10\.0\.26100\.0/);
    expectReject({
      build: build.replace(
        "        run: node windows/scripts/configure-msvc.mjs\n",
        "",
      ),
    }, /pins MSVC environment before Cargo build, Rust tests and environment evidence|locks Visual Studio 2022 MSVC/);
    expectReject({
      build: build.replace(
        "node windows/scripts/configure-msvc.mjs",
        "node windows/scripts/configure-msvc.mjs\n      - name: Extra cache\n        uses: actions/cache@0123456789abcdef0123456789abcdef01234567",
      ),
    }, /pinned to known commit/);
  });

  it("fails closed when runtime tokens are admin/elevated or not in the interactive session", () => {
    const ordinaryToken = {
      isAdmin: false,
      adminGroupPresent: true,
      adminGroupEnabled: false,
      isElevated: false,
      integrityLevel: "Medium",
      elevationTypeName: "Limited",
      userSid: "S-1-5-21-1",
    };
    const environment = { isAdmin: true, userInteractive: true, sessionId: 2 };
    const app = {
      processToken: ordinaryToken,
      sessionId: 2,
      launch: { launcher: "safer-normal-user-restricted-token", usedFallback: false },
    };
    const evidence = buildExecutionEvidence(environment, app);
    expect(evidence).toMatchObject({
      launcher: "safer-normal-user-restricted-token",
      verifiedNonAdmin: true,
      interactiveSession: true,
      runnerSessionId: 2,
      sessionId: 2,
      userInteractive: true,
      token: { isAdmin: false, adminGroupEnabled: false, isElevated: false, integrityLevel: "Medium" },
    });
    expect(() => assertOrdinaryUserToken(undefined as never)).toThrow(/missing/);
    expect(() => assertOrdinaryUserToken({ ...ordinaryToken, isAdmin: true })).toThrow(/Administrators/);
    expect(() => assertOrdinaryUserToken({ ...ordinaryToken, adminGroupEnabled: true })).toThrow(/Administrators/);
    expect(() => assertOrdinaryUserToken({ ...ordinaryToken, isElevated: true })).toThrow(/elevated/);
    expect(() => assertOrdinaryUserToken({ ...ordinaryToken, integrityLevel: "High" })).toThrow(/Medium/);
    expect(() => assertOrdinaryUserToken({ ...ordinaryToken, elevationTypeName: "Full" })).toThrow(/elevation type is Full/);
    expect(() => buildExecutionEvidence({ ...environment, userInteractive: false }, app)).toThrow(/interactive session/);
    expect(() => buildExecutionEvidence({ ...environment, sessionId: 0 }, app)).toThrow(/not interactive/);
    expect(() => buildExecutionEvidence(environment, { ...app, sessionId: 3 })).toThrow(/does not match runner session/);
    expect(() => buildExecutionEvidence(environment, { ...app, processToken: { ...ordinaryToken, isElevated: true } }))
      .toThrow(/elevated/);
  });

  it("keeps workflow gate scripts free of npm dependencies", () => {
    const entries = [
      "windows/scripts/verify-dispatch.mjs",
      "windows/scripts/verify-source.mjs",
      "windows/scripts/verify-artifact.mjs",
      "windows/scripts/prepare-draft.mjs",
    ];
    const seen = new Set<string>();
    const bare = entries.flatMap(entry => collectBareImports(entry, seen));
    expect(bare).toEqual([]);
  });

  it("validates dispatch branch, commit, version and workflow identity", () => {
    const validated = validateDispatchContext({ mode: "build", ...baseContext });
    expect(validated).toMatchObject({ tag: "v0.1.0", commit: baseContext.commit, mode: "build" });
    const draftContext = validateDispatchContext({
      mode: "draft", ...baseContext, runId: "12345",
      workflowRef: "keslinn/NiimDesk/.github/workflows/windows-prepare-draft.yml@refs/heads/main",
    });
    expect(draftContext.runId).toBe("12345");
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, ref: "refs/heads/dev" }))
      .toThrow(/refs\/heads\/main/);
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, refName: "dev" }))
      .toThrow(/branch must be main/);
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, sha: "b".repeat(40) }))
      .toThrow(/must equal requested commit/);
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, workflowSha: "b".repeat(40) }))
      .toThrow(/Workflow file SHA/);
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, workflowRef: "x/y" }))
      .toThrow(/Workflow ref mismatch/);
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, commit: "abc" }))
      .toThrow(/full lowercase/);
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, version: "0.2.0" }))
      .toThrow(/does not match committed release version/);
    expect(() => validateDispatchContext({ mode: "build", ...baseContext, version: "v0.1.0" }))
      .toThrow(/without a leading v/);
    expect(() => validateDispatchContext({
      mode: "draft", ...baseContext, workflowRef: "keslinn/NiimDesk/.github/workflows/windows-prepare-draft.yml@refs/heads/main",
    })).toThrow(/run_id must be numeric/);
    expect(() => validateDispatchContext({
      mode: "draft", ...baseContext, sha: "b".repeat(40), runId: "12345",
      workflowRef: "keslinn/NiimDesk/.github/workflows/windows-prepare-draft.yml@refs/heads/main",
    })).toThrow(/must equal requested commit/);
    expect(() => validateDispatchContext({
      mode: "draft", ...baseContext, ref: "refs/heads/dev", runId: "12345",
      workflowRef: "keslinn/NiimDesk/.github/workflows/windows-prepare-draft.yml@refs/heads/main",
    })).toThrow(/refs\/heads\/main/);
  });

  it("enforces default branch, main SHA, tag/release conflicts and CI success", () => {
    const commit = baseContext.commit;
    const baseApi = path => {
      if (path === "repos/keslinn/NiimDesk") return { default_branch: "main", full_name: "keslinn/NiimDesk" };
      if (path === "repos/keslinn/NiimDesk/git/ref/heads/main") return { object: { sha: commit } };
      if (path.includes("/git/matching-refs/tags/")) return [];
      if (path.startsWith("repos/keslinn/NiimDesk/releases?")) return [];
      if (path.includes("actions/workflows/ci.yml/runs")) {
        return {
          workflow_runs: [{
            id: 77, head_sha: commit, head_branch: "main", event: "push", path: ".github/workflows/ci.yml",
            status: "completed", conclusion: "success", created_at: "2026-01-01T00:00:00Z", html_url: "https://example.invalid/run/77",
          }],
        };
      }
      throw new Error(`unexpected api ${path}`);
    };
    const result = verifyRepositoryControls({
      mode: "build", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0",
    }, { api: baseApi });
    expect(result.ciRun.id).toBe(77);

    expect(() => verifyRepositoryControls({
      mode: "build", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0",
    }, { api: path => {
      if (path === "repos/keslinn/NiimDesk") return { default_branch: "master", full_name: "keslinn/NiimDesk" };
      return baseApi(path);
    } })).toThrow(/Default branch/);
    expect(() => verifyRepositoryControls({
      mode: "build", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0",
    }, { api: path => {
      if (path === "repos/keslinn/NiimDesk/git/ref/heads/main") return { object: { sha: "b".repeat(40) } };
      return baseApi(path);
    } })).toThrow(/main is/);
    expect(() => verifyRepositoryControls({
      mode: "build", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0",
    }, { api: path => {
      if (path.includes("/git/matching-refs/tags/")) return [{ ref: "refs/tags/v0.1.0" }];
      return baseApi(path);
    } })).toThrow(/already exists/);
    expect(() => verifyRepositoryControls({
      mode: "build", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0",
    }, { api: path => {
      if (path.startsWith("repos/keslinn/NiimDesk/releases?")) return [{ tag_name: "v0.1.0", draft: true }];
      return baseApi(path);
    } })).toThrow(/release or draft/);
    expect(() => verifyRepositoryControls({
      mode: "build", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0",
    }, { api: path => {
      if (path.includes("actions/workflows/ci.yml/runs")) {
        return { workflow_runs: [{ ...(baseApi(path).workflow_runs[0]), conclusion: "failure" }] };
      }
      return baseApi(path);
    } })).toThrow(/Regular CI has not passed/);
  });

  it("verifies a successful manual build run and its final artifact before drafting", () => {
    const commit = baseContext.commit;
    const api = path => {
      if (path === "repos/keslinn/NiimDesk") return { default_branch: "main", full_name: "keslinn/NiimDesk" };
      if (path === "repos/keslinn/NiimDesk/git/ref/heads/main") return { object: { sha: commit } };
      if (path.includes("/git/matching-refs/tags/")) return [];
      if (path.startsWith("repos/keslinn/NiimDesk/releases?")) return [];
      if (path === "repos/keslinn/NiimDesk/actions/runs/999") {
        return {
          id: 999, run_attempt: 1, repository: { full_name: "keslinn/NiimDesk" },
          event: "workflow_dispatch", path: ".github/workflows/windows-build.yml",
          head_branch: "main", head_sha: commit, status: "completed", conclusion: "success",
          html_url: "https://example.invalid/999",
        };
      }
      if (path === "repos/keslinn/NiimDesk/actions/runs/999/artifacts?per_page=100") {
        return { artifacts: [{ name: `niimdesk-v0.1.0-${commit}-windows-x64`, expired: false }] };
      }
      throw new Error(`unexpected api ${path}`);
    };
    const result = verifyRepositoryControls({
      mode: "draft", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0", runId: "999",
    }, { api });
    expect(result.artifact.name).toContain("windows-x64");
    expect(() => verifyRepositoryControls({
      mode: "draft", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0", runId: "999",
    }, { api: path => {
      if (path === "repos/keslinn/NiimDesk/actions/runs/999") return { ...api(path), conclusion: "failure" };
      return api(path);
    } })).toThrow(/not successful/);
    expect(() => verifyRepositoryControls({
      mode: "draft", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0", runId: "999",
    }, { api: path => {
      if (path === "repos/keslinn/NiimDesk/actions/runs/999/artifacts?per_page=100") return { artifacts: [] };
      return api(path);
    } })).toThrow(/not found in build run/);
    expect(() => verifyRepositoryControls({
      mode: "draft", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0", runId: "999",
    }, { api: path => {
      if (path === "repos/keslinn/NiimDesk/actions/runs/999") return { ...api(path), head_branch: "dev" };
      return api(path);
    } })).toThrow(/Build run branch/);
    expect(() => verifyRepositoryControls({
      mode: "draft", repository: "keslinn/NiimDesk", commit, tag: "v0.1.0", version: "0.1.0", runId: "999",
    }, { api: path => {
      if (path === "repos/keslinn/NiimDesk/actions/runs/999") return { ...api(path), head_sha: "b".repeat(40) };
      return api(path);
    } })).toThrow(/Build run commit/);
  });
});
