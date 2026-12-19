import type { Factory } from '../../../server/platform/registry'
import { viewLabels, type ViewKind } from '../../../shared/platform'

export default (() => ({
  id: 'components',
  title: '基础组件库',
  version: '1.0',
  description: '页面设计器的通用展示、数据和操作组件。',
  views: (Object.keys(viewLabels) as ViewKind[]).map((kind) => ({
    id: 'ui.' + kind,
    kind,
    title: viewLabels[kind],
  })),
})) satisfies Factory
