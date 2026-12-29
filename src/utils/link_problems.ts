// Structured reasons for a shared label link that cannot be read. The link
// code keeps its existing English messages for logs and for callers that only
// show `error.message`; these codes let the startup notice explain the same
// failure in the live interface language without rewriting the raw browser or
// zlib diagnostic.

/** Every failure while decoding the `#load` / `#uload` fragment itself. The
 *  decoded template is still validated by ExportedLabelTemplateSchema, so a
 *  schema rejection keeps its own ZodError / structured LibraryProblem. */
export type LabelLinkProblem =
  | { code: "data-too-large"; format: "plain" | "compressed"; maximumBytes: number }
  | { code: "base64-invalid"; detail: string }
  | { code: "decompress-failed"; detail: string }
  | { code: "decompressed-too-large"; maximumBytes: number }
  | { code: "json-invalid"; detail: string };

/** A link-read rejection keeps the original message so existing callers and
 *  logs are unchanged; the startup notice uses `problem` instead. */
export class LabelLinkError extends Error {
  readonly problem: LabelLinkProblem;

  constructor(message: string, problem: LabelLinkProblem, options?: ErrorOptions) {
    super(message, options);
    this.name = "LabelLinkError";
    this.problem = problem;
  }
}
