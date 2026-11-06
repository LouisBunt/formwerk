// Typen für fontkit 2 (MIT, github.com/foliojs/fontkit) – nur der Teil, den Text zu Objekt nutzt (src/text/*).
// fontkit liest TTF, OTF (CFF und CFF2), TTC/OTC, WOFF und WOFF2, kennt Kerning (GPOS und kern) und variable Schriften.

declare module "fontkit" {
  export type PfadBefehlArt = "moveTo" | "lineTo" | "quadraticCurveTo" | "bezierCurveTo" | "closePath";
  export interface PfadBefehl {
    command: PfadBefehlArt;
    args: number[];
  }
  export interface BBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  }
  export interface Path {
    commands: PfadBefehl[];
    bbox: BBox;
  }
  export interface Glyph {
    id: number;
    name: string;
    codePoints: number[];
    path: Path;
    bbox: BBox;
    advanceWidth: number;
  }
  export interface GlyphPosition {
    xAdvance: number;
    yAdvance: number;
    xOffset: number;
    yOffset: number;
  }
  export interface GlyphRun {
    glyphs: Glyph[];
    positions: GlyphPosition[];
    advanceWidth: number;
  }
  export interface VariationAxis {
    name: string;
    min: number;
    default: number;
    max: number;
  }
  export interface Font {
    type: string;
    postscriptName: string | null;
    fullName: string | null;
    familyName: string | null;
    subfamilyName: string | null;
    unitsPerEm: number;
    ascent: number;
    descent: number;
    lineGap: number;
    capHeight: number | undefined;
    numGlyphs: number;
    characterSet: number[];
    variationAxes: Record<string, VariationAxis>;
    layout(text: string, features?: string[] | Record<string, boolean>): GlyphRun;
    glyphForCodePoint(codePoint: number): Glyph;
    hasGlyphForCodePoint(codePoint: number): boolean;
    getGlyph(id: number): Glyph;
    getVariation(settings: Record<string, number>): Font;
  }
  export interface FontCollection {
    type: "TTC" | "DFont";
    fonts: Font[];
    getFont(postscriptName: string): Font | null;
  }
  export function create(buffer: Uint8Array, postscriptName?: string): Font | FontCollection;
}
