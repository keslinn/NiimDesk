// Static security and trigger checks for the Windows release workflows.
// Pure text assertions avoid extra YAML dependencies.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MSVC_TOOLSET_FAMILY, WINDOWS_SDK_VERSION } from "./toolchain.mjs";

export const ACTION_PINS = {
  checkout: "3d3c42e5aac5ba805825da76410c181273ba90b1",
  setupNode: "949feb2413d6458794dcd2491c4babbbce0c15c1",
  uploadArtifact: "ea165f8d65b6e75b540449e92b4886f43607fa02",
};

export const PINNED_NODE_VERSION = "22.22.0";
export const PINNED_WINDOWS_RUNNER = "windows-2025";

function requireCondition(condition, message) {
  if (!condition) throw new Error(`Workflow check failed: ${message}`);
}

function triggerBlock(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => /^on:\s*$/.test(line));
  requireCondition(start >= 0, "missing top-level on: trigger");
  const collected = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith("#")) break;
    collected.push(lines[i]);
  }
  return collected.join("\n");
}

function topLevelSection(text, key) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => new RegExp(`^${key}:\\s*$`).test(line));
  if (start < 0) return "";
  const collected = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith("#")) break;
    collected.push(lines[i]);
  }
  return collected.join("\n");
}

function jobBlock(text, jobName) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => new RegExp(`^  ${jobName}:\\s*$`).test(line));
  if (start < 0) return "";
  const collected = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^  \S/.test(lines[i]) && !/^    /.test(lines[i])) break;
    collected.push(lines[i]);
  }
  return collected.join("\n");
}

function jobNames(text) {
  const jobsSection = text.split(/^jobs:\s*$/m)[1] ?? "";
  return [...jobsSection.matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)].map(match => match[1]);
}

function jobEnvBlock(jobText) {
  const lines = jobText.split(/\r?\n/);
  const start = lines.findIndex(line => /^    env:\s*$/.test(line));
  if (start < 0) return "";
  const collected = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === "" || /^\s{6,}/.test(lines[i])) {
      collected.push(lines[i]);
      continue;
    }
    break;
  }
  return collected.join("\n");
}

function jobGuard(jobText) {
  const match = jobText.match(/^    if:\s*(.+?)\s*$/m);
  if (!match) return "";
  return match[1]
    .trim()
    .replace(/^\$\{\{\s*/, "")
    .replace(/\s*\}\}$/, "")
    .trim();
}

function runBlocks(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!match) continue;
    const keyIndent = lines[i].indexOf("run:");
    const rest = match[2].trim();
    if (/^[|>][-+0-9]*$/.test(rest)) {
      const body = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].trim() === "") {
          body.push("");
          continue;
        }
        const indent = lines[j].match(/^\s*/)[0].length;
        if (indent <= keyIndent) break;
        body.push(lines[j]);
      }
      blocks.push({ line: i + 1, body: body.join("\n") });
    } else {
      blocks.push({ line: i + 1, body: rest });
    }
  }
  return blocks;
}

export function checkWorkflowTexts({ build, draft, ci, deploy }) {
  const checks = [];
  const check = (name, condition, detail) => {
    requireCondition(condition, `${name}${detail ? ` (${detail})` : ""}`);
    checks.push(name);
  };

  for (const [label, text] of [["build", build], ["draft", draft]]) {
    const trigger = triggerBlock(text);
    check(`${label} only workflow_dispatch`, /^\s+workflow_dispatch:/m.test(trigger) &&
      !/\b(push|pull_request|pull_request_target|schedule|release|tags|tag|branches)\s*:/m.test(trigger));
    check(`${label} does not use secrets context`, !/\bsecrets\./.test(text));
    check(`${label} has concurrency without cancel`, /^concurrency:\s*$/m.test(text) &&
      /group:\s*windows-release/.test(text) && /cancel-in-progress:\s*false/.test(text));
    const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)(?:\s+#\s*(.*))?$/gm)].map(match => ({
      ref: match[1],
      comment: match[2] ?? "",
    }));
    for (const use of uses) {
      const match = use.ref.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([0-9a-f]{40})$/);
      check(`${label} action ${use.ref} pinned to full SHA`, Boolean(match));
      if (match) {
        const [, action, sha] = match;
        check(`${label} ${action} pinned to known commit`, [
          `actions/checkout@${ACTION_PINS.checkout}`,
          `actions/setup-node@${ACTION_PINS.setupNode}`,
          `actions/upload-artifact@${ACTION_PINS.uploadArtifact}`,
        ].includes(`${action}@${sha}`), `${action}@${sha}`);
      }
    }
    const checkoutCount = (text.match(/uses:\s*actions\/checkout@/g) ?? []).length;
    const persistCount = (text.match(/persist-credentials:\s*false/g) ?? []).length;
    check(`${label} checkouts disable persisted credentials`, checkoutCount > 0 && checkoutCount === persistCount,
      `checkout=${checkoutCount} persist=${persistCount}`);
    check(`${label} uses Node 22.22.0`, /node-version:\s*22\.22\.0\b/.test(text));
    const nodePins = [...text.matchAll(/node-version:\s*(\S+)/g)].map(match => match[1]);
    const setupNodeCount = (text.match(/uses:\s*actions\/setup-node@/g) ?? []).length;
    check(`${label} pins exact Node ${PINNED_NODE_VERSION} in every setup`,
      nodePins.length > 0 && nodePins.length === setupNodeCount && nodePins.every(value => value === PINNED_NODE_VERSION),
      `node=${nodePins.join(",")} setup=${setupNodeCount}`);
    check(`${label} avoids floating Windows runner`, !/\bwindows-latest\b/.test(text));
    check(`${label} tolerates no failed step`, !/continue-on-error:\s*true/.test(text));

    const githubShaRefs = (text.match(/ref:\s*\$\{\{\s*github\.sha\s*\}\}/g) ?? []).length;
    check(`${label} all checkouts use trusted github.sha`, checkoutCount > 0 && githubShaRefs === checkoutCount,
      `checkout=${checkoutCount} github.sha=${githubShaRefs}`);
    check(`${label} checkouts never use input commit`, !/ref:\s*[^\n]*inputs\./.test(text));

    for (const jobName of jobNames(text)) {
      const job = jobBlock(text, jobName);
      const envBlock = jobEnvBlock(job);
      check(`${label} job ${jobName} env avoids runner context`, !/\$\{\{\s*runner\./.test(envBlock));
    }
    for (const block of runBlocks(text)) {
      check(`${label} run line ${block.line} maps inputs instead of shell interpolation`,
        !/\$\{\{/.test(block.body));
      check(`${label} run line ${block.line} propagates failures`,
        !/\|\|\s*true\b|\bset\s+\+e\b/.test(block.body));
    }
  }

  // Build workflow: read-only, manual only, builds both variants and never releases.
  const buildTop = topLevelSection(build, "permissions");
  check("build top-level permissions read-only", /contents:\s*read/.test(buildTop) && !/\bwrite\b/.test(buildTop));
  check("build workflow has no write permission", !/\bwrite\b/.test(build)
    && !/contents:\s*write/.test(build), "contents/actions/id-token/pages write must be absent");
  check("build workflow never creates or edits releases", !/gh\s+release\b/.test(build) && !/releases\/tags/.test(build));
  check("build workflow verifies dispatch controls", /verify-dispatch\.mjs build/.test(build) && /verify-source\.mjs/.test(build));
  check("build workflow verifies CI-gated frontend isolation", /verify-frontends\.mjs/.test(build) &&
    /vitest run --config windows\/vitest\.config\.ts/.test(build));

  // Preflight and draft gate jobs must guard the branch/SHA before checkout and
  // run their multi-command verification with bash -e (set -euo pipefail).
  const preflightJob = jobBlock(build, "preflight");
  const expectedGuard = "github.ref == 'refs/heads/main' && github.sha == inputs.commit";
  check("build preflight has job-level main/SHA guard",
    jobGuard(preflightJob) === expectedGuard &&
    preflightJob.indexOf("if:") >= 0 && preflightJob.indexOf("if:") < preflightJob.indexOf("actions/checkout"));
  check("build preflight propagates verification failures",
    /shell:\s*bash/.test(preflightJob) && /set -euo pipefail/.test(preflightJob) &&
    /verify-dispatch\.mjs build/.test(preflightJob) && /verify-source\.mjs/.test(preflightJob));
  check("build preflight runs without npm install",
    !/\b(npm|npx)\b|vite|vitest/i.test(preflightJob));

  for (const variant of ["standard", "native"]) {
    check(`build workflow builds ${variant} frontend`, new RegExp(`build-frontend\\.mjs --variant ${variant}`).test(build));
    check(`build workflow builds ${variant} shell locked`, new RegExp(`cargo build --release --locked --manifest-path windows/${variant}/src-tauri/Cargo\\.toml`).test(build));
    check(`build workflow generates ${variant} Rust notices`, new RegExp(`generate-rust-notices\\.mjs --variant ${variant}`).test(build));
    check(`build workflow packages ${variant}`, new RegExp(`package-release\\.mjs --variant ${variant}`).test(build));
    check(`build workflow verifies ${variant} package`, new RegExp(`verify-package\\.mjs --variant ${variant}`).test(build));
    check(`build workflow runs ${variant} runtime verification`, new RegExp(`runtime-verify\\.mjs --variant ${variant}`).test(build));
    check(`build workflow uploads ${variant} artifact`, build.includes(`name: niimdesk-v\${{ inputs.version }}-\${{ inputs.commit }}-${variant}`));
    const variantJob = jobBlock(build, variant);
    check(`build ${variant} job is read-only`, /contents:\s*read/.test(variantJob) && !/\bwrite\b/.test(variantJob));
    check(`build ${variant} job runs on ${PINNED_WINDOWS_RUNNER}`, new RegExp(`runs-on:\\s*${PINNED_WINDOWS_RUNNER}`).test(variantJob));
    check(`build ${variant} keeps CARGO_TARGET_DIR out of job env`, !/CARGO_TARGET_DIR/.test(jobEnvBlock(variantJob)));
    check(`build ${variant} sets CARGO_TARGET_DIR in the cargo step env`,
      new RegExp(`env:\\s*\\n\\s+CARGO_TARGET_DIR:\\s*\\$\\{\\{\\s*runner\\.temp\\s*\\}\\}/cargo-target-${variant}\\s*\\n\\s+run:\\s*cargo build --release --locked --manifest-path windows/${variant}/src-tauri/Cargo\\.toml`).test(variantJob));
    const cargoTestCommand = `cargo test --locked --release --lib --manifest-path windows/${variant}/src-tauri/Cargo.toml`;
    check(`build workflow runs ${variant} Rust library tests`,
      new RegExp(`env:\\s*\\n\\s+CARGO_TARGET_DIR:\\s*\\$\\{\\{\\s*runner\\.temp\\s*\\}\\}/cargo-target-${variant}\\s*\\n\\s+run:\\s*${cargoTestCommand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(variantJob));
    check(`build workflow runs ${variant} Rust library tests after frontend build`,
      variantJob.indexOf(cargoTestCommand) > variantJob.indexOf(`build-frontend.mjs --variant ${variant}`) &&
      variantJob.indexOf(`build-frontend.mjs --variant ${variant}`) >= 0);
    const configurePattern = new RegExp(
      `env:\\s*\\n\\s+PINNED_MSVC_TOOLSET_FAMILY:\\s*"${MSVC_TOOLSET_FAMILY.replace(/\./g, "\\.")}"\\s*\\n` +
      `\\s+PINNED_WINDOWS_SDK_VERSION:\\s*"${WINDOWS_SDK_VERSION.replace(/\./g, "\\.")}"\\s*\\n` +
      `\\s+run:\\s*node windows/scripts/configure-msvc\\.mjs`,
    );
    check(`build ${variant} locks Visual Studio 2022 MSVC ${MSVC_TOOLSET_FAMILY} and Windows SDK ${WINDOWS_SDK_VERSION}`,
      configurePattern.test(variantJob) &&
      (variantJob.match(/configure-msvc\.mjs/g) ?? []).length === 1);
    const configureIndex = variantJob.indexOf("node windows/scripts/configure-msvc.mjs");
    check(`build ${variant} pins MSVC environment before Cargo build, Rust tests and environment evidence`,
      configureIndex >= 0 &&
      configureIndex < variantJob.indexOf("cargo build --release --locked") &&
      configureIndex < variantJob.indexOf("cargo test --locked") &&
      configureIndex < variantJob.indexOf("collect-environment.mjs"));
  }
  const assembleJob = jobBlock(build, "assemble");
  check(`build assemble runs on ${PINNED_WINDOWS_RUNNER}`, /runs-on:\s*windows-2025/.test(assembleJob));
  check("build workflow pins Rust 1.90.0", /RUSTUP_TOOLCHAIN:\s*"1\.90\.0"/.test(build) && /rustup toolchain install 1\.90\.0/.test(build));
  check("build workflow downloads via gh CLI", /gh run download/.test(build));
  check("build workflow uses pinned upload-artifact v4.6.2", (build.match(/actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02/g) ?? []).length === 3);
  check("build workflow uploads immutable artifacts", (build.match(/overwrite:\s*false/g) ?? []).length >= 3 &&
    (build.match(/if-no-files-found:\s*error/g) ?? []).length >= 3 && /retention-days:\s*14/.test(build));
  check("build assemble job only reads actions", /actions:\s*read/.test(assembleJob) &&
    !/\bwrite\b/.test(assembleJob));
  check("build workflow records both input version and commit", /inputs\.version/.test(build) && /inputs\.commit/.test(build));

  // Draft workflow: creates only a draft, never publishes, scoped write permission.
  const draftTop = topLevelSection(draft, "permissions");
  check("draft top-level permissions read-only", /contents:\s*read/.test(draftTop) && !/\bwrite\b/.test(draftTop));
  const draftJob = jobBlock(draft, "prepare-draft");
  check("draft job has scoped contents write and actions read",
    /contents:\s*write/.test(draftJob) && /actions:\s*read/.test(draftJob));
  const draftWrites = draft.match(/contents:\s*write/g) ?? [];
  check("draft workflow has exactly one contents write", draftWrites.length === 1);
  check("draft workflow has no other write scopes", !/(id-token|pages|packages|deployments|checks):\s*write/.test(draft));
  check("draft write permission is on the guarded job only",
    /contents:\s*write/.test(draftJob) && jobGuard(draftJob) === expectedGuard &&
    draftJob.indexOf("if:") < draftJob.indexOf("actions/checkout"));
  check("draft verifies dispatch/build run/conflicts", /verify-dispatch\.mjs draft/.test(draft) && /verify-source\.mjs/.test(draft));
  check("draft verification gates propagate failures",
    /shell:\s*bash/.test(draftJob) && (draftJob.match(/set -euo pipefail/g) ?? []).length >= 2);
  const draftGateOrder = [
    "verify-dispatch.mjs draft",
    "verify-source.mjs",
    "gh run download",
    "verify-artifact.mjs",
    "prepare-draft.mjs",
  ].map(step => draft.indexOf(step));
  check("draft gates run in order before draft creation",
    draftGateOrder.every((position, index) => position >= 0 && (index === 0 || position > draftGateOrder[index - 1])),
    draftGateOrder.join(","));
  check("draft workflow runs without npm install",
    !/\b(npm|npx)\b|vite|vitest/i.test(draft));
  check("draft workflow downloads artifact with gh CLI", /gh run download/.test(draft));
  check("draft workflow verifies artifact before drafting", /verify-artifact\.mjs/.test(draft) && /prepare-draft\.mjs/.test(draft));
  check("draft workflow never publishes", !/gh\s+release\s+edit/.test(draft) && !/--draft=false/.test(draft) && !/gh\s+release\s+create/.test(draft));
  check("draft workflow requires run id input", /run_id:/.test(triggerBlock(draft)) && /inputs\.run_id/.test(draft));
  check("draft job only job", (draft.split(/^jobs:\s*$/m)[1] ?? "").split(/\r?\n/)
    .filter(line => /^  [A-Za-z0-9_-]+:\s*$/.test(line)).length === 1);

  // Existing workflows stay least-privileged and separate.
  check("existing CI stays read-only push/PR workflow", /^\s+push:/m.test(triggerBlock(ci)) && /^\s+pull_request:/m.test(triggerBlock(ci)) &&
    /permissions:\s*\n\s+contents:\s*read/.test(ci) && !/write/.test(ci) && !/workflow_dispatch/.test(ci) && !/gh\s+release/.test(ci));
  check("existing Pages workflow stays manual and separate", /^\s+workflow_dispatch:/m.test(triggerBlock(deploy)) &&
    !/windows/i.test(deploy) && !/gh\s+release/.test(deploy));
  return checks;
}

export function verifyWorkflowFiles(repoRoot) {
  const read = rel => {
    const path = resolve(repoRoot, rel);
    if (!existsSync(path)) throw new Error(`Missing workflow file: ${rel}`);
    return readFileSync(path, "utf8");
  };
  const build = read(".github/workflows/windows-build.yml");
  const draft = read(".github/workflows/windows-prepare-draft.yml");
  const ci = read(".github/workflows/ci.yml");
  const deploy = read(".github/workflows/deploy.yml");
  return checkWorkflowTexts({ build, draft, ci, deploy });
}
