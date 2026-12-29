// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from "vitest";
import * as fabric from "fabric";
import { configureFabric } from "$/defaults";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import Barcode from "$/fabric-object/barcode";
import QRCode from "$/fabric-object/qrcode";
import ArUcoMarker from "$/fabric-object/aruco";
import { objectTypeKey } from "./object_type";

const image = () => new fabric.FabricImage(
  { src: "data:image/png;base64,AA==", width: 10, height: 10, naturalWidth: 10, naturalHeight: 10 } as unknown as HTMLImageElement,
  { width: 10, height: 10 },
);

beforeAll(() => configureFabric());

describe("object type keys", () => {
  it("recognizes every editor object type", () => {
    // The type check only needs the prototype; a real Textbox measures glyphs
    // through a canvas, which this unit test does not exercise.
    const text = Object.create(TextboxExt.prototype) as TextboxExt;
    expect(objectTypeKey(text)).toBe("text");
    expect(objectTypeKey(new Barcode({ text: "123456789", encoding: "CODE128B", scaleFactor: 2, height: 30 })))
      .toBe("barcode");
    expect(objectTypeKey(new QRCode({ text: "https://example.com", size: 60 }))).toBe("qrCode");
    expect(objectTypeKey(new ArUcoMarker())).toBe("arUco");
    expect(objectTypeKey(image())).toBe("image");
    expect(objectTypeKey(new fabric.Circle({ radius: 10 }))).toBe("circle");
    expect(objectTypeKey(new fabric.Polyline([{ x: 0, y: 0 }, { x: 10, y: 0 }]))).toBe("line");
    expect(objectTypeKey(new fabric.Rect({ width: 10, height: 10 }))).toBe("rectangle");
    expect(objectTypeKey(new fabric.Group([]))).toBe("group");
  });

  it("separates a Fabric multi-selection from a real group", () => {
    const objects = [new fabric.Rect({ width: 10, height: 10 }), new fabric.Circle({ radius: 5 })];
    // ActiveSelection extends Group in Fabric, so the panel must not call it a group.
    const selection = new fabric.ActiveSelection(objects);
    expect(selection).toBeInstanceOf(fabric.Group);
    expect(objectTypeKey(selection)).toBe("selection");

    const group = new fabric.Group(objects);
    expect(group).toBeInstanceOf(fabric.Group);
    expect(group).not.toBeInstanceOf(fabric.ActiveSelection);
    expect(objectTypeKey(group)).toBe("group");
  });
});
