import type { CodeLanguage } from '../../../model/codeFiles';

// A small offline catalog. These snippets only depend on the language's
// standard library. The same ambiguity checks apply to project exports.
export type Candidate = { name: string; statement: string; replacement?: string; scope?: string };
function entries(names: string, statement: string, prefix = ''): Candidate[] {
  return names.split(' ').map(name => ({ name, statement: statement.replace('{}', name), replacement: prefix + name }));
}

export const standardImports: Partial<Record<CodeLanguage, Candidate[]>> = {
  c: [
    ...entries('printf fprintf snprintf scanf puts fopen fclose FILE', '#include <stdio.h>'),
    ...entries('malloc calloc realloc free exit qsort', '#include <stdlib.h>'),
    ...entries('strlen strcmp strcpy memcpy memset', '#include <string.h>'),
  ],
  cpp: [
    ...entries('cout cin cerr endl', '#include <iostream>', 'std::'),
    ...entries('vector string map set array deque optional unordered_map', '#include <{}>', 'std::'),
    ...entries('sort find reverse min max', '#include <algorithm>', 'std::'),
  ],
  java: entries('Arrays ArrayList HashMap HashSet List Map Set Collections Scanner Optional', 'import java.util.{};'),
  csharp: [
    ...entries('Console DateTime Math Guid Exception', 'using System;'),
    ...entries('List Dictionary HashSet Queue Stack', 'using System.Collections.Generic;'),
  ],
  rust: entries('HashMap HashSet BTreeMap BTreeSet VecDeque', 'use std::collections::{};'),
  go: entries('fmt os strings strconv math time sort bytes errors', 'import "{}"'),
};
