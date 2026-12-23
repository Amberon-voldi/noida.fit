import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { imageDimensions } from "../lib/image-dimensions";

const blank = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#9ddc2e" } });

test("reads width and height from every upload format", async () => {
  const cases: Array<[string, Buffer]> = [
    ["jpeg", await blank(1080, 1350).jpeg().toBuffer()],
    ["png", await blank(1080, 1350).png().toBuffer()],
    ["webp lossy", await blank(1080, 1350).webp().toBuffer()],
    ["webp lossless", await blank(1080, 1350).webp({ lossless: true }).toBuffer()],
    ["gif", await blank(1080, 1350).gif().toBuffer()],
    ["avif", await blank(1080, 1350).avif().toBuffer()],
  ];
  for (const [name, bytes] of cases) assert.deepEqual(imageDimensions(new Uint8Array(bytes)), { width: 1080, height: 1350 }, name);
});

test("a phone photo stored sideways reads as it is shown", async () => {
  const sideways = await blank(1600, 1200).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  assert.deepEqual(imageDimensions(new Uint8Array(sideways)), { width: 1200, height: 1600 });
  const upright = await blank(1600, 1200).jpeg().withMetadata({ orientation: 1 }).toBuffer();
  assert.deepEqual(imageDimensions(new Uint8Array(upright)), { width: 1600, height: 1200 });
});

test("anything that isn't a readable image is null", () => {
  assert.equal(imageDimensions(new Uint8Array([1, 2, 3])), null);
  assert.equal(imageDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4])), null);
  assert.equal(imageDimensions(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
});
