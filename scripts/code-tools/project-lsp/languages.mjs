// The keys are Studio language IDs and the suffixes select sibling documents.
// The active document always uses its explicit language, even before a rename.
export const extensions = {
  java: ['java'], csharp: ['cs'], php: ['php'], ruby: ['rb'], powershell: ['ps1', 'psm1'],
  julia: ['jl'], python: ['py', 'pyw'], r: ['r'], lua: ['lua'], sql: ['sql'],
};

const field = (node, key) => node?.childForFieldName(key);
const first = node => node?.firstNamedChild;
const named = node => field(node, 'name');
const typeDeclarations = new Set(['class_declaration', 'interface_declaration', 'enum_declaration',
  'record_declaration', 'struct_declaration', 'class_definition', 'class', 'module_definition']);
const functions = new Set(['function_definition', 'method_declaration', 'function_declaration',
  'local_function_statement', 'method', 'singleton_method', 'constructor_declaration']);
const variables = new Set(['variable_declarator', 'property_declaration', 'formal_parameter',
  'parameter', 'simple_parameter', 'column_definition', 'enum_member_declaration']);

function symbol(name, kind, end = name?.endIndex, owner) {
  if (!name || name.isMissing || name.endIndex - name.startIndex > 128) return;
  return { name, kind, end, owner };
}

// Only declaration nodes introduce candidates. Never scan arbitrary source
// lines for identifiers or interpret import paths as additional files.
export function declaration(id, node) {
  const type = node.type;
  if (typeDeclarations.has(type) || (id === 'ruby' && type === 'module')) {
    return symbol(named(node), 'type');
  }
  if (id === 'julia') {
    if (type === 'identifier' && node.parent?.type === 'argument_list') {
      const parent = node.parent.parent?.parent;
      if (parent?.type === 'signature' || (parent?.type === 'assignment' && first(parent)?.id === node.parent.parent?.id))
        return symbol(node, 'variable');
    }
    if (type === 'struct_definition') {
      const head = first(first(node));
      return symbol(head?.type === 'parametrized_type_expression' ? first(head) : head, 'type');
    }
    if (type === 'named_argument' && node.parent?.type === 'argument_list' &&
        ['assignment', 'signature', 'where_expression'].includes(node.parent.parent?.parent?.type)) return symbol(first(node), 'variable');
    const lhs = first(node);
    if (type === 'typed_expression' && ['struct_definition', 'argument_list'].includes(node.parent?.type) &&
        first(node)?.type === 'identifier') return symbol(first(node), 'variable', node.endIndex);
    if (type === 'function_definition' || type === 'assignment') {
      const head = type === 'function_definition' ? first(lhs) : lhs;
      const signature = head?.type === 'where_expression' ? first(head) : head;
      const target = signature?.type === 'typed_expression' ? first(signature) : signature;
      if (target?.type === 'call_expression') return symbol(first(target), 'function', signature.endIndex);
      if (target?.type === 'identifier') return symbol(target, 'variable', signature.endIndex);
    }
    return;
  }
  if (id === 'r' && type === 'function_definition') return; // bound by the surrounding assignment
  if (id === 'r' && type === 'binary_operator') {
    const lhs = field(node, 'lhs'), rhs = field(node, 'rhs');
    if (lhs?.type !== 'identifier' || !rhs || !['<-', '=', '<<-'].includes(node.child(1)?.type)) return;
    return rhs.type === 'function_definition' ? symbol(lhs, 'function', field(rhs, 'parameters')?.endIndex)
      : symbol(lhs, 'variable');
  }
  if (id === 'powershell') {
    if (type === 'function_statement') return symbol(first(node), 'function', node.namedChild(1)?.type === 'function_parameter_declaration'
      ? node.namedChild(1).endIndex : first(node)?.endIndex);
    if (type === 'script_parameter') return symbol(node.namedChildren.find(c => c.type === 'variable'), 'variable');
    if (type === 'assignment_expression') {
      let lhs = first(node);
      while (lhs?.namedChildCount === 1) lhs = first(lhs);
      if (lhs?.type === 'cast_expression') lhs = lhs.lastNamedChild?.lastNamedChild;
      if (lhs?.type === 'variable') return symbol(lhs, 'variable');
    }
    return;
  }
  if (id === 'php' && type === 'property_promotion_parameter') return symbol(first(named(node)), 'variable');
  if (id === 'php' && type === 'assignment_expression' && field(node, 'right')?.type === 'arrow_function')
    return symbol(field(node, 'left'), 'function', field(field(node, 'right'), 'parameters')?.endIndex);
  if (id === 'ruby' && type === 'optional_parameter') return symbol(named(node), 'variable');
  if (id === 'lua' && type === 'assignment_statement' && first(node.lastNamedChild)?.type === 'function_definition')
    return symbol(first(first(node)), 'function', field(first(node.lastNamedChild), 'parameters')?.endIndex);
  if (id === 'lua' && type === 'identifier' && node.parent?.type === 'variable_list' &&
      first(node.parent.parent?.lastNamedChild)?.type === 'function_definition') return;
  if (id === 'php' && type === 'property_element') return symbol(first(named(node)), 'variable');
  if (id === 'lua' && type === 'field' && named(node)) {
    const assignment = node.parent?.parent?.parent;
    if (assignment?.type === 'assignment_statement') return symbol(named(node), 'variable', undefined, first(first(assignment))?.text);
  }
  if (id === 'r' && type === 'argument' && named(node)) {
    const call = node.parent?.parent;
    if (['data.frame', 'list'].includes(field(call, 'function')?.text)) {
      const owner = field(call.parent, 'lhs');
      if (owner?.type === 'identifier') return symbol(named(node), 'variable', undefined, owner.text);
    }
  }
  if (id === 'sql' && ['create_table', 'create_view', 'create_function'].includes(type)) {
    const ref = node.namedChildren.find(n => n.type === 'object_reference');
    return symbol(named(ref), 'type');
  }
  if (functions.has(type)) {
    const name = named(node);
    const end = field(node, 'return_type')?.endIndex ?? field(node, 'parameters')?.endIndex;
    if (id === 'lua' && name && name.type !== 'identifier') {
      return symbol(name.lastNamedChild, 'function', end, first(name)?.text);
    }
    return symbol(name, 'function', end);
  }
  if (variables.has(type)) return symbol(named(node), 'variable', field(node, 'type')?.endIndex);
  if (type === 'assignment' || type === 'assignment_expression') {
    const lhs = field(node, 'left');
    if (['identifier', 'variable_name', 'constant', 'instance_variable'].includes(lhs?.type)) return symbol(lhs, 'variable');
  }
  if (type === 'identifier' && ['parameters', 'method_parameters', 'variable_list'].includes(node.parent?.type)) {
    return symbol(node, 'variable');
  }
}

export function fold(id, name) {
  return id === 'powershell' || id === 'sql' || (id === 'php' && !name.startsWith('$')) ? name.toLowerCase() : name;
}

export function wordPattern(id) {
  if (id === 'powershell') return /[\p{ID_Continue}$-]/u;
  if (id === 'r') return /[\p{ID_Continue}.]/u;
  if (id === 'ruby') return /[\p{ID_Continue}@?!]/u;
  if (id === 'julia') return /[\p{ID_Continue}!]/u;
  return /[\p{ID_Continue}$]/u;
}
