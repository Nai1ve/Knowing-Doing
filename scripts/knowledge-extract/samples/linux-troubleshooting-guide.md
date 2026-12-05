---
book_id: linux-troubleshooting-handbook
title: Linux 生产系统排障与 Shell 工程实战手册
domain: linux_shell
author: Knowing-Doing Editorial
source_type: handbook
version: 2.0
---

# 第1章 文件系统、进程与系统资源排查

## 1.1 文件系统权限、软硬链接与 Inode 耗尽排查
<!-- card: id=linux.filesystem-permissions-inode; anchor=第1章 1.1节 -->
### 摘要
Linux 文件由目录项、Inode（存储权限、属主、时间戳与数据块指针）和数据块组成。磁盘报错 `No space left on device` 既可能是数据块满（`df -h`），也可能是海量小文件耗尽了 Inode（`df -i`）。
### 核心概念
- Inode 与数据块分离结构
- `df -h` vs `df -i` 与 `du -sh`
- 权限位（`chmod`/`chown`/`umask`）与执行位 `x`
- 软链接（Symlink）vs 硬链接（Hardlink）
### 前置知识
- Linux 基础命令行操作
### 典型工程问题
#### 磁盘剩余 60% 空间却报 `No space left on device`
- 现象：应用无法写入新日志和临时文件，但执行 `df -h` 显示磁盘使用率只有 40%。
- 根因：执行 `df -i` 发现 `IUse%` 已达 100%，某定时脚本在 `/tmp/cache` 下生成了数百万个空会话小文件耗尽所有 Inode；定位高频目录并分批 `find ... -delete` 清理后恢复写入。
### 标签
Linux, Inode, df, du, 文件系统, 权限排障

## 1.2 进程状态、信号传递与僵尸进程治理
<!-- card: id=linux.process-signals-zombie; anchor=第1章 1.2节 -->
### 摘要
Linux 进程通过 `ps`/`pstree` 查看状态（`R` 运行、`S` 可中断睡眠、`D` 不可中断 IO 睡眠、`Z` 僵尸）。优雅停机应先发 `SIGTERM (15)` 允许清理连接，避免直接 `SIGKILL (9)`；僵尸进程无法用 `kill -9` 杀掉，需排查未调用 `wait()` 回收子进程的父进程。
### 核心概念
- 进程状态码（`R`/`S`/`D`/`Z`/`T`）
- 信号：`SIGTERM (15)`、`SIGINT (2)`、`SIGHUP (1)`、`SIGKILL (9)`
- 僵尸进程（Zombie / `<defunct>`）与孤儿进程
- `ps auxf` / `pgrep` / `kill`
### 前置知识
- linux.filesystem-permissions-inode
### 典型工程问题
#### 容器中残留上千个 `<defunct>` 僵尸进程导致 PIDs 配额耗尽
- 现象：服务报错 `fork: Resource temporarily unavailable`，`ps aux` 显示大量 `[python] <defunct>` 进程且 `kill -9` 完全无效。
- 根因：主进程频繁 `fork` 子进程执行命令却未调用 `waitpid` 回收退出状态，且容器 PID 1 进程不具备僵尸收割能力；修复父进程回收逻辑或在容器入口使用 `tini` 作为 PID 1 后彻底消除。
### 标签
Linux, 进程管理, 僵尸进程, 信号, SIGTERM, ps

## 1.3 CPU 负载、Load Average 与上下文切换分析
<!-- card: id=linux.cpu-load-top-vmstat; anchor=第1章 1.3节 -->
### 摘要
Linux 的 Load Average 统计的是处于可运行状态（`R`）和不可中断磁盘睡眠（`D`）的平均任务数，因此高 Load 不一定等于高 CPU 使用率。结合 `top`/`htop`（区分 `%us` 用户态、`%sy` 内核态、`%wa` IO 等待）与 `vmstat 1`（`r`/`b`/`cs`）可迅速区分 CPU 瓶颈、锁争用与 IO 阻塞。
### 核心概念
- Load Average（1/5/15 分钟）与 CPU 核数对比
- `%us`、`%sy`、`%wa`、`%st` 指标含义
- `vmstat 1`（运行队列 `r`、阻塞队列 `b`、上下文切换 `cs`）
- `pidstat -u -w 1` 定位异常进程与线程
### 前置知识
- linux.process-signals-zombie
### 典型工程问题
#### 4 核服务器 Load 飙到 30 但 CPU 用户态使用率只有 5%
- 现象：系统极度卡顿，Load Average 超过 30，但 `top` 中 `%us` 很低而 `%wa` 高达 75%。
- 根因：大量进程卡在 `D` 状态等待慢磁盘 IO（例如日志落盘遇故障盘或高并发随机刷盘），并非计算繁忙；用 `iostat -xz 1` 和 `iotop` 锁定高频刷盘进程并改为异步缓冲写入后 Load 迅速回落到 1 以下。
### 标签
Linux, CPU, LoadAverage, top, vmstat, 性能排查

## 1.4 内存分布、Page Cache 与 OOM Killer 排查
<!-- card: id=linux.memory-oom-cache-swap; anchor=第1章 1.4节 -->
### 摘要
执行 `free -h` 时不应只看 `free` 列，而应关注 `available`——Linux 会积极用空闲内存做 `buff/cache`（Page Cache）加速磁盘读并在需要时自动回收。进程被无故静默终止时，检查 `dmesg -T | grep -i oom` 可确认是否触发了内核 OOM Killer。
### 核心概念
- `free -h` 中的 `used` / `buff/cache` / `available`
- RSS（常驻物理内存）vs VSZ（虚拟内存）
- 内核 OOM Killer 与 `oom_score_adj`
- `dmesg -T` 与容器 cgroup memory limit
### 前置知识
- linux.cpu-load-top-vmstat
### 典型工程问题
#### 后端服务夜间无报错日志直接退出，重启后过几小时再次消失
- 现象：应用日志在退出前没有任何异常堆栈，进程直接退出返回码 `137`。
- 根因：排查 `dmesg -T | grep -i "killed process"` 发现触发了 `Out of memory: Killed process (node) total-vm:... anon-rss:...`，容器内存限制为 1GB 而进程存在内存泄漏；定位泄漏点并合理配置内存上限后不再重启。
### 标签
Linux, 内存排查, OOM, PageCache, free, dmesg

## 1.5 磁盘空间神秘消失与已删文件未释放（`lsof`）
<!-- card: id=linux.disk-io-space-lsof; anchor=第1章 1.5节 -->
### 摘要
运维常见误区是直接 `rm` 删除正在被服务写入的超大日志文件，结果 `du -sh` 变小但 `df -h` 依然显示磁盘 100%。因为进程仍持有该文件描述符，内核不会释放对应数据块，必须通过 `lsof +L1`（或 `lsof | grep deleted`）找到占用进程并重启或用 `truncate -s 0` 清空。
### 核心概念
- 目录项删除 vs 引用计数归零释放磁盘块
- `df -h` 与 `du -sh` 统计不一致根因
- `lsof | grep deleted` / `lsof +L1`
- 安全清空日志：`truncate -s 0 app.log` 或 `logrotate`
### 前置知识
- linux.filesystem-permissions-inode
### 典型工程问题
#### 删除 50GB 大日志后磁盘依然 100% 报警
- 现象：告警磁盘满后人工执行 `rm -f /var/log/app.log`，但 `df -h` 显示可用空间仍为 0，服务持续写入失败。
- 根因：Java/Node 进程仍打开着已删除的 `app.log (deleted)` 文件句柄导致空间未归还操作系统；用 `lsof | grep deleted` 查出对应 PID，向进程发送日志重载信号（或平滑重启）并接入 `logrotate` 轮转后磁盘立即恢复。
### 标签
Linux, 磁盘满, lsof, deleted, truncate, logrotate

# 第2章 网络诊断与文件描述符限制

## 2.1 端口占用、连接状态与 `ss` 排障实战
<!-- card: id=linux.network-ports-ss-netstat; anchor=第2章 2.1节 -->
### 摘要
现代 Linux 推荐使用基于 netlink 的 `ss` 替代过时的 `netstat` 快速查看监听端口（`ss -tlnp`）与 TCP 状态分布（`ss -s`），排查端口冲突、服务绑定 `127.0.0.1` 导致外部连不上以及 `CLOSE_WAIT` / `TIME_WAIT` 连接堆积问题。
### 核心概念
- `ss -tlnp`（TCP 监听端口与进程）
- `127.0.0.1` 回环监听 vs `0.0.0.0` 全网卡监听
- `TIME_WAIT`（主动关闭方）vs `CLOSE_WAIT`（被动方未关 socket 泄漏）
- `Recv-Q` / `Send-Q` 队列积压
### 前置知识
- linux.process-signals-zombie
### 典型工程问题
#### 服务已启动但同网段其他容器访问一直 `Connection refused`
- 现象：容器内 `curl http://127.0.0.1:3001/healthz` 正常返回 200，但宿主机或其他服务访问该容器 IP 的 3001 端口报 `Connection refused`。
- 根因：执行 `ss -tlnp` 发现进程仅监听在 `127.0.0.1:3001` 而非 `0.0.0.0:3001`；修改服务绑定地址为 `0.0.0.0` 后外部联通恢复正常。
#### 服务大量 `CLOSE_WAIT` 堆积导致最终无法建立新连接
- 现象：`ss -ant | awk '{print $1}' | sort | uniq -c` 显示上万个 `CLOSE_WAIT` 连接。
- 根因：对端已关闭连接发送 FIN，本端业务代码使用 HTTP 客户端未读取完响应体或未关闭连接，导致 socket 句柄泄漏；修复连接释放逻辑后 `CLOSE_WAIT` 归零。
### 标签
Linux, ss, 端口排查, ConnectionRefused, CLOSE_WAIT, 网络排障

## 2.2 HTTP 链路计时与 DNS 解析排查（`curl` / `dig`）
<!-- card: id=linux.http-dns-curl-dig; anchor=第2章 2.2节 -->
### 摘要
排查接口超时不能靠猜，应使用 `curl -v` 和 `curl -w` 分段打印 DNS 解析（`time_namelookup`）、TCP 建连（`time_connect`）、TLS 握手（`time_appconnect`）与首字节时间（`time_starttransfer`），结合 `dig` / `/etc/resolv.conf` 迅速隔离 DNS、网络与后端应用耗时。
### 核心概念
- `curl -v` / `curl -I` / `curl -w` 阶段耗时拆解
- TTFB（Time To First Byte）
- `dig` / `nslookup` 与 `/etc/resolv.conf` `ndots`
- HTTP 状态码与反向代理透传头
### 前置知识
- linux.network-ports-ss-netstat
### 典型工程问题
#### 容器内调用外部接口每次固定多出 5 秒延迟
- 现象：同一请求在宿主机耗时 30ms，在容器里每次必耗 5.03 秒。
- 根因：通过 `curl -w "dns=%{time_namelookup} connect=%{time_connect} ttfb=%{time_starttransfer}\n"` 测出 `time_namelookup=5.002s`，进一步查 `/etc/resolv.conf` 发现首个不可达 DNS 服务器超时 5 秒后才切换第二个；修正 DNS 配置后延迟立刻回到 30ms。
### 标签
Linux, curl, dig, DNS, HTTP排障, 超时定位

## 2.3 文件描述符上限与 `Too many open files` 排查
<!-- card: id=linux.fd-ulimit-too-many-open-files; anchor=第2章 2.3节 -->
### 摘要
Linux 中“一切皆文件”，每个打开的文件、管道和 TCP Socket 都占用一个文件描述符（FD）。当进程打开数触及软限制（`ulimit -n` 或 `/proc/<pid>/limits`）时，新连接和文件写入会立刻失败并报 `EMFILE: Too many open files`。
### 核心概念
- `ulimit -n`（软限制与硬限制）
- `/proc/<pid>/fd` 与 `/proc/<pid>/limits`
- `lsof -p <pid> | wc -l`
- `systemd` 的 `LimitNOFILE` 配置
### 前置知识
- linux.network-ports-ss-netstat
- linux.disk-io-space-lsof
### 典型工程问题
#### 高并发压测到 1000 连接时网关开始疯狂报 `EMFILE` 拒绝服务
- 现象：Nginx/Node 服务 CPU 和内存都很宽裕，但并发刚超过 950 就大面积报错 `accept() failed (24: Too many open files)`。
- 根因：检查 `/proc/<pid>/limits` 发现 `Max open files` 仍为 Linux 默认值 `1024`；先用 `lsof -p <pid>` 确认无句柄泄漏，随后在 systemd unit 中调大 `LimitNOFILE=65535` 并重载服务后顺利撑过 1 万并发。
### 标签
Linux, ulimit, FD, EMFILE, TooManyOpenFiles, 高并发

# 第3章 Shell 日志分析、系统调用追踪与服务运维

## 3.1 Shell 管道三剑客：`grep`、`awk`、`sed` 实战
<!-- card: id=linux.text-pipeline-grep-awk-sed; anchor=第3章 3.1节 -->
### 摘要
面对 GB 级纯文本访问日志，熟练组合 `grep -E` 过滤、`awk` 按列切分与聚合统计、`sort | uniq -c | sort -nr` 排序计数以及 `sed` 流式替换，能在几秒内直接从服务器日志提炼出 Top 错误接口、状态码分布与慢请求统计。
### 核心概念
- 标准流重定向与管道 `|`
- `grep -E` / `-n` / `-C` 上下文定位
- `awk` 字段变量 `$1..$NF` 与关联数组聚合
- `sort | uniq -c | sort -nr | head` Top-N 范式
### 前置知识
- linux.filesystem-permissions-inode
### 典型工程问题
#### 突发 502 告警需要在 1 分钟内从 50 万行 Nginx 日志找出元凶路径与上游耗时
- 现象：监控报 5xx 比例突增，日志平台延迟未入库，需要直接在宿主机日志定位受影响最严重的 URI。
- 根因：执行 `awk '$9 ~ /^5/ {count[$7]++} END {for (u in count) print count[u], u}' access.log | sort -nr | head -n 10` 在 2 秒内定位出 98% 的 502 集中在 `/api/export` 报表导出接口，迅速止血。
### 标签
Linux, Shell, grep, awk, sed, 日志分析

## 3.2 结构化 JSON 日志分析与 `jq` 管道
<!-- card: id=linux.json-log-analysis-jq; anchor=第3章 3.2节 -->
### 摘要
现代后端服务普遍输出 JSON Lines（NDJSON）结构化日志。相比脆弱的正则匹配，使用 `jq` 可精准按字段过滤（`select(...)`）、提取嵌套键、计算平均/分位耗时和分组统计，显著提升排障准确度。
### 核心概念
- JSON Lines（每行一个 JSON 对象）
- `jq` 过滤器：`.`、`select()`、`|`、`group_by()`
- 原始文本输出 `jq -r` 与容错 `-R 'fromjson?'`
- 与 `sort` / `uniq` 组合分析错误码
### 前置知识
- linux.text-pipeline-grep-awk-sed
### 典型工程问题
#### 从混合了非 JSON 报错行的服务日志中统计最慢的模型调用角色
- 现象：日志文件同时包含 JSON 结构化日志与第三方库普通文本警告，直接跑 `jq` 报 parse error 中断。
- 根因：未使用容错解析跳过非 JSON 行；使用 `jq -R 'fromjson? | select(.scope=="model_client" and .latencyMs > 3000) | [.role, .model, .latencyMs] | @tsv' app.log` 稳定提取全部慢调用记录。
### 标签
Linux, jq, JSON日志, 结构化日志, Shell排障

## 3.3 系统调用追踪与 `strace` 定位卡死根因
<!-- card: id=linux.syscall-tracing-strace; anchor=第3章 3.3节 -->
### 摘要
当程序既不吐日志也不报错、只是“莫名卡住”或提示莫名权限错误时，`strace` 能直接透视进程与内核间的每一次系统调用（`openat`、`connect`、`read`、`futex`、`poll`），用 `-f` 追踪子线程、`-T` 统计每次调用耗时、`-e trace=file,network` 过滤范围。
### 核心概念
- 用户态 vs 内核态系统调用（Syscall）
- `strace -f -T -tt -p <pid>`
- `strace -c` 系统调用耗时汇总
- 按类别过滤 `-e trace=file` / `network`
### 前置知识
- linux.process-signals-zombie
- linux.fd-ulimit-too-many-open-files
### 典型工程问题
#### CLI 工具启动后卡住 30 秒且无任何输出
- 现象：执行自研脚本每次卡死半分钟才开始干活，日志级别调到 DEBUG 仍无任何打印。
- 根因：用 `strace -f -T -e trace=network <cmd>` 观察到进程卡在 `connect(3, {sin_addr=169.254.169.254, port=80}, ...)` 尝试拉取云厂商元数据接口直至超时；关闭无用元数据探测环境变量后启动耗时降为 50ms。
### 标签
Linux, strace, 系统调用, 卡死排查, 黑盒排障

## 3.4 Systemd 服务治理与 `journalctl` 日志排查
<!-- card: id=linux.systemd-journalctl-ops; anchor=第3章 3.4节 -->
### 摘要
生产 Linux 服务普遍由 `systemd` 托管生命周期、环境变量、重启策略与资源配额。掌握 `systemctl status`/`cat` 与 `journalctl -u <service> --since -10m -n 100` 可快速定位服务起不来、无限重启循环（Restart Loop）和权限配置错误。
### 核心概念
- Unit 文件关键段：`[Unit]`、`[Service]`、`[Install]`
- `Restart=on-failure`、`EnvironmentFile`、`User`、`LimitNOFILE`
- `systemctl daemon-reload` / `status` / `restart`
- `journalctl -u <svc> -xe --no-pager`
### 前置知识
- linux.process-signals-zombie
- linux.fd-ulimit-too-many-open-files
### 典型工程问题
#### 部署新版本后服务 `systemctl status` 显示 `activating (auto-restart)` 无限重启
- 现象：执行 `systemctl restart zhixing-api` 无报错，但接口始终 502，状态一直在 `auto-restart` 循环。
- 根因：查看 `journalctl -u zhixing-api -n 50 --no-pager` 发现启动脚本因 `EnvironmentFile` 中新增必填校验变量缺失直接 `exit 1`，配合 `Restart=always` 陷入快速重启死循环；补齐环境配置并 `daemon-reload` 重启后恢复 `active (running)`。
### 标签
Linux, systemd, journalctl, 服务运维, 重启排查
