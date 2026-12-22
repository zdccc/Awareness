import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { validKey, type Field, type Fields, type Flow, type Query } from '../../shared/platform'
import { Choices, Entry, Modal } from './common'

const types = { string: '文本', number: '数值', boolean: '布尔' }

function reference(flow: Flow, queries: Query[], key: string) {
  const uses = (query?: string) => Object.hasOwn(queries.find((q) => q.id === query)?.input ?? {}, key)
  if (uses(flow.lookup)) return '补充查询'
  if (flow.skipIf?.field === key) return '跳过条件'
  if (flow.steps.some((s) => s.condition?.field === key || Object.values(s.args).includes('$' + key)))
    return '处置条件或参数映射'
  for (const n of flow.nodes ?? []) {
    if (n.kind === 'query' && uses(n.query)) return n.title
    if (
      n.kind === 'model' &&
      (n.inputs.includes(key) ||
        [...n.prompt.matchAll(/{{\s*([\w.-]+)\s*}}/g)].some((m) => m[1] === key))
    )
      return n.title
    if (
      n.kind === 'code' &&
      [...n.code.matchAll(/\binput\s*(?:\.\s*(\w+)|\[\s*['"]([^'"]+)['"]\s*\])/g)].some(
        (m) => (m[1] ?? m[2]) === key
      )
    )
      return n.title
  }
}

export function FlowInputs({
  flow,
  queries,
  change,
}: {
  flow: Flow
  queries: Query[]
  change: (fields: Fields) => void
}) {
  const [edit, setEdit] = useState<{ original: string; key: string; field: Field }>()
  const fields = flow.fields
  const entries = Object.entries(fields)
  const key = edit?.key.trim() ?? ''
  const old = edit?.original
  const used = old && reference(flow, queries, old)
  const problem = !edit
    ? ''
    : !edit.field.title.trim()
      ? '请填写参数名称'
      : !validKey(key) || key === 'lookup.count'
        ? '变量名须以英文字母开头，最多 80 个字符，不能使用保留名称'
        : (key !== old && Object.hasOwn(fields, key)) || flow.nodes?.some((n) => n.variable === key)
          ? '变量名已被输入参数或节点输出占用'
          : used &&
              old &&
              (old !== key ||
                fields[old].type !== edit.field.type ||
                !!fields[old].optional !== !!edit.field.optional ||
                (fields[old].modelReadable && !edit.field.modelReadable))
            ? '请先解除「' + used + '」中的引用'
            : ''
  function save() {
    if (!edit || problem) return
    const field = { ...edit.field, title: edit.field.title.trim() }
    change(
      old
        ? Object.fromEntries(entries.map((pair) => (pair[0] === old ? [key, field] : pair)))
        : { ...fields, [key]: field }
    )
    setEdit(undefined)
  }
  return (
    <>
      <div className="st-row">
        <strong>输入参数 · {entries.length}</strong>
        <button
          disabled={entries.length >= 60}
          onClick={() => setEdit({ original: '', key: '', field: { title: '', type: 'string' } })}
        >
          <Plus size={14} />
          添加参数
        </button>
      </div>
      {entries.length ? (
        <div className="wf-fields">
          {entries.map(([id, field]) => {
            const ref = reference(flow, queries, id)
            return (
              <div key={id}>
                <span>
                  {field.title}
                  <small>{id}</small>
                  <small>
                    {types[field.type]} · {field.optional ? '可选' : '必填'}
                    {field.modelReadable ? ' · 模型可读' : ''}
                  </small>
                </span>
                <div className="st-actions">
                  <button
                    aria-label={'编辑参数 ' + field.title}
                    title="编辑参数"
                    onClick={() => setEdit({ original: id, key: id, field })}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    aria-label={'删除参数 ' + field.title}
                    title={ref ? '请先解除「' + ref + '」中的引用' : '删除参数'}
                    disabled={!!ref}
                    onClick={() => change(Object.fromEntries(entries.filter(([k]) => k !== id)))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <small>此流程无需输入。可添加参数或选择上方的输入模板。</small>
      )}
      {!!entries.length && !flow.nodes?.length && !flow.steps.length && !flow.lookup && !flow.skipIf && (
        <button onClick={() => change({})}>清空参数</button>
      )}
      {edit && (
        <Modal title={old ? '编辑参数' : '添加参数'} close={() => setEdit(undefined)}>
          <Entry name="参数名称">
            <input
              autoFocus
              maxLength={80}
              placeholder="例如：订单金额"
              value={edit.field.title}
              onChange={(e) => setEdit({ ...edit, field: { ...edit.field, title: e.target.value } })}
            />
          </Entry>
          <Entry name="变量名">
            <input
              placeholder="例如：amount"
              maxLength={80}
              value={edit.key}
              onChange={(e) => setEdit({ ...edit, key: e.target.value })}
            />
          </Entry>
          <small>节点通过变量名引用参数。可使用英文字母、数字、下划线、点和短横线。</small>
          <Choices
            label="参数类型"
            value={edit.field.type}
            items={Object.entries(types).map(([id, title]) => ({ id, title }))}
            onChange={(type) =>
              setEdit({
                ...edit,
                field: {
                  ...edit.field,
                  type: type as Field['type'],
                  values: undefined,
                  format: undefined,
                },
              })
            }
          />
          <label className="wf-check">
            <input
              type="checkbox"
              checked={!edit.field.optional}
              onChange={(e) =>
                setEdit({ ...edit, field: { ...edit.field, optional: !e.target.checked } })
              }
            />
            必填
          </label>
          <label className="wf-check">
            <input
              type="checkbox"
              checked={!!edit.field.modelReadable}
              onChange={(e) =>
                setEdit({ ...edit, field: { ...edit.field, modelReadable: e.target.checked } })
              }
            />
            允许模型读取
          </label>
          {problem && edit.key && <small role="alert">{problem}</small>}
          <div className="st-actions">
            <button onClick={() => setEdit(undefined)}>取消</button>
            <button className="primary" disabled={!!problem} onClick={save}>
              保存参数
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
