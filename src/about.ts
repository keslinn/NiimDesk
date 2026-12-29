import { dependencies } from "../package.json";

// Keep the canonical decimal form even beyond three digits.
export function previewEdition(label: string, internal?: string): string {
  return internal && /^D(?!000$)(?:[0-9]{3}|[1-9][0-9]{3,})$/.test(internal)
    ? `${label} ${internal}`
    : label;
}

// Match the source revisions whose licenses are included in the release.
const editorCommit = "f48540d21cbd9608fa4f03c9a061b6881e3c5cec";
const upstreamCommit = "937200ff498653d74924ca30d473318dfaf91bd9";

export const aboutInfo = {
  developer: "",
  maintainer: "",
  editorName: "LabelDesk",
  editorLicense: `https://github.com/Keralots/LabelDesk/blob/${editorCommit}/LICENSE`,
  upstreamLicense: `https://github.com/MultiMote/niimblue/blob/${upstreamCommit}/LICENSE`,
  upstreamName: "NiimBlue",
  upstreamCommit,
  upstreamShortCommit: upstreamCommit.slice(0, 7),
  upstreamUrl: `https://github.com/MultiMote/niimblue/commit/${upstreamCommit}`,
  libraryName: "NiimBlueLib",
  libraryVersion: dependencies["@mmote/niimbluelib"],
} as const;

// A deployment may supply its own published GitHub notice file. An upstream
// project's notices must never be presented as NiimDesk's integrated list.
export function projectNoticesUrl(value?: string): string | undefined {
  if (!value?.trim()) return;
  try {
    const url = new URL(value);
    if (url.origin === "https://github.com" && !url.username && !url.password &&
        /^\/[^/]+\/[^/]+\/blob\/[^/]+\/.+/.test(url.pathname)) return url.href;
  } catch {
    // An invalid optional link must not prevent offline startup.
  }
}
