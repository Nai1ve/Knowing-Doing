export type CareerTrackKey = 'accounting' | 'legal' | 'software'

export const TRACKS = {
  accounting: {
    focus: '凭证调账与税务稽查防线',
    scenarioId: 'scenario-acc-vat-transfer',
    name: '财税会计',
    pathwayName: '司账途径',
    trialTitle: '礼盒改发员工福利',
    shortName: '会计',
    entryIntro: '你是总账会计。100 盒待售礼盒改发员工，请据单填制发放凭证。',
    intro: '你是总账会计。100 盒待售礼盒改发员工，请复核今天的发放凭证。',
    sheetTitle: '记账凭证（记字第 08 号）',
    axiom: '“唯有亲手核对过每一笔借贷与税会边界，你才真正拥有数字的权柄。”',
    axiomExtra: '防失控守则：未经消化直接照抄 AI 分录，在税务比对面前极易失控。',
    sequences: [
      { seq: 9, name: '记账学徒', status: 'done', trial: '原始发票甄别与借贷试算平衡' },
      { seq: 8, name: '税则审验师', status: 'current', trial: '礼盒改发员工福利' },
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
    focus: '劳动合同排雷与 2N 防线',
    scenarioId: 'scenario-leg-labor-audit',
    name: '法务 / HR 合规',
    pathwayName: '律令途径',
    trialTitle: '入职合同待签发',
    shortName: '法务',
    intro: '你是签发前的法务。请对照 HR 录用单，修订有风险的条款，保留合理约定。',
    sheetTitle: '劳动合同（待签发草案）',
    axiom: '“白纸黑字写下的不是束缚，而是用秩序划出的安全边界。”',
    axiomExtra: '防失控守则：盲目套用 AI 强硬模板，往往反手送出双倍赔偿 2N。',
    sequences: [
      { seq: 9, name: '条文见习生', status: 'done', trial: '用工主体甄别与劳动关系成立要件' },
      { seq: 8, name: '契约排雷官', status: 'current', trial: '劳动合同违法条款排雷与 2N 防线' },
      { seq: 7, name: '竞业仲裁师', status: 'locked', trial: '竞业限制补偿基数与违约金博弈' },
      { seq: 6, name: '商事守门人', status: 'locked', trial: '供应商主协议责任上限与 30% 调减红线' },
      { seq: 5, name: '合规大法官', status: 'locked', trial: '重大用工危机与仲裁终审（驾驭 AI）' },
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
    focus: '高并发缓存与架构压测',
    scenarioId: 'scenario-a-singleflight',
    name: '软件工程',
    pathwayName: '通识者途径',
    trialTitle: '热点缓存过期',
    shortName: '程序员',
    intro: '你是值班工程师。100 个请求同时读一个热点键，请验证回源行为并修复并发问题。',
    sheetTitle: 'src/cache_gateway.py',
    axiom: '“看透百倍并发下的每一次竞态，混沌便在你手中化作了秩序。”',
    axiomExtra: '防失控守则：未经压测直接合并 AI 缓存代码，高峰期极易引发雪崩。',
    sequences: [
      { seq: 9, name: '代码工匠', status: 'done', trial: '哈希复杂度治理与内存局部性优化' },
      { seq: 8, name: '并发守门人', status: 'current', trial: '热点 key 缓存击穿与 Singleflight 合并' },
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

export const ACCOUNTING_SUBJECTS = [
  '应付职工薪酬 — 非货币性福利',
  '管理费用 — 职工福利费',
  '库存商品 — 中秋礼盒',
  '主营业务收入',
  '应交税费 — 应交增值税（销项税额）',
  '应交税费 — 应交增值税（进项税额转出）',
]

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
