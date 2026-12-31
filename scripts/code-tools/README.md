# Studio local tools

The optional bridge runs on the computer where you use Studio. Each job starts a new Linux container. Interactive terminals and debuggers each keep a separate container for the session. The standard in-browser engines work independently.

## Start

Install Node.js 24 and Docker with local Linux containers. In a checkout of this Studio version, run the following from the repository root. Building the image downloads compilers and language servers and needs several GB of space. Repeat the build after changing the image, guest or server configuration.

```sh
docker build -t omi-code-tools:1 scripts/code-tools
node scripts/code-tools/smoke.mjs
node scripts/code-tools/bridge.mjs https://studio.openmanuscript.org
```

The smoke check starts real containers for 13 multi-file examples and checks all 19 runnable language modes for language server support. Every multi-file run example must print 42. A separate smoke check observes two runtime types in each of seven language modes. A previous version of the image can still run C, C++, Rust and Julia. To enable the extra runtimes, rebuild with the same tag from the current checkout, run the smoke check, restart the bridge, disconnect in Studio and pair again. The editor checks the image’s capabilities before sending any source for execution.

The bridge uses the local Docker socket on Linux and the Docker named pipe on Windows. Set `DOCKER_HOST` to the local Unix socket if it lives elsewhere, for example `unix:///run/user/1000/docker.sock` with rootless Docker. Remote TCP daemons are rejected.

Use the exact origin shown in **Local tools** for your installation, for example `http://localhost:5173` for local development. Use only a trusted Studio installation. The browser or webview must permit requests to `http://127.0.0.1:39761`. A browser may ask for local network access. The bridge only listens on IPv4 loopback. Keep the terminal open.

1. Open **Local tools** in the editor and paste the pairing key from this terminal. Click **Connect**. Pairing sends a capability probe without source files. The bridge resolves the fixed local tag to an immutable Docker image ID, pins that ID for the session, and reports it with successful responses. A rebuilt tag does not change the running session; restart and pair again. Older bridges without image identification must be updated.
2. Open the entry file and check every other source or header needed for this operation. Each new editor buffer starts with only its active file selected. Review unsaved edits as well.
3. Choose **Run locally** or press Ctrl/⌘+Enter. **Stop** cancels the request. Successful output uses the editor's existing result controls. Selected siblings count as inputs even if the program never reads them. Linked visual results retain the image ID in the existing run record; older tag-only records remain readable but are marked outdated. The ID is local runtime provenance, not a signature, registry digest or proof of a trusted build.
4. For a registered language, choose **Inspect at cursor** for symbol information, definitions in the selection and available diagnostics. Enable **Use LSP on Ctrl+Space** for explicit completion. Ordinary typing uses the built-in editor. Diagnostics are a snapshot of notifications received during the lookup. Some servers may still be analysing files when it finishes.
5. **Disconnect** or close the editor to forget the key in Studio. Stop the bridge with Ctrl+C to invalidate the key. A restart prints a new one.

## Interactive terminal

After updating the checkout, rebuild `omi-code-tools:1`, restart the bridge and pair again.
Choose **Interactive terminal** in the editor rail or press Ctrl + Backquote.
Review the active file and the additional files checked in **Local tools**, then select **Start Bash**.
Opening the panel or a project never starts a shell. Only a local bridge and image
that both support the PTY protocol enable this button. The SSH tunnel and the
existing one-shot **Command terminal** keep their previous behavior.

Try these lines one at a time. Hide the panel and switch project files after the first line.

```bash
mkdir demo && cd demo && export ANSWER=42 && echo "$ANSWER" > result
pwd
cat result
read -p "Name? " name
echo "Hello $name"
python3 -q
```

At the Python prompt, use Ctrl+D to return to Bash. Ctrl+C interrupts the foreground
program. The terminal supports command history, tab completion, ANSI output, job
control and size changes. **Hide terminal** preserves the process and scrollback.
**Stop terminal**, exiting Bash, disconnecting or closing the editor ends the session.
Starting again makes a fresh copy of the current selection. Use the existing
run controls to produce linked publication results.

### Sync project files

Expand **Sync project files** and click **Refresh list** to discover new files.
Select a path, click **Compare files**, review both versions and choose a direction.
**Send to terminal** writes the displayed draft into the running session.
**Update editor draft** is undoable. Save the draft to persist it. A new, nonempty
file can be added directly as a source hidden from publication in a saved project.
Stop any program writing the file before transferring. Concurrent edits since
the last common snapshot require confirmation. If the preview goes stale,
compare again. Digest rechecks and atomic replacement do not constitute an
atomic compare-and-swap against an arbitrary program concurrently writing the
guest file; stop writers first. There is no background upload, deletion or filesystem mount.

**Watch file changes** is optional for each shell. Rebuild the local image,
restart the updated bridge and pair again to expose the checkbox. Older
bridges keep manual sync. While the panel and page are visible, the client
checks roughly every five seconds, yielding to manual file operations. It
requests a bounded listing and LF-normalized SHA-256 digests for paths with
a common version (256 files, 256 KiB each, 4 MiB total per check). New files
are listed by name. A missing or unreadable file never triggers an automatic
transfer. Select a notification to read the current file for review. Checks
leave the idle deadline and the raw digests used for writes unchanged.

The bridge runs one fixed helper via Docker exec in the session's /work directory.
It compares SHA-256 digests before replacing existing files and uses exclusive
creation for missing paths. UTF-8 transfers are limited to 256 KiB per file.
Links, special files, hidden paths and private recovery archives are excluded.
The list is bounded to 256 candidates and 2,048 directory entries. Untransferred
files disappear when the container closes.

The local broker allows two terminal sessions alongside ordinary jobs. They use
the same pinned image and Docker restrictions. A session expires after 20 minutes
without input or 4 hours in total. Abandoned sessions are reaped after 90 seconds
without contact. A suspended browser tab may exceed this limit. Keys, dimensions
and terminal bytes travel through the same authenticated loopback POST endpoint.
Only open and explicit file transfers carry sources. Session tokens stay in memory. Ordered frames
carry up to 16 KiB of input and 32 KiB of output. The broker pauses the guest
output stream when the reader falls behind. The editor keeps 3,000 scrollback lines.

## Interactive debugging in all runnable modes

Rebuild the local image and restart and pair the bridge. Select dependencies
in **Local tools**, mark a line with F9 and choose **Debug** in the editor rail.
Use **Apply gutter breakpoints** to update a running session. Without verified
breakpoints the debugger stops at entry. Restart after editing source files.
Sessions are local only and separate from any open terminal.

Python uses debugpy as described below. JavaScript, TypeScript, JSX, TSX, C, C++,
C#, Go, Java, Rust, PHP, Ruby, Bash, PowerShell, R, Julia and Lua use cooperative
checkpoints inserted into the temporary sources using Tree-sitter. SQL steps
through SQLite statements on one connection and reports the last row and
the number of changes. For example, set a breakpoint on the second line of
this JavaScript program and step once to see x change from 40 to 42.

```js
let x = 40;
x += 2;
console.log(x);
```

The cooperative debugger reserves standard input. It stops before the first
supported statement on a line. Pause takes effect at the next checkpoint.
Verification means a checkpoint was placed, not that control will reach it.
The stack is reconstructed from observed calls and local values are limited
to simple bindings. Generated code, concurrency, optimized calls, macros and
unsupported syntax can give incomplete results or fail to build. Instrumentation
and formatting values can affect program behavior. Use normal runs for results.
Treat project code and diagnostic output as untrusted.

## Interactive Python debugging

Rebuild the tool image, restart the bridge and pair again. Set gutter breakpoints
with F9 in the main file and its modules. Return to the entry file, select its
dependencies in **Local tools**, open **Interactive Python debugger** on the
rail and review the launch snapshot before choosing **Start Python**.
[Two-file walkthrough in Hungarian](../../docs/code-editor.hu.md#interaktív-python-hibakereső).

Without breakpoints the adapter stops on entry. Continue, pause, step over,
step into and step out operate on one process. A pause can take time in native
code. Use **Stop** to discard the container even during a pending request.
Click a frame to inspect its local and global scopes and navigate to that
source. Expand a variable to see its children, or select a scope to return to
the top. Output is a bounded preview. Neither source nor output is written
back to the manuscript. Hide and reopen the panel or change tabs without
restarting. After editing a file, restart to refresh the snapshot. Until then
the panel disables source jumps and breakpoint updates for mismatched files.

### Protocol and isolation

- The image advertises `pythonAdapter: 1`. A compatible local broker adds
  `interactivePython: true`. SSH mode removes both and rejects `action: "dap"`.
  The existing authenticated, origin-checked loopback POST endpoint carries
  the session. No debugger port is published. There is no host Python fallback.
- `open` transfers only reviewed source copies and line breakpoints. The
  broker creates a random token and a separate container name. Each session
  owns one container under the PTY Docker policy, including the pinned local
  image ID, disabled networking, UID/GID 10001, read-only root, private tmpfs,
  dropped capabilities, no new privileges, 2 CPUs, 1 GiB and 128 processes.
  The shell and debugger never share a working directory.
- `sync` starts at sequence 1 after the opening response at 0. Only one
  request may be outstanding. The broker reconstructs allowlisted commands.
  The guest alone speaks [DAP](https://microsoft.github.io/debug-adapter-protocol/overview)
  over stdio with `python3 -I -m debugpy.adapter`. The client cannot request
  attach, arbitrary evaluation, variable writes, subprocess debugging or
  reverse terminal requests. Treat source and inspected objects as untrusted.
  Rendering Python object values can invoke user code inside the guest.
- `breakpoints` replaces up to 128 distinct lines across selected Python files,
  including clearing removed files. Review verified locations after applying
  changes. Browser trace conditions and logpoints are separate. The session
  follows the stopped thread. There is no thread picker or keyboard input.
  Each stop invalidates prior frame and variable references. The UI shows
  selected sources from the first 64 frames, up to 8 scopes and 64 variables
  per view, with 512 characters per value. Output retains at most 16,384
  characters per response and 32,768 in the panel.
- The broker allows two debugger sessions, a 25-second reply deadline and a
  500 KiB guest reply limit. Polls count as contact but do not reset the
  20-minute activity timeout. The watchdog also reaps abandoned sessions
  after 90 seconds and all sessions after 4 hours. Stop, unpairing, editor
  close or a failed exchange disposes of the session. Never replay a command
  after a transport failure.

### Adapter review

The image and `servers.json` supply compilers and language services.
Only Python has an interactive DAP launch path in this build. The following
candidates are based on the upstream interfaces and the checked-in image
recipe. They have not been installed or certified in this container.

| Studio modes | Candidate and next verification |
| --- | --- |
| JavaScript, TypeScript, JSX, TSX | [js-debug](https://github.com/microsoft/vscode-js-debug). First candidate for Node programs. Pin a standalone build, test source maps against original selected files and keep inspector traffic inside the guest. JSX browser rendering needs a separate design. |
| C, C++, Rust | [lldb-dap](https://lldb.llvm.org/use/lldbdap.html). Build with debug symbols. Test process tracing under the unchanged capability and seccomp policy before enabling any mode. |
| Go | [Delve](https://github.com/go-delve/delve/blob/master/Documentation/usage/dlv_dap.md). Check child process tracing, offline module builds and a guest-only transport. |
| Java | [Java Debug Server](https://github.com/microsoft/java-debug). Verify standalone launch, classpaths, source mapping and private JDWP transport. |
| C# | [NetCoreDbg](https://github.com/Samsung/netcoredbg). Check .NET SDK/runtime compatibility and portable PDB locations. |
| PHP | [PHP Debug](https://github.com/xdebug/vscode-php-debug) with Xdebug. Both pieces and their private connection require packaging. |
| Ruby | [ruby/debug](https://github.com/ruby/debug). Test rdbg without launching an external editor. |
| PowerShell | [PowerShell Editor Services](https://github.com/PowerShell/PowerShellEditorServices). Verify private session pipes and shutdown. |
| Julia | [DebugAdapter.jl](https://github.com/julia-vscode/DebugAdapter.jl). Preinstall its offline environment and measure startup time. |
| Lua | [lua-debug](https://github.com/actboy168/lua-debug). Verify Linux and Lua 5.4 compatibility. |
| R | [Ark](https://github.com/posit-dev/ark). Check kernel coupling and frontend availability. Retain the current browser stepping path. |
| Shell | [Bash Debug](https://github.com/rogalmic/vscode-bash-debug) with bashdb. Verify shell startup and the terminal requirements before integration. |
| SQL, LaTeX | Keep query plans and compiler diagnostics. The current SQLite and TeX jobs have no selected DAP backend. |

Run `OMI_DAP_TEST=1 node --test tests/code-tools.test.mjs` with debugpy installed
in the active Python environment to exercise fixed trusted fixtures outside
Docker. The Docker suite below also checks the live DAP guest, process reuse,
sandbox configuration and cleanup on stop. Run that suite before accepting
container isolation for a new image.

## Container CI

[Studio local tools in Docker](../../.github/workflows/code-tools.yml) runs on relevant pull requests and pushes to main. It can also be started manually from Actions. The job builds the local image once on a GitHub-hosted Ubuntu runner. It does not publish an image or deploy Studio. A missing Docker daemon or tool fails the check. The job is path-filtered, so review the trigger list before making it mandatory for all changes.

To reproduce the job on a trusted Linux checkout with Docker, cgroup v2 (including swap accounting) and Node 24, run these commands from the repository root. Allow space for the multi-stage toolchain build and the root dependencies.

```sh
node --test tests/code-tools.test.mjs
docker build --progress=plain --tag omi-code-tools:1 scripts/code-tools
node --test scripts/code-tools/isolation-smoke.mjs
npm ci --ignore-scripts --no-audit --no-fund
node --test scripts/code-tools/bibliography-smoke.mjs
OMI_DOCKER_LATEX_TESTS=1 node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/latex-native.test.ts
node scripts/code-tools/smoke.mjs
```

- The isolation tests read kernel and mount settings inside a disposable job, check rejected inputs and the output cap, then observe a running container and check removal on cancellation. These are regression checks for the documented settings. They do not establish that arbitrary input is safe.
- Each TeX engine builds a BibTeX project and a Biber project with shell escape disabled. PDF.js checks the citation number and the title supplied only in the bibliography file.
- The Docker macro regression uses the same edited figure and PDF markers as the optional host regression. It checks the final text and the included source's SyncTeX mapping. Only the host variant can inspect the temporary auxiliary file.
- The full smoke suite checks the image probe against `servers.json` and requires an actual inspection or completion for every registered mode, including TexLab. Its log sample also checks compatibility with the earlier guest protocol.

## Finding uses in selected files

Rebuild the image, restart the bridge and pair again to enable **References in selected files**. Place the cursor on a name and use **Shift+F12** to list its uses or **F12** to follow a definition. A single definition opens directly. For Python, JavaScript, TypeScript, JSX and TSX projects these shortcuts keep using the browser analysis. The panel button explicitly queries the paired server for any supported language. Pairing alone sends no source files.

The bridge requests references only on demand. Java and C# compare compiler symbols and Python uses Pyright. The seven other project analyzers resolve candidate uses to a unique declaration in the selected snapshot, including active pinned dependencies. They skip ambiguous matches and stop with an error after 4,096 candidates. Other servers control their own indexing and may lack reference support. The editor accepts up to 128 locations in selected files, validates UTF-16 ranges, and derives previews from the local drafts. Edits and selection changes invalidate the list. Dynamic names and incomplete projects can leave uses undiscovered.

## Semantic rename in stored project files

Rebuild the image, restart the bridge and pair again. Select every affected source and header in **Local tools**. In the primary editor, use **F2**, enter the new identifier and choose **Preview rename**. Only this explicit request sends the active file and checked siblings. Expand the selected-file list to check coverage before applying. Changing the selection, switching the connection or editing the snapshot invalidates the plan. Applying the reviewed changes uses one undoable project transaction.

- Java and C# compare compiler symbols including overloads. PHP, Ruby, Julia, PowerShell, R, Lua and SQL use the OMI project index. C, C++, Go, Rust and Bash use their paired language servers. The five browser modes (Python, JS, TS, JSX and TSX) keep their existing project-wide F2 implementation.
- The guest accepts only literal, bounded identifier replacements inside the supplied buffers. It rejects resource operations, edits to vendor files, overlaps, ambiguous resolutions and plans larger than 128 edits. A second analysis of the proposed sources must find the same locations after accounting for length changes. The editor checks the ranges independently and constructs replacements from the typed name.
- This analysis can miss dynamic references, generated code and uses outside the selection. It can also reject safe changes, including names already used elsewhere in a selected source, mixed alias spellings and renames requiring file moves. Keep language-specific prefixes such as the dollar sign on PHP variables. Review the project before publishing.

## Scope

| Language | Execution | Bundled language server |
| --- | --- | --- |
| C | GCC C17 with selected C units and headers | clangd |
| C++ | G++ C++20 with selected .cpp, .cc and .c units compiled as C++ | clangd |
| Rust | rustc, edition 2021, local modules and standard library | rust-analyzer |
| Julia | Julia 1.10 with local includes and standard library | OMI Project LSP |
| Java | OpenJDK 17, selected Java sources, no annotation processing | OMI Project LSP + javac |
| C# | .NET 10, C# 14 via Roslyn, selected .cs files | OMI Project LSP + Roslyn |
| Go | Go 1.26, local packages and standard library, no cgo | gopls |
| PHP | PHP 8.2 CLI | OMI Project LSP |
| Ruby | Ruby 3.1, gems disabled | OMI Project LSP |
| Shell | Bash 5.2 without startup files | bash-language-server |
| PowerShell | PowerShell 7.6.11 for Linux without profiles | OMI Project LSP |
| JSX and TSX | Node.js 24, esbuild 0.28.2, React and React DOM 19.2.8 | typescript-language-server |
| Python | Existing in-browser engine | OMI Project LSP + Pyright |
| R, Lua and SQL | Existing in-browser engines | OMI Project LSP |
| JavaScript and TypeScript | Existing in-browser engines | typescript-language-server |

Use a source file with an appropriate extension as the entry point. The original Run locally action has no interactive stdin, package installation, arbitrary build commands, automatic result refresh or native debugging. The optional Isolated workspace adds bounded separate operations described below. It returns text from stdout and stderr. The program and its temporary files disappear with the container. Compiler and language server settings can differ.

## Entry files and selection

- For Java, open the file named after the entry class, for example `Main.java` for `demo.Main`. Include all required sources. Use a unique entry class name across packages. If multiple compiled classes match, execution stops.
- For C#, select the files for a single program with one entry point. Top-level statements and explicit Main methods work. Add explicit using directives or use fully qualified names. Studio does not invoke MSBuild, restore NuGet packages or load project build settings.
- For Go, open a source file in the main package. Select a root `go.mod` or use the default module name `studio` with Go 1.24 language semantics. For example, import `studio/calc` and select `calc/calc.go`. Studio builds the active directory. It stops if the active file is excluded by a build constraint or is a test file.
- PHP, Ruby, Bash and PowerShell start in the active script’s directory. Select each imported file. For example, `src/main.sh` can use `source ./calc.sh` when `src/calc.sh` is checked.
- JSX and TSX run in Node without a DOM. Use console output or React server rendering. For example, open `main.tsx` with the following code. The resulting markup is displayed as text. Transpilation skips type checking, which is available through the editor and LSP.

```tsx
import { renderToStaticMarkup } from "react-dom/server";
const Result = ({ value }: { value: number }) => <strong>{value}</strong>;
console.log(renderToStaticMarkup(<Result value={42} />));
```

The program's working directory for compiled languages and JSX/TSX is the selected project root. Other files on your device stay outside the container.

## OMI Project LSP

The image includes a local stdio language server for Java, C#, PHP, Ruby, PowerShell, Julia, Python, R, Lua and SQL. Rebuild the image and reconnect once to enable it. These language modes share a server implementation with a separate Tree-sitter grammar for each language. Python, R, Lua and SQL still run in the browser independently of pairing.

For example, open `main.ps1` with `Get-To` and select `calc.ps1` containing `function Get-Total { 42 }`. Enable **Use LSP on Ctrl+Space** and complete the command. Choose **Inspect at cursor** on the completed name to see its declaration and follow the link to `calc.ps1`.

Each request indexes the active buffer and selected files with matching extensions. It reads unsaved edits from the editor, ignores comments and strings as declaration sources, and reports syntax errors in the active file. Ambiguous names can have several definition links.

### Types at the cursor

- For Java and C#, javac and Roslyn analyze the selected compilation units and platform libraries. Inspect an inferred variable or an overloaded call to see its resolved type, follow the declaration and check the active file for errors. Member completion uses the receiver type. Inspection skips annotation processors, MSBuild, source generators and project package installation.
- For Python, Pyright follows imports through the selected .py and .pyw files and uses bundled type stubs. Keep module file names consistent with imports. No project configuration file is staged for Pyright. If the engine fails, the declaration index is still available.

### PHP, Ruby, PowerShell, Julia, R, Lua and SQL

The same project snapshot supplies types, completion details, definition links and diagnostics. Inspect a name to see its declared or inferred type. A vertical bar separates possible results, such as `number | string`. A question mark indicates insufficient information. Built-in library suggestions have no link to a project file.

| Language | Examples of supported analysis |
| --- | --- |
| PHP | Typed parameters, named arguments, arrow functions, promoted properties, associative arrays, null-safe access and return type warnings |
| Ruby | Inheritance, constructor arguments and attribute readers, hashes, array element types and map blocks |
| PowerShell | Typed and named parameters, casts, arrays, hashtables, PSCustomObject fields and string methods |
| Julia | Method selection, where parameters, parametric structs, numeric promotion and element types |
| R | Named and default arguments, vector coercion, list and data frame columns, indexed extraction |
| Lua | Selected module exports, nested tables, indexed elements, anonymous functions and multiple return values |
| SQL | Selected table schemas, joins, aliases, views, common table expressions, aggregates, casts and computed projections |

For example, select `calc.lua` containing the following module.

```lua
local M = {}
function M.pair(x) return x, tostring(x) end
return M
```

In another file, inspect `result` in the following code. The module supplies a number and a string in that order. Studio infers `string` for the second variable without loading the module into a Lua runtime.

```lua
local calc = require("calc")
local value, result = calc.pair(42)
```

A simple positive type test can narrow a variable within the tested branch. A new assignment invalidates that fact. Inspecting the active file also checks for supported argument, return, conversion and operator mismatches or ambiguous and missing SQL columns. These are advisory warnings. Select the relevant definitions and schemas first.

The analyzer tracks simple field assignments, constant keys and nested records. For example, after `row.score = 42` in Lua, `row[key]` can resolve to `number` if `key` holds `"score"`. Replacing the whole table discards earlier fields. For alternatives with different shapes, completion offers fields shared by all shapes and inspection combines the possible field types. SQL set expressions combine corresponding projected column types.

### Tracing dynamic import requests

Rebuild the image, restart the bridge and pair again. Open the entry file, select its dependencies in **Local tools** and choose **Run and trace imports**. Run only trusted source. The explicit `imports` action runs a temporary copy in a fresh container with the same network, filesystem and time limits as a normal run. The ordinary Run button and language services never start this action. The smoke check exercises all 19 modes and eight additional import forms.

The active file supplies the probe sites. Other checked files are available to the program. The guest records string arguments before the loader runs. For example, two calls with the same name at one site count twice even if a module is cached. An unvisited branch contributes nothing. A failed program can still report attempted imports. Select a row to highlight its expression or a file button to inspect a possible local match. The source and selection must still match the request. Samples are advisory and never authorize a load, change the static graph or enter published output.

| Modes | Supported examples |
| --- | --- |
| JavaScript, TypeScript, JSX, TSX | Dynamic `import()` and `require()` with Node.js and per-file esbuild transforms |
| Python | `importlib.import_module`, `__import__` with CPython |
| C, C++, Rust, Go | `dlopen` with C strings, Rust `dlopen` and `dlmopen` with `CString.as_ptr()`, Go `plugin.Open` including package aliases |
| Java, C# | `Class.forName`, `loadClass`, `Type.GetType`, string paths and `AssemblyName` objects, including named arguments |
| PHP, Ruby, Bash, PowerShell | Parenthesized includes, Ruby `require_relative` and `Kernel.load`, `source`, dot sourcing and `Import-Module -Name` with switches |
| Julia, R, Lua | `Base.include(module, path)`, `source(file=...)`, `sys.source`, `require`, `dofile`, `loadfile` |
| SQL | SQLite `ATTACH` expressions and attempted `load_extension` calls. Native extensions stay disabled. |

The browser's normal runners are unchanged. Compiler directives such as Rust `include!` and preprocessor includes remain static. The image does not install project packages. In particular Go plugins may fail to load in the offline toolchain. Instrumentation, shell scope, loader overrides and redirected streams can affect results. A program can imitate or suppress samples. The response carries site numbers, bounded names and counts, without a console transcript. It is limited to 64 sites, 512 UTF-16 units per expression, 255 per name, 64 site/name pairs, 256 samples and the existing 64 KiB output budget. Names can contain program data. Paths outside the project root beginning with a slash, URLs and unsupported characters are filtered.

#### Running the native import tests

For a developer machine with the toolchain already installed, `npm run test:native-imports` runs the 27 fixed examples directly in temporary directories. This is an explicit host test. Use a trusted checkout. It runs the editor’s argument selection, the guest and the response checks in sequence. The regular continuous suite checks argument selection without requiring all these tools.

Use Linux with glibc, Node.js 24, the root npm dependencies, Python 3, GCC, G++, Rust, Go 1.24 or newer, a JDK targeting Java 17, .NET SDK 10 with `DOTNET_ROOT` set, PHP, Ruby, Bash, PowerShell, Julia, Rscript and Lua 5.4. The Docker smoke check remains separate and also exercises the container boundary. Rebuild the image, restart the bridge and pair again after updating the guest.

### Measuring a runtime type

Rebuild the image, restart the bridge and pair again. Open **Local tools**, check the files the entry point needs, then place the cursor on the variable name on the left of a standalone assignment. Choose **Run and measure type**. Only this button starts an instrumented run. Typing, completion and **Inspect at cursor** never start one. **Stop** cancels the request.

Try the following in a Lua file. Put the cursor on `result`. The panel shows `number × 2` and `string × 1`. The program runs once and the probe reads the assigned variable after each visit. You can also measure the second name in the multi-file Lua example above.

```lua
for _, value in ipairs({1, "two", 3}) do
  local result = value
end
```

- PHP, Ruby, PowerShell, Julia, R and Lua run a temporary copy in a fresh container. Use a simple identifier. Nested assignments, property targets and arbitrary cursor expressions are unsupported. The label is the PHP debug type, Ruby class, .NET type name, Julia type name without parameters, first R class for objects or storage type otherwise, or Lua type. R and Lua use the image’s Rscript and Lua 5.4. Regular browser execution is unchanged.
- For SQL, place the cursor on a named output column or alias in the outer SELECT. The guest runs leading `-- omi:include` dependencies from selected files, then preceding statements and the target query in a fresh SQLite database. It counts INTEGER, REAL, NULL, TEXT and BLOB by column position. Use explicit columns instead of wildcards. Statements after the target do not run.
- Run only trusted programs. All checked files are available to the guest. The `types` pins below control static lookup. They do not install packages or change the runtime’s import rules. Programs must load their own dependencies.
- Measurements describe this execution path only. An unvisited assignment or empty query yields no samples. Instrumentation can affect behavior, especially if a program overrides built-ins or redirects stderr. Treat labels as untrusted program output. The editor receives the target, scope offsets, type names, counts and selected member names for completion. It does not receive sampled field values or the console transcript. Editing a source or changing the selection of files clears the displayed counts. Measurements never enter the manuscript or override static diagnostics.
- The panel marks partial results when a limit is reached (256 samples, 16 distinct types, bounded labels or 64 KiB of script stderr). Execution has the same 30-second limit as a normal run.

### Using a measurement for completion

After **Run and measure type**, keep automatic suggestions enabled and type on the next line in the same block. You can also use Ctrl+Space. The **Runtime** label shows the receiver and its observed types. In PowerShell, measure `$result` in `$result = Get-Date`, then type `$result.DayO`. Selecting `DayOfWeek` completes the property. Typing uses the editor's memory without a bridge request. Explicit LSP completion can still supply additional suggestions.

| Language | Examples of suggestions |
| --- | --- |
| PHP | Public instance properties and methods after `->` or `?->`, or `strlen($text)` for a string |
| Ruby | Public methods, including `upcase` on a string |
| PowerShell | Custom object properties and common DateTime, string, numeric and array members |
| Julia | Struct fields and calls such as `length(items)` for an array |
| R | Named fields after `$` and calls such as `nrow(rows)` for a data frame |
| Lua | Table keys after `.` and string methods after `:` |
| SQLite | Named column and type-specific calls such as `upper(title)` in a trailing ORDER BY clause before the statement terminator |

The probe considers up to 48 member names per sample. Keys and column names can themselves contain sensitive information. Only identifier-shaped names can become member suggestions. Members must occur in every sample, even across different shapes of the same type. Built-in operations must match every observed type. Empty, failed and truncated samples cannot seed suggestions. Rebuild and reconnect if the image only supports counts.

The active editor keeps at most eight measurements in memory. Hints apply after the assignment within the measured block, up to 4,096 characters away. A conservative check stops suggestions at potential reassignments and scope changes. Editing the assignment or earlier code, changing files, switching language or disconnecting clears affected hints. Use a fresh measurement after changing inputs or program logic. The suggestions describe the sampled execution and cannot predict every path.

### External types from selected sources

Rebuild the local tools image and pair again after updating Studio. For PHP, Ruby, PowerShell, Julia, R, Lua and SQL, supply the relevant library sources, declarations written in the source language or SQL schema files as project files. Use the same language ID as in the table below. Store the files under `vendor/<language>/<package>/<version>/` and pin a single exact version for each package in the `types` section of the root `omi.lock.json`. Existing `packages` and `python` sections can coexist with `types`.

For example, put the following in `omi.lock.json`.

```json
{"types":{"lua":{"stats":"2.0.0"}}}
```

Save the following as `vendor/lua/stats/2.0.0/init.lua`.

```lua
local function make(n) return {data={score=n}} end
local M={make=make}
return M
```

In `main.lua`, use the module in a nested expression.

```lua
local lib = require("stats")
local result = lib.make(4).data.score
```

In **Local tools**, check both the lock file and the matching source. The **External types** section lists active files, missing pins and excluded releases. Inspect `result` to see `number`, then inspect `score` to follow its declaration in `stats@2.0.0`. Selecting both releases of the same package still uses the pinned copy. A missing pin, invalid lock or absent release never activates an alternative vendor copy. To inspect an indirect dependency, pin it too and select its files. The active buffer itself always remains available.

| Language ID | Example of a supported external reference |
| --- | --- |
| `php` | `use function Acme\score as calc` with package `Acme` |
| `ruby` | `Stats.score(2)` with module `Stats` |
| `powershell` | `Stats\Get-Score 3` with package `Stats` |
| `julia` | `import Stats as S` followed by `S.score(2)` |
| `r` | `stats::score(3)` |
| `lua` | `require("stats")` with a selected `stats.lua` or `init.lua` |
| `sql` | `SELECT s.score FROM stats.scores s` with table definitions in package `stats` |

The lock is limited to 16,384 characters and 128 pins per language. Use a short package identifier matching the namespace or module and a three-part numeric version. The lock selects source copies for inspection only. Studio does not fetch packages, load binary extensions, invoke package managers or install these dependencies for execution. Ordinary project files remain available through the existing file selection.

The analysis is bounded and covers common language constructs. Runtime-generated members, missing dependency declarations, complex control flow, implicit conversions and dynamic dispatch can leave types unknown or produce inaccurate suggestions. SQL inspection uses selected source declarations without connecting to a database. The SQL grammar can differ from SQLite and the R grammar recognizes constructs outside Studio's executable subset.

Indexing stops at 500,000 syntax nodes or 16,384 symbols per request. Output is limited to 128 completion items, 128 references, 32 links to definitions and 64 diagnostics. Each new lookup starts a clean process. The existing servers for the other nine modes keep their own analysis rules.

To run the project server tests without Docker, install Node.js 24, JDK 17 and the .NET 10 SDK. Put their executables on PATH and set DOTNET_ROOT to the SDK installation root containing the sdk and packs directories. Run these commands from the repository root. The pretest step builds the two trusted analyzers.

```sh
npm ci --prefix scripts/code-tools/project-lsp --ignore-scripts
npm test --prefix scripts/code-tools/project-lsp
```

Set `OMI_NATIVE_TYPE_TESTS=1` for the additional runtime tests with the fixed fixtures on a development machine that has `php`, `ruby`, `pwsh`, `julia`, `Rscript` and `lua5.4` on PATH. The SQLite tests and probe validation run by default. The Docker smoke check always exercises all seven engines.

## Boundaries

Keep the pairing key private. Anyone with the key and local access can submit jobs while the bridge is running. Run code you trust. Containers share the Docker host's kernel and are not a guarantee against malicious programs. Use a current Docker installation, preferably rootless.

The bridge accepts up to two concurrent one-shot jobs. Each uses the pinned local image ID with networking disabled, no host directory mount, a read-only root, temporary work and scratch space, a non-root user, dropped capabilities, 2 CPUs, 1 GiB memory and 128 processes. Allow 30 seconds for compilation and execution and 45 seconds for a language request. One-shot command output is capped at 64 KiB. Select up to 256 files, 256 KiB each, 4 MiB total, within the editor's path and request limits. Hidden paths and traversal are rejected. The interactive terminal sends its initial selection and subsequent terminal input as described above.

## Add or replace a language server

Install a trusted stdio LSP server in the Dockerfile before the USER instruction. Register its executable and fixed arguments under an existing Studio language ID in `servers.json`. The value `"project"` selects the bundled project server for supported languages. An explicit command replaces the entire bundled analysis for that language, including any compiler or Pyright integration.

Rebuild, restart and pair again. The server must support UTF-16 positions. Studio opens a fresh workspace for each request and only accepts plain completion text, hover text, selected-file locations and diagnostics. Studio ignores commands and workspace edits. Adding a server does not enable execution for that language.

## LaTeX projects and linked manuscripts

Rebuild the image, restart the bridge and pair again using the steps above. The smoke suite also checks TexLab navigation and multi-file PDF generation with pdfLaTeX, XeLaTeX and LuaLaTeX. The browser editor and the linked manuscript preview work without pairing.

Choose the main `.tex` file and select the needed `.tex`, `.bib`, `.cls`, `.sty`, `.bst`, `.tikz`, `.csv` or `.dat` files. The project panel can attach up to 32 PNG, JPEG or PDF figures (3 MiB combined) by basename for this session. They are separate from saved project sources. Check the displayed inputs before compiling. Only compile trusted material. The tools run TeX in the same disposable offline container as other code tools with shell escape disabled. LuaLaTeX can execute Lua inside that container. There is no package installation at compile time.

The guest runs two passes and a third when indicated, choosing Biber for a generated `.bcf` or BibTeX for bibliography data in the main auxiliary file. Project build scripts are ignored. The bridge allows 45 seconds for the job. The existing text limits apply (256 files, 256 KiB per file, 4 MiB total). The serialized request including base64 figures must fit in 6 MiB. PDF output is limited to 6 MiB. SyncTeX provides approximate page and source line navigation for selected inputs. Rebuild after edits to refresh the PDF.

In **Workspace → LaTeX source** the editable projection covers the active manuscript editor. It has a fixed preamble and preserves unsupported nodes in the original document. Protected block placeholders are omitted from the compiled PDF. Use a LaTeX project to retain arbitrary source files and custom macros.

### Manuscript round trips

**Save file** writes a linked draft with a comment identifying its base projection. Use **Open .tex or ZIP** in the same manuscript to review external edits. The editor checks the linked source and manuscript identity and refuses to apply a stale draft.

**Save private .omi.tex** requires a titled manuscript with the current source edits applied. It adds a checksum-protected native OMI container after `\end{document}`. Use the normal document picker to recover an unchanged archive. Use the linked editor to review external changes against the matching base. If the base differs, extract the original OMI package first. The archive is unencrypted and can contain private notes, other studies, complete history and binary assets. Share only with trusted recipients. The `PRIVATE-manuscript.omi.tex` archive is rejected by generic source opening, GitHub source exchange and local tool requests, including when renamed. The linked editor keeps this archive out of language server requests and PDF jobs. Including local PNG, JPEG and single-page PDF renditions of visible SVG drawings in PDF jobs requires a separate opt-in.

**Open .tex or ZIP** also accepts ordinary UTF-8 input up to 2 MiB. Applying an import adds supported blocks and a publication-hidden source block. **Stored .tex** saves that source, including its original line endings and BOM. **Updated .tex** substitutes only changed mapped blocks. An edit within such a block can normalize formatting and whitespace in that block. Direct edits to the stored copy or ambiguous changes to the mapped block sequence can prevent regeneration. Unknown macros and their surrounding paragraphs may stay entirely in the stored source. For a project, select the related sources together.

### Static interpretation of ordinary LaTeX input

The manuscript importer runs in the browser without a paired service. It resolves top-level declarations in source order, including simple `\def` and `\gdef` parameters, LaTeX command and environment definitions, theorem titles, math operators and the `m`, `s`, `o` and `O{default}` subset of document command and environment signatures. It can select branches based on the presence of a star or optional argument. It does not execute TeX, evaluate arbitrary conditionals or fetch packages.

The preview shows expansion counts and up to 100 source-only diagnostics. Supported projections include nested quotes and lists, inline and aligned math, theorem-like blocks as titled quotes and rectangular `tabular` data with basic alignment, booktabs headers, text emphasis and valid row or column spans. Numbering, labels and layout directives can remain in the original file. Other export formats may present inline math as plain text.

For example, after `\newcommand{\writer}[1]{\textbf{#1}}`, editing the bold name Anna to Judit can change `\writer{Anna}` to `\writer{Judit}` in **Updated .tex**. The importer tries literal edits and replays the derived block against its definitions. A mismatch or ambiguous mapping can prevent export. Use **Stored .tex** to recover the original. Edits to generated wording, formatting, table geometry and conflicting copies of repeated arguments may require changing the source directly.

Static processing has limits of 1,024 declaration attempts, 24 levels of expansion, 16,000 expansion steps and a cumulative work budget of 8,388,608 UTF-16 code units. A limit can leave part or all of a file in the stored source. Only compile trusted material separately.

### Multi-file manuscript import

Choose multiple sibling files or one ZIP under **Workspace → LaTeX source → Open .tex or ZIP**. A ZIP retains subdirectories. Choose the root document with **Main file** and use **Source** to inspect individual files. Selecting a diagnostic opens the originating file and highlights the referenced line. Review the entire list before applying. All listed sources, including unreferenced files, are retained as publication-hidden code blocks and can contain private text.

The importer walks top-level `\input`, `\include`, `\includeonly`, `\usepackage`, `\RequirePackage`, `\documentclass` and `\LoadClass` in source order. Static macros can supply paths. Resolution starts at the root document's directory and only uses selected sources. Local classes and packages contribute declarations. Cycles, missing files and unresolved paths are reported. Inline splices can become separate paragraphs. Constructs split across files, package options and dynamic TeX may remain unresolved.

The stored and updated linked source exports require confirmation and use `PRIVATE-original` or `PRIVATE-updated` filenames, for both `.tex` and `.zip`. **Stored .zip** preserves the original selected source text and paths. **Updated .zip** checks file identities, content digests and mapped blocks, compares repeated uses of a file and reinterprets the edited project. A conflict prevents automatic writeback. Neither action writes to the original files. The ZIP is rebuilt with the UTF-8 `.tex`, `.sty`, `.cls`, `.def`, `.ltx` and `.bib` sources and the attached files. Paths and unchanged file bytes survive. ZIP timestamps and compression may change.

Limits are 128 sources, 2 MiB of source bytes, 24 active files and 512 file visits. ZIP input is limited to 16 MiB, 512 entries and 32 MiB declared expanded size, subject to the reader's per-entry limits. Use STORE or DEFLATE without encryption or ZIP64. The browser does not need a bridge for import or writeback.

### Runtime macro observations and attachments

Rebuild the local tool image, restart the bridge and pair again. Import, storage, attachment replacement and ZIP export work offline without the guest. The new guest advertises `latexMeasurements`. In the import preview, open **Runtime macros**, review the names and the file list and select additional inputs explicitly. Pairing sends only the probe. Only compile trusted material. The current bridge limits apply, including 256 KiB per source, 6 MiB per serialized request and 32 selected binary or data files totalling at most 3 MiB. Only the LaTeX response can reach 9 MiB (including the encoded PDF and metadata); other responses retain the 512 KiB limit. The compiler accepts nested PNG, JPEG, PDF, TTF, OTF, CSV, TSV, DAT and TXT attachments with restricted paths. Other payloads remain in the ZIP.

**Compile PDF** uses uninstrumented source. **Compile and measure** brackets each selected call in a temporary copy with a pair of unique, balanced PDF markers. The call stays in its original scope and occurs once per normal execution. The compiler still runs two or three passes. Markers can affect spacing, layout and lookahead. Studio reads the visible text between matching markers in the final PDF with PDF.js. It ignores log samples. Existing guests with `latexMeasurements` can handle this request. Compilation still requires explicit confirmation.

The browser considers up to 32 selected macro names and 64 calls at the top level or inside common inline formatting commands such as `\textbf` and `\textit`. It skips comments, verbatim text, conditional branches and other grouped arguments and keeps only unambiguous plain text of up to 512 characters per site. It escapes values before interpretation. Measured values are snapshots and retain their original calls on ZIP export. You can edit the surrounding prose in paragraphs whose values occur uniquely in order. Studio checks the command and formatting structure, updates source offsets and replays the project before writing the ZIP. Ambiguous changes are rejected. Edit measured values in source and measure again. The scanner follows wrapper definitions and uses known signatures. Cross-page, empty and conflicting readings are skipped. Unusual argument delimiters, font mappings, hyphenation, layout and nondeterminism can defeat observation. Only text is captured. Counters, auxiliary writes and graphics remain TeX operations. Review the results before applying. Values included in manuscript text may be published.

Attachments are capped at 128 files and 12 MiB total. They are stored as checked binary data on the publication-hidden source node. Even unused attachments and their replacements can be included in the private OMI document. **Stored .zip** recovers the import as applied. **Updated .zip** includes replacements and matching changes to mapped images. Shared pictures must agree. The editor supports simple figures, captions, literal graphics directories, PNG, JPEG, GIF, WebP and SVG accepted by the Studio vector checks. Unsupported figures remain files. Font previews use a temporary browser font face. The **Manuscript and pictures** export builds a separate visible-source package with PNG, JPEG and one-page PDF renditions of SVG artwork, without protected blocks, other PDF pages, project-only attachments or history.

### PDF figure round trips

The import preview decodes up to 32 referenced PDF pages locally, honoring copy restrictions. The native image is either a checked vector drawing or a PNG rendition of the entire page. The comparison is heuristic. The ZIP retains the original PDF and graphicx options. After applying, open **Attachments** and select a PDF to change a specific occurrence or replace the entire file. A missing page prevents a partial replacement. Updated ZIP writes edited pictures into separate one-page PDFs, retargets the affected uses and replays the source mapping. The local writer supports SVG shapes, quadratic and cubic paths, dashes, independent fill and stroke alpha, single-shape clipping and opaque linear and radial gradients in user space. Elliptical arcs use cubic segments spanning at most 45 degrees. Group compositing, masks, stylesheets and other unsupported effects use the existing fallback. For unsupported SVG effects or edited bitmaps the export asks before rasterizing to RGB with a soft mask where needed. Check print fidelity separately.

Run the optional trusted host regression with Node 24, dependencies installed and all three TeX engines on PATH. It invokes the guest directly without Docker, exercises counters, labels, conditionals and wrappers and includes a newly generated PDF in each build.

```sh
OMI_NATIVE_LATEX_TESTS=1 node --test --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs tests/latex-native.test.ts
```

## Isolated development workspace (first increment)

After rebuilding the image and reconnecting, expand **Local tools → Isolated
workspace**. The source-free probe advertises `workspaceTools`; older images
cannot receive these new operations. The existing immutable image binding,
loopback origin/key check, size limits, no network/host mounts, non-root UID,
process/memory limits, cancellation and disposable job directory still apply.
Only selected project buffers are sent; no source is uploaded to an OMI server.
Only run trusted commands and dependencies: container isolation is not a
guarantee that arbitrary code is safe.

- **Offline npm packages:** add a root `package.json` with exact numeric
  versions in `dependencies`. Add each dependency's text sources and
  `package.json` under `vendor/npm/<name>/<version>/` (scoped names use
  `vendor/npm/@scope/name/version/`). Select all relevant files. The dependency
  check resolves transitive pins and blocks missing/mismatched sources,
  conflicting versions, ranges, unsupported optional/peer dependencies, and
  native artifacts. Staging copies reviewed sources into the guest's
  `node_modules`; no registry, archive extraction, install hook, automatic
  download or permanent host install is supported. Existing OMI type pins are
  unchanged. This first increment covers source-only npm packages, not every
  language's package manager.
- **Command terminal:** enter a shell command, explicitly execute it, and
  inspect text output or stop the job. It is an offline, one-shot Bash guest
  with a fresh container for each request. Use **Interactive terminal** to keep a shell open.
  Check the package staging option to make local npm dependencies available.
- **Build/run tasks:** select an `omi.tasks.json` buffer, for example:

  ```json
  {"version":1,"tasks":[{"id":"build","packages":true,"commands":["node main.cjs > answer.txt","cat answer.txt"]}]}
  ```

  Review the commands and explicitly run a selected task. Commands execute
  sequentially in one container; the first failure stops the sequence.
  Changes persist only for that job; build artifacts are not exported or
  applied to the manuscript. A task may invoke toolchains installed in the
  image (for example GCC, Node or Python).
- **Python DAP snapshots** remain available for older pairings and SSH
  previews. They capture a single breakpoint and zero to five step-overs.
  For interactive control use the [local debugger](#interactive-debugging-in-all-runnable-modes).
- **Project LSP diagnostics:** manually check selected files or explicitly
  enable refresh after editing (debounced). Closing the workspace or changing
  the file selection revokes automatic refresh; edits abort stale requests.
  The OMI project LSP reports syntax and supported semantic findings for all
  opened matching buffers; external servers' asynchronous push diagnostics
  are collected with a deadline. Unsupported files, missing notifications and
  truncated findings remain marked partial rather than clean. Each refresh
  uses a fresh snapshot in a disposable guest, not a persistent LSP process.

The real container regression suite covers staged packages, sequential tasks,
disposable terminal state, a debugpy breakpoint and step, and sibling
diagnostics. Local unit tests exercise the broker, task and dependency
validation, failure handling and the optional real debugpy fixture. The
browser tests exercise capability negotiation and explicit opt-in.

## Larger projects, version recovery, extensions, remote work and notebooks

These capabilities extend the first isolated workspace increment without
expanding the host privileges or silently increasing execution budgets.

### Large project navigation

The project source selector and Local tools file-selection list now provide
path search and pages of 80 entries. A selection survives filtering and page
changes; selecting a whole visible page is permitted only when the combined
selection fits the existing guest request bounds. Use the clear-selection
action to start a new scope. The 256-file/4 MiB guest analysis and execution
limits remain in force; this is scalable navigation, not unbounded whole-
repository indexing or execution.

### GitHub historical source recovery

In the existing GitHub review dialog, fetch a selected file's history, then
choose **Preview revision** for a listed commit. Studio resolves the file
through the immutable commit tree, rejects symlinks/executable files and reads
only the exact historical blob. Compare the stored version with the local
source, confirm, then apply locally in one undoable transaction. Current
branch and local document checks are repeated before applying. Existing code
block identity, hidden flag and linked-result invalidation stay intact.
The operation neither changes the GitHub branch nor pushes a commit. Review
and explicitly commit the newly restored source separately if desired.

### Declarative developer extension SDK (v1)

Add an explicitly selected `extensions/<id>/omi.extension.json` source:

```json
{
  "apiVersion": 1,
  "id": "research-tools",
  "title": "Research tasks",
  "version": "1.0.0",
  "tasks": [
    {"id": "check", "commands": ["python3 analysis.py"], "packages": false}
  ]
}
```

Open **Local tools → Isolated workspace → Developer extensions**. The SDK
allows versioned, namespaced task contributions, not arbitrary editor
JavaScript, lifecycle hooks, third-party network access or automatic activation.
Studio and the guest validate the manifest independently. Select the
contribution and review the command list before running. The selected files
and existing guest execution limits apply. Unknown fields or duplicate IDs
fail closed. No extension marketplace or VS Code extension compatibility is
implemented in this increment.

### User-operated SSH remote workstation

For a trusted remote Linux workstation under your control, build the code
tools image and start the bridge **on that workstation** with the correct
Studio origin and explicit SSH mode:

```sh
docker build -t omi-code-tools:1 scripts/code-tools
node scripts/code-tools/bridge.mjs https://studio.openmanuscript.org --ssh-tunnel
```

Run the following command separately on the client device; replace
`user@host` with your own SSH login (verify the host key using your usual SSH
workflow). The bridge must remain bound to loopback; never expose its port on
the network.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:39761:127.0.0.1:39761 user@host
```

Choose **Remote workstation (your SSH tunnel)** in Local tools and enter the
bridge's temporary pairing key. The probe must advertise SSH mode; normal
pairing rejects a remote probe and vice versa. The bridge denies ordinary
published-result runs and LaTeX builds in SSH mode; use the explicit
preview-only task, one-shot terminal, extension, debugger snapshot, notebook and diagnostics
operations. Selected buffers go to the trusted remote machine, not through an
OMI server. Pairing is not remote machine attestation; the SSH client handles
authentication and host verification. No SSH credentials are stored in Studio.
Disconnect and deliberately close the SSH tunnel after use. This is not a
general remote filesystem mount or long-lived development server.

### Jupyter notebook exchange and kernel execution

The Python Workbook imports and exports format-4 `.ipynb` notebooks. Import
first presents the converted Python percent-cell draft for review; applying
it is undoable. Code, Markdown and raw cells are retained using code/comment
boundaries. Ambiguous percent markers are rejected. Stored execution outputs,
arbitrary metadata and rich attachments are not transferred or trusted.
Export produces a clean Python notebook; it is not a lossless conversion of
every Jupyter metadata field.

To use an actual Jupyter kernel, open a Python `.ipynb` source (JSON file
type), pair the local or trusted SSH guest, select dependencies, and use
**Run notebook with Jupyter kernel** in Isolated workspace. The installed
Python kernel is started once for the selected notebook and executes its
code cells sequentially, sharing state between them; Markdown and raw cells
are skipped. The guest uses private Unix-domain IPC rather than publishing
a kernel port. Only bounded plain-text output is shown, stored outputs are
ignored, and execution stops on error or deadline. No arbitrary kernel
selection or URL, interactive stdin, persistent kernel session or rich HTML
rendering is supported. The container and kernel are disposable.

The pure notebook input contract runs before image build; the Docker
regression checks a real Python Jupyter kernel with state shared across
cells, no execution of Markdown, and the extension task dispatch.

### Living development documentation

In a local editable Project, open **Development documentation** from the Project
sources toolbar. Markdown source files and the versioned
`omi.documentation.json` manifest live in the same OMI Project and use the
same source editor, undo history, native .omi persistence and reviewed GitHub
source exchange. Keep the manifest and Markdown with the corresponding source
files. The GitHub interface still commits one selected repository folder at a
time; the private whole-project backup and local release archive cover a whole
project. Nothing uploads or releases automatically.

- Create or import Markdown. Link it to an entire source module or an unambiguous
  declaration (syntax-backed or explicitly lexical, depending on language). Links use paths and qualified
  declaration names rather than transient line numbers. Open either endpoint
  from the link list. Both reviewed text hashes are stored. Any change to either
  file requires explicit re-review; a renamed/missing file or ambiguous
  declaration is not silently rebound.
- Generate `omi-api.md` on demand. It is an index of parsed declarations with
  source locations, signatures, declared parameters/return types, visibility,
  documentation comments/tags and per-file digests. The
  old and proposed generated file are shown before replacement. Partial parses
  fail closed.
- Explicitly run ordinary `.test.json` cases and executable Markdown
  examples. A top-level fenced block labelled `javascript omi-test`,
  `typescript omi-test`, `python omi-test`, `lua omi-test`,
  `sql omi-test` or `r omi-test` must be immediately followed by an
  `omi-output` fence (blank lines allowed). Ordinary code fences, nested
  blocks and HTML comments are not executed. The virtual entry is beside the
  Markdown file and can import the project modules. Each example uses a fresh
  bounded local worker. The existing project limits apply; at most 32 Markdown
  examples in addition to the existing test-suite limit.

      ```javascript omi-test
      console.log(6 * 7)
      ```
      ```omi-output
      42
      ```

- The exact test-input snapshot includes Markdown and source files, excluding
  generated documentation metadata, the API index, report and release
  descriptor. Results can be persisted as `omi-test-report.md` after review
  or inserted as a semantic table with its snapshot digest in the manuscript.
  These are historical local evidence, not signed attestations or live tests.
  A new session must rerun tests before release. Project/owner changes abort a
  pending run; saved Markdown is never executed on import.
- Prepare a versioned local release candidate containing source and
  documentation, current test evidence and `omi-release.json` with SHA-256
  hashes of each packaged file. Requires at least one current reviewed link,
  all defined tests/examples passing on the exact current snapshot, and a fresh
  generated API index if one exists. Review the file list and confirm before
  downloading the ZIP. Private LaTeX recovery sources, duplicate or unsafe paths
  and path collisions are rejected. The archive is not a compiled installer,
  Git tag, published GitHub release or OJS/OMP publication; publishing remains
  an explicit subsequent action. The existing native GitHub workflow can
  review Markdown and manifest changes together within one folder.

#### Native paragraphs and multilingual API documentation

Choose **Native manuscript paragraph** in the documentation panel to bind a
top-level, nonempty paragraph to a module or unique declaration. The native
OMI block ID is the stable endpoint, not its position. Both source and inline
semantic content hashes are recorded; moving the paragraph does not stale the
link, but editing its content or marks does. Duplicate/deleted IDs and
missing/ambiguous declarations are refused instead of rebound. Navigate from
the link to the native paragraph or code editor. The existing hidden manifest
is backward-compatible with Markdown-only links. Test snapshots include the
linked native paragraphs. A release contains their selected rich inline
content and hashes in `omi-manuscript-paragraphs.json`; this is not a full
manuscript, note/asset bundle or OMI recovery archive. The remote release path
requires a private repository if this file is present.

The API analyzer recognizes all current editor modes. Python, JS/TS/JSX/TSX,
C/C++, Java, Go, Rust and PHP use bundled syntax grammars; C#, Julia, Lua,
PowerShell, R, Ruby, shell, SQL and LaTeX use token-aware declaration rules.
HTML/XML/CSS/JSON/YAML are structural indices; Markdown and text are prose
rather than program APIs. The generated index includes coverage classification,
source positions, static signatures, explicit parameter/return information,
visibility where detectable, documentation comments and documentation tags.
Unresolved runtime-generated symbols, conditional compilation, complex
macros, dynamic metaprogramming, inherited/external API contracts and lexical
scope/overload resolution are not asserted complete. A syntax error or
analysis budget truncation blocks generation; lexical coverage is always
identified rather than presented as fully semantic. No source is evaluated
to discover declarations.

#### Coordinated remote GitHub release

After preparing a current local release snapshot and reviewing its contents,
choose an existing GitHub repository. A session-only personal access token
with repository Contents write permission is required for the draft and
publication. The Studio verifies identity and visibility, checks that
`omi-v<version>` is unused, validates every path and SHA-256 descriptor, then
creates a standalone root Git commit containing exactly the reviewed files
(no existing repository content is copied). It reads the recursive tree
back and verifies every Git blob hash before creating a draft release.
No branch is created, changed or merged. Existing tags/releases are never
overwritten. The GitHub-generated source archive for the tag contains that
exact tree, not a compiled binary or the full branch history.

Publication has a separate explicit confirmation: the Studio revalidates the
repository, draft and tag, creates the exact lightweight tag if missing,
and publishes the draft. It verifies the tag after publication. A failed
or interrupted operation may leave a draft, tag or unattached Git objects;
inspect the repository before retrying. No automatic retries or cleanup of
remote objects, no automatic GitHub workflow trigger beyond normal release/tag
events, and no store/OJS/OMP publication. Public repositories cannot receive
native paragraph bundles. The remote flow is optional; the local ZIP remains
available. Local editable projects only; no automatic prose rewriting,
remote test execution or background synchronization. Preparing a new snapshot, even at the same version, clears the previous destination, credential and release approval and aborts its in-flight request. Inspect any previously created remote draft or tag before starting again; remote objects are not automatically deleted.

#### Semantic API inspection

The documentation panel has three independent sources of information.

* The offline index follows project paths, JS/TS and Python pins, explicit named
  aliases and re-exports, computed imports and the seven supported type-package
  locks. Projected names point to their creation sites. Examples include computed
  properties, reflective setters, simple C token pasting and single-identifier
  Rust macros. Conditional names, opaque expansion, missing modules, conflicting
  copies and unresolved lookups stay visible. A module match alone proves
  neither public visibility nor runtime dispatch.
* Browser inspection uses the existing TypeScript service, Python and web/TeX
  symbol workers or language-specific signature candidates. Paired inspection
  uses the advertised LSP for the selected language. Select an identifier, a
  group of up to 64 declaration locations, or every declaration in the selected
  files. Each request puts the queried file first. Analysis never falls back
  to execution.
* Explicit run controls use fresh bounded WASM guests to sample members of a
  module-level identifier in JS, TS, Python and Lua. A paired local tool can
  sample imports in 19 modes and variable types in the seven observation modes.
  Guest output is untrusted. Member reports retain only bounded identifier/type
  pairs. LSP text can include comments or literals and needs review.

The optional reviewed Markdown observations file records the input selection
and tool identity when paired. Its source digest covers all non-generated
project inputs. Editing the report or changing inputs invalidates it for
coordinated release. These checks detect stale files, not malicious forgery.
They do not certify every possible execution, macro expansion or installed
dependency. The size limit is 256 KiB and 1024 rows per report.
