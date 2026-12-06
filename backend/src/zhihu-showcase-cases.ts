import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseCaseSpec } from './case-schemas.js'
import type { CaseSpec, ReferenceSolution } from './product-types.js'

export interface ZhihuShowcaseArticle {
  id?: string
  provider: string
  externalId: string
  contentType: string
  title: string
  author: string
  url: string
  excerpt: string
  voteUpCount: number
  authorityLevel: string
  rankingScore: number
  query: string
  rank: number
  retrievedAt: string
}

export interface ZhihuShowcaseTelemetrySpec {
  card1Label: string
  failBefore: string
  failAfter: string
  passAfter: string
  failSub: string
  passSub: string
  card2Label: string
  latBefore: string
  latFail: string
  latPass: string
}

export interface ZhihuShowcaseCodeSenseHint {
  pattern: string
  missingPattern?: string
  nudgeTitle: string
  nudgeBody: string
}

export interface ZhihuShowcaseScenario {
  scenarioId: string
  act: string
  domain: string
  domainKey: 'redis' | 'mysql' | 'kafka' | 'linux_shell' | 'ai' | 'embedded'
  jobTrack: 'base' | 'software' | 'ai' | 'embedded'
  runeId: string
  featured: boolean
  labTitle: string
  baguEssence: string
  verifierTarget: string
  zhidaPrompt: string
  planningGoal: string
  environmentKey: 'python-pytest-v1' | 'cpp17-gpp-v1' | 'c11-gcc-v1' | 'java17-javac-v1'
  language?: 'python' | 'cpp' | 'c' | 'java'
  starterFilePath: string
  starterPreview: string
  skeletonCode: string
  referenceCode: string
  codeSenseHint: ZhihuShowcaseCodeSenseHint
  telemetrySpec: ZhihuShowcaseTelemetrySpec
  articles: ZhihuShowcaseArticle[]
}

interface RawShowcaseFile {
  generatedAt?: string
  sourceApi?: string
  scenarios?: Array<{
    scenarioId: string
    act: string
    labTitle: string
    baguEssence: string
    verifierTarget: string
    articles: ZhihuShowcaseArticle[]
  }>
}

interface BuiltShowcaseCase {
  spec: CaseSpec
  referenceSolution: ReferenceSolution
}

interface ScenarioMeta {
  domain: string
  domainKey: 'redis' | 'mysql' | 'kafka' | 'linux_shell' | 'ai' | 'embedded'
  jobTrack: 'base' | 'software' | 'ai' | 'embedded'
  runeId: string
  featured: boolean
  zhidaPrompt: string
  planningGoal: string
  matchPattern: RegExp
  skeletonCode: string
  codeSenseHint: ZhihuShowcaseCodeSenseHint
  telemetrySpec: ZhihuShowcaseTelemetrySpec
  buildCase: (sourceContext?: string) => BuiltShowcaseCase
}

const SCENARIO_META: Record<string, ScenarioMeta> = {
  'scenario-a-singleflight': {
    domain: '高并发缓存 · Singleflight',
    domainKey: 'redis',
    jobTrack: 'software',
    runeId: 'SW1',
    featured: true,
    zhidaPrompt: '缓存击穿为什么不能只靠简单加缓存解决？Singleflight 在并发请求合并与异常处理中的工程要点是什么？',
    planningGoal: '系统攻克高并发缓存击穿、Singleflight 并发合并、Redis 大 Key 治理与后端性能调优',
    matchPattern: /(singleflight|缓存击穿|击穿|请求合并|并发穿透|cache\s*stampede)/i,
    skeletonCode:
      'import asyncio\n' +
      'from typing import Any, Awaitable, Callable\n\n\n' +
      'class CacheGateway:\n' +
      '    def __init__(self, loader: Callable[[str], Awaitable[Any]]) -> None:\n' +
      '        self._loader = loader\n' +
      '        self._cache: dict[str, Any] = {}\n' +
      '        self._inflight: dict[str, asyncio.Task[Any]] = {}\n\n' +
      '    async def get(self, key: str) -> Any:\n' +
      '        if key in self._cache:\n' +
      '            return self._cache[key]\n' +
      '        # TODO(1): 从 self._inflight 获取已有 task\n' +
      '        task = None\n' +
      '        is_owner = False\n' +
      '        if task is None:\n' +
      '            is_owner = True\n' +
      '            async def _load() -> Any:\n' +
      '                value = await self._loader(key)\n' +
      '                self._cache[key] = value\n' +
      '                return value\n' +
      '            # TODO(2): 创建 asyncio.create_task(_load()) 并写入 self._inflight[key]\n' +
      '            task = asyncio.create_task(_load())\n' +
      '        try:\n' +
      '            return await asyncio.shield(task)\n' +
      '        finally:\n' +
      '            # TODO(3): 仅由 owner 在 finally 中 pop(key, None)\n' +
      '            pass\n',
    codeSenseHint: {
      pattern: '_?inflight',
      missingPattern: 'finally\\s*:',
      nudgeTitle: '编码实时提醒 · 注意异常清理边界',
      nudgeBody: '方向对了！但还没看到 try / finally 清理 self._inflight 槽位。若首次回源抛错不清理，后续请求会一直拿到失败的 Task。',
    },
    telemetrySpec: {
      card1Label: 'DB 并发回源次数',
      failBefore: '50 次',
      failAfter: '50 次',
      passAfter: '1 次',
      failSub: '50 并发在缓存失效瞬间全部穿透 DB',
      passSub: 'Singleflight 请求合并生效（▼ 98%）',
      card2Label: '模拟 P99 延迟',
      latBefore: '840 ms',
      latFail: '840 ms',
      latPass: '34 ms',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: '缓存击穿与并发请求合并（Singleflight）',
        scenario: `高并发热点商品缓存失效瞬间，50 个并发请求同时未命中本地缓存，全部穿透到后端数据库造成连接池被打满。\n\n请先运行 pytest -q 复现 50 次 DB 回源风暴，再在 src/cache_gateway.py 中实现进程内 inflight 并发请求合并（Singleflight），并确保异常后正确清理 inflight 槽位。\n\n${sourceContext ?? '知乎真实工程案例参考：《高并发读:本地缓存》《singleflight凭什么这么快?源码告诉你答案》'}`,
        learningGoal: '亲手复现缓存击穿并发穿透，通过进程内 inflight Task 合并将同 key 回源从 50 次压降到 1 次，并处理失败清理边界。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# 第一幕实战：缓存击穿与并发请求合并（Singleflight）\n\n' +
              '## 背景（来自知乎真实工程案例）\n' +
              '热点 Key 过期瞬间，大量并发读请求同时发现缓存未命中并回源数据库，导致数据库被打垮。\n\n' +
              '## 验收目标\n' +
              '1. 运行 `pytest -q` 观察 50 并发回源导致的失败。\n' +
              '2. 修改 `src/cache_gateway.py`，用 `inflight` 字典记录正在执行的回源 `asyncio.Task`，合并同 key 并发请求。\n' +
              '3. 确保回源成功后写入缓存，且无论成功还是异常都在 `finally` 中释放 `inflight[key]`。\n',
          },
          {
            path: 'src/cache_gateway.py',
            content:
              'import asyncio\n' +
              'from typing import Any, Awaitable, Callable\n\n\n' +
              'class CacheGateway:\n' +
              '    """存在缓存击穿缺陷的读网关：请使用 Singleflight 合并同 key 并发回源。"""\n\n' +
              '    def __init__(self, loader: Callable[[str], Awaitable[Any]]) -> None:\n' +
              '        self._loader = loader\n' +
              '        self._cache: dict[str, Any] = {}\n' +
              '        self._inflight: dict[str, asyncio.Task[Any]] = {}\n\n' +
              '    async def get(self, key: str) -> Any:\n' +
              '        if key in self._cache:\n' +
              '            return self._cache[key]\n' +
              '        # BUG: 50 个并发请求同时未命中时，会各自发起一次底层回源\n' +
              '        value = await self._loader(key)\n' +
              '        self._cache[key] = value\n' +
              '        return value\n',
          },
          {
            path: 'tests/test_singleflight.py',
            content:
              'import asyncio\n' +
              'import pytest\n' +
              'from src.cache_gateway import CacheGateway\n\n\n' +
              'def test_concurrent_cache_miss_coalesces_to_single_db_query():\n' +
              '    async def scenario():\n' +
              '        db_calls = 0\n\n' +
              '        async def slow_db(key: str) -> str:\n' +
              '            nonlocal db_calls\n' +
              '            db_calls += 1\n' +
              '            await asyncio.sleep(0.03)\n' +
              '            return f"product:{key}"\n\n' +
              '        gw = CacheGateway(slow_db)\n' +
              '        results = await asyncio.gather(*(gw.get("hot-sku-1") for _ in range(50)))\n' +
              '        assert results == ["product:hot-sku-1"] * 50\n' +
              '        assert db_calls == 1, f"期望回源 1 次，实际发生缓存击穿回源 {db_calls} 次"\n\n' +
              '        # 热读阶段不再回源\n' +
              '        cached = await gw.get("hot-sku-1")\n' +
              '        assert cached == "product:hot-sku-1"\n' +
              '        assert db_calls == 1\n\n' +
              '    asyncio.run(scenario())\n\n\n' +
              'def test_inflight_slot_is_cleaned_up_after_loader_failure():\n' +
              '    async def scenario():\n' +
              '        attempts = 0\n\n' +
              '        async def flaky_db(key: str) -> str:\n' +
              '            nonlocal attempts\n' +
              '            attempts += 1\n' +
              '            await asyncio.sleep(0.01)\n' +
              '            if attempts == 1:\n' +
              '                raise RuntimeError("db timeout")\n' +
              '            return f"recovered:{key}"\n\n' +
              '        gw = CacheGateway(flaky_db)\n' +
              '        with pytest.raises(RuntimeError, match="db timeout"):\n' +
              '            await gw.get("sku-2")\n\n' +
              '        # 下一次请求必须能重新回源成功，不能被残留的失败 Task 卡死\n' +
              '        assert await gw.get("sku-2") == "recovered:sku-2"\n' +
              '        assert attempts == 2\n\n' +
              '    asyncio.run(scenario())\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q`，观察 50 并发回源时 `db_calls` 的实际次数。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '第一个测试失败，提示实际发生缓存击穿回源 50 次而非 1 次。',
          },
          {
            key: 'inspect',
            instruction: '阅读 `src/cache_gateway.py`，说明为什么在 `await self._loader(key)` 窗口期内多个协程会同时穿透。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '首个协程挂起等待 DB 时缓存尚未写入，其余 49 个协程都走到未命中分支。',
          },
          {
            key: 'fix',
            instruction: '使用 `self._inflight` 复用同一 key 的 `asyncio.Task`，并在 `finally` 中安全移除已完成条目后运行 `pytest -q`。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '2 个测试全部通过：50 并发仅回源 1 次，异常后可恢复。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['2 passed', 'passed'] },
        tutorContext: {
          concepts: ['缓存击穿', 'Singleflight 请求合并', 'asyncio.Task 共享', 'finally 槽位清理'],
          likelyMisconceptions: ['以为只加本地 dict 缓存就能防击穿', '复用 Task 后忘记在 finally 删除 inflight 导致异常永久污染'],
          evidenceToNotice: ['50 次回源断言失败日志', 'self._inflight 生命周期', '异常恢复测试'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/cache_gateway.py',
            content:
              'import asyncio\n' +
              'from typing import Any, Awaitable, Callable\n\n\n' +
              'class CacheGateway:\n' +
              '    def __init__(self, loader: Callable[[str], Awaitable[Any]]) -> None:\n' +
              '        self._loader = loader\n' +
              '        self._cache: dict[str, Any] = {}\n' +
              '        self._inflight: dict[str, asyncio.Task[Any]] = {}\n\n' +
              '    async def get(self, key: str) -> Any:\n' +
              '        if key in self._cache:\n' +
              '            return self._cache[key]\n' +
              '        task = self._inflight.get(key)\n' +
              '        is_owner = False\n' +
              '        if task is None:\n' +
              '            is_owner = True\n' +
              '            async def _load() -> Any:\n' +
              '                value = await self._loader(key)\n' +
              '                self._cache[key] = value\n' +
              '                return value\n' +
              '            task = asyncio.create_task(_load())\n' +
              '            self._inflight[key] = task\n' +
              '        try:\n' +
              '            return await asyncio.shield(task)\n' +
              '        finally:\n' +
              '            if is_owner and self._inflight.get(key) is task:\n' +
              '                self._inflight.pop(key, None)\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
  'case-redis-bigkey': {
    domain: 'Redis 单线程内核 · 大 Key 治理',
    domainKey: 'redis',
    jobTrack: 'software',
    runeId: 'SW3',
    featured: false,
    zhidaPrompt: 'Redis 单线程模型下为什么 DEL 大 Hash 会导致全实例卡顿？SCAN 分批删除与 UNLINK 异步释放的底层差异是什么？',
    planningGoal: '深入掌握 Redis 单线程事件循环、大 Key / 热 Key 诊断与 UNLINK 渐进式清理实战',
    matchPattern: /(大\s*key|bigkey|unlink|lazyfree|hscan|单线程阻塞)/i,
    skeletonCode:
      'def purge_big_hash(client, key: str, batch_size: int = 200) -> None:\n' +
      '    # TODO(1): 使用 cursor = 0 循环调用 client.hscan(key, cursor=cursor, count=batch_size)\n' +
      '    # TODO(2): 分批调用 client.hdel(key, *fields)，最后用 client.unlink(key) 异步释放\n' +
      '    pass\n',
    codeSenseHint: {
      pattern: 'hscan|unlink',
      missingPattern: 'unlink',
      nudgeTitle: '编码实时提醒 · 记得异步解绑主 Key',
      nudgeBody: '分批 HSCAN + HDEL 很稳！别忘了最后调用 client.unlink(key) 彻底移除空 Hash 键，同时不要使用同步 client.delete(key)。',
    },
    telemetrySpec: {
      card1Label: '单命令主线程阻塞',
      failBefore: '0.4 ms',
      failAfter: '300.0 ms',
      passAfter: '0.8 ms',
      failSub: '同步 DEL 5 万字段卡死 Redis 事件循环',
      passSub: 'HSCAN 分批 + UNLINK 异步回收（▼ 99.7%）',
      card2Label: '小 Key P99 延迟',
      latBefore: '185 ms',
      latFail: '185 ms',
      latPass: '4 ms',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: 'Redis 大 Key 单线程阻塞与渐进式异步清理',
        scenario: `线上 Redis 出现周期性 250ms+ 响应毛刺，慢日志显示定时任务直接对包含 5 万个字段的大 Hash 执行了同步 DEL。\n\n请运行 pytest -q 复现单线程事件循环阻塞，然后修改 src/redis_cleaner.py，使用分批 HSCAN + HDEL（或异步 UNLINK）把单次主线程阻塞压降到 5ms 以内。\n\n${sourceContext ?? '知乎真实工程案例参考：《Redis 大key怎么排查和删除?DEL 百万字段的 Hash 卡 0.3 秒》'}`,
        learningGoal: '理解 Redis 单线程命令队列阻塞机理，掌握分批 HSCAN 清理与 UNLINK 异步释放的工程写法。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# Redis 大 Key 单线程阻塞治理\n\n' +
              '运行 `pytest -q` 观察同步 `DEL` 导致单线程主循环阻塞超标，修改 `src/redis_cleaner.py` 实现低延迟渐进式清理。\n',
          },
          {
            path: 'src/redis_cleaner.py',
            content:
              'class SimulatedRedis:\n' +
              '    """模拟单线程 Redis 命令执行耗时：同步 DEL 按元素数 O(N) 阻塞，UNLINK/小批 HDEL 耗时极低。"""\n\n' +
              '    def __init__(self, hashes: dict[str, dict[str, str]]) -> None:\n' +
              '        self.hashes = {k: dict(v) for k, v in hashes.items()}\n' +
              '        self.max_single_command_ms = 0.0\n' +
              '        self.commands: list[str] = []\n\n' +
              '    def delete(self, key: str) -> int:\n' +
              '        fields = self.hashes.pop(key, None)\n' +
              '        if fields is None:\n' +
              '            return 0\n' +
              '        cost_ms = len(fields) * 0.006\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, cost_ms)\n' +
              '        self.commands.append(f"DEL {key}")\n' +
              '        return 1\n\n' +
              '    def unlink(self, key: str) -> int:\n' +
              '        if key not in self.hashes:\n' +
              '            return 0\n' +
              '        del self.hashes[key]\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, 0.08)\n' +
              '        self.commands.append(f"UNLINK {key}")\n' +
              '        return 1\n\n' +
              '    def hscan(self, key: str, cursor: int = 0, count: int = 200) -> tuple[int, list[str]]:\n' +
              '        keys = list(self.hashes.get(key, {}).keys())\n' +
              '        batch = keys[cursor : cursor + count]\n' +
              '        next_cursor = 0 if cursor + count >= len(keys) else cursor + count\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, len(batch) * 0.002)\n' +
              '        self.commands.append(f"HSCAN {key} {cursor} COUNT {count}")\n' +
              '        return next_cursor, batch\n\n' +
              '    def hdel(self, key: str, *fields: str) -> int:\n' +
              '        target = self.hashes.get(key)\n' +
              '        if not target:\n' +
              '            return 0\n' +
              '        removed = sum(1 for f in fields if target.pop(f, None) is not None)\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, removed * 0.004)\n' +
              '        self.commands.append(f"HDEL {key} ({removed})")\n' +
              '        return removed\n\n\n' +
              'def purge_big_hash(client: SimulatedRedis, key: str, batch_size: int = 200) -> None:\n' +
              '    # BUG: 直接同步 DEL 5 万字段大 Hash 会阻塞主线程 ~300ms\n' +
              '    client.delete(key)\n',
          },
          {
            path: 'tests/test_redis_cleaner.py',
            content:
              'from src.redis_cleaner import SimulatedRedis, purge_big_hash\n\n\n' +
              'def test_purge_big_hash_does_not_stall_main_thread():\n' +
              '    big_hash = {f"f:{i}": "payload" for i in range(50_000)}\n' +
              '    client = SimulatedRedis({"session:big": big_hash})\n' +
              '    purge_big_hash(client, "session:big", batch_size=200)\n' +
              '    assert "session:big" not in client.hashes\n' +
              '    assert client.max_single_command_ms < 5.0, (\n' +
              '        f"单条命令阻塞 {client.max_single_command_ms:.1f}ms 超过 5ms 红线！commands={client.commands[:3]}"\n' +
              '    )\n' +
              '    assert not any(cmd.startswith("DEL ") for cmd in client.commands)\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q` 查看同步 `DEL` 引发的主线程阻塞耗时。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '测试失败，显示单条 DEL 命令阻塞 300.0ms 超过 5ms 红线。',
          },
          {
            key: 'fix',
            instruction: '修改 `purge_big_hash`，改用 `client.unlink(key)` 或分批 `hscan` + `hdel` + `unlink` 清理大 Hash。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '测试通过，单条命令最大阻塞 < 5ms 且大 Hash 已彻底移除。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['1 passed', 'passed'] },
        tutorContext: {
          concepts: ['Redis 单线程事件循环', 'O(N) 大 Key 删除阻塞', 'UNLINK 异步释放', 'HSCAN 分批治理'],
          likelyMisconceptions: ['认为 DEL 永远是 O(1)', '忽略 Redis 默认未开启 lazyfree'],
          evidenceToNotice: ['max_single_command_ms 阻塞值', '命令序列中是否出现同步 DEL'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/redis_cleaner.py',
            content:
              'class SimulatedRedis:\n' +
              '    def __init__(self, hashes: dict[str, dict[str, str]]) -> None:\n' +
              '        self.hashes = {k: dict(v) for k, v in hashes.items()}\n' +
              '        self.max_single_command_ms = 0.0\n' +
              '        self.commands: list[str] = []\n\n' +
              '    def delete(self, key: str) -> int:\n' +
              '        fields = self.hashes.pop(key, None)\n' +
              '        if fields is None:\n' +
              '            return 0\n' +
              '        cost_ms = len(fields) * 0.006\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, cost_ms)\n' +
              '        self.commands.append(f"DEL {key}")\n' +
              '        return 1\n\n' +
              '    def unlink(self, key: str) -> int:\n' +
              '        if key not in self.hashes:\n' +
              '            return 0\n' +
              '        del self.hashes[key]\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, 0.08)\n' +
              '        self.commands.append(f"UNLINK {key}")\n' +
              '        return 1\n\n' +
              '    def hscan(self, key: str, cursor: int = 0, count: int = 200) -> tuple[int, list[str]]:\n' +
              '        keys = list(self.hashes.get(key, {}).keys())\n' +
              '        batch = keys[cursor : cursor + count]\n' +
              '        next_cursor = 0 if cursor + count >= len(keys) else cursor + count\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, len(batch) * 0.002)\n' +
              '        self.commands.append(f"HSCAN {key} {cursor} COUNT {count}")\n' +
              '        return next_cursor, batch\n\n' +
              '    def hdel(self, key: str, *fields: str) -> int:\n' +
              '        target = self.hashes.get(key)\n' +
              '        if not target:\n' +
              '            return 0\n' +
              '        removed = sum(1 for f in fields if target.pop(f, None) is not None)\n' +
              '        self.max_single_command_ms = max(self.max_single_command_ms, removed * 0.004)\n' +
              '        self.commands.append(f"HDEL {key} ({removed})")\n' +
              '        return removed\n\n\n' +
              'def purge_big_hash(client: SimulatedRedis, key: str, batch_size: int = 200) -> None:\n' +
              '    cursor = 0\n' +
              '    while True:\n' +
              '        cursor, fields = client.hscan(key, cursor=cursor, count=batch_size)\n' +
              '        if fields:\n' +
              '            client.hdel(key, *fields)\n' +
              '        if cursor == 0:\n' +
              '            break\n' +
              '    client.unlink(key)\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
  'case-mysql-covering-index': {
    domain: 'MySQL / B+ 树索引 · EXPLAIN 回表',
    domainKey: 'mysql',
    jobTrack: 'software',
    runeId: 'SW2',
    featured: false,
    zhidaPrompt: '为什么 MySQL 联合索引跳过最左列或在索引列使用函数会导致全表扫描？覆盖索引如何消除二次回表随机 I/O？',
    planningGoal: '精通 MySQL B+ 树联合索引最左前缀、EXPLAIN 执行计划分析、覆盖索引与慢 SQL 调优',
    matchPattern: /(联合索引|最左前缀|覆盖索引|回表|explain|慢\s*sql|全表扫描)/i,
    skeletonCode:
      'import sqlite3\n\n' +
      'INDEX_DDL = """\n' +
      '-- TODO(1): 设计联合覆盖索引 (user_id, status, created_at DESC, amount, id)\n' +
      'CREATE INDEX IF NOT EXISTS idx_orders_cover ON orders(user_id, status, created_at DESC, amount, id);\n' +
      '"""\n\n' +
      'QUERY_SQL = """\n' +
      '-- TODO(2): 去掉 substr(created_at, 1, 7)，改用半开区间 created_at >= ? AND created_at < ?\n' +
      'SELECT id, created_at, amount FROM orders WHERE user_id = ? AND status = ? AND created_at >= ? AND created_at < ? ORDER BY created_at DESC LIMIT 20\n' +
      '"""\n\n\n' +
      'def fetch_recent_paid_orders(conn: sqlite3.Connection, user_id: int, status: str, month_prefix: str) -> list[tuple]:\n' +
      '    # TODO(3): 计算下个月第一天并传入 4 个参数\n' +
      '    return conn.execute(QUERY_SQL, (user_id, status, f"{month_prefix}-01", "2026-12-01")).fetchall()\n',
    codeSenseHint: {
      pattern: 'user_id.*status',
      missingPattern: 'created_at\\s*>=',
      nudgeTitle: '编码实时提醒 · 消除索引列函数计算',
      nudgeBody: '索引列顺序已经符合最左前缀！下一步把 WHERE 中的 substr(created_at, 1, 7) 改为 created_at >= ? AND created_at < ? 范围查询即可命中覆盖索引。',
    },
    telemetrySpec: {
      card1Label: 'EXPLAIN 执行计划',
      failBefore: 'COVERING',
      failAfter: 'SCAN orders',
      passAfter: 'COVERING INDEX',
      failSub: '函数计算 + 错序索引引发全表扫描',
      passSub: 'B+ 树联合覆盖索引直出（零回表）',
      card2Label: '查询耗时',
      latBefore: '940 ms',
      latFail: '940 ms',
      latPass: '6 ms',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: 'MySQL 联合索引最左前缀失效与覆盖索引回表优化',
        scenario: `订单列表查询在 10,000 行数据上触发全表扫描（SCAN orders）：既存在索引列顺序违背最左前缀，又在日期列上使用 substr() 函数导致索引失效，同时 SELECT * 引发大量回表。\n\n请运行 pytest -q 观察真实 B-Tree EXPLAIN QUERY PLAN 输出，再优化 src/order_query_repo.py 中的联合覆盖索引与范围查询 SQL。\n\n${sourceContext ?? '知乎真实工程案例参考：《MySQL 索引底层原理:从 B + 树到索引失效》《explain都看不懂,优化个毛的慢SQL呀》'}`,
        learningGoal: '通过真实 B-Tree EXPLAIN QUERY PLAN 消除全表扫描与回表，掌握联合索引列序与覆盖索引设计。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# 联合索引最左前缀与覆盖索引优化\n\n' +
              '运行 `pytest -q` 查看 `EXPLAIN QUERY PLAN` 计划中的 `SCAN orders` 全表扫描，修改 `src/order_query_repo.py` 命中 `USING COVERING INDEX`。\n',
          },
          {
            path: 'src/order_query_repo.py',
            content:
              'import sqlite3\n\n' +
              'INDEX_DDL = """\n' +
              '-- BUG: 联合索引把 created_at 放在最左，导致按 user_id + status 查询无法命中；且未覆盖 amount\n' +
              'CREATE INDEX IF NOT EXISTS idx_orders_bad ON orders(created_at, status);\n' +
              '"""\n\n' +
              'QUERY_SQL = """\n' +
              '-- BUG: 在 created_at 上做函数计算导致范围索引失效，且 SELECT * 无法走覆盖索引\n' +
              'SELECT id, created_at, amount\n' +
              'FROM orders\n' +
              'WHERE user_id = ? AND status = ? AND substr(created_at, 1, 7) = ?\n' +
              'ORDER BY created_at DESC\n' +
              'LIMIT 20\n' +
              '"""\n\n\n' +
              'def fetch_recent_paid_orders(conn: sqlite3.Connection, user_id: int, status: str, month_prefix: str) -> list[tuple]:\n' +
              '    # 提示：把 month_prefix (如 "2026-11") 改写为半开区间范围条件 created_at >= ? AND created_at < ?\n' +
              '    return conn.execute(QUERY_SQL, (user_id, status, month_prefix)).fetchall()\n',
          },
          {
            path: 'tests/test_order_index_plan.py',
            content:
              'import sqlite3\n' +
              'from src.order_query_repo import INDEX_DDL, QUERY_SQL, fetch_recent_paid_orders\n\n\n' +
              'def _seed_db() -> sqlite3.Connection:\n' +
              '    conn = sqlite3.connect(":memory:")\n' +
              '    conn.execute(\n' +
              '        "CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INT, status TEXT, created_at TEXT, amount INT, payload TEXT)"\n' +
              '    )\n' +
              '    rows = [\n' +
              '        (i, i % 100, "PAID" if i % 3 else "CANCELLED", f"2026-11-{(i % 28) + 1:02d} 10:00:00", 100 + i, "x" * 64)\n' +
              '        for i in range(1, 3001)\n' +
              '    ]\n' +
              '    conn.executemany("INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?)", rows)\n' +
              '    conn.executescript(INDEX_DDL)\n' +
              '    return conn\n\n\n' +
              'def test_query_uses_covering_index_without_full_table_scan():\n' +
              '    conn = _seed_db()\n' +
              '    rows = fetch_recent_paid_orders(conn, 42, "PAID", "2026-11")\n' +
              '    assert len(rows) == 20\n' +
              '    assert all(r[1].startswith("2026-11") for r in rows)\n\n' +
              '    # 检查执行计划：禁止 SCAN orders 全表扫描，且必须命中 COVERING INDEX\n' +
              '    param_count = QUERY_SQL.count("?")\n' +
              '    sample_params = (42, "PAID", "2026-11-01", "2026-12-01") if param_count == 4 else (42, "PAID", "2026-11")\n' +
              '    plan = " | ".join(str(r[3]) for r in conn.execute(f"EXPLAIN QUERY PLAN {QUERY_SQL}", sample_params).fetchall())\n' +
              '    assert "SCAN orders" not in plan, f"执行计划发生全表扫描：{plan}"\n' +
              '    assert "COVERING INDEX" in plan, f"未命中覆盖索引，仍需回表：{plan}"\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q` 观察 `EXPLAIN QUERY PLAN` 报告的全表扫描（`SCAN orders`）。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '测试失败，执行计划显示 SCAN orders 且未命中 COVERING INDEX。',
          },
          {
            key: 'fix',
            instruction: '设计联合覆盖索引 `(user_id, status, created_at, amount)`，并把 `substr(created_at, 1, 7)` 改写为范围比较 `created_at >= ? AND created_at < ?`。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '测试通过，执行计划命中 `SEARCH orders USING COVERING INDEX`。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['1 passed', 'passed'] },
        tutorContext: {
          concepts: ['B+ 树最左前缀原则', '索引列函数失效', '覆盖索引消除回表', 'EXPLAIN 执行计划'],
          likelyMisconceptions: ['把范围列放在等值列前面', '继续在 WHERE 对索引列使用 substr() 函数'],
          evidenceToNotice: ['EXPLAIN QUERY PLAN 中的 SCAN vs SEARCH USING COVERING INDEX'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/order_query_repo.py',
            content:
              'import sqlite3\n\n' +
              'INDEX_DDL = """\n' +
              'CREATE INDEX IF NOT EXISTS idx_orders_cover ON orders(user_id, status, created_at DESC, amount, id);\n' +
              '"""\n\n' +
              'QUERY_SQL = """\n' +
              'SELECT id, created_at, amount\n' +
              'FROM orders\n' +
              'WHERE user_id = ? AND status = ? AND created_at >= ? AND created_at < ?\n' +
              'ORDER BY created_at DESC\n' +
              'LIMIT 20\n' +
              '"""\n\n\n' +
              'def _next_month(month_prefix: str) -> str:\n' +
              '    year, month = map(int, month_prefix.split("-"))\n' +
              '    return f"{year + 1}-01-01" if month == 12 else f"{year:04d}-{month + 1:02d}-01"\n\n\n' +
              'def fetch_recent_paid_orders(conn: sqlite3.Connection, user_id: int, status: str, month_prefix: str) -> list[tuple]:\n' +
              '    return conn.execute(QUERY_SQL, (user_id, status, f"{month_prefix}-01", _next_month(month_prefix))).fetchall()\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
  'case-mysql-deadlock': {
    domain: 'InnoDB 并发事务 · 死锁与原子扣减',
    domainKey: 'mysql',
    jobTrack: 'software',
    runeId: 'SW4',
    featured: false,
    zhidaPrompt: 'InnoDB 为什么会因为交叉加锁顺序和间隙锁触发 1213 Deadlock？如何用统一加锁顺序与原子条件扣减根治？',
    planningGoal: '攻克 InnoDB 行锁、间隙锁（Next-Key Lock）、死锁排查与高并发库存扣减一致性',
    matchPattern: /(死锁|deadlock|间隙锁|next-key|行锁|innodb.*锁|交叉加锁|超卖)/i,
    skeletonCode:
      'import threading\nimport time\n\nclass DeadlockError(RuntimeError):\n    pass\n\nclass InventoryStore:\n    def __init__(self, stock: dict[int, int]) -> None:\n        self.stock = dict(stock)\n        self.locks = {k: threading.Lock() for k in stock}\n\n    def transfer(self, from_id: int, to_id: int, qty: int) -> bool:\n        if from_id == to_id or qty <= 0:\n            return False\n        # TODO(1): 使用 sorted((from_id, to_id)) 统一按升序获取锁，打破环路等待\n        first, second = from_id, to_id\n        if not self.locks[first].acquire(timeout=0.5):\n            raise DeadlockError(f"1213 Deadlock waiting for lock {first}")\n        try:\n            time.sleep(0.002)\n            if not self.locks[second].acquire(timeout=0.5):\n                raise DeadlockError(f"1213 Deadlock waiting for lock {second}")\n            try:\n                if self.stock[from_id] < qty:\n                    return False\n                self.stock[from_id] -= qty\n                self.stock[to_id] += qty\n                return True\n            finally:\n                self.locks[second].release()\n        finally:\n            self.locks[first].release()\n',
    codeSenseHint: {
      pattern: 'sorted|min\\(',
      nudgeTitle: '编码实时提醒 · 统一锁序已就位',
      nudgeBody: '通过全局一致的资源 ID 升序加锁可以彻底破坏死锁的循环等待条件，现在可以直接运行 pytest 验证 24 并发双向调拨！',
    },
    telemetrySpec: {
      card1Label: '1213 Deadlock 次数',
      failBefore: '0 次',
      failAfter: '死锁中断',
      passAfter: '0 次',
      failSub: '双向交叉加锁形成等待环',
      passSub: '统一锁序零死锁 · 库存守恒 2000',
      card2Label: '并发调拨耗时',
      latBefore: '150+ ms',
      latFail: '150+ ms',
      latPass: '18 ms',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: 'InnoDB 交叉加锁死锁排查与统一加锁顺序修复',
        scenario: `高并发转账/库存调拨任务频繁报 1213 Deadlock：事务 A 先锁资源 1 再锁资源 2，事务 B 相反顺序加锁导致环路等待。\n\n请运行 pytest -q 复现死锁检测异常，再修改 src/inventory_tx.py 统一按资源 ID 升序加锁，并保证扣减满足余额非负约束。\n\n${sourceContext ?? '知乎真实工程案例参考：《MySQL造成死锁的原因有哪些呢?如何避免?》《MySQL 锁篇:行锁、间隙锁与死锁》'}`,
        learningGoal: '理解交叉加锁形成等待环的本质，通过确定性加锁顺序彻底消除并发死锁并保障资金/库存守恒。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# 并发事务交叉加锁死锁修复\n\n' +
              '运行 `pytest -q` 复现相反加锁顺序导致的 `DeadlockError`，修改 `src/inventory_tx.py` 统一加锁顺序。\n',
          },
          {
            path: 'src/inventory_tx.py',
            content:
              'import threading\n' +
              'import time\n\n\n' +
              'class DeadlockError(RuntimeError):\n' +
              '    pass\n\n\n' +
              'class InventoryStore:\n' +
              '    def __init__(self, stock: dict[int, int]) -> None:\n' +
              '        self.stock = dict(stock)\n' +
              '        self.locks = {k: threading.Lock() for k in stock}\n\n' +
              '    def transfer(self, from_id: int, to_id: int, qty: int) -> bool:\n' +
              '        if from_id == to_id or qty <= 0:\n' +
              '            return False\n' +
              '        # BUG: 按入参顺序直接加锁，(1->2) 与 (2->1) 并发执行时必然死锁\n' +
              '        first, second = from_id, to_id\n' +
              '        if not self.locks[first].acquire(timeout=0.15):\n' +
              '            raise DeadlockError(f"1213 Deadlock waiting for lock {first}")\n' +
              '        try:\n' +
              '            time.sleep(0.01)\n' +
              '            if not self.locks[second].acquire(timeout=0.15):\n' +
              '                raise DeadlockError(f"1213 Deadlock waiting for lock {second}")\n' +
              '            try:\n' +
              '                if self.stock[from_id] < qty:\n' +
              '                    return False\n' +
              '                self.stock[from_id] -= qty\n' +
              '                self.stock[to_id] += qty\n' +
              '                return True\n' +
              '            finally:\n' +
              '                self.locks[second].release()\n' +
              '        finally:\n' +
              '            self.locks[first].release()\n',
          },
          {
            path: 'tests/test_deadlock_free.py',
            content:
              'from concurrent.futures import ThreadPoolExecutor\n' +
              'from src.inventory_tx import InventoryStore\n\n\n' +
              'def test_concurrent_bidirectional_transfers_never_deadlock():\n' +
              '    store = InventoryStore({1: 1000, 2: 1000})\n\n' +
              '    def worker(i: int) -> bool:\n' +
              '        return store.transfer(1, 2, 10) if i % 2 == 0 else store.transfer(2, 1, 10)\n\n' +
              '    with ThreadPoolExecutor(max_workers=8) as pool:\n' +
              '        results = list(pool.map(worker, range(24)))\n' +
              '    assert all(results)\n' +
              '    assert store.stock[1] + store.stock[2] == 2000\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q`，观察双向并发调拨触发 `1213 Deadlock`。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '测试抛出 DeadlockError，显示两个线程互相等待对方持有的锁。',
          },
          {
            key: 'fix',
            instruction: '在 `transfer` 中将加锁顺序统一为 `min(from_id, to_id)` → `max(from_id, to_id)` 并重跑验证。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '24 次并发双向调拨 0 死锁且总库存守恒 2000。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['1 passed', 'passed'] },
        tutorContext: {
          concepts: ['死锁等待环', '统一加锁顺序', '原子扣减防超卖', 'SHOW ENGINE INNODB STATUS'],
          likelyMisconceptions: ['试图用 sleep 或重试掩盖锁顺序缺陷'],
          evidenceToNotice: ['DeadlockError 报错与 first/second 加锁顺序'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/inventory_tx.py',
            content:
              'import threading\n' +
              'import time\n\n\n' +
              'class DeadlockError(RuntimeError):\n' +
              '    pass\n\n\n' +
              'class InventoryStore:\n' +
              '    def __init__(self, stock: dict[int, int]) -> None:\n' +
              '        self.stock = dict(stock)\n' +
              '        self.locks = {k: threading.Lock() for k in stock}\n\n' +
              '    def transfer(self, from_id: int, to_id: int, qty: int) -> bool:\n' +
              '        if from_id == to_id or qty <= 0:\n' +
              '            return False\n' +
              '        first, second = sorted((from_id, to_id))\n' +
              '        if not self.locks[first].acquire(timeout=0.5):\n' +
              '            raise DeadlockError(f"1213 Deadlock waiting for lock {first}")\n' +
              '        try:\n' +
              '            time.sleep(0.002)\n' +
              '            if not self.locks[second].acquire(timeout=0.5):\n' +
              '                raise DeadlockError(f"1213 Deadlock waiting for lock {second}")\n' +
              '            try:\n' +
              '                if self.stock[from_id] < qty:\n' +
              '                    return False\n' +
              '                self.stock[from_id] -= qty\n' +
              '                self.stock[to_id] += qty\n' +
              '                return True\n' +
              '            finally:\n' +
              '                self.locks[second].release()\n' +
              '        finally:\n' +
              '            self.locks[first].release()\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
  'case-kafka-rebalance': {
    domain: 'Kafka 消息队列 · Rebalance 积压治理',
    domainKey: 'kafka',
    jobTrack: 'software',
    runeId: 'SW6',
    featured: false,
    zhidaPrompt: 'Kafka 消费者单批处理超时为什么会触发反复 Rebalance 与消息重复消费？max.poll.records 与幂等去重应如何配合？',
    planningGoal: '掌握 Kafka Consumer Group Rebalance 机制、消息积压排查与端到端幂等消费架构',
    matchPattern: /(kafka|rebalance|消息积压|consumer\s*lag|max\.poll|消息丢失|重复消费)/i,
    skeletonCode:
      'from dataclasses import dataclass\n\n@dataclass\nclass OrderEvent:\n    event_id: str\n    order_id: str\n    process_ms: int\n\nclass OrderConsumer:\n    def __init__(self, max_poll_interval_ms: int = 1000) -> None:\n        self.max_poll_interval_ms = max_poll_interval_ms\n        # TODO(1): 调小 max_poll_records（如 10），确保单批耗时 <= max_poll_interval_ms\n        self.max_poll_records = 500\n        self.rebalance_count = 0\n        self.processed_orders: list[str] = []\n        # TODO(2): 维护 self._seen_events: set[str] = set() 做 event_id 幂等去重\n\n    def consume_all(self, queue: list[OrderEvent]) -> None:\n        offset = 0\n        while offset < len(queue):\n            batch = queue[offset : offset + self.max_poll_records]\n            if sum(item.process_ms for item in batch) > self.max_poll_interval_ms:\n                self.rebalance_count += 1\n            for item in batch:\n                self.processed_orders.append(item.order_id)\n            offset += len(batch)\n',
    codeSenseHint: {
      pattern: 'max_poll_records',
      missingPattern: 'seen|dedup|set\\(',
      nudgeTitle: '编码实时提醒 · 别漏了消费端幂等去重',
      nudgeBody: '限制 max_poll_records 可以消除 Rebalance 超时，但上游重投消息仍会导致重复扣款，记得用 set 按 event_id 去重。',
    },
    telemetrySpec: {
      card1Label: 'Rebalance / 重复消费',
      failBefore: '0 次',
      failAfter: '1次 / 5条重复',
      passAfter: '0次 / 0重复',
      failSub: '单批 2700ms 超时触发 Rebalance 风暴',
      passSub: '限批稳态消费 + 100% 幂等去重',
      card2Label: '单批处理耗时',
      latBefore: '2700 ms',
      latFail: '2700 ms',
      latPass: '600 ms',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: 'Kafka 消费超时触发 Rebalance 风暴与幂等提交治理',
        scenario: `订单 Topic 出现 10 万条积压并伴随重复扣款：消费者一次拉取过多消息导致处理耗时超过 max.poll.interval.ms 被踢出消费组，反复触发 Rebalance；同时缺少幂等去重导致重投消息被重复执行。\n\n请运行 pytest -q 复现 Rebalance 风暴与重复扣款，再修复 src/order_consumer.py。\n\n${sourceContext ?? '知乎真实工程案例参考：《别再乱排查了!Kafka 消息积压、重复、丢失,根源基本都是 Rebalance!》'}`,
        learningGoal: '理解 max.poll.records 与 max.poll.interval.ms 的约束关系，实现无 Rebalance 的批量拉取与幂等消费。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# Kafka Rebalance 风暴与幂等消费修复\n\n' +
              '运行 `pytest -q` 观察单批拉取过大导致的 `rebalance_count > 0` 与重复扣款问题，修复 `src/order_consumer.py`。\n',
          },
          {
            path: 'src/order_consumer.py',
            content:
              'from dataclasses import dataclass\n\n\n' +
              '@dataclass\n' +
              'class OrderEvent:\n' +
              '    event_id: str\n' +
              '    order_id: str\n' +
              '    process_ms: int\n\n\n' +
              'class OrderConsumer:\n' +
              '    def __init__(self, max_poll_interval_ms: int = 1000) -> None:\n' +
              '        self.max_poll_interval_ms = max_poll_interval_ms\n' +
              '        self.max_poll_records = 500  # BUG: 单次拉取过大，极易超出 max_poll_interval_ms\n' +
              '        self.rebalance_count = 0\n' +
              '        self.processed_orders: list[str] = []\n\n' +
              '    def consume_all(self, queue: list[OrderEvent]) -> None:\n' +
              '        offset = 0\n' +
              '        while offset < len(queue):\n' +
              '            batch = queue[offset : offset + self.max_poll_records]\n' +
              '            batch_cost = sum(item.process_ms for item in batch)\n' +
              '            if batch_cost > self.max_poll_interval_ms:\n' +
              '                self.rebalance_count += 1\n' +
              '            for item in batch:\n' +
              '                # BUG: 未按 event_id 做幂等去重\n' +
              '                self.processed_orders.append(item.order_id)\n' +
              '            offset += len(batch)\n',
          },
          {
            path: 'tests/test_rebalance_guard.py',
            content:
              'from src.order_consumer import OrderConsumer, OrderEvent\n\n\n' +
              'def test_consumer_avoids_rebalance_and_deduplicates_redeliveries():\n' +
              '    events = [OrderEvent(event_id=f"ev-{i}", order_id=f"ord-{i}", process_ms=60) for i in range(40)]\n' +
              '    # 模拟重投的重复消息\n' +
              '    events.extend(events[:5])\n\n' +
              '    consumer = OrderConsumer(max_poll_interval_ms=1000)\n' +
              '    consumer.consume_all(events)\n\n' +
              '    assert consumer.rebalance_count == 0, f"触发了 {consumer.rebalance_count} 次 Rebalance！"\n' +
              '    assert len(consumer.processed_orders) == 40, f"发生重复消费，实际处理 {len(consumer.processed_orders)} 条"\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q`，记录触发的 Rebalance 次数与重复处理条数。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '单批 45 条总耗时 2700ms > 1000ms 触发 Rebalance，且重复处理了 5 条消息。',
          },
          {
            key: 'fix',
            instruction: '合理限制 `max_poll_records`（如 <= 10）并记录已处理的 `event_id` 集合做幂等去重，重跑 `pytest -q`。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: 'rebalance_count == 0 且去重后恰好处理 40 条订单。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['1 passed', 'passed'] },
        tutorContext: {
          concepts: ['max.poll.interval.ms', 'max.poll.records 调优', 'Rebalance 触发条件', '消费端幂等去重'],
          likelyMisconceptions: ['以为心跳线程活着就不会触发 Rebalance', '只调大超时而不限制单批拉取量'],
          evidenceToNotice: ['rebalance_count', 'processed_orders 去重数量'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/order_consumer.py',
            content:
              'from dataclasses import dataclass\n\n\n' +
              '@dataclass\n' +
              'class OrderEvent:\n' +
              '    event_id: str\n' +
              '    order_id: str\n' +
              '    process_ms: int\n\n\n' +
              'class OrderConsumer:\n' +
              '    def __init__(self, max_poll_interval_ms: int = 1000) -> None:\n' +
              '        self.max_poll_interval_ms = max_poll_interval_ms\n' +
              '        self.max_poll_records = 10\n' +
              '        self.rebalance_count = 0\n' +
              '        self.processed_orders: list[str] = []\n' +
              '        self._seen_events: set[str] = set()\n\n' +
              '    def consume_all(self, queue: list[OrderEvent]) -> None:\n' +
              '        offset = 0\n' +
              '        while offset < len(queue):\n' +
              '            batch = queue[offset : offset + self.max_poll_records]\n' +
              '            batch_cost = sum(item.process_ms for item in batch)\n' +
              '            if batch_cost > self.max_poll_interval_ms:\n' +
              '                self.rebalance_count += 1\n' +
              '            for item in batch:\n' +
              '                if item.event_id in self._seen_events:\n' +
              '                    continue\n' +
              '                self._seen_events.add(item.event_id)\n' +
              '                self.processed_orders.append(item.order_id)\n' +
              '            offset += len(batch)\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
  'case-linux-perf': {
    domain: 'Linux 系统排障 · OOM 与连接状态',
    domainKey: 'linux_shell',
    jobTrack: 'software',
    runeId: 'SW7',
    featured: false,
    zhidaPrompt: 'Linux 排障中为什么不能用 free 内存判断 OOM 风险，而要看 MemAvailable / cgroup RSS 与 ss -tan 的 CLOSE-WAIT/TIME-WAIT？',
    planningGoal: '掌握 Linux CPU/内存/磁盘/TCP 连接全链路排障（free/iostat/ss/dmesg/perf）实战能力',
    matchPattern: /(linux|oom|time_wait|close_wait|容器.*排障|系统负载|iostat|ss -tan|memavailable)/i,
    skeletonCode:
      'def parse_meminfo_pressure(meminfo_text: str) -> dict:\n' +
      '    metrics: dict[str, int] = {}\n' +
      '    for line in meminfo_text.splitlines():\n' +
      '        if ":" not in line: continue\n' +
      '        key, rest = line.split(":", 1)\n' +
      '        parts = rest.strip().split()\n' +
      '        if parts and parts[0].isdigit(): metrics[key.strip()] = int(parts[0])\n' +
      '    total = metrics.get("MemTotal", 1)\n' +
      '    # TODO(1): 优先读取 MemAvailable（含可回收 Page Cache），仅缺失时回退 MemFree\n' +
      '    usable = metrics.get("MemFree", 0)\n' +
      '    available_ratio = round(usable / total, 4)\n' +
      '    return {"available_ratio": available_ratio, "oom_risk": available_ratio < 0.15}\n\n' +
      'def analyze_tcp_states(ss_output: str) -> dict[str, int]:\n' +
      '    counts: dict[str, int] = {}\n' +
      '    for line in ss_output.splitlines():\n' +
      '        stripped = line.strip()\n' +
      '        if not stripped or stripped.startswith("State"): continue\n' +
      '        state = stripped.split()[0]\n' +
      '        # TODO(2): 保留 CLOSE-WAIT 统计，不要跳过\n' +
      '        counts[state] = counts.get(state, 0) + 1\n' +
      '    return counts\n',
    codeSenseHint: {
      pattern: 'MemAvailable',
      nudgeTitle: '编码实时提醒 · 已切换到 MemAvailable',
      nudgeBody: 'MemAvailable 正确计入了可回收的 Page Cache，同时确认 analyze_tcp_states 没有跳过 CLOSE-WAIT 即可运行验证。',
    },
    telemetrySpec: {
      card1Label: 'OOM 误报 / 泄漏漏报',
      failBefore: '精准诊断',
      failAfter: '误报+漏报',
      passAfter: '100% 精准',
      failSub: 'MemFree 误判 Page Cache 且漏统 CLOSE-WAIT',
      passSub: 'MemAvailable 40% 健康 + 捕获 2 条 CLOSE-WAIT',
      card2Label: '巡检准确率',
      latBefore: '0%',
      latFail: '0%',
      latPass: '100%',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: 'Linux 容器 OOM 误判与 TCP 连接泄漏诊断修复',
        scenario: `线上巡检脚本存在两个经典 Linux 排障误区：1）只看 /proc/meminfo 里的 MemFree 而不看 MemAvailable，把带大量 Page Cache 的健康机器误报为 OOM 告警；2）解析 ss -tan 输出时漏掉了 CLOSE-WAIT 连接泄漏统计。\n\n请运行 pytest -q 观察误报，再修复 src/sys_diag.py。\n\n${sourceContext ?? '知乎真实工程案例参考：《Linux系统性能排查实战指南》《Linux性能排查必备命令速查表》'}`,
        learningGoal: '区分 MemFree 与 MemAvailable（buff/cache 可回收内存），准确识别 TCP TIME-WAIT / CLOSE-WAIT 异常。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# Linux 内存与 TCP 连接诊断脚本修复\n\n' +
              '运行 `pytest -q`，修正 `src/sys_diag.py` 中对 `MemAvailable` 与 `CLOSE-WAIT` 的诊断逻辑。\n',
          },
          {
            path: 'src/sys_diag.py',
            content:
              'def parse_meminfo_pressure(meminfo_text: str) -> dict:\n' +
              '    metrics: dict[str, int] = {}\n' +
              '    for line in meminfo_text.splitlines():\n' +
              '        if ":" not in line:\n' +
              '            continue\n' +
              '        key, rest = line.split(":", 1)\n' +
              '        parts = rest.strip().split()\n' +
              '        if parts and parts[0].isdigit():\n' +
              '            metrics[key.strip()] = int(parts[0])\n' +
              '    total = metrics.get("MemTotal", 1)\n' +
              '    # BUG: 误用 MemFree 代替 MemAvailable，导致 Page Cache 正常占用被误报为 OOM 危机\n' +
              '    usable = metrics.get("MemFree", 0)\n' +
              '    available_ratio = round(usable / total, 4)\n' +
              '    return {"available_ratio": available_ratio, "oom_risk": available_ratio < 0.15}\n\n\n' +
              'def analyze_tcp_states(ss_output: str) -> dict[str, int]:\n' +
              '    counts: dict[str, int] = {}\n' +
              '    for line in ss_output.splitlines():\n' +
              '        stripped = line.strip()\n' +
              '        if not stripped or stripped.startswith("State"):\n' +
              '            continue\n' +
              '        state = stripped.split()[0]\n' +
              '        # BUG: 忽略了 CLOSE-WAIT 泄漏状态\n' +
              '        if state == "CLOSE-WAIT":\n' +
              '            continue\n' +
              '        counts[state] = counts.get(state, 0) + 1\n' +
              '    return counts\n',
          },
          {
            path: 'tests/test_sys_diag.py',
            content:
              'from src.sys_diag import analyze_tcp_states, parse_meminfo_pressure\n\n\n' +
              'def test_meminfo_uses_mem_available_instead_of_mem_free():\n' +
              '    sample = """\n' +
              'MemTotal:       8000000 kB\n' +
              'MemFree:         200000 kB\n' +
              'MemAvailable:   3200000 kB\n' +
              'Buffers:         400000 kB\n' +
              'Cached:         2600000 kB\n' +
              '"""\n' +
              '    report = parse_meminfo_pressure(sample)\n' +
              '    assert report["available_ratio"] == 0.4\n' +
              '    assert report["oom_risk"] is False\n\n\n' +
              'def test_tcp_state_analysis_captures_close_wait_leaks():\n' +
              '    ss = """\n' +
              'State      Recv-Q Send-Q Local Address:Port Peer Address:Port\n' +
              'ESTAB      0      0      10.0.0.2:8080      10.0.0.9:51234\n' +
              'TIME-WAIT  0      0      10.0.0.2:8080      10.0.0.9:51235\n' +
              'CLOSE-WAIT 1      0      10.0.0.2:8080      10.0.0.9:51236\n' +
              'CLOSE-WAIT 1      0      10.0.0.2:8080      10.0.0.9:51237\n' +
              '"""\n' +
              '    counts = analyze_tcp_states(ss)\n' +
              '    assert counts["ESTAB"] == 1\n' +
              '    assert counts["TIME-WAIT"] == 1\n' +
              '    assert counts["CLOSE-WAIT"] == 2\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q`，查看 `MemFree` 误报与 `CLOSE-WAIT` 漏报。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '两个测试均失败：Page Cache 被误判为 OOM，CLOSE-WAIT 统计缺失。',
          },
          {
            key: 'fix',
            instruction: '改用 `MemAvailable` 计算真实可用内存比例，并在 `analyze_tcp_states` 中保留 `CLOSE-WAIT` 计数。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '2 个测试全部通过。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['2 passed', 'passed'] },
        tutorContext: {
          concepts: ['MemAvailable vs MemFree', 'Page Cache 可回收性', 'TCP CLOSE-WAIT 连接泄漏', 'ss -tan 诊断'],
          likelyMisconceptions: ['把 Linux Page Cache 当成内存泄漏', '混淆 TIME-WAIT 与 CLOSE-WAIT 根因'],
          evidenceToNotice: ['available_ratio 计算结果', 'ss 状态分布字典'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/sys_diag.py',
            content:
              'def parse_meminfo_pressure(meminfo_text: str) -> dict:\n' +
              '    metrics: dict[str, int] = {}\n' +
              '    for line in meminfo_text.splitlines():\n' +
              '        if ":" not in line:\n' +
              '            continue\n' +
              '        key, rest = line.split(":", 1)\n' +
              '        parts = rest.strip().split()\n' +
              '        if parts and parts[0].isdigit():\n' +
              '            metrics[key.strip()] = int(parts[0])\n' +
              '    total = metrics.get("MemTotal", 1)\n' +
              '    usable = metrics.get("MemAvailable", metrics.get("MemFree", 0))\n' +
              '    available_ratio = round(usable / total, 4)\n' +
              '    return {"available_ratio": available_ratio, "oom_risk": available_ratio < 0.15}\n\n\n' +
              'def analyze_tcp_states(ss_output: str) -> dict[str, int]:\n' +
              '    counts: dict[str, int] = {}\n' +
              '    for line in ss_output.splitlines():\n' +
              '        stripped = line.strip()\n' +
              '        if not stripped or stripped.startswith("State"):\n' +
              '            continue\n' +
              '        state = stripped.split()[0]\n' +
              '        counts[state] = counts.get(state, 0) + 1\n' +
              '    return counts\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
  'case-ai-structured-output': {
    domain: 'Agent 算法工程师 · Structured Output 与工具契约',
    domainKey: 'ai',
    jobTrack: 'ai',
    runeId: 'AI3',
    featured: false,
    zhidaPrompt: '大模型生产接口为什么不能直接 json.loads()？JSON Schema 严格校验与带错误反馈的 1 轮自愈重试应如何设计？',
    planningGoal: '掌握生产级 LLM Structured Output 契约校验、Markdown 围栏清理与有界自愈重试架构',
    matchPattern: /(structured\s*output|json\s*schema|结构化输出|大模型.*解析|llm.*json)/i,
    skeletonCode:
      'import json\nimport re\nfrom typing import Any, Callable\n\n' +
      'def _strip_fence(raw: str) -> str:\n' +
      '    # TODO(1): 去掉首尾 ```json ... ``` 代码围栏并 strip()\n' +
      '    return raw.strip()\n\n' +
      'def _validate(data: Any) -> dict[str, Any]:\n' +
      '    # TODO(2): 校验 data 是 dict，intent 是非空 str，confidence 是 0.0~1.0 的数值\n' +
      '    raise ValueError("TODO: implement schema validation")\n\n' +
      'def invoke_structured(prompt: str, llm_fn: Callable[[str], str], max_repairs: int = 1) -> dict[str, Any]:\n' +
      '    # TODO(3): 首次失败后携带错误信息拼入 repair_prompt 重试最多 max_repairs 轮\n' +
      '    return _validate(json.loads(_strip_fence(llm_fn(prompt))))\n',
    codeSenseHint: {
      pattern: '```|fence|re\\.sub',
      missingPattern: 'max_repairs|range\\(',
      nudgeTitle: '编码实时提醒 · 记得加上有界自愈重试',
      nudgeBody: '剥离 Markdown 代码围栏解决了 70% 的格式漂移，别忘了在捕获 JSONDecodeError / ValueError 时把报错信息传给 llm_fn 做 1 轮自动修复重试！',
    },
    telemetrySpec: {
      card1Label: 'Schema 解析成功率',
      failBefore: '100%',
      failAfter: '0% (崩溃)',
      passAfter: '100% (自愈)',
      failSub: '脏 Markdown 围栏与越界字段直接抛异常崩溃',
      passSub: '围栏清理 + 严格 Schema + 1 轮自愈全通过',
      card2Label: '异常修复轮次',
      latBefore: '未修复',
      latFail: '直接崩溃',
      latPass: '1 轮自愈',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: 'LLM Structured Output 契约校验与 1 轮自愈修复',
        scenario: `线上智能体网关直接对大模型输出调用 json.loads()，遇到 \`\`\`json 围栏包裹或 confidence 字段越界时直接崩溃。\n\n请运行 pytest -q 复现格式漂移崩溃，然后修改 src/llm_json_gateway.py，实现围栏剥离、字段类型/范围校验以及带错误反馈的 1 轮自动修复重试。\n\n${sourceContext ?? '知乎真实工程案例参考：《LLM-04-输出-结构化输出》'}`,
        learningGoal: '构建生产级大模型 Structured Output 契约网关，把非确定性文本输出收敛为 100% 可校验的强类型结构。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# AI 工程师实战：Structured Output 契约校验与自愈网关\n\n' +
              '运行 `pytest -q` 观察裸 `json.loads()` 在代码围栏和非法字段下的崩溃，修复 `src/llm_json_gateway.py`。\n',
          },
          {
            path: 'src/llm_json_gateway.py',
            content:
              'import json\n' +
              'from typing import Any, Callable\n\n\n' +
              'def invoke_structured(prompt: str, llm_fn: Callable[[str], str], max_repairs: int = 1) -> dict[str, Any]:\n' +
              '    """存在契约缺陷的大模型调用网关：未清理代码围栏、未校验字段范围、未做修复重试。"""\n' +
              '    raw = llm_fn(prompt)\n' +
              '    # BUG: 裸调 json.loads 无法处理 ```json 围栏，也不校验字段与范围\n' +
              '    return json.loads(raw)\n',
          },
          {
            path: 'tests/test_structured_gateway.py',
            content:
              'from src.llm_json_gateway import invoke_structured\n\n\n' +
              'def test_strips_markdown_fence_and_validates_schema():\n' +
              '    def fenced_llm(_prompt: str) -> str:\n' +
              '        return "```json\\n{\\"intent\\": \\"refund\\", \\"confidence\\": 0.92}\\n```"\n\n' +
              '    result = invoke_structured("分类用户意图", fenced_llm)\n' +
              '    assert result == {"intent": "refund", "confidence": 0.92}\n\n\n' +
              'def test_repairs_invalid_schema_with_error_feedback_in_one_round():\n' +
              '    calls: list[str] = []\n\n' +
              '    def flaky_llm(prompt: str) -> str:\n' +
              '        calls.append(prompt)\n' +
              '        if len(calls) == 1:\n' +
              '            return \'{"intent": "refund", "confidence": 1.8}\'\n' +
              '        return \'{"intent": "refund", "confidence": 0.85}\'\n\n' +
              '    result = invoke_structured("分类用户意图", flaky_llm, max_repairs=1)\n' +
              '    assert result == {"intent": "refund", "confidence": 0.85}\n' +
              '    assert len(calls) == 2\n' +
              '    assert "confidence" in calls[1]\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q`，观察 Markdown 围栏引发的 JSONDecodeError 与越界字段漏检。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '2 个测试均失败：围栏解析崩溃且 confidence=1.8 未触发修复重试。',
          },
          {
            key: 'fix',
            instruction: '在 `src/llm_json_gateway.py` 中剥离围栏、校验 `intent`（非空字符串）与 `confidence`（0~1），并在失败时携带报错信息重试最多 `max_repairs` 轮。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '2 个测试全部通过，自愈重试恰好触发 1 轮。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['2 passed', 'passed'] },
        tutorContext: {
          concepts: ['Structured Output 契约', 'Markdown 围栏剥离', 'Schema 范围校验', '带错误反馈的自愈重试'],
          likelyMisconceptions: ['以为只加 response_format 就永远不会格式漂移', '重试时不把具体校验错误告诉模型'],
          evidenceToNotice: ['JSONDecodeError 报错位置', '第 2 次调用 prompt 是否包含 confidence 误差提示'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/llm_json_gateway.py',
            content:
              'import json\n' +
              'import re\n' +
              'from typing import Any, Callable\n\n\n' +
              'def _strip_fence(raw: str) -> str:\n' +
              '    cleaned = raw.strip()\n' +
              '    cleaned = re.sub(r"^```(?:json)?\\s*", "", cleaned, flags=re.IGNORECASE)\n' +
              '    cleaned = re.sub(r"\\s*```$", "", cleaned)\n' +
              '    return cleaned.strip()\n\n\n' +
              'def _validate(data: Any) -> dict[str, Any]:\n' +
              '    if not isinstance(data, dict):\n' +
              '        raise ValueError("root must be a JSON object")\n' +
              '    intent = data.get("intent")\n' +
              '    confidence = data.get("confidence")\n' +
              '    if not isinstance(intent, str) or not intent.strip():\n' +
              '        raise ValueError("intent must be a non-empty string")\n' +
              '    if not isinstance(confidence, (int, float)) or isinstance(confidence, bool) or not (0.0 <= float(confidence) <= 1.0):\n' +
              '        raise ValueError("confidence must be a float in [0.0, 1.0]")\n' +
              '    return {"intent": intent.strip(), "confidence": float(confidence)}\n\n\n' +
              'def invoke_structured(prompt: str, llm_fn: Callable[[str], str], max_repairs: int = 1) -> dict[str, Any]:\n' +
              '    current_prompt = prompt\n' +
              '    last_error: Exception | None = None\n' +
              '    for _ in range(max_repairs + 1):\n' +
              '        raw = llm_fn(current_prompt)\n' +
              '        try:\n' +
              '            parsed = json.loads(_strip_fence(raw))\n' +
              '            return _validate(parsed)\n' +
              '        except (json.JSONDecodeError, ValueError) as exc:\n' +
              '            last_error = exc\n' +
              '            current_prompt = f"{prompt}\\n上次输出校验失败：{exc}。请严格返回合法 JSON。"\n' +
              '    raise ValueError(f"structured output repair failed: {last_error}")\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
  'case-embedded-ringbuffer': {
    domain: '嵌入式工程师 · 零拷贝无锁 RingBuffer',
    domainKey: 'embedded',
    jobTrack: 'embedded',
    runeId: 'EM3',
    featured: false,
    zhidaPrompt: '单生产者单消费者（SPSC）无锁环形缓冲区为什么要求容量为 2 的幂次？如何通过单调读写指针准确区分队空与队满？',
    planningGoal: '掌握嵌入式无锁 SPSC RingBuffer、位掩码回绕索引与零动态分配硬实时队列设计',
    matchPattern: /(ring\s*buffer|环形缓冲|无锁队列|spsc|零拷贝)/i,
    skeletonCode:
      'class SpscRingBuffer:\n' +
      '    def __init__(self, capacity: int = 8) -> None:\n' +
      '        if capacity <= 0 or (capacity & (capacity - 1)) != 0:\n' +
      '            raise ValueError("capacity must be power of two")\n' +
      '        self._capacity = capacity\n' +
      '        self._mask = capacity - 1\n' +
      '        self._buf: list[int | None] = [None] * capacity\n' +
      '        self._head = 0\n' +
      '        self._tail = 0\n\n' +
      '    def push(self, value: int) -> bool:\n' +
      '        # TODO(1): 若 (self._head - self._tail) >= self._capacity 返回 False 防止覆盖未读数据\n' +
      '        # TODO(2): 写入 self._buf[self._head & self._mask] = value 并递增 self._head\n' +
      '        return False\n\n' +
      '    def pop(self) -> int | None:\n' +
      '        # TODO(3): 若 self._tail == self._head 返回 None，否则取出 self._buf[self._tail & self._mask] 并递增 self._tail\n' +
      '        return None\n',
    codeSenseHint: {
      pattern: '_mask|&',
      missingPattern: '_head\\s*-\\s*_tail',
      nudgeTitle: '编码实时提醒 · 检查队满判别条件',
      nudgeBody: '位掩码索引 _head & _mask 避免了昂贵的取模运算！别忘了在 push 前检查 (self._head - self._tail) >= self._capacity 防止写指针追尾覆盖未读帧。',
    },
    telemetrySpec: {
      card1Label: '高频采样覆盖丢帧',
      failBefore: '0 丢帧',
      failAfter: '覆盖损坏',
      passAfter: '0 丢帧',
      failSub: '队满未拦截导致写指针覆盖未读传感器帧',
      passSub: '10,000 帧回绕 0 丢包 · 零动态内存分配',
      card2Label: '内存动态扩容',
      latBefore: '0 次',
      latFail: '越界/覆盖',
      latPass: '0 次 (固定槽)',
    },
    buildCase: (sourceContext) => {
      const spec = parseCaseSpec({
        title: '高频传感器 SPSC 零拷贝无锁 RingBuffer 边界修复',
        scenario: `嵌入式串口/IMU 采样中断每秒写入数万帧，固定长度 RingBuffer 在队满时直接覆盖未读帧且缺少位掩码回绕判空。\n\n请运行 pytest -q 复现数据覆盖与丢帧，再修复 src/ring_buffer.py，在不扩容底层数组的前提下实现零拷贝 SPSC 读写边界。\n\n${sourceContext ?? '知乎真实工程案例参考：《SPSC Lock-Free Ring Buffer》'}`,
        learningGoal: '掌握 2 的幂次位掩码索引与单调递增 head/tail 指针技巧，实现无锁、零动态分配的高频环形缓冲。',
        difficulty: 'applied',
        environment: { key: 'python-pytest-v1', version: '1', templateKey: 'python-pytest-v1', services: [] },
        starterFiles: [
          {
            path: 'README.md',
            content:
              '# 嵌入式实战：SPSC 零拷贝无锁 RingBuffer\n\n' +
              '运行 `pytest -q` 复现队满覆盖未读帧问题，修复 `src/ring_buffer.py`。\n',
          },
          {
            path: 'src/ring_buffer.py',
            content:
              'class SpscRingBuffer:\n' +
              '    """存在队满覆盖缺陷的固定容量环形缓冲区。"""\n\n' +
              '    def __init__(self, capacity: int = 8) -> None:\n' +
              '        if capacity <= 0 or (capacity & (capacity - 1)) != 0:\n' +
              '            raise ValueError("capacity must be power of two")\n' +
              '        self._capacity = capacity\n' +
              '        self._mask = capacity - 1\n' +
              '        self._buf: list[int | None] = [None] * capacity\n' +
              '        self._head = 0\n' +
              '        self._tail = 0\n\n' +
              '    def __len__(self) -> int:\n' +
              '        return self._head - self._tail\n\n' +
              '    def push(self, value: int) -> bool:\n' +
              '        # BUG: 未检查队满，直接覆盖尚未消费的槽位\n' +
              '        self._buf[self._head & self._mask] = value\n' +
              '        self._head += 1\n' +
              '        return True\n\n' +
              '    def pop(self) -> int | None:\n' +
              '        if self._tail == self._head:\n' +
              '            return None\n' +
              '        value = self._buf[self._tail & self._mask]\n' +
              '        self._tail += 1\n' +
              '        return value\n',
          },
          {
            path: 'tests/test_ring_buffer.py',
            content:
              'from src.ring_buffer import SpscRingBuffer\n\n\n' +
              'def test_full_buffer_rejects_push_without_corrupting_unread_frames():\n' +
              '    rb = SpscRingBuffer(capacity=4)\n' +
              '    assert [rb.push(i) for i in range(4)] == [True, True, True, True]\n' +
              '    assert rb.push(999) is False\n' +
              '    assert [rb.pop() for _ in range(4)] == [0, 1, 2, 3]\n' +
              '    assert rb.pop() is None\n\n\n' +
              'def test_ten_thousand_wraparound_frames_zero_drops_and_fixed_allocation():\n' +
              '    rb = SpscRingBuffer(capacity=8)\n' +
              '    buf_id = id(rb._buf)\n' +
              '    for frame in range(10_000):\n' +
              '        assert rb.push(frame) is True\n' +
              '        assert rb.pop() == frame\n' +
              '    assert id(rb._buf) == buf_id\n' +
              '    assert len(rb._buf) == 8\n',
          },
        ],
        tasks: [
          {
            key: 'observe',
            instruction: '运行 `pytest -q`，观察队满继续 push 时覆盖了第 0 帧未读数据。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '第一个测试失败：队满时 push(999) 返回 True 并覆盖了槽位 0。',
          },
          {
            key: 'fix',
            instruction: '在 `push` 入口增加 `(self._head - self._tail) >= self._capacity` 满队拦截并返回 `False`，重跑 `pytest -q`。',
            recommendedCommands: ['pytest -q'],
            expectedObservation: '2 个测试全部通过：满队零覆盖且 10,000 帧回绕零分配。',
          },
        ],
        verification: { commands: ['pytest -q'], successSignals: ['2 passed', 'passed'] },
        tutorContext: {
          concepts: ['SPSC 无锁环形缓冲区', '2 的幂次位掩码索引', '单调读写指针判空判满', '零动态内存分配'],
          likelyMisconceptions: ['在中断上下文里用 list.append/pop(0) 触发动态分配和 O(N) 搬移', '把 head/tail 取模后再比较导致无法区分队空与队满'],
          evidenceToNotice: ['push(999) 返回值与 pop() 读出的第 0 帧是否被篡改'],
        },
      })
      const referenceSolution: ReferenceSolution = {
        files: [
          {
            path: 'src/ring_buffer.py',
            content:
              'class SpscRingBuffer:\n' +
              '    def __init__(self, capacity: int = 8) -> None:\n' +
              '        if capacity <= 0 or (capacity & (capacity - 1)) != 0:\n' +
              '            raise ValueError("capacity must be power of two")\n' +
              '        self._capacity = capacity\n' +
              '        self._mask = capacity - 1\n' +
              '        self._buf: list[int | None] = [None] * capacity\n' +
              '        self._head = 0\n' +
              '        self._tail = 0\n\n' +
              '    def __len__(self) -> int:\n' +
              '        return self._head - self._tail\n\n' +
              '    def push(self, value: int) -> bool:\n' +
              '        if (self._head - self._tail) >= self._capacity:\n' +
              '            return False\n' +
              '        self._buf[self._head & self._mask] = value\n' +
              '        self._head += 1\n' +
              '        return True\n\n' +
              '    def pop(self) -> int | None:\n' +
              '        if self._tail == self._head:\n' +
              '            return None\n' +
              '        value = self._buf[self._tail & self._mask]\n' +
              '        self._tail += 1\n' +
              '        return value\n',
          },
        ],
        verificationCommands: ['pytest -q'],
      }
      return { spec, referenceSolution }
    },
  },
}

let cachedScenarios: ZhihuShowcaseScenario[] | null = null

function resolveShowcaseJsonPath(): string | null {
  const candidates = [
    resolve(process.cwd(), 'docs/s3/知乎真实接口精选案例库.json'),
    resolve(process.cwd(), '../docs/s3/知乎真实接口精选案例库.json'),
    resolve(import.meta.dirname ?? process.cwd(), '../../docs/s3/知乎真实接口精选案例库.json'),
  ]
  return candidates.find((p) => existsSync(p)) ?? null
}

function buildFallbackScenarios(): ZhihuShowcaseScenario[] {
  return Object.entries(SCENARIO_META).map(([scenarioId, meta]) => {
    const built = meta.buildCase()
    const starter = built.spec.starterFiles.find((f) => f.path.startsWith('src/')) ?? built.spec.starterFiles[0]
    return {
      scenarioId,
      act: meta.featured ? '第一幕首屏核心案例（2 分钟极速实战）' : '第二幕 / 技能树实战节点',
      domain: meta.domain,
      domainKey: meta.domainKey,
      jobTrack: meta.jobTrack,
      runeId: meta.runeId,
      featured: meta.featured,
      labTitle: built.spec.title,
      baguEssence: built.spec.learningGoal,
      verifierTarget: built.spec.verification.commands.join(' && '),
      zhidaPrompt: meta.zhidaPrompt,
      planningGoal: meta.planningGoal,
      environmentKey: 'python-pytest-v1',
      starterFilePath: starter?.path ?? 'src/main.py',
      starterPreview: (starter?.content ?? '').slice(0, 320),
      skeletonCode: meta.skeletonCode,
      referenceCode: built.referenceSolution.files[0]?.content ?? '',
      codeSenseHint: meta.codeSenseHint,
      telemetrySpec: meta.telemetrySpec,
      articles: [],
    }
  })
}

export function loadZhihuShowcaseScenarios(): ZhihuShowcaseScenario[] {
  if (cachedScenarios) return cachedScenarios
  const filePath = resolveShowcaseJsonPath()
  if (!filePath) {
    cachedScenarios = buildFallbackScenarios()
    return cachedScenarios
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as RawShowcaseFile
    const scenarios: ZhihuShowcaseScenario[] = []
    for (const item of raw.scenarios ?? []) {
      const meta = SCENARIO_META[item.scenarioId]
      if (!meta) continue
      const built = meta.buildCase()
      const starter = built.spec.starterFiles.find((f) => f.path.startsWith('src/')) ?? built.spec.starterFiles[0]
      scenarios.push({
        scenarioId: item.scenarioId,
        act: item.act,
        domain: meta.domain,
        domainKey: meta.domainKey,
        jobTrack: meta.jobTrack,
        runeId: meta.runeId,
        featured: meta.featured,
        labTitle: item.labTitle,
        baguEssence: item.baguEssence,
        verifierTarget: item.verifierTarget,
        zhidaPrompt: meta.zhidaPrompt,
        planningGoal: meta.planningGoal,
        environmentKey: 'python-pytest-v1',
        starterFilePath: starter?.path ?? 'src/main.py',
        starterPreview: (starter?.content ?? '').slice(0, 360),
        skeletonCode: meta.skeletonCode,
        referenceCode: built.referenceSolution.files[0]?.content ?? '',
        codeSenseHint: meta.codeSenseHint,
        telemetrySpec: meta.telemetrySpec,
        articles: (item.articles ?? []).slice(0, 3),
      })
    }
    cachedScenarios = scenarios.length > 0 ? scenarios : buildFallbackScenarios()
    return cachedScenarios
  } catch {
    cachedScenarios = buildFallbackScenarios()
    return cachedScenarios
  }
}

export function getZhihuShowcaseScenario(scenarioId: string): ZhihuShowcaseScenario | null {
  return loadZhihuShowcaseScenarios().find((item) => item.scenarioId === scenarioId) ?? null
}

export function buildZhihuShowcaseCase(scenarioId: string, sourceContext?: string): BuiltShowcaseCase | null {
  const meta = SCENARIO_META[scenarioId]
  if (!meta) return null
  return meta.buildCase(sourceContext)
}

export function matchZhihuShowcaseScenario(text: string): { scenario: ZhihuShowcaseScenario; built: BuiltShowcaseCase } | null {
  const scenarios = loadZhihuShowcaseScenarios()
  for (const scenario of scenarios) {
    const meta = SCENARIO_META[scenario.scenarioId]
    if (meta && meta.matchPattern.test(text)) {
      const primary = scenario.articles[0]
      const sourceContext = primary
        ? `知乎真实来源：《${primary.title}》（作者：${primary.author}，${primary.url}）`
        : undefined
      return { scenario, built: meta.buildCase(sourceContext) }
    }
  }
  return null
}
