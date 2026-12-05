import 'dotenv/config'
import { z } from 'zod'
import { createModelClient, loadModelGatewayConfig, resolveRoleModelConfig } from './index.js'

async function main(): Promise<void> {
  const gatewayConfig = loadModelGatewayConfig()
  const plannerConfig = resolveRoleModelConfig(gatewayConfig, 'planner')

  if (!plannerConfig.apiKey) {
    console.error(
      '[model-smoke] 未检测到 API Key。请在 backend/.env 中配置 MODEL_API_KEY（或 ZHIXING_MODEL_API_KEY）后重试：\n' +
        '  MODEL_BASE_URL=https://api.deepseek.com\n' +
        '  MODEL_API_KEY=sk-...\n' +
        '  MODEL_NAME=deepseek-chat\n' +
        '然后运行：npx tsx src/llm/smoke.ts',
    )
    process.exitCode = 1
    return
  }

  const client = createModelClient({ config: gatewayConfig })

  console.info('[model-smoke] 1/3 testing chat() ...')
  const chatRes = await client.chat('planner', {
    messages: [
      { role: 'system', content: '你是一个简洁的技术助手。' },
      { role: 'user', content: '用一句话解释什么是 MySQL 覆盖索引。' },
    ],
    temperature: 0.2,
    maxTokens: 120,
  })
  console.info('[model-smoke] chat result:', {
    preview: chatRes.content.slice(0, 120),
    usage: chatRes.usage,
  })

  console.info('[model-smoke] 2/3 testing stream() ...')
  let deltaCount = 0
  const streamRes = await client.stream(
    'writing',
    {
      messages: [
        { role: 'system', content: '你是一个简洁的技术助手。' },
        { role: 'user', content: '用 2 条简短要点说明 Redis 缓存穿透和缓存击穿的区别。' },
      ],
      temperature: 0.2,
      maxTokens: 160,
    },
    () => {
      deltaCount += 1
    },
  )
  console.info('[model-smoke] stream result:', {
    deltaCount,
    preview: streamRes.content.slice(0, 120),
    usage: streamRes.usage,
  })

  console.info('[model-smoke] 3/3 testing structured() ...')
  const SmokeSchema = z.object({
    topic: z.string().min(1),
    suggestedRuntime: z.enum(['python', 'mysql', 'linux_shell', 'redis']),
    keyConcepts: z.array(z.string().min(1)).min(2).max(5),
  })
  const structuredRes = await client.structured(
    'planner',
    {
      messages: [
        {
          role: 'system',
          content:
            '只返回严格合法的 JSON，格式：{"topic": string, "suggestedRuntime": "python"|"mysql"|"linux_shell"|"redis", "keyConcepts": string[]}。',
        },
        { role: 'user', content: '给一个关于 MySQL 慢查询与索引优化的实验主题。' },
      ],
      temperature: 0.1,
      maxTokens: 200,
    },
    SmokeSchema,
  )
  console.info('[model-smoke] structured result:', {
    data: structuredRes.data,
    repaired: structuredRes.repaired,
    usage: structuredRes.usage,
  })

  console.info('[model-smoke] ALL CHECKS PASSED')
}

main().catch((error) => {
  console.error('[model-smoke] FAILED:', error)
  process.exitCode = 1
})
