import { parse, type Expression, type Statement } from 'acorn'
import { ensure, type Fields, type Row, type Scalar } from '../../shared/platform'

// 只将白名单内的语法树编译为标量计算。没有宿主对象、动态属性、函数调用或循环。
type Value = Scalar | undefined | null
type Read = (input: Row, local: Map<string, Value>) => Value
function limited(value: Value) {
  ensure(typeof value !== 'number' || Number.isFinite(value), '计算结果必须是有限数值')
  ensure(typeof value !== 'string' || value.length <= 8000, '规则结果超过 8000 字')
  return value
}
const numeric = (v: Value) => {
  ensure(typeof v === 'number', '此运算需要数值')
  return v
}
function binary(op: string, left: Value, right: Value): Value {
  switch (op) {
    case '===':
    case '==':
      return left === right
    case '!==':
    case '!=':
      return left !== right
    case '+':
      return typeof left === 'string' || typeof right === 'string'
        ? limited(String(left ?? '') + String(right ?? ''))
        : limited(numeric(left) + numeric(right))
    case '-':
      return limited(numeric(left) - numeric(right))
    case '*':
      return limited(numeric(left) * numeric(right))
    case '/':
      return limited(numeric(left) / numeric(right))
    case '%':
      return limited(numeric(left) % numeric(right))
    case '>':
      return numeric(left) > numeric(right)
    case '>=':
      return numeric(left) >= numeric(right)
    case '<':
      return numeric(left) < numeric(right)
    case '<=':
      return numeric(left) <= numeric(right)
  }
  throw Error('不支持的规则运算符')
}
export function compileRule(code: string, fields: Fields) {
  ensure(
    typeof code === 'string' && code.trim() && code.length <= 3000,
    '请填写不超过 3000 字的规则代码'
  )
  let program: Statement[]
  try {
    program = parse(code, { ecmaVersion: 2022, allowReturnOutsideFunction: true }).body as Statement[]
  } catch {
    throw Error('规则语法错误，请检查表达式或 return 语句')
  }
  const names = new Set<string>(),
    refs = new Set<string>()
  let budget = 240
  function build(node: Expression, depth = 0): Read {
    ensure(--budget >= 0 && depth <= 32, '规则过于复杂')
    const child = (e: Expression) => build(e, depth + 1)
    switch (node.type) {
      case 'Literal': {
        const value = node.value
        ensure(
          value === null ||
            typeof value === 'string' ||
            typeof value === 'number' ||
            typeof value === 'boolean',
          '只支持标量常量'
        )
        limited(value)
        return () => value
      }
      case 'Identifier': {
        const name = node.name
        ensure(names.has(name), '未知局部变量 ' + name + '，输入字段请使用 input.字段名')
        return (_, local) => local.get(name)
      }
      case 'MemberExpression': {
        ensure(
          node.object.type === 'Identifier' && node.object.name === 'input' && !node.optional,
          '只允许读取 input 的字段'
        )
        const key =
          node.computed && node.property.type === 'Literal'
            ? node.property.value
            : !node.computed && node.property.type === 'Identifier'
              ? node.property.name
              : null
        ensure(
          typeof key === 'string' && Object.hasOwn(fields, key),
          '变量不存在或不允许读取 ' + String(key)
        )
        refs.add(key)
        return (input) => (Object.hasOwn(input, key) ? input[key] : undefined)
      }
      case 'UnaryExpression': {
        const op = node.operator,
          read = child(node.argument)
        ensure(['!', '-', '+'].includes(op), '仅允许 !、- 和 +')
        return (i, l) =>
          op === '!' ? !read(i, l) : limited(op === '-' ? -numeric(read(i, l)) : Number(read(i, l)))
      }
      case 'LogicalExpression': {
        const left = child(node.left),
          right = child(node.right)
        return (i, l) =>
          node.operator === '&&'
            ? left(i, l) && right(i, l)
            : node.operator === '||'
              ? left(i, l) || right(i, l)
              : (left(i, l) ?? right(i, l))
      }
      case 'BinaryExpression': {
        ensure(
          ['===', '==', '!==', '!=', '+', '-', '*', '/', '%', '>', '>=', '<', '<='].includes(
            node.operator
          ) && node.left.type !== 'PrivateIdentifier',
          '不支持此运算符'
        )
        const left = child(node.left),
          right = child(node.right)
        return (i, l) => binary(node.operator, left(i, l), right(i, l))
      }
      case 'ConditionalExpression': {
        const test = child(node.test),
          yes = child(node.consequent),
          no = child(node.alternate)
        return (i, l) => (test(i, l) ? yes(i, l) : no(i, l))
      }
      default:
        throw Error('规则仅支持变量、算术、比较、逻辑和三元表达式')
    }
  }
  const end = program.pop(),
    lines: [string, Read][] = []
  ensure(program.length <= 24, '局部变量过多')
  for (const stmt of program) {
    ensure(
      stmt.type === 'VariableDeclaration' && stmt.kind === 'const' && stmt.declarations.length === 1,
      '每行只允许声明一个 const 变量'
    )
    const { id, init } = stmt.declarations[0]
    ensure(id.type === 'Identifier' && id.name !== 'input' && init, '局部变量定义无效')
    lines.push([id.name, build(init)])
    names.add(id.name)
  }
  const expr =
    end?.type === 'ReturnStatement'
      ? end.argument
      : end?.type === 'ExpressionStatement'
        ? end.expression
        : null
  ensure(expr, '请使用 return 或表达式返回结果')
  const result = build(expr)
  return {
    refs,
    run(input: Row) {
      const local = new Map<string, Value>()
      for (const [name, read] of lines) local.set(name, limited(read(input, local)))
      const value = limited(result(input, local))
      ensure(value != null, '规则缺少返回值')
      return value
    },
  }
}
