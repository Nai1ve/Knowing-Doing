import { z } from 'zod'
import { LabError } from '../errors.js'
import { createModelClient, loadModelGatewayConfig, resolveRoleModelConfig, type ModelClient } from '../llm/index.js'

const exercises = [
  { id: 'python.testing', runtime: 'python', title: 'Python 订单汇总与单元测试' },
  { id: 'python.collections.list', runtime: 'python', title: 'Python 列表、切片与可变性' },
  { id: 'go.testing', runtime: 'go', title: 'Go 字符串规范化与表格驱动测试' },
  { id: 'linux.shell', runtime: 'linux_shell', title: 'Bash 日志文件统计' },
] as const
const choiceSchema = z.object({ capabilityKey: z.enum(['python.testing', 'python.collections.list', 'go.testing', 'linux.shell', 'unsupported']) })

export type TemplateSelection = typeof exercises[number] & { selectedBy: 'model' | 'rule' }

export class TemplateSelector {
  constructor(private readonly model: Pick<ModelClient, 'structured'> | null = configuredModel()) {}

  async select(goal: string, suggestedRuntime?: string): Promise<TemplateSelection> {
    let selected: string
    if (this.model) {
      const response = await this.model.structured('builder', {
        messages: [
          { role: 'system', content: '为普通编程练习选择现有课程。只返回 JSON { "capabilityKey": "..." }。仅可从给定课程中选择与学习目标直接匹配的课程；其他目标返回 unsupported。' },
          { role: 'user', content: JSON.stringify({ goal, suggestedRuntime, exercises }) },
        ],
        temperature: 0, maxTokens: 128,
      }, choiceSchema, { maxRepairRounds: 0 })
      selected = response.data.capabilityKey
    } else {
      const target = goal.toLowerCase()
      if (/\bgo\b|golang|表格驱动/.test(target) || suggestedRuntime === 'go') selected = 'go.testing'
      else if (/bash|linux|shell|日志统计/.test(target) || suggestedRuntime === 'linux_shell') selected = 'linux.shell'
      else if (/python|pytest|列表|切片/.test(target) || suggestedRuntime === 'python') {
        selected = /list|列表|切片|可变性/.test(target) ? 'python.collections.list' : 'python.testing'
      } else selected = 'unsupported'
    }
    const exercise = exercises.find((item) => item.id === selected)
    if (!exercise) throw new LabError('template_not_supported', '目前可选择 Python、Go 和 Bash 日志统计的练习模板', 422)
    return { ...exercise, selectedBy: this.model ? 'model' : 'rule' }
  }
}

function configuredModel() {
  const config = loadModelGatewayConfig()
  return resolveRoleModelConfig(config, 'builder').apiKey ? createModelClient({ config }) : null
}
