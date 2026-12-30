#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""合同专家公共库（build.py / review.py / extract_body.py 共用）。

- HTML 解析与序列化（只用标准库）；
- 中文数字、金额大写的生成与解析；
- 合同类型与必备条款表（TYPES / REQUIREMENTS）：起草检查与审查扫描共用一张表，口径一致；
- 确定性检查 analyze()：必备条款核对 + CT 规则（代码表 CODES，与 references/compliance.md §4 一一对应）。
"""
import html as htmlmod
import re
from decimal import Decimal, InvalidOperation
from html.parser import HTMLParser

# ── HTML ──────────────────────────────────────────────────────────────────────
VOID = {"img", "br", "hr", "meta", "link", "input", "col", "wbr", "source"}
BLOCKS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "table", "div", "ul", "ol", "figure", "section"}
UNWRAP = {"html", "body", "section", "main", "article", "figure", "div", "header", "footer"}
DROP = {"head", "style", "script", "nav", "title"}


class Node:
    def __init__(self, tag, attrs=None, parent=None):
        self.tag, self.attrs, self.children, self.parent = tag, dict(attrs or {}), [], parent

    def elements(self, *tags):
        return [c for c in self.children if isinstance(c, Node) and (not tags or c.tag in tags)]

    def find_all(self, tag):
        out = []
        for c in self.children:
            if isinstance(c, Node):
                if c.tag == tag:
                    out.append(c)
                out.extend(c.find_all(tag))
        return out

    def text(self):
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)

    def add_class(self, *names):
        have = self.attrs.get("class", "").split()
        self.attrs["class"] = " ".join(have + [n for n in names if n not in have])

    def classes(self):
        return set(self.attrs.get("class", "").split())

    def append(self, child):
        if isinstance(child, Node):
            child.parent = self
        self.children.append(child)
        return child


def el(tag, attrs=None, *children):
    node = Node(tag, attrs)
    for c in children:
        node.append(c)
    return node


class _Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("#root")
        self.cur = self.root

    def _close_implied(self, tag):
        implied = {"p": BLOCKS, "li": {"li"}, "tr": {"tr"}, "td": {"td", "th", "tr"}, "th": {"td", "th", "tr"}}
        while self.cur.tag in implied and tag in implied[self.cur.tag]:
            self.cur = self.cur.parent

    def handle_starttag(self, tag, attrs):
        self._close_implied(tag)
        node = self.cur.append(Node(tag, [(k, v if v is not None else "") for k, v in attrs]))
        if tag not in VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        self._close_implied(tag)
        self.cur.append(Node(tag, [(k, v if v is not None else "") for k, v in attrs]))

    def handle_endtag(self, tag):
        node = self.cur
        while node is not self.root and node.tag != tag:
            node = node.parent
        if node is not self.root:
            self.cur = node.parent

    def handle_data(self, data):
        self.cur.append(data)


def parse(html):
    b = _Builder()
    b.feed(html)
    b.close()
    return b.root


def serialize(node):
    if isinstance(node, str):
        return htmlmod.escape(node, quote=False)
    attrs = "".join(' %s="%s"' % (k, htmlmod.escape(v, quote=True)) for k, v in node.attrs.items())
    if node.tag in VOID:
        return "<%s%s>" % (node.tag, attrs)
    inner = "".join(serialize(c) for c in node.children)
    return "<%s%s>%s</%s>" % (node.tag, attrs, inner, node.tag)


def top_blocks(root):
    """拍平成顶层块序列：去掉 section/div 包裹与样式脚本，裸文字包成 <p>。"""
    out = []

    def walk(node):
        for c in node.children:
            if isinstance(c, str):
                if c.strip():
                    out.append(el("p", None, c.strip()))
            elif c.tag in DROP:
                continue
            elif c.tag in UNWRAP:
                walk(c)
            elif c.tag == "img":
                out.append(el("p", None, c))
            elif c.tag in ("ul", "ol"):
                for li in c.elements("li"):
                    p = el("p")
                    for k in li.children:
                        p.append(k)
                    out.append(p)
            else:
                out.append(c)

    walk(root)
    return out


# ── 中文数字 / 金额 ───────────────────────────────────────────────────────────
CN_DIGITS = "零一二三四五六七八九"
CN_NUM = "一二三四五六七八九十百千零〇两"


def cn_int(n):
    """1–999 → 一、十、十一、二十、一百零五、一百一十五。"""
    if n < 10:
        return CN_DIGITS[n]
    if n < 20:
        return "十" + (CN_DIGITS[n % 10] if n % 10 else "")
    if n < 100:
        return CN_DIGITS[n // 10] + "十" + (CN_DIGITS[n % 10] if n % 10 else "")
    h, r = divmod(n, 100)
    if r == 0:
        return CN_DIGITS[h] + "百"
    if r < 10:
        return CN_DIGITS[h] + "百零" + CN_DIGITS[r]
    return CN_DIGITS[h] + "百" + (cn_int(r) if r >= 20 else "一" + cn_int(r))


def parse_cn_int(s):
    s = (s or "").strip()
    if s.isdigit():
        return int(s)
    total, cur = 0, 0
    units = {"十": 10, "百": 100, "千": 1000}
    for ch in s:
        if ch in CN_DIGITS:
            cur = CN_DIGITS.index(ch)
        elif ch == "两":
            cur = 2
        elif ch == "〇":
            cur = 0
        elif ch in units:
            total += (cur or 1) * units[ch]
            cur = 0
        else:
            return None
    return total + cur


UP_DIGITS = "零壹贰叁肆伍陆柒捌玖"
UPPER_CHARS = "零壹贰叁肆伍陆柒捌玖拾佰仟万亿元圆角分整正"


def _section4(n):
    units = ["", "拾", "佰", "仟"]
    s, zero = "", False
    for i in range(3, -1, -1):
        d = n // (10 ** i) % 10
        if d == 0:
            zero = zero or bool(s)
        else:
            if zero:
                s += "零"
                zero = False
            s += UP_DIGITS[d] + units[i]
    return s


def amount_upper(value):
    """Decimal → 财务大写，如 100500 → 壹拾万零伍佰元整，12.05 → 壹拾贰元零伍分。"""
    cents = int((Decimal(value) * 100).quantize(Decimal("1")))
    yuan, frac = divmod(cents, 100)
    jiao, fen = divmod(frac, 10)
    if cents == 0:
        return "零元整"
    groups = []
    y = yuan
    while y:
        groups.append(y % 10000)
        y //= 10000
    big = ["", "万", "亿", "万亿"]
    s, need_zero = "", False
    for idx in range(len(groups) - 1, -1, -1):
        g = groups[idx]
        if g == 0:
            need_zero = need_zero or bool(s)
            continue
        if s and (need_zero or g < 1000):
            s += "零"
        s += _section4(g) + big[idx]
        need_zero = False
    if s:
        s += "元"
    if not frac:
        return s + "整"
    if jiao:
        s += UP_DIGITS[jiao] + "角"
    elif s:
        s += "零"
    if fen:
        s += UP_DIGITS[fen] + "分"
    else:
        s += "整"
    return s


def _parse_int_upper(s):
    total, section, cur = 0, 0, 0
    for ch in s:
        if ch in UP_DIGITS:
            cur = UP_DIGITS.index(ch)
        elif ch in "拾佰仟":
            section += (cur or 1) * {"拾": 10, "佰": 100, "仟": 1000}[ch]
            cur = 0
        elif ch == "万":
            total += (section + cur) * 10000
            section = cur = 0
        elif ch == "亿":
            total = (total + section + cur) * 10 ** 8
            section = cur = 0
        else:
            return None
    return total + section + cur


def parse_upper(s):
    """财务大写 → Decimal；无法解析返回 None。"""
    s = re.sub(r"^人民币", "", s.replace("圆", "元").replace("正", "整")).rstrip("整")
    whole, sep, frac = s.partition("元")
    if not sep:
        if not re.search(r"[角分]", s):
            return None
        whole, frac = "", s
    value = _parse_int_upper(whole) if whole else 0
    if value is None:
        return None
    result = Decimal(value)
    for digit, unit in re.findall(r"([壹贰叁肆伍陆柒捌玖])([角分])", frac):
        result += Decimal(UP_DIGITS.index(digit)) / (10 if unit == "角" else 100)
    return result


def format_amount(value):
    return "人民币%s（¥%s）" % (amount_upper(value), "{:,.2f}".format(Decimal(value)))


# ── 英文金额 ──────────────────────────────────────────────────────────────────
_EN_ONES = ("Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen "
            "Sixteen Seventeen Eighteen Nineteen").split()
_EN_TENS = "_ _ Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split()
_EN_SCALES = ((10 ** 12, "Trillion"), (10 ** 9, "Billion"), (10 ** 6, "Million"), (1000, "Thousand"))
# 币种代码 → 英文大写里的币种名
CURRENCIES = {"RMB": "Renminbi", "CNY": "Renminbi", "USD": "US Dollars", "EUR": "Euros", "GBP": "Pounds Sterling",
              "HKD": "Hong Kong Dollars", "JPY": "Japanese Yen", "SGD": "Singapore Dollars"}


def _en_below_1000(n):
    words = []
    if n >= 100:
        words += [_EN_ONES[n // 100], "Hundred"]
        n %= 100
    if n >= 20:
        words.append(_EN_TENS[n // 10] + ("-" + _EN_ONES[n % 10] if n % 10 else ""))
    elif n:
        words.append(_EN_ONES[n])
    return " ".join(words)


def en_words(n):
    """非负整数 → 英文大写，如 1250000 → One Million Two Hundred Fifty Thousand。"""
    if n == 0:
        return "Zero"
    words = []
    for size, name in _EN_SCALES:
        if n >= size:
            words += [_en_below_1000(n // size), name]
            n %= size
    if n:
        words.append(_en_below_1000(n))
    return " ".join(words)


def format_amount_en(value, currency="RMB"):
    """100000 → RMB 100,000.00 (Renminbi One Hundred Thousand Only)；带分时 … and Fifty Cents Only。"""
    cur = (currency or "RMB").upper()
    cents = int((Decimal(value) * 100).quantize(Decimal("1")))
    whole, frac = divmod(cents, 100)
    words = "%s %s" % (CURRENCIES.get(cur, cur), en_words(whole))
    if frac:
        words += " and %s Cent%s" % (en_words(frac), "" if frac == 1 else "s")
    return "%s %s (%s Only)" % (cur, "{:,.2f}".format(Decimal(value)), words)


def to_decimal(text):
    try:
        return Decimal(str(text).replace(",", "").replace("，", "").strip())
    except (InvalidOperation, ValueError):
        return None


# ── 必备条款表 ────────────────────────────────────────────────────────────────
# id: (名称, 条款标题关键词, 正文关键词)。先按条款标题找，找不到再按正文找。
REQUIREMENTS = {
    "parties": ("当事人名称与住所", None,
                r"(甲方|乙方|丙方|出卖人|买受人|出租人|承租人|委托人|受托人|用人单位|劳动者|披露方|接收方)[^。\n]{0,8}[:：]"),
    "subject": ("标的", r"标的|服务内容|服务范围|工作内容|委托事项|开发内容|项目内容|租赁物|租赁房屋|房屋|场地|货物|产品|合作内容|合作范围",
                r"标的|服务内容|工作内容|委托事项|开发内容|租赁物|出租给|合作范围"),
    "quantity": ("数量", r"数量|规格", r"数量"),
    "quality": ("质量标准", r"质量|标准|规格|技术要求", r"质量标准|质量要求|技术标准|国家标准|行业标准|技术要求"),
    "price": ("价款或报酬", r"价款|价格|费用|报酬|租金|合同金额|结算",
              r"价款|报酬|租金|合同金额|总价|服务费|开发费"),
    "payment": ("支付方式与期限", r"支付|付款|结算", r"支付|付款|结算"),
    "performance": ("履行期限、地点和方式", r"期限|交付|履行|进度|工期|交货", r"交付|履行期限|交货|工期|完成时间|履行地点"),
    "acceptance": ("验收标准和方法", r"验收", r"验收"),
    "inspection": ("检验标准和方法", r"检验|验收", r"检验|验收"),
    "ip": ("知识产权与成果归属", r"知识产权|成果|权属|著作权|专利", r"知识产权|著作权|专利|成果归属"),
    "confidential": ("保密", r"保密", r"保密"),
    "breach": ("违约责任", r"违约", r"违约"),
    "force": ("不可抗力", r"不可抗力", r"不可抗力"),
    "termination": ("合同解除", r"解除|终止", r"解除"),
    "dispute": ("争议解决", r"争议|纠纷|管辖|法律适用", r"仲裁委员会|仲裁院|人民法院|争议解决"),
    "notice": ("通知与送达", r"通知|送达", r"送达|通知地址"),
    "effect": ("生效与份数", r"生效|效力|其他|附则", r"生效"),
    "lease_term": ("租赁期限", r"租赁期|租期", r"租赁期|租期"),
    "use": ("租赁物用途", r"用途", r"用途"),
    "repair": ("租赁物维修", r"维修|修缮|维护", r"维修|修缮"),
    "nda_scope": ("保密信息的范围", r"保密信息|定义", r"保密信息(是指|指|包括)"),
    "nda_except": ("保密义务的除外情形", r"除外|例外", r"不适用|除外|不包括|不属于保密信息"),
    "nda_duty": ("保密义务", r"保密义务|义务", r"不得[^。]{0,12}(披露|泄露|透露)"),
    "nda_term": ("保密期限", r"期限", r"保密期限|保密义务[^。]{0,20}(年|终止后)"),
    "nda_return": ("资料返还与销毁", r"返还|销毁", r"返还|销毁"),
    "fw_order": ("具体合同 / 订单的订立方式", r"订单|具体合同|采购程序|业务流程", r"订单|具体合同|另行签订|单独签订"),
    "fw_term": ("框架协议有效期", r"有效期|期限", r"有效期"),
    "fw_relation": ("框架协议与具体合同的效力关系", r"效力|优先|关系", r"为准|优先适用|不一致"),
    "labor_employer": ("用人单位名称、住所和法定代表人", None, r"法定代表人|主要负责人"),
    "labor_employee": ("劳动者姓名、住址和身份证件号码", None, r"身份证"),
    "labor_term": ("劳动合同期限", r"合同期限|期限", r"固定期限|无固定期限|以完成一定工作任务为期限"),
    "labor_job": ("工作内容", r"工作内容|岗位|职责", r"工作内容|岗位"),
    "labor_place": ("工作地点", r"工作地点", r"工作地点"),
    "labor_hours": ("工作时间和休息休假", r"工作时间|休息|休假", r"标准工时|综合计算工时|不定时工作|工作时间"),
    "labor_pay": ("劳动报酬", r"劳动报酬|工资|薪酬", r"工资|劳动报酬"),
    "labor_social": ("社会保险", r"社会保险|社保|福利", r"社会保险"),
    "labor_protect": ("劳动保护、劳动条件和职业危害防护", r"劳动保护|劳动条件|职业危害",
                      r"劳动保护|劳动条件|职业危害"),
    "labor_dispute": ("劳动争议处理", r"争议|纠纷", r"劳动争议|劳动人事争议"),
}

# 英文合同：同一张必备条款表的英文关键词（名称沿用 REQUIREMENTS，匹配不区分大小写）
REQ_EN = {
    "parties": (None, r"\b(Party [A-D]|Buyer|Seller|Purchaser|Vendor|Landlord|Tenant|Lessor|Lessee|Client|Customer|"
                      r"Supplier|Contractor|Developer|Service Provider|Employer|Employee|Disclosing Party|"
                      r"Receiving Party|Licensor|Licensee)\b[^.\n]{0,40}:"),
    "subject": (r"scope|services?|subject|deliverables?|goods|products?|premises|property|cooperation|"
                r"development|work|engagement",
                r"scope of (the )?(work|services)|shall (provide|develop|supply|deliver)|leases? to|the goods"),
    "quantity": (r"quantit|specification", r"quantit"),
    "quality": (r"quality|standards?|specifications?|warrant", r"quality|standards?|specifications?"),
    "price": (r"price|fees?|consideration|remuneration|rent|charges|contract (sum|amount)",
              r"\b(price|fees?|rent|consideration|contract (sum|amount))\b"),
    "payment": (r"payment|invoic", r"\b(pay|payment|invoice)"),
    "performance": (r"delivery|timeline|schedule|performance|milestone|completion|term\b",
                    r"deliver|completion date|milestone|time schedule|place of (delivery|performance)"),
    "acceptance": (r"acceptance", r"acceptance"),
    "inspection": (r"inspection|acceptance", r"inspect|acceptance"),
    "ip": (r"intellectual property|ownership|licen[cs]e|copyright|patent",
           r"intellectual property|copyright|patent|ownership of"),
    "confidential": (r"confidential", r"confidential"),
    "breach": (r"breach|liabilit|default|remed|damages", r"breach|liquidated damages"),
    "force": (r"force majeure", r"force majeure"),
    "termination": (r"terminat", r"terminat"),
    "dispute": (r"dispute|governing law|arbitration|jurisdiction", r"arbitrat|courts? of|dispute"),
    "notice": (r"notice", r"notices?\b"),
    "effect": (r"effective|entire agreement|miscellaneous|general provisions|counterparts",
               r"(take|come into|enter into) (effect|force)|effective (date|upon)|counterparts"),
    "lease_term": (r"term|lease period", r"lease term|term of (the|this) lease|lease period"),
    "use": (r"\buse\b|permitted use|purpose", r"permitted use|shall use the premises|used (solely|only) (as|for)"),
    "repair": (r"repair|maintenance", r"repair|maintenance"),
    "nda_scope": (r"confidential information|definitions?",
                  r"confidential information\W{0,3} (means|shall mean|includes|refers to)"),
    "nda_except": (r"exceptions?|exclusions?", r"shall not (apply|include)|does not include|exclusions?"),
    "nda_duty": (r"obligations?|non-disclosure|undertakings?", r"shall not[^.]{0,40}disclose"),
    "nda_term": (r"term|duration", r"(period|term) of[^.]{0,30}(years?|months?)|surviv"),
    "nda_return": (r"return|destruction", r"return|destroy"),
    "fw_order": (r"orders?|individual (contracts?|agreements?)|statements? of work",
                 r"purchase orders?|statements? of work|separate (agreement|contract)s?|individual (contract|agreement)s?"),
    "fw_term": (r"term|duration", r"term of this agreement|valid(ity)? (period|for)"),
    "fw_relation": (r"precedence|conflict|relationship|order of priority",
                    r"prevail|take precedence|in the event of (any )?(conflict|inconsistency)"),
    "labor_employer": (None, r"legal representative"),
    "labor_employee": (None, r"\b(ID|identity card|passport)( card)? (No|number)"),
    "labor_term": (r"term|duration|contract period", r"fixed term|open-ended|non-fixed|completion of (a|certain) task"),
    "labor_job": (r"position|duties|job", r"position|job (title|description)|duties"),
    "labor_place": (r"place of work|work(ing)? location|workplace", r"place of work|work(ing)? location|workplace"),
    "labor_hours": (r"working hours|working time|rest|leave|holiday", r"working hours|standard working|working time"),
    "labor_pay": (r"remuneration|salary|wages?|compensation", r"salary|wages?|remuneration"),
    "labor_social": (r"social insurance|benefits", r"social insurance"),
    "labor_protect": (r"labou?r protection|working conditions|occupational",
                      r"labou?r protection|working conditions|occupational"),
    "labor_dispute": (r"dispute", r"labou?r (dispute )?arbitration|labou?r dispute"),
}

MINFADIAN = "《中华人民共和国民法典》"
LABOR_LAW = "《中华人民共和国劳动合同法》"


def _items(*rows):
    return [tuple(r) for r in rows]


_TAIL = _items(("breach", "C", "high", MINFADIAN + "第四百七十条"),
               ("dispute", "C", "high", MINFADIAN + "第四百七十条"),
               ("force", "C", "medium", "行业惯例"),
               ("termination", "C", "medium", "行业惯例"),
               ("notice", "C", "low", "行业惯例"),
               ("effect", "C", "medium", "行业惯例"))

# 合同类型：name 名称；law 鉴于条款引用的法律；parties 默认当事人（称谓, 主体类型, 身份说明）；
# items 必备条款（id, 层级 L 法定强制 / C 一般条款与惯例, 审查默认风险, 依据）
TYPES = {
    "tech": {
        "name": "技术合同（开发 / 服务 / 咨询）", "law": MINFADIAN,
        "parties": [("甲方", "org", "委托方"), ("乙方", "org", "受托方")],
        "items": _items(("parties", "C", "high", MINFADIAN + "第四百七十条"),
                        ("subject", "C", "high", MINFADIAN + "第八百四十五条"),
                        ("performance", "C", "medium", MINFADIAN + "第八百四十五条"),
                        ("acceptance", "C", "medium", MINFADIAN + "第八百四十五条"),
                        ("ip", "C", "high", MINFADIAN + "第八百四十五条"),
                        ("confidential", "C", "medium", MINFADIAN + "第八百四十五条"),
                        ("price", "C", "high", MINFADIAN + "第四百七十条"),
                        ("payment", "C", "medium", MINFADIAN + "第八百四十六条")) + _TAIL,
    },
    "sale": {
        "name": "买卖 / 采购合同", "law": MINFADIAN,
        "parties": [("甲方", "org", "买受人"), ("乙方", "org", "出卖人")],
        "items": _items(("parties", "C", "high", MINFADIAN + "第四百七十条"),
                        ("subject", "C", "high", MINFADIAN + "第五百九十六条"),
                        ("quantity", "C", "high", MINFADIAN + "第五百九十六条"),
                        ("quality", "C", "medium", MINFADIAN + "第五百九十六条"),
                        ("price", "C", "high", MINFADIAN + "第五百九十六条"),
                        ("payment", "C", "medium", MINFADIAN + "第五百九十六条"),
                        ("performance", "C", "medium", MINFADIAN + "第五百九十六条"),
                        ("inspection", "C", "medium", MINFADIAN + "第五百九十六条")) + _TAIL,
    },
    "lease": {
        "name": "租赁合同", "law": MINFADIAN,
        "parties": [("甲方", "org", "出租人"), ("乙方", "org", "承租人")],
        "items": _items(("parties", "C", "high", MINFADIAN + "第四百七十条"),
                        ("subject", "C", "high", MINFADIAN + "第七百零四条"),
                        ("lease_term", "C", "high", MINFADIAN + "第七百零四条"),
                        ("use", "C", "medium", MINFADIAN + "第七百零四条"),
                        ("price", "C", "high", MINFADIAN + "第七百零四条"),
                        ("payment", "C", "medium", MINFADIAN + "第七百零四条"),
                        ("repair", "C", "medium", MINFADIAN + "第七百零四条")) + _TAIL,
    },
    "service": {
        "name": "委托 / 服务合同", "law": MINFADIAN,
        "parties": [("甲方", "org", "委托方"), ("乙方", "org", "服务方")],
        "items": _items(("parties", "C", "high", MINFADIAN + "第四百七十条"),
                        ("subject", "C", "high", MINFADIAN + "第四百七十条"),
                        ("performance", "C", "medium", MINFADIAN + "第四百七十条"),
                        ("acceptance", "C", "medium", "行业惯例"),
                        ("price", "C", "high", MINFADIAN + "第四百七十条"),
                        ("payment", "C", "medium", "行业惯例")) + _TAIL,
    },
    "nda": {
        "name": "保密协议", "law": MINFADIAN,
        "parties": [("甲方", "org", "披露方"), ("乙方", "org", "接收方")],
        "items": _items(("parties", "C", "high", MINFADIAN + "第四百七十条"),
                        ("nda_scope", "C", "high", "行业惯例"),
                        ("nda_except", "C", "medium", "行业惯例"),
                        ("nda_duty", "C", "high", "行业惯例"),
                        ("nda_term", "C", "medium", "行业惯例"),
                        ("nda_return", "C", "low", "行业惯例"),
                        ("breach", "C", "medium", MINFADIAN + "第四百七十条"),
                        ("dispute", "C", "high", MINFADIAN + "第四百七十条"),
                        ("notice", "C", "low", "行业惯例"),
                        ("effect", "C", "medium", "行业惯例")),
    },
    "framework": {
        "name": "框架 / 合作协议", "law": MINFADIAN,
        "parties": [("甲方", "org", ""), ("乙方", "org", "")],
        "items": _items(("parties", "C", "high", MINFADIAN + "第四百七十条"),
                        ("subject", "C", "high", MINFADIAN + "第四百七十条"),
                        ("fw_order", "C", "high", "行业惯例"),
                        ("price", "C", "medium", MINFADIAN + "第四百七十条"),
                        ("fw_term", "C", "medium", "行业惯例"),
                        ("fw_relation", "C", "medium", "行业惯例"),
                        ("confidential", "C", "low", "行业惯例")) + _TAIL,
    },
    "labor": {
        "name": "劳动合同", "law": "《中华人民共和国劳动法》" + LABOR_LAW,
        "parties": [("甲方", "org", "用人单位"), ("乙方", "person", "劳动者")],
        "items": _items(("labor_employer", "L", "high", LABOR_LAW + "第十七条第一款第（一）项"),
                        ("labor_employee", "L", "high", LABOR_LAW + "第十七条第一款第（二）项"),
                        ("labor_term", "L", "high", LABOR_LAW + "第十七条第一款第（三）项"),
                        ("labor_job", "L", "high", LABOR_LAW + "第十七条第一款第（四）项"),
                        ("labor_place", "L", "high", LABOR_LAW + "第十七条第一款第（四）项"),
                        ("labor_hours", "L", "high", LABOR_LAW + "第十七条第一款第（五）项"),
                        ("labor_pay", "L", "high", LABOR_LAW + "第十七条第一款第（六）项"),
                        ("labor_social", "L", "high", LABOR_LAW + "第十七条第一款第（七）项"),
                        ("labor_protect", "L", "high", LABOR_LAW + "第十七条第一款第（八）项"),
                        ("termination", "C", "medium", LABOR_LAW + "第四章"),
                        ("labor_dispute", "C", "medium", "《中华人民共和国劳动争议调解仲裁法》"),
                        ("notice", "C", "low", "行业惯例"),
                        ("effect", "C", "low", "行业惯例")),
    },
    "general": {
        "name": "通用合同", "law": MINFADIAN,
        "parties": [("甲方", "org", ""), ("乙方", "org", "")],
        "items": _items(("parties", "C", "high", MINFADIAN + "第四百七十条"),
                        ("subject", "C", "high", MINFADIAN + "第四百七十条"),
                        ("quantity", "C", "medium", MINFADIAN + "第四百七十条"),
                        ("quality", "C", "medium", MINFADIAN + "第四百七十条"),
                        ("price", "C", "high", MINFADIAN + "第四百七十条"),
                        ("performance", "C", "medium", MINFADIAN + "第四百七十条"),
                        ("breach", "C", "high", MINFADIAN + "第四百七十条"),
                        ("dispute", "C", "high", MINFADIAN + "第四百七十条"),
                        ("force", "C", "low", "行业惯例"),
                        ("termination", "C", "low", "行业惯例"),
                        ("notice", "C", "low", "行业惯例"),
                        ("effect", "C", "medium", "行业惯例")),
    },
}

LANGS = ("zh", "en")
# 英文合同默认当事人（称谓, 主体类型, 定义名）
PARTIES_EN = {
    "tech": [("Party A", "org", "Client"), ("Party B", "org", "Developer")],
    "sale": [("Party A", "org", "Buyer"), ("Party B", "org", "Seller")],
    "lease": [("Party A", "org", "Landlord"), ("Party B", "org", "Tenant")],
    "service": [("Party A", "org", "Client"), ("Party B", "org", "Service Provider")],
    "nda": [("Party A", "org", "Disclosing Party"), ("Party B", "org", "Receiving Party")],
    "framework": [("Party A", "org", ""), ("Party B", "org", "")],
    "labor": [("Party A", "org", "Employer"), ("Party B", "person", "Employee")],
    "general": [("Party A", "org", ""), ("Party B", "org", "")],
}

# CT 规则：代码 → (名称, 审查默认风险, 起草时是否拦截)。与 compliance.md §4 一一对应。
CODES = {
    "CT-01": ("必备条款缺失", None, True),
    "CT-02": ("争议解决同时约定仲裁和诉讼（或裁或诉）", "high", True),
    "CT-03": ("约定仲裁但未选定仲裁机构", "high", True),
    "CT-04": ("金额大小写不一致", "high", True),
    "CT-05": ("条款编号跳号或重号", "medium", True),
    "CT-06": ("引用了不存在的条款", "medium", True),
    "CT-07": ("引用已废止的法律", "medium", True),
    "CT-08": ("免责条款无效", "high", True),
    "CT-09": ("劳动者违约金超出法定情形", "high", True),
    "CT-10": ("试用期超过法定上限", "high", True),
    "CT-11": ("竞业限制期限超过二年", "high", True),
    "CT-12": ("劳动争议约定了商事仲裁或跳过仲裁前置", "high", True),
    "CT-13": ("租赁期限超过二十年", "high", True),
    "CT-14": ("定金超过主合同标的额的 20%", "high", True),
    "CT-15": ("正文引用的附件未提供", "medium", False),
    "CT-20": ("模糊时间用语", "low", False),
    "CT-21": ("口语化或不确定用语", "low", False),
    "CT-22": ("开放式列举", "low", False),
    "CT-23": ("金额只有数字、没有大写", "low", False),
    "CT-24": ("违约责任未具体到金额或比例", "medium", False),
    "CT-25": ("不可抗力未约定通知期限", "low", False),
    "CT-26": ("保密期限约定为永久", "low", False),
    "CT-27": ("存在待填空白", "low", False),
    "CT-28": ("法律引用格式不规范", "low", False),
}

LEVEL_NAME = {"L": "法定强制", "C": "一般条款 / 惯例"}
RISK_NAME = {"high": "高", "medium": "中", "low": "低"}

# ── 条款切分 ──────────────────────────────────────────────────────────────────
_N = r"[一二三四五六七八九十百千零〇两\d]+"
ART = re.compile(r"^\s*第\s*(%s)\s*条(?![款项])\s*[、：:.．]?\s*(.*)$" % _N, re.S)
CHAP = re.compile(r"^\s*第\s*(%s)\s*章\s*(.*)$" % _N, re.S)
ENUM = re.compile(r"^\s*([一二三四五六七八九十]+)\s*[、.．]\s*(.*)$", re.S)
ANNEX = re.compile(r"^\s*附件\s*(%s)?\s*[：:、.．]?\s*(.*)$" % _N, re.S)
_ANNEX_SENTENCE = re.compile(r"^\s*附件\s*(%s)?\s*(为|是|与|作为|系|均|及|和|、)" % _N)

# 英文合同：1. / Clause 1 / Article 1 为条；1.1 不是条（款）；PART 1 为章；Schedule / Appendix / Annex / Exhibit 为附件
ART_EN = re.compile(r"^\s*(?:(?:Clause|Article|Section)\s+(\d+)\.?(?![.\d])|(\d+)\.(?!\d))\s*[:.\-—]?\s*(.*)$", re.S | re.I)
CHAP_EN = re.compile(r"^\s*PART\s+(\d+|[IVXL]+)\b\s*[:.\-—]?\s*(.*)$", re.S | re.I)
ANNEX_EN = re.compile(r"^\s*(Schedule|Appendix|Annex|Exhibit|Attachment)\s*(\d+|[A-Z])?\b\s*[:.\-—]?\s*(.*)$", re.S)
_ANNEX_SENTENCE_EN = re.compile(r"^\s*(Schedule|Appendix|Annex|Exhibit|Attachment)\s*(\d+|[A-Z])?\s+"
                                r"(is|are|shall|forms?|hereto|attached|sets?)\b", re.I)


def art_match(text, lang):
    """→ (条号 int|None, 原编号文字, 条标题/余文) 或 None。"""
    if lang == "en":
        m = ART_EN.match(text)
        if not m:
            return None
        raw = m.group(1) or m.group(2)
        return int(raw), raw, m.group(3)
    m = ART.match(text)
    return (parse_cn_int(m.group(1)), m.group(1), m.group(2)) if m else None


def annex_match(text, lang):
    """→ (附件标签, 附件标题) 或 None；句子（「附件一为…」/ "Schedule 1 sets out…"）不算。"""
    if lang == "en":
        m = ANNEX_EN.match(text)
        if not m or _ANNEX_SENTENCE_EN.match(text):
            return None
        return (m.group(1) + (" " + m.group(2) if m.group(2) else "")), m.group(3).strip()
    m = ANNEX.match(text)
    if not m or _ANNEX_SENTENCE.match(text):
        return None
    return "附件" + (m.group(1) or ""), m.group(2).strip()


def blocks_of(nodes):
    """节点序列 → 检查用块列表 [{tag, text, cls}]；div 展开，签署栏跳过。"""
    out = []

    def add(n):
        if isinstance(n, str):
            if n.strip():
                out.append({"tag": "p", "text": n.strip(), "cls": set()})
            return
        if n.tag in ("section", "div"):
            for c in n.children:
                add(c)
            return
        if n.tag == "table":
            if "signature-block" in n.classes():
                return
            rows = [" | ".join(re.sub(r"\s+", " ", c.text()).strip() for c in tr.elements("td", "th"))
                    for tr in n.find_all("tr")]
            out.append({"tag": "table", "text": "\n".join(rows), "cls": n.classes()})
            return
        out.append({"tag": n.tag, "text": re.sub(r"[ \t\r\f\v]+", " ", n.text()).strip(), "cls": n.classes()})

    for n in nodes:
        add(n)
    return out


def _unit(kind, label, title, no=None):
    return {"kind": kind, "label": label, "title": title, "no": no, "texts": []}


def _short_title(text, lang="zh"):
    if lang == "en":
        return re.split(r"[.:;,](?:\s|$)", text, 1)[0].strip()[:40]
    return re.split(r"[。：:；;，,]", text, 1)[0].strip()[:20]


def _en_heading_like(rest):
    """英文段落以「1.」开头时，只有后面像标题（短、各实词首字母大写）才算条，避免把列举项当条。"""
    head = re.split(r"\.(?:\s|$)", rest.strip(), 1)[0].strip()
    words = [w for w in re.findall(r"[A-Za-z][A-Za-z'\-]*", head) if len(w) > 3]
    return 0 < len(head) <= 60 and bool(words) and all(w[0].isupper() for w in words)


def _art_unit(t, heading, lang):
    hit = art_match(t, lang)
    if not hit:
        return None
    no, raw, rest = hit
    rest = rest.strip()
    if lang == "en":
        if not heading and not re.match(r"^\s*(Clause|Article|Section)\b", t, re.I) and not _en_heading_like(rest):
            return None
        label = "Clause %s" % raw
    else:
        label = "第%s条" % (cn_int(no) if no and no < 1000 else raw)
    u = _unit("article", label, rest[:40 if lang == "en" else 30] if heading else _short_title(rest, lang), no)
    if not heading and rest:
        u["texts"].append(rest)
    return u


def split_clauses(blocks, lang="zh"):
    """切成「首部 / 条款 / 附件」单元。有「第X条」（英文 1. / Clause 1）时只按条切；没有时按「一、」或标题切。"""
    chap_re = CHAP_EN if lang == "en" else CHAP
    has_art = any(b["tag"] != "table" and _art_unit(b["text"], b["tag"] in ("h1", "h2", "h3"), lang)
                  for b in blocks)
    units = [_unit("head", "首部", "首部")]
    chapters, in_annex = [], False
    for b in blocks:
        t = b["text"].strip()
        if not t:
            continue
        heading = b["tag"] in ("h1", "h2", "h3")
        is_text = b["tag"] != "table"
        hit = annex_match(t, lang) if is_text else None
        short = (len(t) <= 60 and not t.endswith(".")) if lang == "en" else (len(t) <= 30 and "。" not in t)
        if hit and (heading or "annex-title" in b["cls"] or short):
            in_annex = True
            units.append(_unit("annex", hit[0], hit[1] or t))
            continue
        if not in_annex and is_text:
            m = chap_re.match(t)
            if m and (heading or len(t) <= 30):
                chapters.append(m.group(1))
                continue
            u = _art_unit(t, heading, lang)
            if u:
                units.append(u)
                continue
            enum = ENUM.match(t) if lang == "zh" else None
            if not has_art and (heading or (b["tag"] == "p" and enum and len(_short_title(t)) <= 16)):
                title = (enum.group(2) if enum else t).strip()
                u = _unit("section", t[:16] if heading else (enum.group(1) + "、" + _short_title(title)),
                          title[:30] if heading else _short_title(title))
                if not heading:
                    u["texts"].append(t)
                units.append(u)
                continue
            if has_art and heading:
                continue  # 有「第X条」时，其余标题（如「总则」）只是分组
        units[-1]["texts"].append(t)
    return units, chapters


def unit_text(u):
    return "\n".join(u["texts"])


# ── 规则检查 ──────────────────────────────────────────────────────────────────
def _excerpt(text, start, end, pad=14):
    s = max(0, start - pad)
    e = min(len(text), end + pad)
    return ("…" if s else "") + text[s:e].replace("\n", " ") + ("…" if e < len(text) else "")


_PAIR_UP_FIRST = re.compile(
    r"(?:人民币)?([%s]{2,})\s*[（(]\s*(?:小写[:：]?\s*)?(?:人民币|RMB|CNY)?\s*[¥￥]?\s*([\d,，]+(?:\.\d+)?)\s*(万)?\s*元?\s*[）)]"
    % UPPER_CHARS)
_PAIR_NUM_FIRST = re.compile(
    r"([¥￥]\s*[\d,，]+(?:\.\d+)?|[\d,，]+(?:\.\d+)?\s*(?:万)?元)\s*[（(]\s*(?:大写[:：]?\s*)?(?:人民币)?([%s]{2,})\s*[）)]"
    % UPPER_CHARS)
_BARE_YUAN = re.compile(r"[¥￥]\s*[\d,，]+(?:\.\d+)?")
_ABOLISHED = re.compile(r"《(?:中华人民共和国)?(合同法|担保法|民法通则|物权法|侵权责任法|民法总则|婚姻法|继承法|收养法)》")
_LAW_REF_LOOSE = re.compile(r"(?<![《\u4e00-\u9fff])(民法典|劳动合同法|劳动法|公司法)\s*第\s*\d+\s*条")
_PLACEHOLDER = re.compile(r"【待填[^】]*】|_{4,}|＿{3,}")


def _num_pair_value(s):
    wan = "万" in s
    v = to_decimal(re.sub(r"[¥￥元万\s]", "", s))
    return None if v is None else v * (10000 if wan else 1)


def _amount_checks(units, add):
    for u in units:
        t = unit_text(u)
        spans = []
        for m in _PAIR_UP_FIRST.finditer(t):
            spans.append(m.span())
            up = parse_upper(m.group(1))
            num = to_decimal(m.group(2).replace("，", ","))
            if num is not None and m.group(3):
                num *= 10000
            if up is not None and num is not None and up != num:
                add("CT-04", u["label"], _excerpt(t, *m.span()),
                    "大写 %s 与小写 %s 不一致" % (m.group(1), m.group(2)))
        for m in _PAIR_NUM_FIRST.finditer(t):
            spans.append(m.span())
            up = parse_upper(m.group(2))
            num = _num_pair_value(m.group(1))
            if up is not None and num is not None and up != num:
                add("CT-04", u["label"], _excerpt(t, *m.span()),
                    "小写 %s 与大写 %s 不一致" % (m.group(1).strip(), m.group(2)))
        for m in _BARE_YUAN.finditer(t):
            if not any(a <= m.start() < b for a, b in spans):
                add("CT-23", u["label"], _excerpt(t, *m.span()), "金额应写成「人民币××元整（¥×）」")


def _dispute_checks(units, ctype, add):
    for u in units:
        if u["kind"] == "annex":
            continue
        t = unit_text(u)
        if not re.search(r"仲裁|诉讼|起诉|人民法院", t):
            continue
        title_hit = re.search(REQUIREMENTS["dispute"][1], u["title"] or "")
        if not (title_hit or re.search(r"争议|纠纷", t)):
            continue
        arb = re.search(r"(申请|提交|提请|交由)[^。；]{0,30}仲裁|仲裁委员会|仲裁院|仲裁解决", t)
        court = re.search(r"(人民法院|法院)[^。；]{0,10}(起诉|提起诉讼|诉讼|管辖)|(提起|进行)诉讼|起诉", t)
        if ctype == "labor":
            m = re.search(r"仲裁委员会", t)
            if m and not re.search(r"劳动(人事)?争议仲裁委员会", t):
                add("CT-12", u["label"], _excerpt(t, *m.span()),
                    "劳动争议只能由劳动（人事）争议仲裁委员会仲裁，不能约定商事仲裁机构")
            elif court and not re.search(r"劳动(人事)?争议仲裁", t):
                add("CT-12", u["label"], _excerpt(t, *court.span()), "劳动争议须先经劳动争议仲裁，不能约定直接起诉")
            continue
        if arb and court and not re.search(r"(撤销|执行)[^。；]{0,8}仲裁|仲裁裁决[^。；]{0,20}(申请|撤销|执行)", t):
            add("CT-02", u["label"], _excerpt(t, *arb.span()),
                "既约定仲裁又约定诉讼，仲裁协议无效；二选一")
        elif arb and not re.search(r"仲裁委员会|仲裁院|仲裁中心|国际商会|仲裁庭", t):
            add("CT-03", u["label"], _excerpt(t, *arb.span()), "约定仲裁须写明具体仲裁机构全称")


_NUM_UNIT = r"([一二三四五六七八九十百两\d]+)"


def _labor_checks(units, meta, add):
    for u in units:
        t = unit_text(u)
        for m in re.finditer(r"(?<!向)(乙方|劳动者)[^。；]{0,20}(支付|承担|赔偿|缴纳)[^。；]{0,10}违约金", t):
            end = t.find("。", m.end())
            sent = t[t.rfind("。", 0, m.start()) + 1: len(t) if end < 0 else end]
            if not re.search(r"服务期|培训|竞业", sent):
                add("CT-09", u["label"], _excerpt(t, *m.span()),
                    "除服务期（专项培训）和竞业限制外，不得约定由劳动者承担违约金")
        for m in re.finditer(r"试用期[^。；]{0,10}?%s\s*个?(月|日|天)" % _NUM_UNIT, t):
            n = parse_cn_int(m.group(1))
            if n is None:
                continue
            months = n if m.group(2) == "月" else n / 30.0
            limit, why = 6, "任何劳动合同的试用期都不得超过六个月"
            term = (meta or {}).get("term_months")
            if isinstance(term, (int, float)) and term > 0:
                if term < 3:
                    limit, why = 0, "合同期限不满三个月的不得约定试用期"
                elif term < 12:
                    limit, why = 1, "合同期限三个月以上不满一年的，试用期不得超过一个月"
                elif term < 36:
                    limit, why = 2, "合同期限一年以上不满三年的，试用期不得超过二个月"
            if months > limit:
                add("CT-10", u["label"], _excerpt(t, *m.span()), why)


def _rule_checks(units, ctype, meta, add):
    arts = [u for u in units if u["kind"] == "article" and u["no"]]
    nos = [u["no"] for u in arts]
    bad = next((i for i, n in enumerate(nos) if n != i + 1), None)
    if bad is not None:
        prev = ("前一条是%s，" % arts[bad - 1]["label"]) if bad else ""
        add("CT-05", arts[bad]["label"], "", "条款编号应从第一条起连续：%s这里应为第%s条" % (prev, cn_int(bad + 1)))
    max_no = max(nos) if nos else 0
    annex_count = sum(1 for u in units if u["kind"] == "annex")
    for u in units:
        t = unit_text(u)
        if u["kind"] != "annex" and max_no:
            for m in re.finditer(r"第\s*(%s)\s*条" % _N, t):
                back = t[max(0, m.start() - 12): m.start()]
                if "》" in back or re.search(r"法|条例|规定|解释|办法", back):
                    continue
                n = parse_cn_int(m.group(1))
                if n and n > max_no:
                    add("CT-06", u["label"], _excerpt(t, *m.span()), "本合同只有 %d 条" % max_no)
        if u["kind"] != "annex":
            for m in re.finditer(r"附件\s*(%s)" % _N, t):
                n = parse_cn_int(m.group(1))
                if n and n > annex_count:
                    add("CT-15", u["label"], _excerpt(t, *m.span()), "正文提到附件%s，文中未附" % m.group(1))
        for m in _ABOLISHED.finditer(t):
            add("CT-07", u["label"], _excerpt(t, *m.span()), "%s 已于 2021 年 1 月 1 日废止，改引民法典对应条文" % m.group(0))
        for m in re.finditer(r"(人身伤害|人身损害|伤亡|人身安全|故意|重大过失)[^。；]{0,30}(不承担|概不负责|免除|免责|不负)", t):
            if not re.search(r"不得|不能|不免除|仍应|仍须|不因此", m.group(0)):
                add("CT-08", u["label"], _excerpt(t, *m.span()),
                    "造成对方人身损害、或因故意 / 重大过失造成财产损失的免责条款无效（民法典第五百零六条）")
        if ctype in ("labor", "nda"):
            for m in re.finditer(r"竞业限制[^。；]{0,20}?%s\s*年" % _NUM_UNIT, t):
                n = parse_cn_int(m.group(1))
                if n and n > 2:
                    add("CT-11", u["label"], _excerpt(t, *m.span()), "竞业限制期限不得超过二年（劳动合同法第二十四条）")
        if ctype == "lease":
            for m in re.finditer(r"租赁期(限)?[^。；]{0,10}?%s\s*年" % _NUM_UNIT, t):
                n = parse_cn_int(m.group(2))
                if n and n > 20:
                    add("CT-13", u["label"], _excerpt(t, *m.span()), "租赁期限超过二十年的，超过部分无效（民法典第七百零五条）")
        for m in re.finditer(r"定金[^。；]{0,20}?(\d+(?:\.\d+)?)\s*[%％]|定金[^。；]{0,20}?百分之([一二三四五六七八九十百]+)", t):
            pct = float(m.group(1)) if m.group(1) else parse_cn_int(m.group(2)) or 0
            if pct > 20:
                add("CT-14", u["label"], _excerpt(t, *m.span()), "定金不得超过主合同标的额的 20%，超过部分不产生定金效力（民法典第五百八十六条）")
        for code, pat in (("CT-20", r"尽快|及时|合理(的)?时间|尽早|适当(的)?时候|另行通知"),
                          ("CT-21", r"基本上|差不多|大概|尽量|也许|原则上"),
                          ("CT-22", r"等等|之类|什么的"),
                          ("CT-26", r"永久(地)?(保密|负有保密)|保密期限为永久")):
            for m in re.finditer(pat, t):
                add(code, u["label"], _excerpt(t, *m.span()), "")
        for m in _LAW_REF_LOOSE.finditer(t):
            add("CT-28", u["label"], _excerpt(t, *m.span()), "写成《中华人民共和国××法》第×条（条号用中文）")
        holes = list(_PLACEHOLDER.finditer(t))
        if holes:
            add("CT-27", u["label"], _excerpt(t, *holes[0].span(), pad=8), "本处共 %d 处" % len(holes))
        if u["kind"] in ("article", "section") and re.search(REQUIREMENTS["breach"][1], u["title"] or "") \
                and ctype not in ("labor",):
            if not re.search(r"\d+(\.\d+)?\s*[%％‰]|百分之|千分之|万分之|[¥￥]|元|data-amount", t):
                add("CT-24", u["label"], "", "违约金写明比例或金额（如合同总价款的 20%、每日万分之五）")
        if u["kind"] in ("article", "section") and re.search(REQUIREMENTS["force"][1], u["title"] or ""):
            if not re.search(r"%s\s*(日|天|个工作日|小时)" % _NUM_UNIT, t):
                add("CT-25", u["label"], "", "写明发生后几日内书面通知、几日内提供证明")


def check_required(units, ctype, lang="zh"):
    rows = []
    for rid, level, risk, basis in TYPES[ctype]["items"]:
        name, title_re, text_re = REQUIREMENTS[rid]
        flags = 0
        if lang == "en":
            title_re, text_re = REQ_EN[rid]
            flags = re.I
        where = ""
        if title_re:
            where = next((u["label"] for u in units if u["kind"] in ("article", "section")
                          and re.search(title_re, u["title"] or "", flags)), "")
        if not where and text_re:
            where = next((u["label"] for u in units if re.search(text_re, unit_text(u), flags)), "")
        rows.append({"id": rid, "name": name, "level": level, "risk": risk, "basis": basis,
                     "found": bool(where), "where": where})
    return rows


# ── 英文合同规则（与中文同一套 CT 代码；金额大小写 CT-04 不核对，见 compliance.md §4） ──
_PLACEHOLDER_EN = re.compile(r"\[\s*[●•]\s*\]|\[(?:TBD|TBC|To be (?:filled|confirmed|agreed))\]|_{4,}|【待填[^】]*】", re.I)
_ABOLISHED_EN = re.compile(r"(?<!Labour )(?<!Labor )(?:PRC )?Contract Law of the People'?s Republic of China|"
                           r"(?<!Labour )(?<!Labor )PRC Contract Law|"
                           r"General Principles of (?:the )?Civil Law|Guarantee Law of the|Property Law of the|"
                           r"Tort Liability Law of the", re.I)
_ARB_INSTITUTION = re.compile(r"CIETAC|HKIAC|SIAC|SHIAC|SCIA|\bBAC\b|\bICC\b|LCIA|ICDR|JAMS|\bAAA\b|UNCITRAL|"
                              r"Arbitration (Commission|Centre|Center|Court|Institute|Association)|"
                              r"Court of (International )?Arbitration|Chamber of Commerce", re.I)
_CUR = r"(?:USD|US\$|RMB|CNY|EUR|GBP|HKD|JPY|SGD|\$|€|£|¥)"
_BARE_CUR = re.compile(r"%s\s?\d[\d,]*(?:\.\d+)?" % _CUR)


def _rule_checks_en(units, ctype, meta, add):
    arts = [u for u in units if u["kind"] == "article" and u["no"]]
    nos = [u["no"] for u in arts]
    bad = next((i for i, n in enumerate(nos) if n != i + 1), None)
    if bad is not None:
        prev = ("前一条是 %s，" % arts[bad - 1]["label"]) if bad else ""
        add("CT-05", arts[bad]["label"], "", "条款编号应从 1 起连续：%s这里应为 Clause %d" % (prev, bad + 1))
    max_no = max(nos) if nos else 0
    annex_count = sum(1 for u in units if u["kind"] == "annex")
    for u in units:
        t = unit_text(u)
        if u["kind"] != "annex":
            if max_no:
                for m in re.finditer(r"\bClauses?\s+(\d+)", t):
                    if int(m.group(1)) > max_no:
                        add("CT-06", u["label"], _excerpt(t, *m.span()), "本合同只有 %d 条" % max_no)
            for m in re.finditer(r"\b(Schedule|Appendix|Annex|Exhibit)\s+(\d+)\b", t):
                if int(m.group(2)) > annex_count:
                    add("CT-15", u["label"], _excerpt(t, *m.span()), "正文提到 %s，文中未附" % m.group(0))
        for m in _ABOLISHED_EN.finditer(t):
            add("CT-07", u["label"], _excerpt(t, *m.span()), "该法已于 2021 年 1 月 1 日废止，改引 Civil Code of the PRC")
        for m in re.finditer(r"(personal injury|bodily injury|death|wil+ful misconduct|gross negligence|fraud)"
                             r"[^.;]{0,50}(shall not be (liable|responsible)|no liability|be excluded|is excluded|"
                             r"exclude[sd]?)", t, re.I):
            if not re.search(r"nothing in|shall not (limit|exclude)|does not (limit|exclude)|except", m.group(0), re.I):
                add("CT-08", u["label"], _excerpt(t, *m.span()),
                    "排除人身伤害、故意或重大过失责任的条款无效（民法典第五百零六条；多数法域同此）")
        if ctype in ("labor", "nda"):
            for m in re.finditer(r"non-?compet\w*[^.;]{0,40}?(\d+)\s*years?", t, re.I):
                if int(m.group(1)) > 2:
                    add("CT-11", u["label"], _excerpt(t, *m.span()), "适用中国法时竞业限制不得超过二年（劳动合同法第二十四条）")
        if ctype == "lease":
            for m in re.finditer(r"(lease )?(term|period)[^.;]{0,20}?(\d+)\s*years?", t, re.I):
                if int(m.group(3)) > 20:
                    add("CT-13", u["label"], _excerpt(t, *m.span()), "适用中国法时租赁期限超过二十年的部分无效（民法典第七百零五条）")
        for m in re.finditer(r"earnest money[^.;]{0,30}?(\d+(?:\.\d+)?)\s*%", t, re.I):
            if float(m.group(1)) > 20:
                add("CT-14", u["label"], _excerpt(t, *m.span()), "定金（earnest money）不得超过主合同标的额的 20%（民法典第五百八十六条）")
        if ctype == "labor":
            for m in re.finditer(r"probation(ary)? period[^.;]{0,20}?(\d+)\s*(months?|days?)", t, re.I):
                months = int(m.group(2)) if m.group(3).lower().startswith("month") else int(m.group(2)) / 30.0
                if months > 6:
                    add("CT-10", u["label"], _excerpt(t, *m.span()), "适用中国法时试用期不得超过六个月")
            if re.search(r"dispute", t, re.I) and re.search(r"arbitrat", t, re.I) \
                    and not re.search(r"labou?r(?: and personnel)? dispute arbitration|labou?r arbitration", t, re.I):
                m = re.search(r"arbitrat\w*", t, re.I)
                add("CT-12", u["label"], _excerpt(t, *m.span()), "劳动争议须由劳动（人事）争议仲裁委员会仲裁，不能约定商事仲裁")
        elif u["kind"] != "annex" and re.search(r"dispute|arbitrat", t, re.I):
            arb = re.search(r"(submit\w*|refer\w*|resolved by|settled by)[^.;]{0,60}arbitration|arbitration (in|at|under|administered)", t, re.I)
            # 仲裁机构名里的 Court（Shenzhen Court of International Arbitration / ICC International Court of Arbitration）不算法院
            t_court = re.sub(r"Court of (International )?Arbitration", "", t, flags=re.I)
            court = re.search(r"(exclusive|non-exclusive) jurisdiction|courts? of|bring (an )?(action|suit)|litigation",
                              t_court, re.I)
            if arb and court and not re.search(r"enforce|judg(e)?ment (up)?on the award|interim|injunct|set aside", t, re.I):
                add("CT-02", u["label"], _excerpt(t, *arb.span()), "既约定仲裁又约定法院管辖，适用中国法时仲裁协议无效；二选一")
            elif arb and not _ARB_INSTITUTION.search(t):
                add("CT-03", u["label"], _excerpt(t, *arb.span()), "约定仲裁须写明仲裁机构全称（如 CIETAC / HKIAC / SIAC）")
        for code, pat in (("CT-20", r"as soon as possible|in a timely manner|in due course|to be notified separately"),
                          ("CT-21", r"\b(approximately|more or less|basically|roughly|if possible|try (its|their) best)\b"),
                          ("CT-22", r"\betc\b\.?|\band so on\b|\band the like\b"),
                          ("CT-26", r"in perpetuity|perpetual(ly)?|indefinitely")):
            for m in re.finditer(pat, t, re.I):
                if code == "CT-26" and not re.search(r"confidential", t, re.I):
                    continue
                add(code, u["label"], _excerpt(t, *m.span()), "")
        for m in _BARE_CUR.finditer(t):
            if not re.match(r"\s*\(", t[m.end():]):
                add("CT-23", u["label"], _excerpt(t, *m.span()), "金额写成「USD 1,000.00 (US Dollars One Thousand Only)」")
        holes = list(_PLACEHOLDER_EN.finditer(t))
        if holes:
            add("CT-27", u["label"], _excerpt(t, *holes[0].span(), pad=8), "本处共 %d 处" % len(holes))
        if u["kind"] in ("article", "section") and re.search(r"breach|default|liquidated", u["title"] or "", re.I) \
                and ctype != "labor":
            if not re.search(r"\d+(\.\d+)?\s*(%|per ?cent)|" + _CUR, t, re.I):
                add("CT-24", u["label"], "", "违约金写明比例或金额（如 20% of the Contract Price、0.05% per day）")
        if u["kind"] in ("article", "section") and re.search(r"force majeure", u["title"] or "", re.I):
            if not re.search(r"\(?\d+\)?\s*(calendar |business |working )?(days?|hours?)", t, re.I):
                add("CT-25", u["label"], "", "写明发生后几日内书面通知、几日内提供证明（within 7 days …）")


def analyze(blocks, ctype, meta=None):
    """返回 {units, checklist, findings}。findings 每项：id / code / risk / where / excerpt / msg。
    meta.lang 为 en 时按英文合同切分与检查。"""
    lang = (meta or {}).get("lang") or "zh"
    units, _chapters = split_clauses(blocks, lang)
    checklist = check_required(units, ctype, lang)
    findings = []

    def add(code, where, excerpt, msg):
        findings.append({"id": "F%02d" % (len(findings) + 1), "code": code, "name": CODES[code][0],
                         "risk": CODES[code][1], "where": where, "excerpt": excerpt, "msg": msg})

    for row in checklist:
        if not row["found"]:
            findings.append({"id": "F%02d" % (len(findings) + 1), "code": "CT-01", "name": CODES["CT-01"][0],
                             "risk": row["risk"], "where": "缺失", "excerpt": "", "item": row["id"],
                             "msg": "未见「%s」（%s，依据：%s）" % (row["name"], LEVEL_NAME[row["level"]], row["basis"])})
    if lang == "en":
        _rule_checks_en(units, ctype, meta, add)
        return {"units": units, "checklist": checklist, "findings": findings}
    _dispute_checks(units, ctype, add)
    _amount_checks(units, add)
    if ctype == "labor":
        _labor_checks(units, meta, add)
    _rule_checks(units, ctype, meta, add)
    return {"units": units, "checklist": checklist, "findings": findings}


def describe(f):
    """一条 finding 的单行描述。"""
    loc = f["where"] or "全文"
    tail = ("：" + f["msg"]) if f["msg"] else ""
    ex = ("（原文：%s）" % f["excerpt"]) if f["excerpt"] else ""
    return "[%s] %s %s%s%s" % (f["code"], loc, f["name"], tail, ex)
