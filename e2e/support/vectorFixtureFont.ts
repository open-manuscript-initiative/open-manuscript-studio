import opentype from 'opentype.js';

/** A real, wholly synthetic OpenType font: editable curves and an O counter. */
export function fixtureFont() {
  const { Font, Glyph, Path } = opentype;
  const a = new Path();
  a.moveTo(20, 0); a.lineTo(220, 700); a.curveTo(240, 760, 300, 760, 320, 700);
  a.lineTo(520, 0); a.lineTo(400, 0); a.lineTo(350, 220); a.lineTo(190, 220); a.lineTo(140, 0); a.close();
  const o = new Path();
  o.moveTo(30, 0); o.lineTo(30, 600); o.curveTo(30, 780, 570, 780, 570, 600);
  o.lineTo(570, 100); o.curveTo(570, -30, 30, -30, 30, 0); o.close();
  o.moveTo(200, 150); o.lineTo(400, 150); o.lineTo(400, 550); o.lineTo(200, 550); o.close();
  const font = new Font({ familyName: 'OMI Browser Fixture', styleName: 'Regular', unitsPerEm: 1000, ascender: 800, descender: -200,
    glyphs: [new Glyph({ name: '.notdef', advanceWidth: 600, path: new Path() }),
      new Glyph({ name: 'A', unicode: 65, advanceWidth: 600, path: a }), new Glyph({ name: 'O', unicode: 79, advanceWidth: 650, path: o })] });
  return Buffer.from(font.toArrayBuffer());
}
