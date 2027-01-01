import { version } from "fabric";
import { ExportedLabelTemplateSchema, type ExportedLabelTemplate } from "$/types";
import { DEFAULT_DPMM } from "./label_resolution";
import { PaperFileError, PaperFileSchema, PaperVersionSchema, bodyPixels, cableLayout, paintPreprint, paperTitle, preprintSize, type PaperArt, type Preprint } from "./preprint";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isPaperFile(value: unknown) {
  return record(value) && value.format === "niimdesk-paper";
}

/** Legacy readers only know { label, canvas }. Never let them silently
 *  discard a preprinted sheet and open a blank document. */
export function portableLabel(tpl: ExportedLabelTemplate) {
  return tpl.label.preprint ? { format: "niimdesk-preprinted-label", version: tpl.label.preprint.version, document: tpl } : tpl;
}

export function readPortableLabel(value: unknown): ExportedLabelTemplate {
  if (!record(value)) return ExportedLabelTemplateSchema.parse(value);
  if (value.format === "niimdesk-paper") {
    if (!PaperVersionSchema.safeParse(value.version).success) throw new PaperFileError("version");
    const result = PaperFileSchema.safeParse(value);
    if (!result.success) throw new PaperFileError();
    const { paper, png } = result.data;
    const document = ExportedLabelTemplateSchema.safeParse({
      title: paperTitle(paper),
      label: {
        preprint: paper, shape: paper.shape, size: preprintSize(paper), dpmm: DEFAULT_DPMM, printDirection: "top",
        ...(paper.cable ? cableLayout(paper.cable.tailSide) : {}),
      },
      preprintPng: png, canvas: { version, objects: [] }, csvTemplateVersion: 2,
    });
    if (!document.success) throw new PaperFileError();
    return document.data;
  }
  if (value.format === "niimdesk-preprinted-label") {
    if (!PaperVersionSchema.safeParse(value.version).success) throw new PaperFileError("version");
    const result = ExportedLabelTemplateSchema.safeParse(value.document);
    if (!result.success) {
      if (result.error.issues.some(issue => issue.path[0] === "preprintPng" || issue.path[1] === "preprint")) {
        throw new PaperFileError();
      }
      throw result.error;
    }
    if (result.data.label.preprint?.version !== value.version) throw new PaperFileError();
    return result.data;
  }
  const label = record(value.label) ? value.label : {};
  if ("trialPaper" in label || "trialSheet" in label) throw new PaperFileError("legacy");
  if ("preprint" in label || "preprintPng" in value ||
      (typeof value.format === "string" && value.format.startsWith("niimdesk-"))) throw new PaperFileError("version");
  return ExportedLabelTemplateSchema.parse(value);
}

export function stockThumbnail(paper: Preprint, art: PaperArt): string {
  const surface = document.createElement("canvas");
  const body = bodyPixels(paper.pixelWidth, paper.pixelHeight, paper.widthMm, paper.heightMm, paper.cable);
  const scale = Math.min(192 / body.width, 112 / body.height, 1);
  surface.width = Math.max(1, Math.round(body.width * scale));
  surface.height = Math.max(1, Math.round(body.height * scale));
  const ctx = surface.getContext("2d");
  if (!ctx) throw new PaperFileError();
  paintPreprint(ctx, paper, art.image, surface.width, surface.height, 0, surface.width / paper.widthMm);
  return surface.toDataURL("image/png");
}
