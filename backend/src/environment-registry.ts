import type { EnvironmentTemplate, ExerciseKind, RuntimeKind } from './product-types.js'

export type EnvironmentCapability = {
  capabilityKey: string
  environmentKey: string
  environmentVersion: string
  provider: 'fixture' | 'model'
  status: 'available' | 'planned'
  exerciseKinds: readonly ExerciseKind[]
  aliases: readonly string[]
}

export const MYSQL_EXERCISE_PROFILES = {
  'mysql.slow-query': 'mysql.slow-query-v1',
  'mysql.explain-plan': 'mysql.explain-plan-v1',
} as const

export function mysqlExerciseProfileForCapability(capabilityKey: string): string | null {
  return MYSQL_EXERCISE_PROFILES[capabilityKey as keyof typeof MYSQL_EXERCISE_PROFILES] ?? null
}

const templates: EnvironmentTemplate[] = [
  {
    key: 'python-pytest-v1', version: '1', runtimeKind: 'docker_workspace', status: 'available', displayName: 'Python + pytest 工作区',
    capabilityKeys: ['python.testing', 'python.collections.list'], services: [{ key: 'python', role: 'runtime', displayName: 'Python 3.13' }], resourceProfile: 'small',
    assetPolicy: { allowedExtensions: ['.py', '.json', '.md', '.txt'], maxFiles: 10, maxTotalBytes: 2 * 1024 * 1024 },
    commandPolicy: { allowedCommandKeys: ['pytest', 'pytest_quiet'] },
    initializationContract: { supportsStarterFiles: true, supportsDatasetSeed: false, supportsSchemaSeed: false, supportsFaultSeed: false },
  },
  {
    key: 'mysql-performance-v1', version: '1', runtimeKind: 'mysql_lab', status: 'available', displayName: 'MySQL 性能实验环境',
    capabilityKeys: ['mysql.performance', 'mysql.slow-query'], services: [{ key: 'mysql', role: 'database', displayName: 'MySQL' }], resourceProfile: 'data-intensive',
    assetPolicy: { allowedExtensions: ['.sql', '.md', '.txt'], maxFiles: 8, maxTotalBytes: 1024 * 1024 },
    commandPolicy: { allowedCommandKeys: ['sql', 'explain', 'benchmark'] },
    initializationContract: { supportsStarterFiles: false, supportsDatasetSeed: true, supportsSchemaSeed: true, supportsFaultSeed: true },
  },
  {
    key: 'go-test-v1', version: '1', runtimeKind: 'docker_workspace', status: 'available', displayName: 'Go + testing 工作区',
    capabilityKeys: ['go.testing'], services: [{ key: 'go', role: 'runtime', displayName: 'Go 1.24' }], resourceProfile: 'small',
    assetPolicy: { allowedExtensions: ['.go', '.mod', '.sum', '.md', '.txt'], maxFiles: 10, maxTotalBytes: 2 * 1024 * 1024 },
    commandPolicy: { allowedCommandKeys: ['go_test'] },
    initializationContract: { supportsStarterFiles: true, supportsDatasetSeed: false, supportsSchemaSeed: false, supportsFaultSeed: false },
  },
  {
    key: 'linux-shell-v1', version: '1', runtimeKind: 'docker_workspace', status: 'available', displayName: 'Linux Shell 工作区',
    capabilityKeys: ['linux.shell'], services: [{ key: 'bash', role: 'runtime', displayName: 'Bash' }], resourceProfile: 'small',
    assetPolicy: { allowedExtensions: ['.sh', '.log', '.txt', '.md', '.csv'], maxFiles: 10, maxTotalBytes: 2 * 1024 * 1024 },
    commandPolicy: { allowedCommandKeys: ['shell_check'] },
    initializationContract: { supportsStarterFiles: true, supportsDatasetSeed: false, supportsSchemaSeed: false, supportsFaultSeed: false },
  },
  {
    key: 'cpp17-gpp-v1', version: '1', runtimeKind: 'docker_workspace', status: 'available', displayName: 'C++17 (g++) 工作区',
    capabilityKeys: ['cpp.testing'], services: [{ key: 'g++', role: 'runtime', displayName: 'GCC C++17' }], resourceProfile: 'small',
    assetPolicy: { allowedExtensions: ['.cpp', '.hpp', '.cc', '.h', '.sh', '.md', '.txt'], maxFiles: 10, maxTotalBytes: 2 * 1024 * 1024 },
    commandPolicy: { allowedCommandKeys: ['verify_script'] },
    initializationContract: { supportsStarterFiles: true, supportsDatasetSeed: false, supportsSchemaSeed: false, supportsFaultSeed: false },
  },
  {
    key: 'c11-gcc-v1', version: '1', runtimeKind: 'docker_workspace', status: 'available', displayName: 'C11 (gcc) 工作区',
    capabilityKeys: ['c.testing'], services: [{ key: 'gcc', role: 'runtime', displayName: 'GCC C11' }], resourceProfile: 'small',
    assetPolicy: { allowedExtensions: ['.c', '.h', '.sh', '.md', '.txt'], maxFiles: 10, maxTotalBytes: 2 * 1024 * 1024 },
    commandPolicy: { allowedCommandKeys: ['verify_script'] },
    initializationContract: { supportsStarterFiles: true, supportsDatasetSeed: false, supportsSchemaSeed: false, supportsFaultSeed: false },
  },
  {
    key: 'java17-javac-v1', version: '1', runtimeKind: 'docker_workspace', status: 'available', displayName: 'Java 17 (javac) 工作区',
    capabilityKeys: ['java.testing'], services: [{ key: 'java', role: 'runtime', displayName: 'OpenJDK 17' }], resourceProfile: 'small',
    assetPolicy: { allowedExtensions: ['.java', '.sh', '.md', '.txt'], maxFiles: 10, maxTotalBytes: 2 * 1024 * 1024 },
    commandPolicy: { allowedCommandKeys: ['verify_script'] },
    initializationContract: { supportsStarterFiles: true, supportsDatasetSeed: false, supportsSchemaSeed: false, supportsFaultSeed: false },
  },
  ...plannedTemplate('java-maven-v1', 'Java Maven 工作区', 'java.testing', 'Java'),
  ...plannedTemplate('rust-cargo-v1', 'Rust Cargo 工作区', 'rust.testing', 'Rust'),
  ...plannedTemplate('cpp-cmake-v1', 'C++ CMake 工作区', 'cpp.testing', 'C++'),
  ...plannedTemplate('go-redis-v1', 'Go + Redis 工作区', 'go.redis', 'Go'),
  ...plannedTemplate('kafka-kraft-v1', 'Kafka KRaft 实验环境', 'kafka.events', 'Kafka'),
]

function plannedTemplate(key: string, displayName: string, capabilityKey: string, runtimeName: string): EnvironmentTemplate[] {
  return [{
    key, version: '1', runtimeKind: 'docker_workspace', status: 'planned', displayName, capabilityKeys: [capabilityKey],
    services: [{ key: runtimeName.toLowerCase(), role: 'runtime', displayName: runtimeName }], resourceProfile: 'small',
    assetPolicy: { allowedExtensions: ['.md', '.txt'], maxFiles: 10, maxTotalBytes: 2 * 1024 * 1024 }, commandPolicy: { allowedCommandKeys: [] },
    initializationContract: { supportsStarterFiles: false, supportsDatasetSeed: false, supportsSchemaSeed: false, supportsFaultSeed: false },
  }]
}

const capabilities: EnvironmentCapability[] = [
  { capabilityKey: 'python.testing', environmentKey: 'python-pytest-v1', environmentVersion: '1', provider: 'fixture', status: 'available', exerciseKinds: ['code_repair', 'concept_drill'], aliases: ['Python 测试', 'pytest'] },
  { capabilityKey: 'python.collections.list', environmentKey: 'python-pytest-v1', environmentVersion: '1', provider: 'model', status: 'available', exerciseKinds: ['concept_drill', 'code_repair'], aliases: ['Python list', 'Python 列表', '列表', '索引', '切片', '可变性'] },
  { capabilityKey: 'mysql.performance', environmentKey: 'mysql-performance-v1', environmentVersion: '1', provider: 'fixture', status: 'available', exerciseKinds: ['data_diagnosis'], aliases: ['MySQL 性能'] },
  { capabilityKey: 'mysql.slow-query', environmentKey: 'mysql-performance-v1', environmentVersion: '1', provider: 'fixture', status: 'available', exerciseKinds: ['data_diagnosis'], aliases: ['MySQL 慢查询', 'EXPLAIN', '索引优化'] },
  { capabilityKey: 'mysql.explain-plan', environmentKey: 'mysql-performance-v1', environmentVersion: '1', provider: 'model', status: 'available', exerciseKinds: ['data_diagnosis'], aliases: ['MySQL EXPLAIN', '执行计划', 'EXPLAIN 字段'] },
  { capabilityKey: 'go.testing', environmentKey: 'go-test-v1', environmentVersion: '1', provider: 'fixture', status: 'available', exerciseKinds: ['code_repair', 'concept_drill'], aliases: ['Go 测试', 'Go testing'] },
  { capabilityKey: 'linux.shell', environmentKey: 'linux-shell-v1', environmentVersion: '1', provider: 'fixture', status: 'available', exerciseKinds: ['code_repair', 'concept_drill'], aliases: ['Linux Shell', 'Bash', '日志统计'] },
  { capabilityKey: 'java.testing', environmentKey: 'java-maven-v1', environmentVersion: '1', provider: 'model', status: 'planned', exerciseKinds: ['code_repair', 'concept_drill'], aliases: ['Java 测试'] },
  { capabilityKey: 'rust.testing', environmentKey: 'rust-cargo-v1', environmentVersion: '1', provider: 'model', status: 'planned', exerciseKinds: ['code_repair', 'concept_drill'], aliases: ['Rust 测试'] },
  { capabilityKey: 'cpp.testing', environmentKey: 'cpp-cmake-v1', environmentVersion: '1', provider: 'model', status: 'planned', exerciseKinds: ['code_repair', 'concept_drill'], aliases: ['C++ 测试'] },
]

export function getEnvironmentTemplate(key: string, version = '1'): EnvironmentTemplate | null {
  return templates.find((item) => item.key === key && item.version === version) ?? null
}

const commandAliases: Record<string, Record<string, string>> = {
  'python-pytest-v1': {
    pytest: 'pytest -q',
    pytest_quiet: 'pytest -q',
    'pytest -q': 'pytest -q',
    'python -m pytest -q': 'python -m pytest -q',
  },
  'go-test-v1': {
    go_test: 'go test ./...',
    'go test ./...': 'go test ./...',
  },
  'linux-shell-v1': {
    shell_check: 'bash check.sh',
    'bash check.sh': 'bash check.sh',
  },
  'cpp17-gpp-v1': {
    verify_script: 'bash run_verify.sh',
    'bash run_verify.sh': 'bash run_verify.sh',
  },
  'c11-gcc-v1': {
    verify_script: 'bash run_verify.sh',
    'bash run_verify.sh': 'bash run_verify.sh',
  },
  'java17-javac-v1': {
    verify_script: 'bash run_verify.sh',
    'bash run_verify.sh': 'bash run_verify.sh',
  },
}

/** Resolves a model-owned logical command key to a platform-owned command. */
export function resolveEnvironmentCommand(environmentKey: string, version: string, commandKey: string): string | null {
  const template = getEnvironmentTemplate(environmentKey, version)
  if (!template) return null
  if (commandAliases[environmentKey]?.[commandKey]) return commandAliases[environmentKey][commandKey]
  return template.commandPolicy.allowedCommandKeys.includes(commandKey) ? commandKey : null
}

export function getEnvironmentTemplateForCapability(capabilityKey: string): EnvironmentTemplate | null {
  const capability = getEnvironmentCapability(capabilityKey)
  return capability ? getEnvironmentTemplate(capability.environmentKey, capability.environmentVersion) : null
}

export function getEnvironmentCapability(capabilityKey: string): EnvironmentCapability | null {
  return capabilities.find((item) => item.capabilityKey === capabilityKey) ?? null
}

export function getEnvironmentCapabilityForTemplate(templateKey: string): EnvironmentCapability | null {
  return capabilities.find((item) => item.environmentKey === templateKey) ?? null
}

export function resolveCapability(capabilityKey: string): { capability: EnvironmentCapability; template: EnvironmentTemplate } | null {
  const capability = getEnvironmentCapability(capabilityKey)
  if (!capability || capability.status !== 'available') return null
  const template = getEnvironmentTemplate(capability.environmentKey, capability.environmentVersion)
  return template && template.status === 'available' ? { capability, template } : null
}

export function listEnvironmentTemplates(): readonly EnvironmentTemplate[] { return templates }

export function listEnvironmentCapabilities(): readonly EnvironmentCapability[] { return capabilities }

export function isRuntimeKind(value: string): value is RuntimeKind {
  return value === 'mysql_lab' || value === 'docker_workspace'
}
