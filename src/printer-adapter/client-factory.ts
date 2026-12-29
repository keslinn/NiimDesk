// Thin compatibility seam kept for the existing test factory doubles.
// The real SDK client construction lives in the printer adapter tree.
export type { AvailableTransports } from "./transports";
export {
  instantiateClient,
  NiimbotCapacitorBleClient,
} from "./clients";
