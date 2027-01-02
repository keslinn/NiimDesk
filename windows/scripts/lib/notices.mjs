// Render third-party Rust component notices from cargo metadata packages and
// bundled license files. Kept dependency-free and testable with fixtures.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WINDOWS_DIR = resolve(HERE, "..", "..");
const LICENSE_TEXTS_DIR = resolve(WINDOWS_DIR, "license-texts");
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice|unlicense)(?:[._-].*)?$/i;

const LICENSE_ALIASES = new Map([
  ["MIT", "MIT"],
  ["MIT-0", "MIT-0"],
  ["Apache-2.0", "Apache-2.0"],
  ["BSD-2-Clause", "BSD-2-Clause"],
  ["BSD-3-Clause", "BSD-3-Clause"],
  ["ISC", "ISC"],
  ["0BSD", "0BSD"],
  ["Unlicense", "Unlicense"],
  ["Zlib", "Zlib"],
  ["BSL-1.0", "BSL-1.0"],
  ["Unicode-3.0", "Unicode-3.0"],
  ["MPL-2.0", "MPL-2.0"],
]);

const LICENSE_FILES = new Map([
  ["Apache-2.0", "Apache-2.0.txt"],
  ["MPL-2.0", "MPL-2.0.txt"],
]);

const LLVM_EXCEPTION = `As an exception, if, as a result of your compiling your source code, portions of this Software are embedded into a machine-executable object form of such source code, you may redistribute such embedded portions in such object form without complying with the conditions of Sections 4(a), 4(b) and 4(d) of the License.`;

function normalizeText(text) {
  return text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").trimEnd();
}

function findLicenseFiles(packageDir, licenseFile) {
  const found = new Map();
  if (typeof licenseFile === "string" && licenseFile.trim()) {
    const candidate = resolve(packageDir, licenseFile);
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      found.set(relative(packageDir, candidate).replaceAll("\\", "/"), candidate);
    }
  }
  if (existsSync(packageDir) && statSync(packageDir).isDirectory()) {
    for (const name of readdirSync(packageDir).sort()) {
      if (!LICENSE_FILE.test(name)) continue;
      const candidate = resolve(packageDir, name);
      if (statSync(candidate).isFile()) {
        found.set(name.replaceAll("\\", "/"), candidate);
      }
    }
  }
  return [...found.entries()].sort(([a], [b]) => a.localeCompare(b, "en"));
}

function copyrightHolder(pkg) {
  const authors = Array.isArray(pkg.authors)
    ? pkg.authors.map(author => String(author).trim()).filter(Boolean)
    : [];
  if (authors.length) return authors.join(", ");
  return `${pkg.name ?? "the authors"} authors`;
}

function templateLicense(id, pkg) {
  const holder = copyrightHolder(pkg);
  switch (id) {
    case "MIT":
      return `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
    case "MIT-0":
      return `MIT No Attribution

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
    case "BSD-2-Clause":
      return `BSD 2-Clause License

Copyright (c) ${holder}

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
    case "BSD-3-Clause":
      return `BSD 3-Clause License

Copyright (c) ${holder}

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
    case "ISC":
      return `ISC License

Copyright (c) ${holder}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.`;
    case "0BSD":
      return `BSD Zero Clause License

Copyright (c) ${holder}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.`;
    case "Unlicense":
      return `This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or distribute this
software, either in source code form or as a compiled binary, for any purpose,
commercial or non-commercial, and by any means.

In jurisdictions that recognize copyright laws, the author or authors of this
software dedicate any and all copyright interest in the software to the public
domain. We make this dedication for the benefit of the public at large and to
the detriment of our heirs and successors. We intend this dedication to be an
overt act of relinquishment in perpetuity of all present and future rights to
this software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN
ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <https://unlicense.org>`;
    case "Zlib":
      return `zlib License

Copyright (c) ${holder}

This software is provided 'as-is', without any express or implied warranty. In
no event will the authors be held liable for any damages arising from the use
of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it freely,
subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not claim
   that you wrote the original software. If you use this software in a
   product, an acknowledgment in the product documentation would be
   appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be
   misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.`;
    case "BSL-1.0":
      return `Boost Software License - Version 1.0 - August 17th, 2003

Permission is hereby granted, free of charge, to any person or organization
obtaining a copy of the software and accompanying documentation covered by
this license (the "Software") to use, reproduce, display, distribute, execute,
and transmit the Software, and to prepare derivative works of the Software,
and to permit third-parties to whom the Software is furnished to do so, all
subject to the following:

The copyright notices in the Software and this entire statement, including
the above license grant, this restriction and the following disclaimer, must
be included in all copies of the Software, in whole or in part, and all
derivative works of the Software, unless such copies or derivative works are
solely in the form of machine-executable object code generated by a source
language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE FOR
ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.`;
    case "Unicode-3.0":
      return `UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright (c) 1991-2024 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY DOWNLOADING,
INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR SOFTWARE, YOU
UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE TERMS AND
CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT DOWNLOAD, INSTALL,
COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a copy of
data files and any associated documentation (the "Data Files") or software and
any associated documentation (the "Software") to deal in the Data Files or
Software without restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, and/or sell copies of the Data Files
or Software, and to permit persons to whom the Data Files or Software are
furnished to do so, provided that either (a) this copyright and permission
notice appear with all copies of the Data Files or Software, or (b) this
copyright and permission notice appear in associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED
IN THIS NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR
CONSEQUENTIAL DAMAGES, OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE,
DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE
OF THE DATA FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall not
be used in advertising or otherwise to promote the sale, use or other dealings
in these Data Files or Software without prior written authorization of the
copyright holder.`;
    default:
      return undefined;
  }
}

export function parseLicenseExpression(expression) {
  if (typeof expression !== "string" || !expression.trim()) return [];
  const components = [];
  const parts = expression
    .replace(/\s*\(/g, "")
    .replace(/\)/g, "")
    .split(/\s+(?:OR|AND)\s+|\/(?!\s*(?:WITH|exception))/i)
    .map(part => part.trim())
    .filter(Boolean);
  for (const part of parts) {
    const withMatch = part.match(/^(\S+)\s+WITH\s+(\S+)$/i);
    if (withMatch) {
      components.push({ id: withMatch[1], exception: withMatch[2] });
    } else {
      components.push({ id: part, exception: undefined });
    }
  }
  return components;
}

export function standardLicenseTexts(pkg) {
  const result = [];
  const seen = new Set();
  for (const component of parseLicenseExpression(pkg.license)) {
    const canonical = LICENSE_ALIASES.get(component.id);
    if (!canonical) continue;
    if (component.exception && !/^LLVM-exception$/i.test(component.exception)) continue;
    const key = `${canonical}${component.exception ? ` WITH ${component.exception}` : ""}`;
    if (seen.has(key)) continue;
    let text;
    const fileName = LICENSE_FILES.get(canonical);
    if (fileName) {
      const path = resolve(LICENSE_TEXTS_DIR, fileName);
      if (!existsSync(path)) continue;
      text = normalizeText(readFileSync(path, "utf8"));
    } else {
      text = templateLicense(canonical, pkg);
    }
    if (!text) continue;
    if (component.exception) {
      text += `\n\nLLVM Exception:\n${LLVM_EXCEPTION}`;
    }
    seen.add(key);
    result.push({
      name: `LICENSE-${key.replaceAll(" ", "-")}`,
      text,
      standard: true,
    });
  }
  return result;
}

export function unresolvedLicensePackages(packages) {
  return packages.filter(pkg =>
    !(Array.isArray(pkg.licenseTexts) && pkg.licenseTexts.length) &&
    standardLicenseTexts(pkg).length === 0);
}

export function renderRustNotices({ variant, version, packages, lockSha256, target = "x86_64-pc-windows-msvc" }) {
  const sorted = [...packages].sort((a, b) =>
    a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"));
  const lines = [
    `NiimDesk v${version} Windows x64 (${variant}) — Third-party Rust components`,
    "================================================================================",
    "",
    "This file lists third-party Rust crates compiled into this executable.",
    `Target: ${target}`,
    `Variant: ${variant}`,
    lockSha256 ? `Cargo.lock SHA-256: ${lockSha256}` : "",
    "The NiimDesk application itself is licensed under the MIT License; see",
    "Notices/LabelDesk-MIT.txt and Notices/NiimBlue-MIT.txt.",
    "",
    "License texts below are reproduced from the crate source packages resolved by",
    "Cargo.lock. Where a crate ships no license file, standard license texts for its",
    "declared SPDX expression are included so recipients receive the applicable",
    "license terms with the binary.",
    "",
    `Components (${sorted.length}):`,
    ...sorted.map(pkg => `  ${pkg.name} ${pkg.version} — ${pkg.license || "see license files"}${pkg.repository ? ` — ${pkg.repository}` : ""}`),
    "",
  ].filter((line, index, all) => !(line === "" && all[index - 1] === ""));

  for (const pkg of sorted) {
    const bundled = Array.isArray(pkg.licenseTexts) ? pkg.licenseTexts : [];
    lines.push("================================================================================");
    lines.push(`${pkg.name} ${pkg.version}`);
    lines.push(`License: ${pkg.license || "see license files"}`);
    if (pkg.licenseFile) lines.push(`License file: ${pkg.licenseFile}`);
    if (pkg.repository) lines.push(`Repository: ${pkg.repository}`);
    if (pkg.homepage) lines.push(`Homepage: ${pkg.homepage}`);
    if (Array.isArray(pkg.authors) && pkg.authors.length) lines.push(`Authors: ${pkg.authors.join(", ")}`);
    lines.push("--------------------------------------------------------------------------------");
    if (bundled.length) {
      for (const { name, text } of bundled) {
        lines.push(`--- ${name} ---`);
        lines.push(normalizeText(text));
        lines.push("");
      }
    } else {
      const standard = standardLicenseTexts(pkg);
      if (standard.length) {
        lines.push("No license file was bundled in this crate's source package; standard license texts for the declared SPDX expression are included below.");
        lines.push(`SPDX expression: ${pkg.license}`);
        for (const { name, text } of standard) {
          lines.push(`--- ${name} (standard text) ---`);
          lines.push(text);
          lines.push("");
        }
      } else {
        lines.push("No license file was bundled in this crate's source package.");
        lines.push(`SPDX expression: ${pkg.license || "not declared"}`);
        if (pkg.repository) lines.push(`See the repository above for the applicable license text.`);
        lines.push("");
      }
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function packageRecordFromMetadata(pkg) {
  const dir = pkg.manifest_path ? dirname(pkg.manifest_path) : "";
  const licenseTexts = [];
  for (const [name, file] of findLicenseFiles(dir, pkg.license_file)) {
    try {
      licenseTexts.push({ name, text: readFileSync(file, "utf8") });
    } catch {
      licenseTexts.push({ name, text: `Unable to read ${file}` });
    }
  }
  return {
    name: pkg.name,
    version: pkg.version,
    license: pkg.license ?? "",
    licenseFile: pkg.license_file ?? "",
    repository: pkg.repository ?? "",
    homepage: pkg.homepage ?? "",
    authors: pkg.authors ?? [],
    licenseTexts,
  };
}

export function reachablePackages(metadata, rootManifestPath) {
  const rootManifest = resolve(rootManifestPath);
  const byId = new Map(metadata.packages.map(pkg => [pkg.id, pkg]));
  const root = metadata.packages.find(pkg =>
    resolve(pkg.manifest_path) === rootManifest && pkg.source === null);
  if (!root) throw new Error(`Root package not found in cargo metadata: ${rootManifest}`);
  const nodes = new Map(metadata.resolve.nodes.map(node => [node.id, node]));
  const seen = new Set();
  const pending = [root.id];
  while (pending.length) {
    const id = pending.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const node = nodes.get(id);
    if (!node) continue;
    const deps = Array.isArray(node.dependencies) ? node.dependencies : [];
    for (const dep of deps) if (!seen.has(dep)) pending.push(dep);
  }
  return [...seen]
    .map(id => byId.get(id))
    .filter(pkg => pkg && pkg.source !== null)
    .map(packageRecordFromMetadata);
}
