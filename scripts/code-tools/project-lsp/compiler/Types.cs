using System;
using System.IO;
using System.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

static void Send(string kind, int a, int b, string value) {
    var text = value.Replace('\r', ' ').Replace('\n', ' ').Replace('\t', ' ');
    Console.WriteLine($"{kind}\t{a}\t{b}\t{text[..Math.Min(text.Length, 512)]}");
}

// No MSBuild, user analyzers, source generators, compilation output or execution.
var pos = int.Parse(args[0]);
var trees = args.Skip(2).Select(file => CSharpSyntaxTree.ParseText(File.ReadAllText(file),
    new CSharpParseOptions(LanguageVersion.CSharp14), file)).ToArray();
var runtime = Path.GetDirectoryName(typeof(object).Assembly.Location);
var refs = Directory.GetFiles(runtime, "*.dll").Where(path => Path.GetFileName(path).StartsWith("System.")
    || Path.GetFileName(path) is "mscorlib.dll" or "netstandard.dll" or "Microsoft.CSharp.dll")
    .Select(path => MetadataReference.CreateFromFile(path));
var compilation = CSharpCompilation.Create("Studio", trees, refs,
    new CSharpCompilationOptions(OutputKind.ConsoleApplication, concurrentBuild: false));
var model = compilation.GetSemanticModel(trees[0]);
var root = trees[0].GetRoot();
var token = root.FindToken(pos);
if (pos > 0 && !token.IsKind(SyntaxKind.IdentifierToken)) token = root.FindToken(pos - 1);
var node = token.Parent;
var symbol = model.GetDeclaredSymbol(node) ?? model.GetSymbolInfo(node).Symbol;
if (args[1] is "references" or "rename") {
    static ISymbol Original(ISymbol value) =>
        (value is IMethodSymbol method ? method.ReducedFrom ?? method : value)?.OriginalDefinition;
    if (symbol == null || !token.IsKind(SyntaxKind.IdentifierToken) || !token.Span.Contains(pos) && token.Span.End != pos) return;
    var target = Original(symbol);
    int count = 0;
    if (args[1] == "rename") {
        // A selected library need not have an executable entry point.
        if (target.IsOverride || target.IsVirtual || target.IsAbstract ||
            target.ContainingType?.TypeKind == TypeKind.Interface ||
            compilation.GetDiagnostics().Any(d => d.Severity == DiagnosticSeverity.Error && d.Id != "CS5001")) return;
        if (target.Locations.IsEmpty || target.Locations.Any(loc => !loc.IsInSource)) return;
        foreach (var location in target.Locations) {
            Send("reference", Array.IndexOf(trees, location.SourceTree), location.SourceSpan.Start,
                location.SourceSpan.End.ToString());
            if (++count == 129) return;
        }
    }
    for (int i = 0; i < trees.Length; ++i) {
        var current = compilation.GetSemanticModel(trees[i]);
        foreach (var use in trees[i].GetRoot().DescendantNodes().OfType<SimpleNameSyntax>()) {
            if (use.Identifier.ValueText != symbol.Name) continue;
            var found = Original(current.GetSymbolInfo(use).Symbol);
            if (!SymbolEqualityComparer.Default.Equals(target, found)) continue;
            Send("reference", i, use.Identifier.Span.Start, use.Identifier.Span.End.ToString());
            if (++count == 129) return;
        }
    }
    return;
}
var type = symbol switch {
    ILocalSymbol local => local.Type,
    IMethodSymbol method => method.ReturnType,
    IParameterSymbol parameter => parameter.Type,
    IFieldSymbol field => field.Type,
    IPropertySymbol prop => prop.Type,
    _ => model.GetTypeInfo(node).Type
};
if (type != null && type.TypeKind != TypeKind.Error)
    Send("type", 0, 0, $"{symbol?.Name ?? token.ValueText} : {type.ToDisplayString()}");
foreach (var location in symbol?.Locations ?? []) {
    if (location.IsInSource) Send("definition", Array.IndexOf(trees, location.SourceTree),
        location.SourceSpan.Start, location.SourceSpan.End.ToString());
}
var access = node.AncestorsAndSelf().OfType<MemberAccessExpressionSyntax>().FirstOrDefault(a => a.OperatorToken.Span.End <= pos);
if (args[1] == "complete" && access != null && model.GetTypeInfo(access.Expression).Type is INamedTypeSymbol receiver && receiver.TypeKind != TypeKind.Error) {
    var prefix = trees[0].GetText().ToString(TextSpan.FromBounds(access.OperatorToken.Span.End, pos)).Trim();
    foreach (var member in model.LookupSymbols(pos, receiver).Where(m => m.CanBeReferencedByName &&
            m.Name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)).Take(128))
        Send("member", 0, 0, member.Name + " " + member.ToDisplayString());
}
foreach (var d in model.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error &&
         d.Location.SourceTree == trees[0]).Take(32))
    Send("error", d.Location.SourceSpan.Start, 0, d.Id + " " + d.GetMessage());
