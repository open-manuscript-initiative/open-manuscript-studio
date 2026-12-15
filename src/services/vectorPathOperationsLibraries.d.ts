declare module 'clipper-lib' {
  interface Point { X: number; Y: number }
  type Path = Point[];
  type Paths = Path[];
  class Clipper {
    StrictlySimple: boolean;
    PreserveCollinear: boolean;
    AddPaths(paths: Paths, type: number, closed: boolean): boolean;
    Execute(type: number, solution: Paths, subjectFill: number, clipFill: number): boolean;
    static Area(path: Path): number;
  }
  const library: {
    Clipper: typeof Clipper;
    PolyType: { ptSubject: number; ptClip: number };
    ClipType: { ctUnion: number; ctDifference: number };
    PolyFillType: { pftEvenOdd: number; pftNonZero: number };
  };
  export default library;
}
