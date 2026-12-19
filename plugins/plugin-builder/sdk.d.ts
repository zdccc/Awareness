// 独立 DSH 插件的最小宿主接口。index.ts 从 './sdk.js' 只导入类型。
export type Row = Record<string, string | number | boolean>
export type Fields = Record<
  string,
  { title: string; type: 'string' | 'number' | 'boolean'; optional?: boolean; modelReadable?: boolean }
>
type Maybe<T> = T | Promise<T>
type Http = { get(): Promise<unknown> }
export type Read = Http & {
  records(source: string): { data: Row }[]
  /** 最新的回执在前，无需反转。 */
  receipts(): Row[]
}
export type Execution = {
  key: string
  /** 最新的回执在前，无需反转。 */
  receipts(): Row[]
  record(row: Row): void
  post(body: unknown): Promise<unknown>
}
type Port = { id: string; title: string; fields: Fields }
type Query = Port & { input?: Fields; read(input: Row, ctx: Read): Maybe<Row[]> }
type Source = Port & { topic: string; poll?(time: number, ctx: Http): Maybe<Row> }
type Workflow = Port & {
  policy: 'review' | 'deny'
  output: Fields
  receiptQuery?: string
  execute(input: Row, ctx: Execution): Maybe<Row>
}
type Info = {
  id: string
  title: string
  version: string
  description: string
  network?: boolean
  queries?: Query[]
}
export type Declaration = Info &
  ({ kind: 'source'; sources?: Source[] } | { kind: 'process'; workflows: [Workflow] })
export type Context = { awarenessPlugins: { register(plugin: Declaration): void } }
// index.test.ts 导出 async function test(t: TestContext)。测试输入完全由测试代码设置。
export type TestContext = {
  events: Row[]
  /** 每次 ctx.record 自动在数组头部插入回执。 */
  receipts: Row[]
  response: unknown
  posts: unknown[]
  read(id: string, input?: Row): Promise<Row[]>
  poll(time?: number): Promise<Row>
  /** 不同操作请传不同 key；同一 key 复用首次结果。 */
  execute(input: Row, key?: string): Promise<Row>
  equal(actual: unknown, expected: unknown, message?: string): void
  ok(condition: unknown, message?: string): void
}
