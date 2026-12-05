---
book_id: redis-production-handbook
title: Redis 生产实战与高并发排障手册
domain: redis
author: Knowing-Doing Editorial
source_type: handbook
version: 2.0
---

# 第1章 核心数据结构与线程模型

## 1.1 核心数据结构与底层编码切换
<!-- card: id=redis.data-structures-encoding; anchor=第1章 1.1节 -->
### 摘要
Redis 提供 String、Hash、List、Set、ZSet 等抽象类型，底层根据元素数量与长度动态在紧凑编码（如 `listpack`、`intset`、`embstr`）和通用结构（`hashtable`、`skiplist`）间切换，选型与编码直接决定内存占用与查询复杂度。
### 核心概念
- SDS（简单动态字符串）与 `embstr` / `raw`
- `listpack` 与 `hashtable`
- `skiplist`（跳表）+ 哈希表实现 ZSet
- `OBJECT ENCODING` 命令
### 前置知识
- 哈希表与跳表基础数据结构
### 典型工程问题
#### 千万级短 Key String 存储耗尽内存
- 现象：缓存 2000 万个用户属性字段，每个值仅 20 字节，但 Redis 内存占用高达 3.2GB，远超原始数据体积。
- 根因：每个独立 Key 都产生 `redisObject` 与全局哈希表元数据开销；按用户 ID 分桶合并为小 Hash（命中 `listpack` 紧凑编码）后内存下降 65%。
### 标签
Redis, 数据结构, listpack, skiplist, 内存优化

## 1.2 单线程事件循环与 IO 多路复用
<!-- card: id=redis.single-thread-io-multiplexing; anchor=第1章 1.2节 -->
### 摘要
Redis 核心命令执行采用单线程事件循环（Reactor 模式 + `epoll`/`kqueue` IO 多路复用），避免锁竞争与上下文切换；Redis 6+ 引入多线程仅处理网络读写解析，命令执行仍串行，因此任何单个慢命令都会阻塞全实例。
### 核心概念
- 单线程命令执行模型
- IO 多路复用（`epoll`）
- Redis 6+ 多线程网络 IO（`io-threads`）
- $O(N)$ 危险命令阻塞（`KEYS *` / `SMEMBERS` / `HGETALL`）
### 前置知识
- redis.data-structures-encoding
### 典型工程问题
#### 运维排查执行 `KEYS user:*` 引发全站接口超时 8 秒
- 现象：原本 P99 延迟 1ms 的 Redis 突发全站超时告警，几秒后自行恢复。
- 根因：在包含 500 万 Key 的实例上执行 `KEYS *`，单线程主循环被 $O(N)$ 全库遍历独占数秒，阻塞所有业务请求；改用增量游标命令 `SCAN` 分批迭代即可避免卡顿。
### 标签
Redis, 单线程, IO多路复用, KEYS, SCAN, 阻塞

# 第2章 过期、内存淘汰与热点排障

## 2.1 TTL 过期删除策略与内存淘汰策略
<!-- card: id=redis.ttl-expiration-eviction; anchor=第2章 2.1节 -->
### 摘要
Redis 结合“惰性删除（访问时检查过期）”与“定期抽样删除”清理过期键；当已用内存触达 `maxmemory` 上限时，触发 `maxmemory-policy`（如 `allkeys-lru`、`allkeys-lfu`、`volatile-ttl` 或默认的 `noeviction`）。
### 核心概念
- 惰性删除 + 定期删除
- `maxmemory` 与 `maxmemory-policy`
- 近似 LRU 与 LFU 淘汰算法
- `OOM command not allowed when used memory > 'maxmemory'`
### 前置知识
- redis.data-structures-encoding
### 典型工程问题
#### Redis 内存打满后所有写请求报 OOM 失败
- 现象：缓存集群运行两周后业务大面积报错 `OOM command not allowed`，但大量历史缓存早已无访问。
- 根因：实例沿用默认策略 `noeviction` 且部分 Key 未设过期时间，内存达上限后拒绝一切写入；根据业务特性切换为 `allkeys-lfu` 或 `allkeys-lru` 并强制写入带 TTL 后恢复。
### 标签
Redis, TTL, 内存淘汰, LRU, LFU, OOM

## 2.2 BigKey 与 HotKey 识别与治理
<!-- card: id=redis.bigkey-hotkey-diagnosis; anchor=第2章 2.2节 -->
### 摘要
BigKey（单个 String > 10KB 或集合元素超数千）会导致网络带宽打满、序列化耗时与删除阻塞；HotKey（极高 QPS 集中在单个 Key）会打爆单分片 CPU。常用 `redis-cli --bigkeys`、`--hotkeys`、`MEMORY USAGE` 与 `UNLINK` 异步释放定位和治理。
### 核心概念
- BigKey 危害与 `redis-cli --bigkeys` / `MEMORY USAGE`
- HotKey 倾斜与 `redis-cli --hotkeys`
- `DEL` 同步阻塞 vs `UNLINK` 异步懒删除
- BigKey 拆分与 HotKey 本地缓存/多副本打散
### 前置知识
- redis.single-thread-io-multiplexing
### 典型工程问题
#### 删除一个 50 万元素的 Hash 导致主节点卡顿 3 秒
- 现象：凌晨定时任务执行 `DEL big_hash_key` 瞬间触发哨兵心跳超时与主从误切换。
- 根因：主线程同步释放几十万哈希节点内存引发长停顿；改为开启 `lazyfree-lazy-expire` 并使用 `UNLINK` 或分批 `HSCAN` + `HDEL` 清理后彻底消除毛刺。
### 标签
Redis, BigKey, HotKey, UNLINK, 延迟抖动, 排查

## 2.3 Slowlog 与延迟毛刺系统排查
<!-- card: id=redis.slowlog-latency-troubleshooting; anchor=第2章 2.3节 -->
### 摘要
Redis 延迟飙升不一定来自慢命令本身，还可能源于 Fork 写时拷贝（COW）、AOF 刷盘阻塞、透明大页（THP）或网络瓶颈。通过 `SLOWLOG GET`、`LATENCY LATEST`、`redis-cli --intrinsic-latency` 和 `INFO commandstats` 可分层定位根因。
### 核心概念
- `SLOWLOG GET` 与 `slowlog-log-slower-than`
- `INFO commandstats` / `INFO stats`
- `LATENCY MONITOR` 与 `fork` 耗时
- 透明大页（Transparent Huge Pages / THP）
### 前置知识
- redis.single-thread-io-multiplexing
- redis.bigkey-hotkey-diagnosis
### 典型工程问题
#### 业务接口偶发 200ms 超时但 `SLOWLOG` 为空
- 现象：客户端监控频繁出现 Redis 超时毛刺，但执行 `SLOWLOG GET` 未发现耗时超过 10ms 的命令。
- 根因：Slowlog 只记录命令在内存中的执行时间，不统计网络排队与连接池等待；排查发现客户端未复用连接池且存在 BigKey 传输占满出口网卡，叠加 `bgsave` 时宿主机开启 THP 放大了 COW 停顿。
### 标签
Redis, Slowlog, 延迟排查, Fork, 性能调优

# 第3章 缓存三大经典异常与一致性

## 3.1 缓存穿透与布隆过滤器防护
<!-- card: id=redis.cache-penetration-bloom; anchor=第3章 3.1节 -->
### 摘要
缓存穿透指大量请求查询**缓存和数据库中都不存在**的数据，导致请求每次都绕过缓存直击数据库。工程上组合使用参数合法性校验、缓存空对象（短 TTL）以及布隆过滤器（Bloom Filter）在入口拦截不存在的 ID。
### 核心概念
- 缓存穿透（Cache Penetration）
- 空值缓存（Null Object Caching + 短 TTL）
- 布隆过滤器（误判率与零漏判特性）
- 入口参数校验
### 前置知识
- redis.ttl-expiration-eviction
### 典型工程问题
#### 恶意脚本遍历不存在的商品 ID 打挂 MySQL
- 现象：数据库 CPU 骤升至 100%，监控显示 Redis 缓存命中率从 98% 跌至 15%，大量查询 `product_id = -1` 或超大随机 ID。
- 根因：不存在的 ID 未写入缓存，所有流量穿透回源 MySQL；在网关拦截非法 ID、对查无结果的 Key 写入 60 秒空值标记并接入布隆过滤器后，回源 QPS 降为原来的 1%。
### 标签
Redis, 缓存穿透, 布隆过滤器, 空值缓存, 高并发

## 3.2 缓存击穿与互斥锁重建
<!-- card: id=redis.cache-breakdown-mutex; anchor=第3章 3.2节 -->
### 摘要
缓存击穿指**某一个超高并发热点 Key 突然过期**，瞬间成千上万个并发请求同时发现未命中并一起回源数据库重建缓存。常用互斥锁（Singleflight / `SET NX EX`）保证仅单线程回源，或采用逻辑过期 + 异步刷新。
### 核心概念
- 缓存击穿（Cache Breakdown / Hot Key Expiry）
- 互斥锁重建（Mutex / Singleflight）
- 逻辑过期（Logical Expiration）异步续期
- 双重检查（Double-Check）
### 前置知识
- redis.cache-penetration-bloom
### 典型工程问题
#### 秒杀商品缓存到期瞬间数据库出现尖刺超时
- 现象：整点活动期间某爆款商品缓存 TTL 到期，1 秒内 MySQL 活跃连接数冲破 500 触发连接池耗尽。
- 根因：数千并发请求在缓存失效窗口同时回源查询并重复写缓存；引入进程内 Singleflight + Redis 分布式互斥锁（获锁后二次查缓存）将回源收敛为 1 次。
### 标签
Redis, 缓存击穿, 互斥锁, Singleflight, 热点Key

## 3.3 缓存雪崩与过期时间打散
<!-- card: id=redis.cache-avalanche-jitter; anchor=第3章 3.3节 -->
### 摘要
缓存雪崩指**大量 Key 在同一时刻集中过期**或 Redis 节点整体宕机，导致全量流量瞬间压垮底层数据库。治理手段包括给 TTL 叠加随机抖动（Jitter）、多级缓存兜底、哨兵/集群高可用与熔断降级限流。
### 核心概念
- 缓存雪崩（Cache Avalanche）
- TTL 随机抖动（Random Jitter）
- 熔断降级与限流保护
- Redis 高可用（Sentinel / Cluster）
### 前置知识
- redis.cache-breakdown-mutex
### 典型工程问题
#### 每日零点批处理预热缓存后次日零点系统集体瘫痪
- 现象：每天 00:00:00 整点，所有商品详情页响应时间飙升至 10 秒以上，MySQL 负载报警。
- 根因：离线预热任务给 10 万个商品统一设置了固定 `EXPIRE 86400`，导致次日零点同时失效引发雪崩；在基础 TTL 上增加 `random(0, 600)` 秒随机抖动后彻底平滑。
### 标签
Redis, 缓存雪崩, TTL抖动, 高可用, 限流降级

## 3.4 缓存与数据库双写一致性策略
<!-- card: id=redis.cache-db-consistency; anchor=第3章 3.4节 -->
### 摘要
Cache-Aside（旁路缓存）的标准写路径是“先更新数据库，再删除缓存”。若先删缓存再更库，并发读易将旧值重新填回缓存造成长期脏数据；高要求场景可通过延迟双删、订阅 Binlog（Canal）异步删缓存配合兜底 TTL 保障最终一致。
### 核心概念
- Cache-Aside 模式（读穿 + 写后删缓存）
- 先更库再删缓存 vs 先删缓存再更库
- 订阅 MySQL Binlog 异步失效缓存
- 最终一致性与 TTL 兜底
### 前置知识
- redis.ttl-expiration-eviction
### 典型工程问题
#### 运营后台修改商品价格后前端半小时内仍展示旧价
- 现象：运营更新价格后数据库已是新价，但前端部分商品长时间返回改价前的旧缓存。
- 根因：业务代码采用“先删缓存再更新数据库”，在数据库事务提交前有并发读请求把旧价重新写入缓存且 TTL 长达 1 小时；改为“先提交 DB 事务再删缓存”并接入 Binlog 重试补偿后解决。
### 标签
Redis, 缓存一致性, Cache-Aside, 双写, Binlog

# 第4章 持久化、分布式锁与原子操作

## 4.1 RDB 快照与 AOF 日志持久化机制
<!-- card: id=redis.rdb-aof-persistence; anchor=第4章 4.1节 -->
### 摘要
RDB 通过 `bgsave` Fork 子进程生成紧凑二进制快照，恢复快但可能丢失最近一次快照后的数据；AOF 按命令追加日志（推荐 `appendfsync everysec`），数据安全性高；Redis 4+ 混合持久化（`aof-use-rdb-preamble yes`）兼顾快速重启与低数据丢失。
### 核心概念
- RDB `bgsave` 与写时拷贝（Copy-on-Write）
- AOF `appendfsync`（`always`/`everysec`/`no`）
- AOF Rewrite 重写
- RDB+AOF 混合持久化
### 前置知识
- redis.slowlog-latency-troubleshooting
### 典型工程问题
#### `bgsave` 期间宿主机物理内存翻倍触发 OOM Killer
- 现象：16GB 内存机器部署 10GB Redis，业务写入高峰触发 RDB 备份时 Redis 进程直接被 Linux 内核杀掉。
- 根因：主进程高并发修改大量内存页，导致子进程写时拷贝（COW）复制了近乎双倍内存页；预留 40% 以上内存冗余、关闭自动高频 RDB 或将备份迁至从库后恢复稳定。
### 标签
Redis, RDB, AOF, 持久化, COW, OOM

## 4.2 Redis 分布式锁的正确姿势与防误删
<!-- card: id=redis.distributed-lock-redlock; anchor=第4章 4.2节 -->
### 摘要
基于 Redis 实现分布式锁必须同时满足互斥、防死锁（`SET key token NX PX ttl` 原子加锁）、防误删（解锁时用 Lua 脚本校验 `token` 归属后再 `DEL`）以及长任务续期（看门狗机制），避免锁过期后删掉他人持有的锁。
### 核心概念
- `SET key value NX PX ttl` 原子指令
- 锁持有者唯一标识（Token / RequestId）
- Lua 脚本原子校验解锁
- 锁超时续期（Watchdog）与锁重入
### 前置知识
- redis.ttl-expiration-eviction
### 典型工程问题
#### 定时扣款任务偶发重复执行导致用户被扣两次费
- 现象：分布式锁明明加了，但接口偶尔抖动超过 5 秒后，两个节点同时进入临界区执行了两次扣款。
- 根因：节点 A 业务耗时超过锁 5 秒 TTL 自动过期，节点 B 拿到新锁后，节点 A 执行完直接无条件 `DEL lock_key` 误删了节点 B 的锁，导致节点 C 又进入临界区；改用唯一 Token + Lua 原子解锁并引入续期后解决。
### 标签
Redis, 分布式锁, Lua, 并发安全, 防误删

## 4.3 Pipeline 批量吞吐与 Lua 原子脚本
<!-- card: id=redis.pipeline-lua-atomicity; anchor=第4章 4.3节 -->
### 摘要
Pipeline 将多条独立命令打包一次网络往返（RTT）发送，能把批量操作吞吐提升数倍但不保证原子性；需要“读-判断-写”原子执行（如令牌桶限流、库存扣减）时，应使用 `EVAL`/`EVALSHA` Lua 脚本在单线程中无中断执行。
### 核心概念
- 网络往返时间（RTT）与 Pipeline 打包
- Lua 脚本（`EVAL` / `EVALSHA`）原子执行
- 避免超长 Lua 脚本阻塞与 `lua-time-limit`
- 限流器与防超卖库存扣减脚本
### 前置知识
- redis.single-thread-io-multiplexing
- redis.distributed-lock-redlock
### 典型工程问题
#### 先 `GET` 判断库存再 `DECR` 导致秒杀活动超卖
- 现象：100 件库存的活动在高并发下卖出了 118 单，Redis 库存最终变成 `-18`。
- 根因：应用层分两次网络命令先查库存再扣减，并发窗口内多个请求同时读到库存为 1；将“检查库存 >= 扣减量并执行 `DECRBY`”封装为单条 Lua 脚本原子执行后零超卖。
### 标签
Redis, Pipeline, Lua, 原子性, 限流, 防超卖
