import com.sun.source.tree.*;
import com.sun.source.util.*;
import javax.lang.model.element.*;
import javax.lang.model.type.*;
import javax.tools.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

// Analyze only the supplied compilation units. Never generate class files,
// discover annotation processors, or consult a project build configuration.
public final class Types {
    static void send(String kind, long a, long b, Object value) {
        String text = String.valueOf(value).replaceAll("[\\r\\n\\t]", " ");
        System.out.println(kind + "\t" + a + "\t" + b + "\t" + text.substring(0, Math.min(512, text.length())));
    }

    public static void main(String[] args) throws Exception {
        int pos = Integer.parseInt(args[0]);
        boolean complete = args[1].equals("complete");
        var paths = Arrays.stream(args).skip(2).map(Path::of).toList();
        var compiler = ToolProvider.getSystemJavaCompiler();
        var errors = new DiagnosticCollector<JavaFileObject>();
        try (var manager = compiler.getStandardFileManager(errors, Locale.ROOT, StandardCharsets.UTF_8)) {
            manager.setLocationFromPaths(StandardLocation.CLASS_PATH, List.of());
            manager.setLocationFromPaths(StandardLocation.SOURCE_PATH, List.of());
            var files = new ArrayList<JavaFileObject>();
            manager.getJavaFileObjectsFromPaths(paths).forEach(files::add);
            if (complete) {
                var file = files.get(0);
                String input = file.getCharContent(true).toString();
                int start = pos;
                while (start > 0 && Character.isJavaIdentifierPart(input.charAt(start - 1))) start--;
                // Preserve the parsed receiver when javac would otherwise discard
                // a half-written member access as an invalid statement.
                if (start > 0 && input.charAt(start - 1) == '.') {
                    int end = pos;
                    while (end < input.length() && Character.isJavaIdentifierPart(input.charAt(end))) end++;
                    String suffix = input.substring(end);
                    String edit = input.substring(0, pos) + "omiCompletion" +
                        (suffix.stripLeading().startsWith("(") ? "" : "()") + suffix;
                    files.set(0, new SimpleJavaFileObject(file.toUri(), JavaFileObject.Kind.SOURCE) {
                        public CharSequence getCharContent(boolean ignoreErrors) { return edit; }
                    });
                }
            }
            var task = (JavacTask) compiler.getTask(null, manager, errors,
                List.of("--release", "17", "-proc:none", "-implicit:none"), null, files);
            var units = new ArrayList<CompilationUnitTree>();
            task.parse().forEach(units::add);
            var unit = units.get(0);
            task.analyze();
            var trees = Trees.instance(task);
            var positions = trees.getSourcePositions();
            var source = unit.getSourceFile().getCharContent(true).toString();
            var best = new TreePath[1];
            new TreePathScanner<Void,Void>() {
                public Void scan(Tree tree, Void v) {
                    if (tree == null) return null;
                    long start = positions.getStartPosition(unit, tree), end = positions.getEndPosition(unit, tree);
                    if (start > pos || end < pos) return null;
                    if (tree instanceof ExpressionTree || tree instanceof VariableTree || tree instanceof MethodTree ||
                        tree instanceof ClassTree) best[0] = new TreePath(getCurrentPath(), tree);
                    return super.scan(tree, v);
                }
            }.scan(unit, null);
            var path = best[0];
            if (path != null) {
                var element = trees.getElement(path);
                if (args[1].equals("references") || args[1].equals("rename")) {
                    if (element == null || trees.getPath(element) == null) return;
                    String name = element.getSimpleName().toString();
                    int left = pos, right = pos;
                    while (left > 0 && Character.isJavaIdentifierPart(source.charAt(left - 1))) left--;
                    while (right < source.length() && Character.isJavaIdentifierPart(source.charAt(right))) right++;
                    if (name.isEmpty() || !source.substring(left, right).equals(name)) return;
                    if (args[1].equals("rename")) {
                        if (errors.getDiagnostics().stream().anyMatch(d -> d.getKind() == Diagnostic.Kind.ERROR)) return;
                        var declaration = trees.getPath(element);
                        var file = declaration.getCompilationUnit();
                        var tree = declaration.getLeaf();
                        if (!(tree instanceof MethodTree || tree instanceof VariableTree || tree instanceof ClassTree)) return;
                        int index = paths.indexOf(Path.of(file.getSourceFile().toUri()));
                        if (index < 0) return;
                        send("declaration", index, positions.getStartPosition(file, tree), positions.getEndPosition(file, tree));
                    }
                    // Scan uses only. Declaration names are not IdentifierTree nodes.
                    int[] count = {0};
                    for (var file : units) {
                        int index = paths.indexOf(Path.of(file.getSourceFile().toUri()));
                        if (index < 0 || count[0] >= 129) continue;
                        var text = file.getSourceFile().getCharContent(true).toString();
                        new TreePathScanner<Void,Void>() {
                            void visitName(Tree tree, CharSequence label) {
                                if (count[0] >= 129 || !name.contentEquals(label) ||
                                    !element.equals(trees.getElement(getCurrentPath()))) return;
                                int end = (int) positions.getEndPosition(file, tree);
                                int start = end - name.length();
                                if (start >= 0 && text.startsWith(name, start)) {
                                    send("reference", index, start, end);
                                    count[0]++;
                                }
                            }
                            public Void visitIdentifier(IdentifierTree tree, Void v) {
                                visitName(tree, tree.getName());
                                return null;
                            }
                            public Void visitMemberSelect(MemberSelectTree tree, Void v) {
                                visitName(tree, tree.getIdentifier());
                                return super.visitMemberSelect(tree, v);
                            }
                            public Void visitMemberReference(MemberReferenceTree tree, Void v) {
                                visitName(tree, tree.getName());
                                return super.visitMemberReference(tree, v);
                            }
                        }.scan(file, null);
                    }
                    return;
                }
                TypeMirror type = trees.getTypeMirror(path);
                if (element != null && element.getKind() == ElementKind.METHOD && path.getParentPath() != null &&
                    path.getParentPath().getLeaf() instanceof MethodInvocationTree) {
                    type = trees.getTypeMirror(path.getParentPath());
                }
                if (type != null && type.getKind() != TypeKind.ERROR && type.getKind() != TypeKind.NONE)
                    send("type", 0, 0, (element == null ? "" : element + " : ") + type);
                var decl = element == null ? null : trees.getPath(element);
                if (decl != null) {
                    var file = decl.getCompilationUnit();
                    int index = paths.indexOf(Path.of(file.getSourceFile().toUri()));
                    long start = positions.getStartPosition(file, decl.getLeaf());
                    long end = positions.getEndPosition(file, decl.getLeaf());
                    if (index >= 0 && start >= 0 && end > start) send("definition", index, start, end);
                }
                if (complete && path.getLeaf() instanceof MemberSelectTree select) {
                    var receiver = trees.getTypeMirror(new TreePath(path, select.getExpression()));
                    if (receiver instanceof DeclaredType declared && receiver.getKind() != TypeKind.ERROR) {
                        var scope = trees.getScope(path);
                        int count = 0;
                        String prefix = source.substring(source.lastIndexOf('.', pos - 1) + 1, pos);
                        for (var member : task.getElements().getAllMembers((TypeElement) declared.asElement())) {
                            String name = member.getSimpleName().toString();
                            if (!name.startsWith(prefix) || name.startsWith("<") || !trees.isAccessible(scope, member, declared)) continue;
                            send("member", 0, 0, name + " " + task.getTypes().asMemberOf(declared, member));
                            if (++count == 128) break;
                        }
                    }
                }
            }
            int count = 0;
            for (var error : errors.getDiagnostics()) {
                if (error.getKind() != Diagnostic.Kind.ERROR || error.getSource() != unit.getSourceFile()) continue;
                send("error", error.getPosition(), 0, error.getCode() + " " + error.getMessage(Locale.ROOT));
                if (++count == 32) break;
            }
        }
    }
}
