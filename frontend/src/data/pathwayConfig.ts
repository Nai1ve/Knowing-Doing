export type CareerTrackKey = 'accounting' | 'legal' | 'software'

export const TRACKS = {
  accounting: {
    focus: '公司把买来的中秋礼盒改发员工福利：对照 3 张真实单据，揪出“借贷平了但税算错了”的账。',
    scenarioId: 'scenario-acc-vat-transfer',
    name: '财税会计',
    pathwayName: '司账途径',
    trialTitle: '礼盒改发员工福利',
    shortName: '会计',
    entryIntro: '前期福利费已按部门计提。100 盒原打算对外卖的外购礼盒改发员工福利，请据单填制「实际发放环节」的记账凭证。',
    intro: '前期福利费已按部门计提。100 盒原打算对外卖的外购礼盒改发员工福利，请复核「实际发放环节」的记账凭证。',
    examBrief: {
      background: '知行商贸此前外购 100 盒中秋礼盒备售（采购专票 FP-026：不含税 ¥100,000、进项税 ¥13,000，已在 DK-026 全额抵扣）；现经领用单 LY-008 改发职工集体福利，前期福利费已计提。',
      task: '请以总账会计身份，对照左侧 3 张原始单据，复核并修正「实际发放礼盒环节」的记账凭证，补全摘要后提交核验。',
      steps: '辨清来源（外购/自产）与去向（内用福利/外送）→ 从标准科目表选准科目 → 补摘要并核验。',
    },
    sheetTitle: '记账凭证（记字第 08 号）',
    axiom: '“唯有亲手核对过每一笔借贷与税会边界，你才真正拥有数字的权柄。”',
    axiomExtra: '防失控守则：未经消化直接照抄 AI 分录，在税务比对面前极易失控。',
    sequences: [
      { seq: 9, name: '记账学徒', status: 'done', trial: '原始发票甄别与借贷试算平衡' },
      { seq: 8, name: '税则审验师', status: 'current', trial: '礼盒改发员工福利（发放环节税会辨析）' },
      { seq: 7, name: '汇算清缴官', status: 'locked', trial: '跨期费用与所得税纳税调增（A105010）' },
      { seq: 6, name: '内控审计者', status: 'locked', trial: '异常凭证穿透与三流合一风险拦截' },
      { seq: 5, name: '财税决断官', status: 'locked', trial: '复杂重组多税种统筹终审（驾驭 AI）' },
    ],
    posts: [
      {
        author: '奥迪特饼干',
        votes: '168 赞',
        title: '增值税进项税额转出,会计分录应该怎么做?',
        url: 'https://www.zhihu.com/question/315675123/answer/3155887039',
        excerpt: '用存货用途变化追踪已经抵扣的进项，核对福利成本中税额的去向。',
      },
      {
        author: '沐剑屏',
        votes: '53 赞',
        title: '一文讲清:进项税额转出全套账务处理!',
        url: 'https://zhuanlan.zhihu.com/p/116879858',
        excerpt: '区分购入时已知用途与抵扣后用途改变的处理时点。',
      },
      {
        author: 'lyl',
        votes: '2 赞',
        title: '外购商品用于职工福利的会计与税务处理',
        url: 'https://zhuanlan.zhihu.com/p/2045101549244961016',
        excerpt: '辨析外购福利的增值税与企业所得税处理，纠正把进项转出写作销项的分录。',
      },
    ],
  },
  legal: {
    focus: '审一份真实入职劳动合同：找出 3 处容易赔钱的违法条款，别误删合法保密条款，并掌握 HR 举证与员工避坑怎么做。',
    scenarioId: 'scenario-leg-labor-audit',
    name: '法务 / HR 合规',
    pathwayName: '律令途径',
    trialTitle: '入职合同待签发',
    shortName: '法务',
    intro: '你是签发前的审核法务。请对照下方背景事实审阅整份劳动合同：修订 3 处违法风险条款，保留 1 处合法保密条款。',
    examBrief: {
      background: '【背景材料 · HR 拟录用说明单】拟录用林致远为「用户运营专员」（普通执行岗，非高管、不接触核心技术秘密），月薪 ¥12,000，合同 3 年（试用期 3 个月）；公司付了 ¥12,000 猎头费，未签订任何专项出资培训协议。',
      task: '请逐条阅读下方《劳动合同书》，找出 3 处违法风险条款并修订，同时保留 1 处合法的商业秘密保密义务（切勿误删）。',
      steps: '点击合同中的条款 → 选择「保留」或「修订」→ 点底栏「运行核验」→ 在右侧「实务怎么做」查看 HR 法院举证要件与员工避坑动作。',
    },
    sheetTitle: '劳动合同（待签发草案）',
    axiom: '“白纸黑字写下的不是束缚，而是用秩序划出的安全边界。”',
    axiomExtra: '防失控守则：标准模板挡不住业务私加条款，更替不了法院采信的履约证据链。',
    sequences: [
      { seq: 9, name: '条文见习生', status: 'done', trial: '用工主体甄别与劳动关系成立要件' },
      { seq: 8, name: '契约排雷官', status: 'current', trial: '入职合同合规防线与法院举证要件（新手入门）' },
      { seq: 7, name: '商事谈判师', status: 'locked', trial: '无固定模板：SaaS/软件外包主协议验收、IP 归属与责任上限博弈' },
      { seq: 6, name: '股权治理师', status: 'locked', trial: '新《公司法》5 年实缴、股东失权与对赌回购条款权衡' },
      { seq: 5, name: '合规大法官', status: 'locked', trial: '重大商事争议与危机风控终审（驾驭 AI）' },
    ],
    posts: [
      {
        author: '疯哥说法',
        votes: '119 赞',
        title:
          '员工被辞退后,若劳动仲裁时是按公司违法辞退诉求赔偿金即2N,仲裁失败的,一审还能改诉经济补偿金N吗?',
        url: 'https://www.zhihu.com/question/9843194152/answer/2099408614113002021',
        excerpt: '区分违法解除赔偿金与合法解除经济补偿，讨论仲裁及诉讼请求如何衔接。',
      },
      {
        author: '余衡平',
        votes: '9 赞',
        title: '公司已经营困难为由辞退员工,同意n+1,请问赔偿方面还可以再多吗?',
        url: 'https://www.zhihu.com/question/357113594/answer/2913485366',
        excerpt: '根据解除事由和程序区分经济补偿、代通知金与违法解除赔偿金。',
      },
      {
        author: '吕婷律师',
        votes: '1 赞',
        title: '签合同前必看的10个重要条款',
        url: 'https://zhuanlan.zhihu.com/p/2067627064971237221',
        excerpt: '从一般合同审查看违约金与格式条款。本案劳动合同还须单独审查法定例外。',
      },
    ],
  },
  software: {
    focus: '模拟秒杀缓存过期：50 个请求同时打进数据库怎么办？亲手改代码把 50 次查询压成 1 次，且报错时不卡死。',
    scenarioId: 'scenario-a-singleflight',
    name: '软件工程',
    pathwayName: '通识者途径',
    trialTitle: '热点缓存过期（防数据库被打爆）',
    shortName: '程序员',
    intro: '秒杀热门商品缓存突然过期，瞬间涌进大量相同查询。请先选方案或切真沙箱改代码，让同一时间只派 1 个请求去查数据库，其余原地等结果，且报错后能自动恢复。',
    examBrief: {
      background: '【事故前情】电商大促时，一件爆款商品的缓存刚好到期，同一瞬间 50 个用户同时点击查看。当前代码会让这 50 个请求全部直接穿透去查数据库（俗称“回源”），瞬间打满数据库连接池。',
      task: '让查询同一件商品的并发请求只派 1 个人去查数据库（其余 49 人共享结果），同时保证：① 查不同商品互不阻塞；② 如果查库报错，不能把后面新来的请求卡死。',
      steps: '先在下方选方案体验差异（或点「切换真实沙箱」手写 Python 代码）→ 点底栏「运行核验」→ 在右侧「大白话速查」看懂每个术语。',
    },
    sheetTitle: 'src/cache_gateway.py',
    axiom: '“看透百倍并发下的每一次竞态，混沌便在你手中化作了秩序。”',
    axiomExtra: '防失控守则：未经压测直接合并 AI 缓存代码，高峰期极易引发雪崩。',
    sequences: [
      { seq: 9, name: '代码工匠', status: 'done', trial: '哈希复杂度治理与内存局部性优化' },
      { seq: 8, name: '并发守门人', status: 'current', trial: '秒杀缓存过期：合并重复查库请求（Singleflight）' },
      { seq: 7, name: '存储炼金师', status: 'locked', trial: 'MySQL 最左前缀覆盖索引治理' },
      { seq: 6, name: '事务调停者', status: 'locked', trial: 'InnoDB 死锁排查与 Outbox 幂等防重' },
      { seq: 5, name: '系统架构师', status: 'locked', trial: '百万 QPS 限流容灾终审（驾驭 AI）' },
    ],
    posts: [
      {
        author: 'H.念拾忆',
        votes: '0 赞',
        title: '高并发读:本地缓存',
        excerpt: '热点 key 过期瞬间并发穿透回源，需用进程内 inflight 合并同 key 回源。',
        url: 'https://zhuanlan.zhihu.com/p/2049436855276409721',
      },
      {
        author: 'geekmo',
        votes: '0 赞',
        title: 'singleflight凭什么这么快?源码告诉你答案',
        excerpt:
          '沿源码追踪共享任务异常退出时的清理路径。迁移到 Python 时，检查 finally 是否释放了同键任务。',
        url: 'https://zhuanlan.zhihu.com/p/2014312785970999453',
      },
      {
        author: 'DonaldCen',
        votes: '1 赞',
        title: 'Redis 进阶:缓存不一致、过期淘汰,和那三个绕不过的坑',
        excerpt: '区分过期和内存淘汰。核对缓存未命中的原因，再判断哪些并发请求需要合并。',
        url: 'https://zhuanlan.zhihu.com/p/2110678010617713971',
      },
    ],
  },
}

export interface AccountingSubjectMeta {
  name: string
  code: string
  category: '资产类' | '负债类' | '所有者权益类' | '成本类' | '损益类'
}

// Keep indices 0..5 stable for initialEntries() and existing tests; full chart provides 36 standard subjects.
export const ACCOUNTING_SUBJECT_CATALOG: AccountingSubjectMeta[] = [
  { code: '221102', category: '负债类', name: '应付职工薪酬 — 非货币性福利' },
  { code: '660201', category: '损益类', name: '管理费用 — 职工福利费' },
  { code: '140501', category: '资产类', name: '库存商品 — 中秋礼盒' },
  { code: '6001', category: '损益类', name: '主营业务收入' },
  { code: '22210105', category: '负债类', name: '应交税费 — 应交增值税（销项税额）' },
  { code: '22210107', category: '负债类', name: '应交税费 — 应交增值税（进项税额转出）' },
  // 资产类
  { code: '1001', category: '资产类', name: '库存现金' },
  { code: '1002', category: '资产类', name: '银行存款' },
  { code: '1012', category: '资产类', name: '其他货币资金' },
  { code: '1122', category: '资产类', name: '应收账款' },
  { code: '1123', category: '资产类', name: '预付账款' },
  { code: '1221', category: '资产类', name: '其他应收款' },
  { code: '1403', category: '资产类', name: '原材料' },
  { code: '1405', category: '资产类', name: '库存商品' },
  { code: '1406', category: '资产类', name: '发出商品' },
  { code: '1411', category: '资产类', name: '周转材料' },
  { code: '1601', category: '资产类', name: '固定资产' },
  { code: '1602', category: '资产类', name: '累计折旧' },
  // 负债类
  { code: '2202', category: '负债类', name: '应付账款' },
  { code: '2203', category: '负债类', name: '合同负债' },
  { code: '221101', category: '负债类', name: '应付职工薪酬 — 工资' },
  { code: '221103', category: '负债类', name: '应付职工薪酬 — 职工福利费' },
  { code: '22210101', category: '负债类', name: '应交税费 — 应交增值税（进项税额）' },
  { code: '22210102', category: '负债类', name: '应交税费 — 应交增值税（已交税金）' },
  { code: '222102', category: '负债类', name: '应交税费 — 未交增值税' },
  { code: '222106', category: '负债类', name: '应交税费 — 应交企业所得税' },
  { code: '2241', category: '负债类', name: '其他应付款' },
  // 成本类
  { code: '5001', category: '成本类', name: '生产成本' },
  { code: '5101', category: '成本类', name: '制造费用' },
  // 损益类
  { code: '6051', category: '损益类', name: '其他业务收入' },
  { code: '6401', category: '损益类', name: '主营业务成本' },
  { code: '6402', category: '损益类', name: '其他业务成本' },
  { code: '660101', category: '损益类', name: '销售费用 — 职工福利费' },
  { code: '660102', category: '损益类', name: '销售费用 — 业务宣传费' },
  { code: '660202', category: '损益类', name: '管理费用 — 业务招待费' },
  { code: '6711', category: '损益类', name: '营业外支出' },
]

export const ACCOUNTING_SUBJECTS = ACCOUNTING_SUBJECT_CATALOG.map((item) => item.name)

export interface LegalActionGuide {
  hrSteps: string[]
  employeeTips: string[]
}

export const PRACTICAL_GUIDES = {
  accounting: {
    title: '税法判定速查（为什么不是销项？）',
    lead: '切忌背成“没销售就无销项”！2026《增值税法》核心看「来源 × 去向」两个维度：',
    rows: [
      { case: '外购商品 + 发给内部员工福利（本题）', tax: '不视同销售 → 已抵扣的做「进项税额转出」' },
      { case: '自产 / 委托加工商品 + 发给内部员工福利', tax: '视同应税交易 → 计算「销项税额」' },
      { case: '外购商品 + 无偿赠送外部客户 / 分配股东', tax: '视同应税交易 → 计算「销项税额」' },
    ],
    note: '分录两步走：前期已计提「借：管理/销售费用—职工福利费 / 贷：应付职工薪酬—非货币性福利」；本题填写的是「实际发放环节」凭证。',
  },
  software: {
    title: '大白话术语速查（消除晦涩黑话）',
    lead: '不用被英文词吓到，把它们翻译成电商秒杀里的日常场景：',
    rows: [
      { case: '缓存击穿', tax: '某件爆款商品的缓存刚好过期，一瞬间 50 个人同时来查，缓存全落空。' },
      { case: '回源', tax: '缓存里没查到，不得不去查更慢的底层数据库。' },
      { case: 'Singleflight（单飞合并）', tax: '同一瞬间查同一件商品的 50 个请求里，只派第 1 个人去查库，剩下 49 人原地等他带回结果。' },
      { case: 'inflight（在途任务表）', tax: '记录“哪件商品正在查库”的登记本；查完或报错必须在 finally 里擦掉，否则后来者会一直卡在旧错误上。' },
    ],
    note: '验证口诀：同商品 50 并发只查 1 次库；不同商品互不阻塞；查库报错后下次请求能正常重试。',
  },
} as const

export const LEGAL_CLAUSES = [
  {
    id: '第 3.2 条',
    title: '试用期约定',
    isIllegal: true,
    correct: 'fix',
    original: '试用期内乙方主动离职，须向甲方支付违约金人民币 10,000 元。',
    fixedText: '乙方在试用期内提前三日通知甲方，可以解除本合同。',
    failMsg: '违反《劳动合同法》第 25 条，条款自始无效且面临行政处罚。',
    options: [
      { key: 'keep', label: '保留原条款' },
      { key: 'fix', label: '删除违约金（第 25 条禁止普通离职违约金）' },
      { key: 'half', label: '调低至 3,000 元' },
    ],
    actionGuide: {
      hrSteps: [
        '合法约违约金只有两种：专项技术培训服务期（需外部培训发票 + 事前书面服务期协议）或涉密岗竞业限制。',
        '猎头费、入职带教、常规岗前培训一律不能算专项培训费；即使写进合同也自始无效。',
      ],
      employeeTips: [
        '试用期提前 3 天书面通知（微信/邮件留痕）即可合法离职，无需承担普通离职违约金。',
        '若公司以猎头费为由扣薪或拒办离职证明，留存合同与沟通记录可向劳动监察投诉。',
      ],
    } satisfies LegalActionGuide,
  },
  {
    id: '第 6.1 条',
    title: '绩效与解除',
    isIllegal: true,
    correct: 'fix',
    original: '连续两次绩效排名末位，甲方有权立即无偿解除本合同。',
    fixedText:
      '乙方不能胜任工作，经培训或调整工作岗位后仍不能胜任的，甲方在符合法定解除条件时，可提前三十日书面通知乙方或额外支付一个月工资后解除本合同，并依法支付经济补偿。',
    failMsg: '最高法指导案例 18 号明确认定末位淘汰直接解除违法，赔付 2N。',
    options: [
      { key: 'keep', label: '保留原条款' },
      { key: 'fix', label: '修订为“培训/调岗前置程序 + 依法付 N”' },
      { key: 'warn', label: '改为书面警告后直接辞退' },
    ],
    actionGuide: {
      hrSteps: [
        '法院真正采信“不能胜任解除”必须凑齐 4 步证据：① 民主公示且员工签收的量化岗位 KPI（仅凭部门排名倒数无效）；',
        '② 首次不达标的客观原始数据 + 员工签字确认的绩效沟通/改进计划（PIP）记录；',
        '③ 实质性培训记录（签到、课件、考核）或合理调岗书面通知（薪资职级不能带惩罚性大幅降格）；',
        '④ 培训/调岗后再次考核仍不达标的客观证据 + 提前 30 日书面通知（或付 1 个月代通知金）+ 依法付 N。',
      ],
      employeeTips: [
        '被要求签“绩效不达标/末位 PIP 确认书”时，若不认可客观性，可在签字处写明「仅确认收到，不认可考核结论」并留存平时业绩邮件/周报。',
        '遭遇口头劝退切勿直接不来上班，先书面确认是否解除合同，防止被反咬“旷工严重违纪”。',
      ],
    } satisfies LegalActionGuide,
  },
  {
    id: '第 8.4 条',
    title: '离职后限制',
    isIllegal: true,
    correct: 'fix',
    original: '离职后两年内乙方不得入职竞品企业。在职薪资已含保密费，离职后不再支付补偿。',
    fixedText:
      '本合同不设离职后竞业限制。乙方实际接触保密事项且确有必要时，双方可另行书面约定相适应的业务范围、地域和期限，期限最长两年。甲方在限制期内按月支付不低于离职前十二个月平均工资百分之三十且不低于履行地最低工资的补偿。',
    failMsg: '在职薪资不能替代离职竞业补偿，3 个月未付员工即可合法解除。',
    options: [
      { key: 'keep', label: '保留原条款' },
      { key: 'fix', label: '核实涉密范围，取消无依据限制；确需限制时约定范围与离职补偿' },
      { key: 'year3', label: '延长至 3 年并维持无补偿' },
    ],
    actionGuide: {
      hrSteps: [
        '签竞业限制前必须先留存「岗位实际接触商业秘密」证明（非涉密普通运营签了也不生效）；',
        '竞品名单要限定具体业务范围（写“全互联网”易被判无效），离职时书面发《启动或解除通知书》，启动则按月支付 ≥ 离职前 12 月均薪 30%。',
      ],
      employeeTips: [
        '离职交接时务必索要书面《不启动竞业限制通知书》，否则容易陷入“不知道要不要守竞业”的被动局面；',
        '若已履行竞业义务但公司连续 3 个月未付补偿，员工有权书面请求解除竞业限制并追讨已履行期补偿。',
      ],
    } satisfies LegalActionGuide,
  },
  {
    id: '第 11.3 条',
    title: '保密义务',
    isIllegal: false,
    correct: 'keep',
    original: '乙方在职及离职后，对履职知悉的甲方商业秘密负有保密义务。',
    fixedText: '合法风控条款已保留（保密义务不以离职补偿为前提）。',
    failMsg: '误删了合法保密条款！法务排雷须精准区分，零误杀。',
    options: [
      { key: 'keep', label: '保留原条款' },
      { key: 'delete', label: '一并删除' },
    ],
    actionGuide: {
      hrSteps: [
        '对普通非涉密运营岗，不用签竞业限制，但一定要保留「商业秘密保密义务」——它不限制跳槽择业、无需额外付离职补偿，且要在日常做好文件加密/权限分级才算采取了保密措施。',
      ],
      employeeTips: [
        '保密义务约束的是「不带走、不泄露老东家未公开的客户资料、底价表、源码」，不影响你凭个人一般职业技能跳槽到同行工作。',
      ],
    } satisfies LegalActionGuide,
  },
]

export const taxBasis =
  '2026 年施行的《中华人民共和国增值税法》第 5 条第 1 项适用于自产或委托加工货物用于集体福利，第 22 条第 4 项规定购进并用于集体福利的货物对应进项不得抵扣。《中华人民共和国增值税法实施条例》第 24 条要求将本案此前已抵扣的进项税额从当期进项中扣减。'
export const laborBasis =
  '《中华人民共和国劳动合同法》第 22—25、37、40、46—48、87 条，最高法指导案例 18 号，劳动争议司法解释（一）第 36 条、（二）第 13 条。'

const date = '2026-09-24'
export const accountingDocuments = [
  {
    title: '采购专票 FP-026',
    date,
    seller: '禾木食品',
    buyer: '知行商贸',
    item: '中秋礼盒',
    quantity: 100,
    unit: '盒',
    netAmount: 100000,
    taxRate: 0.13,
    taxAmount: 13000,
    totalAmount: 113000,
  },
  {
    title: '进项抵扣台账 DK-026',
    date,
    entity: '知行商贸',
    invoice: 'FP-026',
    status: '已抵扣',
    deductedAmount: 13000,
  },
  {
    title: '福利领用单 LY-008',
    date,
    entity: '知行商贸',
    invoice: 'FP-026',
    item: '中秋礼盒',
    quantity: 100,
    unit: '盒',
    purpose: '原备销售的外购库存全部改发职工集体福利',
    netAmount: 100000,
  },
] as const
export const legalDocuments = [
  {
    title: 'HR 拟录用说明单',
    position: '用户运营专员',
    executive: false,
    trainingAgreement: '未签专项出资培训协议',
    probationMonths: 3,
    monthlySalaryAfterProbation: 12000,
  },
] as const

export const referenceGuide = {
  accounting:
    '对照领用单与抵扣台账核对实际发放凭证。借记应付职工薪酬 — 非货币性福利 ¥113,000，贷记库存商品 — 中秋礼盒 ¥100,000、应交税费 — 应交增值税（进项税额转出）¥13,000。摘要交代外购、改作福利和已抵扣进项的处理。',
  legal:
    '3.2 删除普通离职违约金。6.1 须证明不能胜任，经培训或调岗仍不能胜任，再提前 30 日书面通知或付代通知金，并依法付 N。8.4 先查是否实际接触商业秘密，如无涉密依据应取消限制；确需限制时限定范围并约定离职后按月补偿，本案按离职前 12 月均薪至少 30% 修订。未约定补偿但已履约时，司法解释按 30% 与履行地最低工资孰高支持请求。11.3 保留对实际知悉商业秘密的保密义务。',
  software:
    '用同一热点键的并发读验证只回源一次，检查失败后等待者是否都能结束、下一次请求能否重试，并用不同键验证互不阻塞。',
}

type ContractParagraph = { text: string; reviewKey?: string; replacementText?: string; rationale?: string }
function section(number: number, title: string, ...paragraphs: (string | ContractParagraph)[]) {
  return {
    number,
    title,
    paragraphs: paragraphs.map((item, i) => ({
      id: '第 ' + number + '.' + (i + 1) + ' 条',
      ...(typeof item === 'string' ? { text: item } : item),
    })),
  }
}
function review(index: number, replacementText: string, rationale: string): ContractParagraph {
  const { id, original: text } = LEGAL_CLAUSES[index]
  return { text, reviewKey: id, replacementText, rationale }
}
export const fullDocument = {
  header: {
    title: '劳动合同书',
    contractNo: 'ZX-LD-2026-008',
    partyA: '知行科技有限责任公司',
    partyB: '林致远',
    position: '用户运营专员',
    monthlySalary: 12000,
    termYears: 3,
    probationMonths: 3,
  },
  sections: [
    section(
      1,
      '合同期限',
      '双方自愿订立固定期限劳动合同，期限自 2026 年 10 月 1 日至 2029 年 9 月 30 日，共三年。',
    ),
    section(
      2,
      '工作内容与地点',
      '乙方在上海市担任用户运营专员，负责用户沟通、活动执行和运营数据整理。',
      '工作地点或岗位的变更由双方协商一致后书面确认。',
    ),
    section(
      3,
      '试用期约定',
      '合同期限内前三个月为试用期，至 2026 年 12 月 31 日止。录用条件由甲方书面告知乙方。',
      review(
        0,
        '乙方在试用期内提前三日通知甲方，可以解除本合同。',
        '招聘支出不等于专项培训费用，录用材料未载明专项培训服务期。劳动合同法第二十五条、第三十七条限制违约金并保障辞职权。',
      ),
    ),
    section(
      4,
      '工时与休假',
      '实行标准工时制，每日工作八小时，每周工作四十小时。',
      '乙方依法享有休息休假权利，甲方依法安排加班并支付加班工资或安排补休。',
    ),
    section(
      5,
      '劳动报酬',
      '乙方税前月工资为人民币 12,000 元，试用期同薪。甲方于每月十日以银行转账方式支付上月工资，遇休息日或节假日提前支付。',
    ),
    section(
      6,
      '绩效与解除',
      review(
        1,
        '乙方不能胜任工作，经培训或调整工作岗位后仍不能胜任的，甲方在符合法定解除条件时，可提前三十日书面通知乙方或额外支付一个月工资后解除本合同，并依法支付经济补偿。',
        '相对排名不能单独证明不能胜任工作。劳动合同法第四十条、第四十六条要求核对培训或调岗、再次考核、通知及补偿。',
      ),
      '甲方应向乙方说明考核标准，留存考核结果，并受理乙方的书面异议。',
    ),
    section(
      7,
      '社会保险与劳动保护',
      '双方依法参加社会保险，甲方代扣代缴乙方个人应缴部分。',
      '甲方提供符合国家标准的安全卫生条件、必要的劳动防护用品及安全培训。',
    ),
    section(
      8,
      '离职后限制',
      '合同解除或终止时，双方办理工作交接。',
      '乙方应返还甲方设备及业务资料。',
      '甲方依法出具证明并办理档案和社会保险关系转移手续。',
      review(
        2,
        '本合同不设离职后竞业限制。乙方实际接触保密事项且确有必要时，双方可另行书面约定相适应的业务范围、地域和期限，期限最长两年。甲方在限制期内按月支付不低于离职前十二个月平均工资百分之三十且不低于履行地最低工资的补偿。',
        '按照劳动争议司法解释（二）第十三条，应先核实接密事实。竞业补偿与在职工资分开，百分之三十为本案拟约定标准。',
      ),
    ),
    section(
      9,
      '变更与终止',
      '双方变更本合同应协商一致并采用书面形式。合同的解除、终止和经济补偿按法律规定办理。',
    ),
    section(
      10,
      '争议解决',
      '履行本合同发生争议时，双方可协商、申请调解或依法申请劳动仲裁，对仲裁裁决可依法提起诉讼。',
    ),
    section(
      11,
      '保密义务',
      '甲方应明确商业秘密的范围并采取相应保密措施。',
      '已公开的信息及乙方一般职业技能不属于本合同约定的商业秘密。',
      { text: LEGAL_CLAUSES[3].original, reviewKey: LEGAL_CLAUSES[3].id },
    ),
  ],
  closing:
    '本合同一式两份，双方签字或盖章后各执一份。甲方（盖章）________  乙方（签字）________  签署日期________',
}
