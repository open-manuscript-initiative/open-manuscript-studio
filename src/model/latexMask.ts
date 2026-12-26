export function maskTex(source: string) {
  // Retain offsets in UTF-16. A doubled slash is a command, so the next
  // percent still introduces a comment.
  return source.replace(/\\begin\{(verbatim\*?|lstlisting|minted)\}[\s\S]*?(?:\\end\{\1\}|$)|\\verb\*?([^\sA-Za-z])[^\n]*?(?:\2|(?=\n|$))|\\[\\%{}]|%[^\n]*/g,
    text => text.replace(/[^\n]/g, ' '));
}
