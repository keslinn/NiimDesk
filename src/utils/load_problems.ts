import type { PaperTableStructureProblem } from "$/utils/paper_table";

// A label template whose Fabric objects cannot be decoded. The app-written
// sentence stays on `message` for existing callers and logs; `detail` carries
// only the underlying object error so a localized startup notice can keep the
// browser/Fabric diagnostic verbatim.

/** A project-written object cause that can be re-rendered in the live
 *  interface language. Unknown Fabric/browser failures keep only `detail`. */
export type CanvasLoadProblem =
  | { code: "aruco-invalid" }
  | { code: "table-invalid"; problem?: PaperTableStructureProblem };

export class CanvasLoadError extends Error {
  readonly detail: string;
  readonly problem?: CanvasLoadProblem;

  constructor(message: string, detail: string, problem?: CanvasLoadProblem) {
    super(message);
    this.name = "CanvasLoadError";
    this.detail = detail;
    this.problem = problem;
  }
}
