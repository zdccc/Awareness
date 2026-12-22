// 发布包与原有独立 profile 共用实现，安装到其他宿主时只注册自己的 API。
declare const __AWARENESS_INSTALLED__: boolean
export const installed = typeof __AWARENESS_INSTALLED__ !== 'undefined' && __AWARENESS_INSTALLED__
declare const __DSH_APPLICATION__: { id: string; key: string; title: string } | undefined
declare const __APPLICATION_RUNTIME__: boolean
export const appIdentity = typeof __DSH_APPLICATION__ !== 'undefined' ? __DSH_APPLICATION__ : undefined
export const apiRoot =
  typeof __APPLICATION_RUNTIME__ !== 'undefined' && __APPLICATION_RUNTIME__
    ? '/api/dsh-app/' + (appIdentity?.key ?? '')
    : installed
      ? '/api/awareness'
      : '/api'
