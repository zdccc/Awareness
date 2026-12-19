import type {} from '@deepseek-ai/cordis'
declare module '@deepseek-ai/cordis' {
  interface Events {
    'awareness/client'(): string[]
  }
}
