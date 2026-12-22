import z from '@deepseek-ai/schemastery'
import platform from '../../server/main'

// 只把管理面开关同步给浏览器，数据目录留在宿主。
export default {
  ...platform,
  Config: z.object({
    dataDir: z.string(),
    management: z.boolean().default(true).volatile(),
  }),
}
