import { expect, it } from "vitest";
import { encodeBarcode, ean13 } from "./barcode";

it("preserves leading zeroes and encodes the same modules with or without the correct check digit", () => {
  // Reference output from the original application's locked JsBarcode 3.12.3.
  const expected = {
    text: "0123456789012",
    bandcode: "10100110010010011011110101000110110001010111101010100010010010001110100111001011001101101100101",
  };
  expect(ean13("012345678901")).toEqual(expected);
  expect(ean13("0123456789012")).toEqual(expected);
});

it("rejects invalid EANs without padding, trimming or converting digits", () => {
  for (const value of ["", "123", "0123456789019", "01234567890123", "01234567890\n", " 12345678901", "０１２３４５６７８９０１"]) {
    expect(() => ean13(value)).toThrow(/EAN-13/);
  }
});

it("rejects unknown formats and input that would silently encode different data", () => {
  expect(encodeBarcode("ABC", "unknown")).toEqual({ issue: "format" });
  expect(encodeBarcode("12oops", "pharmacode")).toEqual({ issue: "data" });
  expect(encodeBarcode("ß", "CODE39")).toEqual({ issue: "data" });
  expect(encodeBarcode("汉123", "CODE128")).toEqual({ issue: "data" });
  for (const format of ["CODE128", "CODE128A", "CODE128B", "CODE128C"]) {
    expect(encodeBarcode("12Ì34", format)).toEqual({ issue: "data" });
    expect(encodeBarcode("12Ï34", format)).toEqual({ issue: "data" });
  }
  expect(encodeBarcode("1", "CODE128C")).toEqual({ issue: "data" });
  expect(encodeBarcode("X".repeat(230), "CODE128B")).toEqual({ issue: "length" });
});
